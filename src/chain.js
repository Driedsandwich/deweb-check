// Read a DeWEB site from X Layer through the vendored TapeKit kernel. Read-only:
// the kernel only sends eth_call, eth_blockNumber and eth_getStorageAt; this file never signs or sends a transaction.
// Every read must be answered identically by two independent operators (default: OKX and dRPC) at one pinned block.
// Works in Node and in the browser (no Node imports).
import {
  createChainKernel, createIdentity, createRpc, rpcOptionsFor, parseInput, setLocale, statusText,
  XLAYER_MAINNET, SEL, messages, RpcError, InputError, KernelError
} from '../vendor/tapekit-kernel/src/index.js';

setLocale('en');

/** Two independent operators: OKX (rpc.xlayer.tech) and dRPC (xlayer.drpc.org). */
export const DEFAULT_RPC_URLS = Object.freeze(['https://rpc.xlayer.tech', 'https://xlayer.drpc.org']);
const OPERATOR_NAMES = { okx: 'OKX', drpc: 'dRPC' };
/** Site states in which the files can still be compared (TAP-10 "unpaid" sites exist on chain but are not served). */
const READABLE = new Set(['ok', 'unpaid']);

/** agreement: 'split' = operators answered differently; 'unavailable' = no two operators answered; 'none' = not a node problem. */
export class ChainReadError extends Error {
  constructor(message, { agreement = 'none', kind = 'chain', status } = {}) {
    super(message);
    this.name = 'ChainReadError';
    this.agreement = agreement;
    this.kind = kind;
    if (status) this.status = status;
  }
}

async function guard(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ChainReadError) throw e;
    if (e instanceof RpcError) {
      const split = e.message === messages['rpc.conflict'].en;
      throw new ChainReadError(split
        ? 'The two operators returned different answers, so this read is NOT checked (split). Try again later or use other operators.'
        : `Not enough operators answered, so this read is NOT checked: ${e.message}`, { agreement: split ? 'split' : 'unavailable', kind: 'rpc' });
    }
    if (e instanceof InputError) throw new ChainReadError(e.message, { kind: 'input' });
    if (e instanceof KernelError) throw new ChainReadError(e.message, { kind: 'chain' });
    throw e;
  }
}

/**
 * @param {{ urls?: string[], fetchImpl?: typeof fetch, timeoutMs?: number }} [options]
 * Needs at least two URLs run by different operators; otherwise it refuses to read (no single-operator "agreement").
 */
export function createChain({ urls = DEFAULT_RPC_URLS, fetchImpl, timeoutMs } = {}) {
  const counts = { posts: 0, calls: 0 };
  const baseFetch = fetchImpl || globalThis.fetch.bind(globalThis);
  const countingFetch = (url, init) => {
    counts.posts++;
    try { const body = JSON.parse(init.body); counts.calls += Array.isArray(body) ? body.length : 1; } catch { /* not JSON: not counted */ }
    return baseFetch(url, init);
  };
  const rpc = createRpc({ ...rpcOptionsFor(XLAYER_MAINNET, [...urls]), quorum: 2, timeoutMs, fetchImpl: countingFetch });
  if (rpc.operatorCount < 2) {
    throw new ChainReadError('At least two RPC URLs run by different operators are needed (read agreement needs two operators).', { kind: 'config' });
  }
  const kernel = createChainKernel({ network: XLAYER_MAINNET, rpc });
  const identity = createIdentity({ rpc, network: XLAYER_MAINNET });
  const operators = rpc.urls.map(url => {
    const key = rpc.operatorOf(url);
    return { url, operator: OPERATOR_NAMES[key] || key };
  });
  return { kernel, rpc, identity, operators, counts };
}

/** "processor#circuit" (processor index and circuit number, e.g. 0#105) or anything the kernel accepts (105.2.0, #105@2.0, tape://105.2.0.tape, 0x container). */
export function parseSite(input) {
  const text = String(input ?? '').trim();
  const m = /^(\d+)#(\d+)$/.exec(text);
  try {
    return parseInput(m ? `${m[2]}.2.${m[1]}` : text);   // X Layer is area 2: <circuit>.2.<processor>
  } catch (e) {
    if (e instanceof InputError) throw new ChainReadError(`${e.message} (use processor#circuit such as 0#105, or a tape:// name)`, { kind: 'input' });
    throw e;
  }
}

const strip0x = h => String(h).toLowerCase().replace(/^0x/, '');

/**
 * Resolve a site and read its file list with fileInfo at one pinned block.
 * Throws ChainReadError (agreement 'split' or 'unavailable' when the operators did not agree).
 */
export async function readSite(chain, input) {
  const parsed = parseSite(input);
  const res = await guard(() => chain.kernel.resolve(parsed, { fresh: true }));
  if (!READABLE.has(res.status)) {
    throw new ChainReadError(`${input}: ${statusText(res.status)} (TAP-10 status: ${res.status})`, { kind: 'site', status: res.status });
  }
  const site = await guard(() => chain.kernel.openSite(res));
  const man = site.manifest;
  const items = man.paths.map(path => ({ to: man.registry, sel: SEL.fileInfo, types: ['address', 'string'], values: [res.container, path], out: ['uint', 'string', 'bytes32', 'uint', 'uint'] }));
  const infos = items.length ? await guard(() => chain.identity.batch(items, man.block)) : [];
  const files = man.paths.map((path, i) => {
    const r = infos[i];
    if (r.revert) throw new ChainReadError(`On-chain call failed: fileInfo for ${path}`, { kind: 'chain' });
    const [size, contentType, sha, updatedAt, chunkCount] = r;
    return { path, size: Number(size), contentType, sha256: strip0x(sha), updatedAt: Number(updatedAt), chunkCount: Number(chunkCount) };
  });
  return {
    input,
    name: res.name,
    label: res.label,
    status: res.status,
    statusText: statusText(res.status),
    processor: Number(res.cpu),
    circuit: Number(res.tokenId),
    processorAddress: res.circuits,
    container: res.container,
    holder: res.holder,
    paid: res.paid,
    paidVia: res.paidVia,
    paidUntil: Number(res.paidUntil),
    blockHex: res.block,
    block: Number(BigInt(res.block)),
    operators: chain.operators,
    agreement: 'agreed',
    fallback: man.fallback,
    truncated: man.truncated,
    files,
    _site: site
  };
}

/** Read one file's stored bytes with the kernel's own checks. Returns { status, bytes, ... } or null when the path does not exist. */
export async function readChainFile(siteInfo, path) {
  const file = await guard(() => siteInfo._site.get(path));
  siteInfo._site.files.delete(path);   // do not keep every file in memory
  return file;
}

/** The reader compareBuild wants: stored bytes, or null if none could be read. */
export function chainByteReader(siteInfo) {
  return async path => {
    const file = await readChainFile(siteInfo, path);
    return file && file.bytes ? file.bytes : null;
  };
}

/** A JSON-safe copy of a site (no kernel handle). */
export function publicSite(siteInfo, { withFiles = true } = {}) {
  const { _site, files, ...rest } = siteInfo;
  return withFiles ? { ...rest, files } : { ...rest, fileCount: files.length };
}
