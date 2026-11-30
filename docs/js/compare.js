// Compare a local build with the copy stored on chain. Pure logic: no file system, no network,
// so the same file runs in Node (CLI, Action, MCP) and in the browser page.
import { sha256Hex } from '../vendor/tapekit-kernel/src/index.js';

/** DeWEB stores files in chunks of at most 24,000 bytes. */
export const CHUNK_SIZE = 24000;

/** Number of 24,000-byte chunks a file of `size` bytes occupies (0 bytes -> 0 chunks). */
export function chunksFor(size) {
  const n = Number(size);
  return n > 0 ? Math.ceil(n / CHUNK_SIZE) : 0;
}

/** Make a local relative path look like a chain path: forward slashes, no leading "./" or "/", no "//", Unicode NFC. */
export function normalizeLocalPath(path) {
  return String(path).replace(/\\/g, '/').normalize('NFC').split('/').filter(seg => seg !== '' && seg !== '.').join('/');
}

const cleanHash = h => String(h ?? '').toLowerCase().replace(/^0x/, '');
const isZeroHash = h => /^0*$/.test(cleanHash(h));

export const RESULTS = ['match', 'differs', 'missing-on-chain', 'missing-locally', 'chain-incomplete', 'no-hash'];

/**
 * @param {Array<{path:string,size:number,sha256:string}>} localFiles
 * @param {Array<{path:string,size:number,sha256:string,chunkCount?:number}>} chainFiles  (sha256 = hash declared on chain, all zeros = none)
 * @param {{ readChainBytes?: (path:string)=>Promise<Uint8Array|null>, concurrency?: number }} [options]
 *   With readChainBytes, a file whose declared hash equals the local hash is only a match when the stored bytes
 *   have the right length and hash to it. Without it, a hash match is reported with bytesChecked = false.
 */
export async function compareBuild(localFiles, chainFiles, { readChainBytes, concurrency = 4 } = {}) {
  const local = new Map();
  const warnings = [];
  for (const f of localFiles) {
    const path = normalizeLocalPath(f.path);
    if (local.has(path)) warnings.push(`Two local files map to the same chain path "${path}"; the first one is used.`);
    else local.set(path, { size: f.size, sha256: cleanHash(f.sha256) });
  }
  const chain = new Map();
  for (const f of chainFiles) {
    const path = normalizeLocalPath(f.path);
    chain.set(path, { size: f.size, sha256: cleanHash(f.sha256), chunkCount: f.chunkCount ?? chunksFor(f.size) });
  }

  const rows = [];
  const toVerify = [];
  for (const path of new Set([...local.keys(), ...chain.keys()])) {
    const l = local.get(path) ?? null;
    const c = chain.get(path) ?? null;
    const row = { path, result: '', local: l, chain: c, bytesChecked: false, note: '' };
    if (l && !c) row.result = 'missing-on-chain';
    else if (!l && c) row.result = 'missing-locally';
    else if (isZeroHash(c.sha256)) row.result = 'no-hash';
    else if (c.sha256 !== l.sha256) row.result = 'differs';
    else if (c.size !== l.size) {
      row.result = 'chain-incomplete';
      row.note = `chain declares ${c.size} bytes, local file has ${l.size}`;
    } else if (readChainBytes) toVerify.push(row);
    else row.result = 'match';
    rows.push(row);
  }

  // Read the stored bytes of files whose declared hash equals the local hash (a few at a time).
  let next = 0;
  const worker = async () => {
    while (next < toVerify.length) {
      const row = toVerify[next++];
      const bytes = await readChainBytes(row.path);
      row.bytesChecked = true;
      if (!bytes) { row.result = 'chain-incomplete'; row.note = 'no stored bytes could be read'; }
      else if (bytes.length !== row.local.size) { row.result = 'chain-incomplete'; row.note = `stored ${bytes.length} bytes, expected ${row.local.size}`; }
      else if (cleanHash(await sha256Hex(bytes)) !== row.local.sha256) { row.result = 'chain-incomplete'; row.note = 'stored bytes do not hash to the declared SHA-256'; }
      else row.result = 'match';
    }
  };
  await Promise.all(Array.from({ length: Math.min(Math.max(1, concurrency), toVerify.length) }, worker));

  rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const count = r => rows.filter(row => row.result === r).length;
  const reupload = rows.filter(row => ['differs', 'missing-on-chain', 'chain-incomplete'].includes(row.result));
  for (const row of rows) row.reuploadChunks = reupload.includes(row) ? chunksFor(row.local.size) : 0;
  const summary = {
    total: rows.length,
    match: count('match'),
    differs: count('differs'),
    missingOnChain: count('missing-on-chain'),
    missingLocally: count('missing-locally'),
    chainIncomplete: count('chain-incomplete'),
    noHash: count('no-hash'),
    hashOnly: rows.filter(row => row.result === 'match' && !row.bytesChecked).length,
    reuploadFiles: reupload.length,
    reuploadChunks: reupload.reduce((sum, row) => sum + row.reuploadChunks, 0)
  };
  summary.allMatch = summary.match === summary.total;
  return { rows, summary, warnings };
}
