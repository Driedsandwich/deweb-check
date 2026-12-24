// MCP server over stdio (newline-delimited JSON-RPC 2.0), no dependencies. Read-only: three tools, no wallet, no keys.
import { createChain, ChainReadError } from './chain.js';
import { compareSiteWithFolder, describeSite } from './core.js';
import { loadScanFile } from './sites.js';

export const SERVER_INFO = { name: 'deweb-check', version: '0.1.0' };
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };

export const TOOLS = [
  {
    name: 'compare_build',
    title: 'Compare a local build with the chain copy',
    description: 'Compare every file in a local build folder with the copy of a TapeOut DeWEB site stored on X Layer. Read-only (eth_call only). Returns a result per file (match, differs, missing-on-chain, missing-locally, chain-incomplete, no-hash), the pinned block, whether two operators agreed, and how many files and 24,000-byte chunks must be uploaded again.',
    inputSchema: {
      type: 'object',
      properties: {
        site: { type: 'string', description: 'processor#circuit such as 0#105, or a tape:// name such as tape://105.2.0.tape' },
        folder: { type: 'string', description: 'Local build folder (for example ./dist). .git and node_modules are skipped.' },
        verify_bytes: { type: 'boolean', description: 'Also read the stored bytes of every hash match and hash them (default true). false = declared hash only.' }
      },
      required: ['site', 'folder'],
      additionalProperties: false
    },
    annotations: readOnly
  },
  {
    name: 'site_files',
    title: 'List the files of a DeWEB site',
    description: 'TAP-10 status, container, holder, whether the container is live (paid), pinned block, operator agreement, and the file list (path, size, chunks, content type, declared SHA-256) of a TapeOut DeWEB site on X Layer. Read-only.',
    inputSchema: {
      type: 'object',
      properties: { site: { type: 'string', description: 'processor#circuit such as 0#105, or a tape:// name' } },
      required: ['site'],
      additionalProperties: false
    },
    annotations: readOnly
  },
  {
    name: 'list_sites',
    title: 'List DeWEB sites from the 2026-11-30 scan',
    description: 'The DeWEB sites found in the maintainer\'s read-only scan of X Layer (processor#circuit, file count, live). It is a dated snapshot and a lower bound, not a live query.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: readOnly
  }
];

const text = value => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });
const failure = message => ({ ...text(message), isError: true });

/** Run one tool. `deps.makeChain` / `deps.loadScan` can be replaced in tests. */
export async function callTool(name, args = {}, deps = {}) {
  const makeChain = deps.makeChain || createChain;
  const loadScan = deps.loadScan || loadScanFile;
  const tool = TOOLS.find(t => t.name === name);
  if (tool) {
    const allowed = Object.keys(tool.inputSchema.properties);
    const unknown = Object.keys(args).filter(key => !allowed.includes(key));
    if (unknown.length) return failure(`Unknown argument: ${unknown.join(', ')}. ${name} accepts: ${allowed.join(', ') || '(no arguments)'}.`);
  }
  try {
    if (name === 'list_sites') {
      const scan = await loadScan();
      return text({ scanned: scan.scanned, sample: scan.sample, pinnedBlock: scan.pinnedBlock, note: 'Dated snapshot and a lower bound. Use site_files for current state.', siteCount: scan.siteCount, fileCount: scan.fileCount, sites: scan.sites });
    }
    if (name === 'site_files') {
      if (typeof args.site !== 'string' || !args.site) return failure('site is required');
      return text(await describeSite({ chain: makeChain({}), site: args.site }));
    }
    if (name === 'compare_build') {
      if (typeof args.site !== 'string' || !args.site || typeof args.folder !== 'string' || !args.folder) return failure('site and folder are required');
      const report = await compareSiteWithFolder({ chain: makeChain({}), site: args.site, folder: args.folder, verifyBytes: args.verify_bytes !== false });
      return text(report);
    }
    return failure(`Unknown tool: ${name}`);
  } catch (e) {
    if (e instanceof ChainReadError || e?.code === 'ENOENT' || /^Not a folder/.test(e?.message || '')) return failure(e.message);
    throw e;
  }
}

/** Handle one JSON-RPC message; returns a response object, or null for notifications. */
export async function handleMessage(msg, deps = {}) {
  const { id, method, params } = msg || {};
  const respond = result => ({ jsonrpc: '2.0', id, result });
  const error = (code, message) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
  if (id === undefined) return null;   // notification (initialized, cancelled, ...): no reply
  try {
    if (method === 'initialize') {
      const wanted = params?.protocolVersion;
      return respond({ protocolVersion: PROTOCOL_VERSIONS.includes(wanted) ? wanted : PROTOCOL_VERSIONS[0], capabilities: { tools: {} }, serverInfo: SERVER_INFO });
    }
    if (method === 'ping') return respond({});
    if (method === 'tools/list') return respond({ tools: TOOLS });
    if (method === 'tools/call') {
      if (!TOOLS.some(t => t.name === params?.name)) return error(-32602, `Unknown tool: ${params?.name}`);
      return respond(await callTool(params.name, params.arguments || {}, deps));
    }
    return error(-32601, `Method not found: ${method}`);
  } catch (e) {
    return error(-32603, String(e?.message || e));
  }
}

/** Serve JSON-RPC over stdin/stdout, one JSON message per line. */
export async function serveStdio({ stdin = process.stdin, stdout = process.stdout, deps = {} } = {}) {
  let buffer = '';
  const pending = new Set();
  const handleLine = async line => {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) + '\n'); return; }
    const reply = await handleMessage(msg, deps);
    if (reply) stdout.write(JSON.stringify(reply) + '\n');
  };
  stdin.setEncoding('utf8');
  stdin.on('data', chunk => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      const job = handleLine(line).finally(() => pending.delete(job));
      pending.add(job);
    }
  });
  await new Promise(resolve => stdin.on('end', resolve));
  await Promise.all(pending);
}
