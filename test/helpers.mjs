// Test helpers: a fake chain that needs no network. It has the same shape createChain() returns
// (kernel.resolve, kernel.openSite, identity.batch, operators, counts), backed by an in-memory site.
import { createHash } from 'node:crypto';

export const sha = data => createHash('sha256').update(data).digest('hex');

/**
 * @param {Record<string, string|Buffer>} declared   path -> content the chain DECLARES (its hash and size)
 * @param {Record<string, string|Buffer>} [stored]   path -> bytes actually stored (default: same as declared; use to fake unfinished uploads)
 */
export function fakeChain(declared, stored = declared) {
  const paths = Object.keys(declared).sort();
  const info = Object.fromEntries(paths.map(p => {
    const bytes = Buffer.from(declared[p]);
    return [p, [BigInt(bytes.length), 'text/plain', '0x' + sha(bytes), 1n, BigInt(Math.max(1, Math.ceil(bytes.length / 24000)))]];
  }));
  const res = { status: 'ok', name: '105.2.0.tape', label: '#105@2.0', cpu: 0n, tokenId: 105n, circuits: '0xproc', container: '0xcontainer', holder: '0xholder', paid: true, paidVia: 'container', paidUntil: 1800000000n, block: '0x4d2' };
  const counts = { posts: 0, calls: 0 };
  return {
    counts,
    operators: [{ url: 'https://rpc.xlayer.tech', operator: 'OKX' }, { url: 'https://xlayer.drpc.org', operator: 'dRPC' }],
    kernel: {
      resolve: async () => res,
      openSite: async () => {
        const files = new Map();
        return {
          res, files,
          manifest: { registry: '0xregistry', paths, pathSet: new Set(paths), fallback: '', truncated: false, block: res.block },
          get: async path => {
            if (!(path in stored)) return null;
            const bytes = new Uint8Array(Buffer.from(stored[path]));
            const ok = bytes.length === Buffer.byteLength(declared[path]) && sha(bytes) === sha(declared[path]);
            return { path, bytes, size: bytes.length, sha256: '0x' + sha(bytes), status: ok ? 'ok' : 'incomplete' };
          }
        };
      }
    },
    identity: { batch: async items => items.map(it => info[it.values[1]]) }
  };
}

/** A writable that collects everything written to it. */
export function sink() {
  const chunks = [];
  return { write: s => { chunks.push(String(s)); return true; }, get text() { return chunks.join(''); } };
}
