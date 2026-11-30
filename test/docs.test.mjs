// Offline checks on the static page: the copies in docs/ match their sources, and colors live only in theme.css.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFile(path.join(root, ...p), 'utf8');

test('docs/js and docs/vendor are in sync with src/ and vendor/ (run npm run build:docs after changing them)', async () => {
  for (const f of ['compare.js', 'chain.js', 'sites.js']) assert.equal(await read('docs', 'js', f), await read('src', f), `docs/js/${f}`);
  const names = await readdir(path.join(root, 'vendor', 'tapekit-kernel', 'src'));
  assert.ok(names.length > 10);
  for (const f of names) assert.equal(await read('docs', 'vendor', 'tapekit-kernel', 'src', f), await read('vendor', 'tapekit-kernel', 'src', f), f);
});

test('docs/data/sites.json carries the scan the CLI reads', async () => {
  const slim = JSON.parse(await read('docs', 'data', 'sites.json'));
  const full = JSON.parse(await read('data', 'sites_20261130.json').catch(() => read('data', 'sites_sample.json')));
  assert.equal(slim.sites.length, full.sites.length);
  assert.equal(slim.scanned, full.scanned);
});

test('no color literals outside docs/theme.css', async () => {
  const colorLiteral = /(?<!\w)#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|\b(?:white|black|red|green|blue|gray|grey)\b\s*[;,)]/;
  for (const f of ['style.css', 'app.js']) {
    const text = (await read('docs', f)).replace(/\/\*[\s\S]*?\*\//g, '');
    assert.doesNotMatch(text, colorLiteral, f);
  }
  const html = (await read('docs', 'index.html')).replace(/&#\d+;/g, '');
  assert.doesNotMatch(html, colorLiteral, 'index.html');
  assert.match(await read('docs', 'theme.css'), /--accent:/);
});

test('page states the read-only promise and the first action', async () => {
  const html = await read('docs', 'index.html');
  assert.match(html, /Read-only\. No wallet, no money, no transaction\. Files you pick stay on this device\./);
  assert.match(html, /Choose folder/);
  assert.match(html, /Compare a local build/);
});
