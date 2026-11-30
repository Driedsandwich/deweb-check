import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { parseArgs, main, UsageError } from '../src/cli.js';
import { loadScanFile } from '../src/sites.js';
import { createChain, parseSite, readSite, ChainReadError } from '../src/chain.js';
import { fakeChain, sink } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'fixtures', 'site');
const dataDir = path.join(here, 'fixtures', 'data');
const siteContent = { 'index.html': '<!doctype html>\n<title>fixture</title>\n<script src="assets/app.js"></script>\n', 'assets/app.js': 'console.log("fixture app");\n', 'robots.txt': 'User-agent: *\n' };

test('parseArgs: commands, positionals and flags', () => {
  assert.deepEqual(parseArgs(['compare', '0#105', './dist', '--json', '--no-bytes']),
    { command: 'compare', args: ['0#105', './dist'], json: true, noBytes: true, rpc: [], help: false });
  assert.equal(parseArgs(['site', '0#105']).command, 'site');
  assert.deepEqual(parseArgs(['fetch', '0#105', 'out']).args, ['0#105', 'out']);
  assert.equal(parseArgs(['list', '--json']).json, true);
  assert.deepEqual(parseArgs(['site', '0#105', '--rpc', 'https://a.example', '--rpc=https://b.example']).rpc, ['https://a.example', 'https://b.example']);
  assert.equal(parseArgs([]).help, true);
  assert.equal(parseArgs(['compare', '--help']).help, true);
});

test('parseArgs: usage errors', () => {
  assert.throws(() => parseArgs(['compare', '0#105']), UsageError);
  assert.throws(() => parseArgs(['site']), UsageError);
  assert.throws(() => parseArgs(['list', 'extra']), UsageError);
  assert.throws(() => parseArgs(['frobnicate']), /Unknown command/);
  assert.throws(() => parseArgs(['list', '--nope']), /Unknown option/);
  assert.throws(() => parseArgs(['site', '0#105', '--no-bytes']), /only applies to "compare"/);
  assert.throws(() => parseArgs(['site', '0#105', '--rpc']), /needs a URL/);
});

test('parseSite: processor#circuit becomes an X Layer name; other forms pass through the kernel', () => {
  const p = parseSite('0#105');
  assert.equal(p.kind, 'name'); assert.equal(p.tokenId, 105n); assert.equal(p.cpu, 0n); assert.equal(p.area, 2);
  const q = parseSite('425#9'); assert.equal(q.tokenId, 9n); assert.equal(q.cpu, 425n);
  assert.equal(parseSite('tape://105.2.0.tape').cpu, 0n);
  assert.throws(() => parseSite('hello'), ChainReadError);
});

test('createChain refuses fewer than two operators (no single-operator "agreement")', () => {
  assert.throws(() => createChain({ urls: ['https://rpc.xlayer.tech'] }), /different operators/);
  assert.throws(() => createChain({ urls: ['https://rpc.xlayer.tech', 'https://xlayerrpc.okx.com'] }), /different operators/);
  assert.doesNotThrow(() => createChain({ urls: ['https://rpc.xlayer.tech', 'https://xlayer.drpc.org'], fetchImpl: async () => { throw new Error('no network in tests'); } }));
});

test('operators that answer differently are reported as split, never as checked (fake fetch, no network)', async () => {
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body);
    const answer = r => ({ jsonrpc: '2.0', id: r.id, result: r.method === 'eth_blockNumber' ? '0x1000' : '0x' + (url.includes('drpc') ? 'bb' : 'aa').repeat(32) });
    return { ok: true, status: 200, json: async () => (Array.isArray(body) ? body.map(answer) : answer(body)) };
  };
  const chain = createChain({ fetchImpl });
  await assert.rejects(readSite(chain, '0#105'), e => e instanceof ChainReadError && e.agreement === 'split' && /NOT checked/.test(e.message));
  assert.ok(chain.counts.calls > 0, 'the counting fetch saw the calls');
});

test('list reads the scan file and labels the date', async () => {
  const out = sink();
  const code = await main(['list'], { stdout: out, stderr: sink(), loadScan: () => loadScanFile(dataDir) });
  assert.equal(code, 0);
  assert.match(out.text, /Scan of 2026-11-30/);
  assert.match(out.text, /2 containers with DeWEB files, 3 files/);
  assert.match(out.text, /7#3\s+2\s+yes/);
  assert.match(out.text, /8#1\s+1\s+no/);
  const json = sink();
  await main(['list', '--json'], { stdout: json, stderr: sink(), loadScan: () => loadScanFile(dataDir) });
  assert.equal(JSON.parse(json.text).sites.length, 2);
});

test('loadScanFile prefers the full file and falls back to the sample', async () => {
  const sample = await loadScanFile(dataDir);   // fixtures/data only has the sample
  assert.equal(sample.sample, true);
  assert.equal(sample.file, 'sites_sample.json');
  const repo = await loadScanFile();            // the repo's data/ has the full scan
  assert.equal(repo.file, 'sites_20261130.json');
  assert.equal(repo.sample, false);
});

test('compare: identical folder exits 0 and shows "match"', async () => {
  const out = sink();
  const code = await main(['compare', '0#105', fixture], { stdout: out, stderr: sink(), makeChain: () => fakeChain(siteContent) });
  assert.equal(code, 0, out.text);
  assert.match(out.text, /3 files: 3 match/);
  assert.match(out.text, /Everything matches\./);
  assert.match(out.text, /agreed: OKX .* and dRPC/);
});

test('compare: a changed, a missing and an extra file exit 1 and count the re-upload', async () => {
  const out = sink();
  const chain = fakeChain({ ...siteContent, 'index.html': 'old page', 'gone.css': 'x' });
  const code = await main(['compare', '0#105', fixture], { stdout: out, stderr: sink(), makeChain: () => chain });
  assert.equal(code, 1);
  assert.match(out.text, /differs\s+index\.html/);
  assert.match(out.text, /missing locally\s+gone\.css/);
  assert.match(out.text, /1 differ, 0 missing on chain, 1 missing locally/);
  assert.match(out.text, /To upload again: 1 file, 1 chunk of 24,000 bytes/);
  assert.match(out.text, /Not everything matches\./);
});

test('compare --json is machine readable; --no-bytes reports "match (hash only)"', async () => {
  const json = sink();
  const code = await main(['compare', '0#105', fixture, '--json', '--no-bytes'], { stdout: json, stderr: sink(), makeChain: () => fakeChain(siteContent) });
  assert.equal(code, 0);
  const report = JSON.parse(json.text);
  assert.equal(report.bytesVerified, false);
  assert.equal(report.summary.hashOnly, 3);
  assert.equal(report.site.agreement, 'agreed');
  assert.equal(report.site.block, 1234);
  const text = sink();
  await main(['compare', '0#105', fixture, '--no-bytes'], { stdout: text, stderr: sink(), makeChain: () => fakeChain(siteContent) });
  assert.match(text.text, /match \(hash only\)\s+index\.html/);
});

test('compare: stored bytes that are short are "chain incomplete" and counted for re-upload', async () => {
  const out = sink();
  const chain = fakeChain(siteContent, { ...siteContent, 'assets/app.js': 'console' });
  const code = await main(['compare', '0#105', fixture], { stdout: out, stderr: sink(), makeChain: () => chain });
  assert.equal(code, 1);
  assert.match(out.text, /chain incomplete\s+assets\/app\.js/);
  assert.match(out.text, /note: assets\/app\.js: stored 7 bytes, expected 28/);
  assert.match(out.text, /To upload again: 1 file, 1 chunk/);
});

test('site prints status, pinned block, agreement and the declared hashes', async () => {
  const out = sink();
  const code = await main(['site', '0#105'], { stdout: out, stderr: sink(), makeChain: () => fakeChain(siteContent) });
  assert.equal(code, 0);
  assert.match(out.text, /Pinned block\s+1,234/);
  assert.match(out.text, /Live \(paid\)\s+yes/);
  assert.match(out.text, /assets\/app\.js\s+28\s+1\s+text\/plain\s+[0-9a-f]{64}/);
});

test('fetch writes verified files into a new folder and refuses unverified ones', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'deweb-check-fetch-'));
  try {
    const target = path.join(dir, 'copy');
    const out = sink();
    const chain = fakeChain(siteContent, { ...siteContent, 'robots.txt': 'short' });
    const code = await main(['fetch', '0#105', target], { stdout: out, stderr: sink(), makeChain: () => chain });
    assert.equal(code, 1, 'one file could not be verified');
    assert.match(out.text, /Wrote 2 verified files/);
    assert.match(out.text, /not written: robots\.txt: incomplete/);
    assert.equal(await readFile(path.join(target, 'assets', 'app.js'), 'utf8'), siteContent['assets/app.js']);
    const again = sink(); const err = sink();
    assert.equal(await main(['fetch', '0#105', target], { stdout: again, stderr: err, makeChain: () => fakeChain(siteContent) }), 2);
    assert.match(err.text, /not empty/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('errors exit 2: usage, missing folder, unreadable chain', async () => {
  const err = sink();
  assert.equal(await main(['compare', '0#105'], { stdout: sink(), stderr: err }), 2);
  assert.match(err.text, /takes 2 arguments/);
  const err2 = sink();
  assert.equal(await main(['compare', '0#105', path.join(fixture, 'missing')], { stdout: sink(), stderr: err2, makeChain: () => fakeChain(siteContent) }), 2);
  assert.match(err2.text, /Not a folder/);
  const err3 = sink();
  const failing = { kernel: { resolve: async () => { throw new ChainReadError('split', { agreement: 'split' }); } }, counts: {}, operators: [] };
  assert.equal(await main(['site', '0#105'], { stdout: sink(), stderr: err3, makeChain: () => failing }), 2);
  assert.match(err3.text, /^error: split/);
});

test('--help prints usage and exits 0', async () => {
  const out = sink();
  assert.equal(await main(['--help'], { stdout: out, stderr: sink() }), 0);
  assert.match(out.text, /Usage:/);
});
