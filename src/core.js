// The three jobs shared by the CLI and the MCP server: compare a folder, describe a site, fetch a site.
import { readdir } from 'node:fs/promises';
import { compareBuild } from './compare.js';
import { ChainReadError, chainByteReader, publicSite, readChainFile, readSite } from './chain.js';
import { walkFolder, writeIntoFolder } from './localfs.js';

/** Compare a local folder with the chain copy of `site`. */
export async function compareSiteWithFolder({ chain, site, folder, verifyBytes = true }) {
  const local = await walkFolder(folder);            // local problems first, before any network read
  const info = await readSite(chain, site);
  const result = await compareBuild(local, info.files, { readChainBytes: verifyBytes ? chainByteReader(info) : undefined });
  return { site: publicSite(info, { withFiles: false }), folder, bytesVerified: verifyBytes, ...result, reads: { ...chain.counts } };
}

/** Describe a site: status, container, holder, liveness, pinned block, agreement, files. */
export async function describeSite({ chain, site }) {
  const info = await readSite(chain, site);
  return { ...publicSite(info), reads: { ...chain.counts } };
}

/** Download the chain copy into an empty (or new) folder; every file's SHA-256 is checked before it is written. */
export async function fetchSite({ chain, site, folder }) {
  const existing = await readdir(folder).catch(e => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
  if (existing.length) throw new ChainReadError(`${folder} is not empty; fetch only writes into a new or empty folder.`, { kind: 'config' });
  const info = await readSite(chain, site);
  const written = [];
  const problems = [];
  for (const file of info.files) {
    const got = await readChainFile(info, file.path);
    if (!got) problems.push({ path: file.path, problem: 'not-found' });
    else if (got.status === 'too-large') problems.push({ path: file.path, problem: 'too-large' });
    else if (got.status !== 'ok') problems.push({ path: file.path, problem: got.status === 'no-hash' ? 'no-hash (nothing to verify against, not written)' : 'incomplete (stored bytes do not match the declared SHA-256 or size, not written)' });
    else if (await writeIntoFolder(folder, file.path, got.bytes)) written.push({ path: file.path, size: got.size, sha256: String(got.sha256).replace(/^0x/, '') });
    else problems.push({ path: file.path, problem: 'unsafe path (would leave the folder), not written' });
  }
  return { site: publicSite(info, { withFiles: false }), folder, written, problems, reads: { ...chain.counts } };
}
