// The read-only scan of DeWEB sites on X Layer (data/sites_20261130.json, or data/sites_sample.json as a fallback).
// Browser-safe: Node modules are imported only inside loadScanFile().

export const SCAN_FILE = 'sites_20261130.json';
export const SAMPLE_FILE = 'sites_sample.json';

/** Short summary of one scan entry. */
export function summarizeSite(site) {
  const live = site.container_live || {};
  const liveValues = Object.values(live);
  return {
    site: `${site.processor_index}#${site.circuit_id}`,
    processor: site.processor_index,
    circuit: site.circuit_id,
    container: site.container,
    files: Array.isArray(site.files) ? site.files.length : site.paths_count,
    bytes: Array.isArray(site.files) ? site.files.reduce((sum, f) => sum + f.size, 0) : null,
    live: liveValues.length > 0 && liveValues.every(v => v === true),
    liveByOperator: live,
    nodesAgree: Array.isArray(site.files) ? site.files.every(f => f.nodes_agree !== false) : null
  };
}

/** Header numbers for a parsed scan file. */
export function summarizeScan(scan, { sample = false } = {}) {
  const sites = (scan.sites || []).map(summarizeSite);
  return {
    scanned: scan.scanned,
    pinnedBlock: scan.pinned_block,
    nodes: scan.nodes,
    note: scan.note,
    sample,
    sites,
    siteCount: sites.length,
    fileCount: sites.reduce((sum, s) => sum + (s.files || 0), 0),
    liveCount: sites.filter(s => s.live).length
  };
}

/** Node only: read the full scan when it exists, otherwise the sample. `dataDir` defaults to <repo>/data. */
export async function loadScanFile(dataDir) {
  const fs = await import('node:fs/promises');
  const path = await import('node:path');
  const url = await import('node:url');
  const dir = dataDir || path.join(path.dirname(url.fileURLToPath(import.meta.url)), '..', 'data');
  for (const [name, sample] of [[SCAN_FILE, false], [SAMPLE_FILE, true]]) {
    let text;
    try { text = await fs.readFile(path.join(dir, name), 'utf8'); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    const scan = JSON.parse(text);
    return { file: name, raw: scan, ...summarizeScan(scan, { sample }) };
  }
  throw new Error(`No scan file found in ${dir} (expected ${SCAN_FILE} or ${SAMPLE_FILE}).`);
}
