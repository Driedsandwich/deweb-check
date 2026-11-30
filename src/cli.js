// Command line interface. main() takes its dependencies as arguments so tests can run it offline.
import { createChain, ChainReadError } from './chain.js';
import { compareSiteWithFolder, describeSite, fetchSite } from './core.js';
import { loadScanFile } from './sites.js';
import { renderCompare, renderFetch, renderList, renderSite } from './format.js';

export const USAGE = `deweb-check - compare a local build with its copy on TapeOut DeWEB (X Layer). Read-only.

Usage:
  deweb-check compare <site> <folder> [--json] [--no-bytes]
  deweb-check site <site> [--json]
  deweb-check fetch <site> <folder>
  deweb-check list [--json]

<site> is processor#circuit (for example 0#105) or a tape:// name such as tape://105.2.0.tape.

Options:
  --json         machine-readable output
  --no-bytes     compare only the SHA-256 declared on chain; do not read the stored file bytes
  --rpc <url>    RPC endpoint (repeat; at least two different operators). Default: https://rpc.xlayer.tech and https://xlayer.drpc.org
                 The environment variable DEWEB_CHECK_RPC (comma separated) does the same.
  -h, --help     show this help

Exit codes: 0 everything matches, 1 something differs, 2 usage error or a read that could not be checked (including split operators).
Nothing is ever signed or sent: only eth_call, eth_chainId, eth_blockNumber and eth_getStorageAt are used.`;

export class UsageError extends Error {}

const COMMANDS = { compare: 2, site: 1, fetch: 2, list: 0 };

/** Parse argv (without "node" and the script). Throws UsageError. */
export function parseArgs(argv) {
  const out = { command: null, args: [], json: false, noBytes: false, rpc: [], help: false };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--no-bytes') out.noBytes = true;
    else if (a === '-h' || a === '--help') out.help = true;
    else if (a === '--rpc') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new UsageError('--rpc needs a URL');
      out.rpc.push(value);
    } else if (a.startsWith('--rpc=')) out.rpc.push(a.slice(6));
    else if (a.startsWith('-') && a !== '-') throw new UsageError(`Unknown option: ${a}`);
    else positional.push(a);
  }
  if (out.help || positional.length === 0) { out.help = true; return out; }
  const [command, ...args] = positional;
  if (!(command in COMMANDS)) throw new UsageError(`Unknown command: ${command}`);
  if (args.length !== COMMANDS[command]) {
    throw new UsageError(`"${command}" takes ${COMMANDS[command]} argument${COMMANDS[command] === 1 ? '' : 's'}, got ${args.length}`);
  }
  if (out.noBytes && command !== 'compare') throw new UsageError('--no-bytes only applies to "compare"');
  Object.assign(out, { command, args });
  return out;
}

/**
 * @param {string[]} argv
 * @param {{ stdout?: {write(s:string):any}, stderr?: {write(s:string):any}, env?: object, makeChain?: Function, loadScan?: Function }} [deps]
 * @returns {Promise<number>} exit code
 */
export async function main(argv, deps = {}) {
  const stdout = deps.stdout || process.stdout;
  const stderr = deps.stderr || process.stderr;
  const env = deps.env || process.env;
  const makeChain = deps.makeChain || createChain;
  const loadScan = deps.loadScan || loadScanFile;
  const print = text => stdout.write(text.endsWith('\n') ? text : text + '\n');
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    if (!(e instanceof UsageError)) throw e;
    stderr.write(`${e.message}\n\n${USAGE}\n`);
    return 2;
  }
  if (opts.help) { print(USAGE); return 0; }
  try {
    if (opts.command === 'list') {
      const scan = await loadScan();
      print(opts.json ? JSON.stringify({ file: scan.file, scanned: scan.scanned, sample: scan.sample, pinnedBlock: scan.pinnedBlock, siteCount: scan.siteCount, fileCount: scan.fileCount, sites: scan.sites }, null, 2) : renderList(scan));
      return 0;
    }
    const urls = opts.rpc.length ? opts.rpc : (env.DEWEB_CHECK_RPC ? env.DEWEB_CHECK_RPC.split(',').map(s => s.trim()).filter(Boolean) : undefined);
    const chain = makeChain(urls ? { urls } : {});
    const [site, folder] = opts.args;
    if (opts.command === 'site') {
      const report = await describeSite({ chain, site });
      print(opts.json ? JSON.stringify(report, null, 2) : renderSite(report));
      return 0;
    }
    if (opts.command === 'fetch') {
      const report = await fetchSite({ chain, site, folder });
      print(renderFetch(report));
      return report.problems.length ? 1 : 0;
    }
    const report = await compareSiteWithFolder({ chain, site, folder, verifyBytes: !opts.noBytes });
    print(opts.json ? JSON.stringify(report, null, 2) : renderCompare(report));
    return report.summary.allMatch ? 0 : 1;
  } catch (e) {
    if (e instanceof ChainReadError || e?.code === 'ENOENT' || /^Not a folder/.test(e?.message || '')) {
      stderr.write(`error: ${e.message}\n`);
      return 2;
    }
    throw e;
  }
}
