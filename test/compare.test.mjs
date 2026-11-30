// Acceptance tests for the local-build comparison (offline, node:test).
// Written before the implementation. The implementation must not edit this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { CHUNK_SIZE, chunksFor, compareBuild, normalizeLocalPath } from '../src/compare.js';

const sha = text => createHash('sha256').update(text).digest('hex');
const ZERO = '0'.repeat(64);
const local = (path, text) => ({ path, size: Buffer.byteLength(text), sha256: sha(text) });
const chain = (path, text, extra = {}) => ({
  path, size: Buffer.byteLength(text), sha256: sha(text), chunkCount: chunksFor(Buffer.byteLength(text)), ...extra
});

test('chunk size and chunk counts follow the 24,000-byte DeWEB chunks', () => {
  assert.equal(CHUNK_SIZE, 24000);
  assert.equal(chunksFor(1), 1);
  assert.equal(chunksFor(24000), 1);
  assert.equal(chunksFor(24001), 2);
  assert.equal(chunksFor(8400000), 350);
});

test('normalizeLocalPath matches chain paths', () => {
  assert.equal(normalizeLocalPath('./assets//app.js'), 'assets/app.js');
  assert.equal(normalizeLocalPath('assets\\img\\logo.png'), 'assets/img/logo.png');
  assert.equal(normalizeLocalPath('/index.html'), 'index.html');
  assert.equal(normalizeLocalPath('index.html'), 'index.html');
  assert.equal(normalizeLocalPath('café.txt'), 'café.txt', 'Unicode NFC');
});

test('compareBuild classifies every file and counts what must be uploaded again', async () => {
  const localFiles = [
    local('index.html', '<h1>v2</h1>'),
    local('style.css', 'body{color:red}'),
    local('new.js', 'console.log(1)'),
    local('./assets//logo.svg', '<svg/>')
  ];
  const chainFiles = [
    chain('index.html', '<h1>v1</h1>'),
    chain('style.css', 'body{color:red}'),
    chain('old.js', 'old'),
    chain('assets/logo.svg', '<svg/>')
  ];
  const result = await compareBuild(localFiles, chainFiles);
  const byPath = Object.fromEntries(result.rows.map(row => [row.path, row.result]));
  assert.deepEqual(byPath, {
    'assets/logo.svg': 'match',
    'index.html': 'differs',
    'new.js': 'missing-on-chain',
    'old.js': 'missing-locally',
    'style.css': 'match'
  });
  assert.deepEqual(result.rows.map(row => row.path), ['assets/logo.svg', 'index.html', 'new.js', 'old.js', 'style.css'], 'rows sorted by path');
  assert.equal(result.summary.match, 2);
  assert.equal(result.summary.differs, 1);
  assert.equal(result.summary.missingOnChain, 1);
  assert.equal(result.summary.missingLocally, 1);
  assert.equal(result.summary.reuploadFiles, 2, 'differs + missing-on-chain');
  assert.equal(result.summary.reuploadChunks, 2);
});

test('compareBuild verifies chain bytes when a reader is given (unfinished uploads)', async () => {
  const big = 'x'.repeat(30000);
  const localFiles = [local('big.js', big), local('ok.txt', 'ok')];
  const chainFiles = [chain('big.js', big), chain('ok.txt', 'ok')];
  const stored = { 'big.js': Buffer.from(big.slice(0, 24000)), 'ok.txt': Buffer.from('ok') };
  const result = await compareBuild(localFiles, chainFiles, { readChainBytes: async path => stored[path] ?? null });
  const byPath = Object.fromEntries(result.rows.map(row => [row.path, row.result]));
  assert.equal(byPath['big.js'], 'chain-incomplete', 'declared hash matches but stored bytes are short');
  assert.equal(byPath['ok.txt'], 'match');
  assert.equal(result.summary.chainIncomplete, 1);
  assert.equal(result.summary.reuploadFiles, 1);
  assert.equal(result.summary.reuploadChunks, 2, 'a 30,000-byte file is 2 chunks');
});

test('compareBuild reports a chain file that declares no hash', async () => {
  const result = await compareBuild([local('a.txt', 'a')], [chain('a.txt', 'a', { sha256: ZERO })]);
  assert.equal(result.rows[0].result, 'no-hash');
  assert.equal(result.summary.noHash, 1);
  assert.equal(result.summary.match, 0);
});
