// Node-only helpers: walk and hash a local folder, write a verified chain copy into a folder.
import { createReadStream } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { normalizeLocalPath } from './compare.js';

export const SKIP_DIRS = ['.git', 'node_modules'];

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(file).on('data', d => hash.update(d)).on('error', reject).on('end', () => resolve(hash.digest('hex')));
  });
}

/** Walk `root` (skipping .git and node_modules) and hash every regular file. Symlinks and special files are not followed. */
export async function walkFolder(root, { skip = SKIP_DIRS } = {}) {
  const base = path.resolve(root);
  const info = await stat(base).catch(() => null);
  if (!info || !info.isDirectory()) throw new Error(`Not a folder: ${root}`);
  const out = [];
  async function visit(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { if (!skip.includes(entry.name)) await visit(full); }
      else if (entry.isFile()) {
        const st = await stat(full);
        out.push({ path: normalizeLocalPath(path.relative(base, full)), size: st.size, sha256: await hashFile(full) });
      }
    }
  }
  await visit(base);
  out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return out;
}

/** Join a chain path onto a folder; null when the path would leave the folder (chain paths come from the network, so never trust them). */
export function safeJoin(folder, chainPath) {
  const rel = String(chainPath).replace(/\\/g, '/');
  if (/^[a-zA-Z]:/.test(rel) || rel.split('/').some(seg => seg === '..')) return null;
  const clean = normalizeLocalPath(rel);
  if (!clean) return null;
  const base = path.resolve(folder);
  const target = path.resolve(base, clean);
  return target.startsWith(base + path.sep) ? target : null;
}

/** Write one verified file below `folder`. Returns the written path, or null when the chain path is unsafe. */
export async function writeIntoFolder(folder, chainPath, bytes) {
  const target = safeJoin(folder, chainPath);
  if (!target) return null;
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, bytes);
  return target;
}
