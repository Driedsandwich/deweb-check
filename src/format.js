// Plain-text output for the CLI. Pure functions, no I/O.
const fmt = n => Number(n).toLocaleString('en-US');
const pad = (s, n) => String(s).padEnd(n);
const date = s => (s ? new Date(s * 1000).toISOString().slice(0, 10) : '-');

export const RESULT_LABEL = {
  match: 'match', differs: 'differs', 'missing-on-chain': 'missing on chain', 'missing-locally': 'missing locally',
  'chain-incomplete': 'chain incomplete', 'no-hash': 'no hash'
};

export function resultLabel(row) {
  return row.result === 'match' && !row.bytesChecked ? 'match (hash only)' : RESULT_LABEL[row.result] || row.result;
}

function table(headers, rows) {
  const widths = headers.map((h, i) => Math.max(h.length, ...rows.map(r => String(r[i]).length)));
  const line = cells => cells.map((c, i) => pad(c, widths[i])).join('  ').trimEnd();
  return [line(headers), line(widths.map(w => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

export function agreementLine(site) {
  const names = site.operators.map(o => `${o.operator} (${o.url})`).join(' and ');
  return `${site.agreement === 'agreed' ? 'agreed' : site.agreement}: ${names}`;
}

const readsLine = r => (r ? `Chain reads    ${r.calls} JSON-RPC calls in ${r.posts} HTTP requests (both operators counted)` : null);

export function renderSite(report) {
  const s = report;
  const lines = [
    `Site           ${s.input} = ${s.name} (${s.label})`,
    `TAP-10 status  ${s.status} - ${s.statusText}`,
    `Container      ${s.container}`,
    `Holder         ${s.holder ?? '-'}`,
    `Live (paid)    ${s.paid ? `yes (via ${s.paidVia}, paid until ${date(s.paidUntil)})` : 'no'}`,
    `Pinned block   ${fmt(s.block)}`,
    `Operators      ${agreementLine(s)}`,
    `Files          ${s.files.length}${s.truncated ? ' (list truncated at the kernel limit)' : ''}`,
    readsLine(s.reads),
    ''
  ].filter(l => l !== null);
  if (s.files.length) {
    lines.push(table(['PATH', 'SIZE', 'CHUNKS', 'TYPE', 'DECLARED SHA-256'],
      s.files.map(f => [f.path, fmt(f.size), f.chunkCount, f.contentType, /^0*$/.test(f.sha256) ? '(none)' : f.sha256])));
  }
  return lines.join('\n');
}

export function renderCompare(report) {
  const { site, summary: m } = report;
  const lines = [
    `Site           ${site.input} = ${site.name}`,
    `Pinned block   ${fmt(site.block)}`,
    `Operators      ${agreementLine(site)}`,
    `Chain bytes    ${report.bytesVerified ? 'read and hashed for every hash match' : 'not read (--no-bytes): hash matches are "match (hash only)"'}`,
    readsLine(report.reads),
    ''
  ].filter(l => l !== null);
  if (report.rows.length) {
    lines.push(table(['RESULT', 'PATH', 'LOCAL', 'CHAIN'],
      report.rows.map(r => [resultLabel(r), r.path, r.local ? fmt(r.local.size) : '-', r.chain ? fmt(r.chain.size) : '-'])));
    lines.push('');
  }
  for (const row of report.rows) if (row.note) lines.push(`note: ${row.path}: ${row.note}`);
  for (const w of report.warnings || []) lines.push(`warning: ${w}`);
  lines.push(
    `${m.total} ${m.total === 1 ? 'file' : 'files'}: ${m.match} match, ${m.differs} differ, ${m.missingOnChain} missing on chain, ${m.missingLocally} missing locally, ${m.chainIncomplete} chain incomplete, ${m.noHash} no hash.`,
    `To upload again: ${m.reuploadFiles} ${m.reuploadFiles === 1 ? 'file' : 'files'}, ${fmt(m.reuploadChunks)} ${m.reuploadChunks === 1 ? 'chunk' : 'chunks'} of 24,000 bytes (differs + missing on chain + chain incomplete).`,
    m.allMatch ? 'Everything matches.' : 'Not everything matches.'
  );
  return lines.join('\n');
}

export function renderFetch(report) {
  const lines = [
    `Site           ${report.site.input} = ${report.site.name}`,
    `Pinned block   ${fmt(report.site.block)}`,
    `Operators      ${agreementLine(report.site)}`,
    readsLine(report.reads),
    `Wrote ${report.written.length} verified files into ${report.folder}.`
  ].filter(l => l !== null);
  for (const p of report.problems) lines.push(`not written: ${p.path}: ${p.problem}`);
  return lines.join('\n');
}

export function renderList(scan) {
  const lines = [
    `Scan of ${scan.scanned} (read-only, pinned block ${fmt(scan.pinnedBlock)}${scan.sample ? '; SAMPLE file with only a few sites' : ''}).`,
    `${scan.siteCount} containers with DeWEB files, ${fmt(scan.fileCount)} files. This is a lower bound: some circuits could not be read in that scan.`,
    ''
  ];
  lines.push(table(['SITE', 'FILES', 'LIVE'], scan.sites.map(s => [s.site, fmt(s.files), s.live ? 'yes' : 'no'])));
  lines.push('', 'Live = DomainBinding.isContainerLive was true on both operators in the scan. The scan is not a live check; run `site <site>` for current state.');
  return lines.join('\n');
}
