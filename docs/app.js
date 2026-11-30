// Page logic. The browser hashes the chosen files with WebCrypto and never uploads them;
// it reads the chain directly from the two RPC endpoints through the vendored TapeKit kernel.
// All chain-derived text (paths, status) is inserted with textContent, never as HTML.
import { sha256Hex } from './vendor/tapekit-kernel/src/index.js';
import { createChain, readSite, chainByteReader, ChainReadError } from './js/chain.js';
import { compareBuild, normalizeLocalPath } from './js/compare.js';
import { summarizeScan } from './js/sites.js';

const $ = id => document.getElementById(id);
const fmt = n => Number(n).toLocaleString('en-US');
const SKIP = new Set(['.git', 'node_modules']);

const LABELS = {
  match: ['✓', 'Matches'], differs: ['!', 'Differs'], 'missing-locally': ['↓', 'Missing locally'],
  'missing-on-chain': ['↑', 'Missing on chain'], 'chain-incomplete': ['…', 'Chain incomplete'], 'no-hash': ['?', 'No hash'], pending: ['\u2013', 'Not compared yet']
};
const GLOSS = {
  'chain-incomplete': 'Chain-incomplete: the declared hash is yours, but the stored bytes are missing or wrong.',
  'no-hash': 'No-hash: the chain declares no SHA-256, so it cannot be checked.'
};
const ILLUSTRATION = [
  { result: 'match', local: 'index.html', chain: 'index.html' },
  { result: 'differs', local: 'assets/main.js', chain: 'assets/main.js' },
  { result: 'missing-locally', local: null, chain: 'assets/site.css' },
  { result: 'missing-on-chain', local: 'robots.txt', chain: null }
];

const state = { scan: null, local: null, folderName: '', chainSite: null, chain: null, running: 0 };

function el(tag, attrs = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (k === 'class') node.className = v; else node.setAttribute(k, v); }
  for (const kid of kids) node.append(kid);
  return node;
}
const clear = node => { while (node.firstChild) node.removeChild(node.firstChild); };
function message(kind, text) {
  const box = $('messages');
  clear(box);
  if (!text) return;
  box.append(kind === 'alert' ? el('div', { class: 'alert', role: 'alert' }, el('strong', {}, 'Not checked. '), text) : el('p', { class: 'muted' }, text));
}

// ---- views
function show(view) {
  $('view-compare').classList.toggle('hidden', view !== 'compare');
  $('view-sites').classList.toggle('hidden', view !== 'sites');
  $('tab-compare').setAttribute('aria-pressed', String(view === 'compare'));
  $('tab-sites').setAttribute('aria-pressed', String(view === 'sites'));
}
$('tab-compare').addEventListener('click', () => show('compare'));
$('tab-sites').addEventListener('click', () => show('sites'));

// ---- scan data
async function loadScan() {
  try {
    const res = await fetch('data/sites.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    state.scan = summarizeScan(raw, { sample: !!raw.sample });
  } catch (e) {
    $('scan-date').textContent = 'Scan data could not be loaded.';
    return;
  }
  const s = state.scan;
  $('scan-date').textContent = `Scan date: ${s.scanned}${s.sample ? ' (sample file)' : ''}`;
  $('stat-sites').textContent = fmt(s.siteCount);
  $('stat-files').textContent = fmt(s.fileCount);
  const select = $('site-select');
  for (const site of s.sites) select.append(el('option', { value: site.site }, `${site.site} (${fmt(site.files)} files)`));
  $('sites-intro').textContent = `${fmt(s.siteCount)} containers with DeWEB files and ${fmt(s.fileCount)} files, from a read-only scan of X Layer on ${s.scanned} (pinned block ${fmt(s.pinnedBlock)}, two operators agreed). This is a lower bound: some circuits could not be read.${s.sample ? ' This is only the sample file.' : ''}`;
  renderSites();
}
function renderSites() {
  const q = $('sites-filter').value.trim().toLowerCase();
  const body = $('sites-body');
  clear(body);
  for (const site of state.scan.sites.filter(x => !q || x.site.includes(q))) {
    const use = el('button', { type: 'button', class: 'secondary' }, 'Compare…');
    use.addEventListener('click', () => { $('site-input').value = site.site; $('site-select').value = site.site; show('compare'); $('site-input').focus(); updateCommand(); });
    const live = site.live ? 'yes' : 'no';
    body.append(el('tr', {}, el('td', { class: 'mono' }, site.site), el('td', { class: 'num' }, fmt(site.files)), el('td', { class: 'num' }, site.bytes == null ? '–' : fmt(site.bytes)), el('td', {}, live), el('td', {}, use)));
  }
}
$('sites-filter').addEventListener('input', () => state.scan && renderSites());
$('site-select').addEventListener('change', e => { if (e.target.value) { $('site-input').value = e.target.value; updateCommand(); } });
$('site-input').addEventListener('input', updateCommand);

// ---- local folder (hashed in the browser, never uploaded)
$('choose').addEventListener('click', () => $('picker').click());
$('picker').addEventListener('change', async e => {
  const files = [...e.target.files];
  if (!files.length) return;
  const myRun = ++state.running;
  const folderName = files[0].webkitRelativePath.includes('/') ? files[0].webkitRelativePath.split('/')[0] : 'folder';
  const picked = files.filter(f => !f.webkitRelativePath.split('/').slice(1, -1).some(seg => SKIP.has(seg)));
  const local = [];
  $('choose').disabled = true;
  for (let i = 0; i < picked.length; i++) {
    $('folder-info').textContent = `Hashing ${i + 1} of ${picked.length} files on this device…`;
    const f = picked[i];
    // Without a folder prefix (single files, drag and drop, some browsers) the path is just the file name.
    const rel = normalizeLocalPath(f.webkitRelativePath.includes('/') ? f.webkitRelativePath.split('/').slice(1).join('/') : f.name);
    local.push({ path: rel, size: f.size, sha256: (await sha256Hex(new Uint8Array(await f.arrayBuffer()))).slice(2) });
    if (myRun !== state.running) return;
  }
  $('choose').disabled = false;
  state.local = local;
  state.folderName = folderName;
  $('folder-info').textContent = `${folderName}: ${fmt(local.length)} files hashed on this device (.git and node_modules skipped).`;
  updateCommand();
  refresh();
});

// ---- chain copy
$('siteform').addEventListener('submit', async e => {
  e.preventDefault();
  const input = $('site-input').value.trim();
  if (!input) { message('info', 'Type a site such as 0#105, or pick one from the list.'); return; }
  $('load').disabled = true;
  message('info', 'Reading the chain from two operators…');
  try {
    const chain = createChain();
    const info = await readSite(chain, input);
    state.chain = chain;
    state.chainSite = info;
    message('info', '');
    renderStatus();
    refresh();
  } catch (err) {
    state.chainSite = null;
    $('status').classList.add('hidden');
    message('alert', err instanceof ChainReadError ? err.message : `Could not read the chain: ${err.message}. (This page can only read from https://driedsandwich.github.io, where both RPC endpoints allow it.)`);
    refresh();
  } finally {
    $('load').disabled = false;
  }
});

function renderStatus() {
  const s = state.chainSite;
  const box = $('status');
  clear(box);
  const row = (term, value, gloss) => [el('dt', {}, term), el('dd', {}, value, gloss ? el('span', { class: 'gloss' }, gloss) : '')];
  const list = el('dl', {},
    ...row('Site', `${s.input} = ${s.name}`),
    ...row('TAP-10 status', `${s.status}: ${s.statusText}`),
    ...row('Live (paid)', s.paid ? `yes, via ${s.paidVia}` : 'no'),
    ...row('Pinned block', fmt(s.block), 'The one block every read is taken at.'),
    ...row('Operators', `agreed: ${s.operators.map(o => o.operator).join(' and ')}`, 'Operator: a company running public RPC nodes. A read counts only when two operators give the same answer.'),
    ...row('Files on chain', `${fmt(s.files.length)}${s.truncated ? ' (list truncated)' : ''}`),
    ...row('Container', s.container));
  box.append(el('h2', {}, 'Chain status'), list);
  box.classList.remove('hidden');
}

// ---- comparison table
function cell(path, size) {
  return el('div', {}, path ? el('span', { class: 'mono' }, path) : '—', size == null ? '' : el('div', { class: 'size' }, `${fmt(size)} bytes`));
}
function renderRows(rows, illustrative) {
  const box = $('cmp');
  clear(box);
  box.append(el('div', { class: 'cmp-head' },
    el('div', {}, 'Local folder', el('div', { class: 'muted mono' }, state.local ? `./${state.folderName}` : './dist')),
    el('div', {}, 'Result'),
    el('div', {}, 'Chain copy', el('div', { class: 'muted mono' }, state.chainSite ? state.chainSite.input : 'processor#circuit'))));
  for (const r of rows) {
    const [mark, label] = LABELS[r.result];
    const text = r.result === 'match' && !r.bytesChecked && !illustrative ? 'Matches (hash only)' : label;
    const bad = r.result !== 'match';
    const middle = el('div', { class: (bad ? 'bad ' : '') + 'r-' + r.result }, el('span', { class: 'mark', 'aria-hidden': 'true' }, mark), el('span', { class: 'label' }, text));
    if (r.note) middle.append(el('span', { class: 'gloss' }, r.note));
    if (GLOSS[r.result] && !illustrative) middle.append(el('span', { class: 'gloss' }, GLOSS[r.result]));
    box.append(el('div', { class: 'cmp-row' },
      illustrative ? cell(r.local, null) : cell(r.local ? r.path : null, r.local?.size),
      middle,
      illustrative ? cell(r.chain, null) : cell(r.chain ? r.path : null, r.chain?.size)));
  }
}
async function refresh() {
  const summary = $('summary');
  summary.textContent = '';
  if (!state.local || !state.chainSite) {
    // Show whichever side exists, without a result column, or the illustration when neither does.
    if (!state.local && !state.chainSite) { $('illus-label').classList.remove('hidden'); renderRows(ILLUSTRATION, true); return; }
    $('illus-label').classList.add('hidden');
    const rows = (state.local ? state.local : state.chainSite.files).map(f => ({ result: 'pending', path: f.path, local: state.local ? f : null, chain: state.local ? null : f }));
    renderRows(rows, false);
    summary.textContent = state.local ? 'Folder hashed. Now name a chain site and press Load.' : 'Chain copy loaded. Now press “Choose folder”.';
    return;
  }
  $('illus-label').classList.add('hidden');
  summary.textContent = $('bytes').checked ? 'Comparing and reading stored bytes…' : 'Comparing…';
  try {
    const result = await compareBuild(state.local, state.chainSite.files, { readChainBytes: $('bytes').checked ? chainByteReader(state.chainSite) : undefined });
    renderRows(result.rows, false);
    const m = result.summary;
    summary.textContent = `${m.total} files: ${m.match} match, ${m.differs} differ, ${m.missingOnChain} missing on chain, ${m.missingLocally} missing locally, ${m.chainIncomplete} chain incomplete, ${m.noHash} no hash. To upload again: ${m.reuploadFiles} file${m.reuploadFiles === 1 ? '' : 's'}, ${fmt(m.reuploadChunks)} chunk${m.reuploadChunks === 1 ? '' : 's'} (a chunk is at most 24,000 bytes). ${m.allMatch ? 'Everything matches.' : 'Not everything matches.'}${state.chain ? ` Chain reads so far: ${state.chain.counts.calls}.` : ''}`;
  } catch (err) {
    summary.textContent = '';
    message('alert', err instanceof ChainReadError ? err.message : `Could not finish reading the chain: ${err.message}`);
  }
}
$('bytes').addEventListener('change', () => { if (state.local && state.chainSite) refresh(); });

// ---- CLI command + copy
function updateCommand() {
  const site = $('site-input').value.trim() || '<site>';
  const folder = state.folderName ? `./${state.folderName}` : './dist';
  $('cmd').textContent = `node bin/deweb-check.js compare ${site} ${folder}${$('bytes').checked ? '' : ' --no-bytes'}`;
}
$('bytes').addEventListener('change', updateCommand);
$('copy').addEventListener('click', async () => {
  const text = $('cmd').textContent;
  try { await navigator.clipboard.writeText(text); $('copy').textContent = 'Copied'; }
  catch { const r = document.createRange(); r.selectNodeContents($('cmd')); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); $('copy').textContent = 'Select + copy'; }
  setTimeout(() => { $('copy').textContent = 'Copy'; }, 1500);
});

updateCommand();
renderRows(ILLUSTRATION, true);
loadScan();
