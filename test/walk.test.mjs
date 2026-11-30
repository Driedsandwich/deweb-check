import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { walkFolder, safeJoin, writeIntoFolder } from '../src/localfs.js';
import { sha } from './helpers.mjs';

const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'site');

test('walkFolder lists fixture files with forward-slash paths, sizes and SHA-256, sorted', async () => {
  const files = await walkFolder(fixture);
  assert.deepEqual(files.map(f => f.path), ['assets/app.js', 'index.html', 'robots.txt']);
  const app = files.find(f => f.path === 'assets/app.js');
  assert.equal(app.size, Buffer.byteLength('console.log("fixture app");\n'));
  assert.equal(app.sha256, sha('console.log("fixture app");\n'));
});

test('walkFolder skips .git and node_modules (created at test time) and ignores symlinks', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'deweb-check-walk-'));
  try {
    await mkdir(path.join(dir, '.git'));
    await mkdir(path.join(dir, 'node_modules', 'x'), { recursive: true });
    await mkdir(path.join(dir, 'src'));
    await writeFile(path.join(dir, '.git', 'config'), 'x');
    await writeFile(path.join(dir, 'node_modules', 'x', 'i.js'), 'x');
    await writeFile(path.join(dir, 'src', 'a.txt'), 'a');
    await writeFile(path.join(dir, 'b.txt'), 'b');
    const { symlink } = await import('node:fs/promises');
    await symlink(path.join(dir, 'b.txt'), path.join(dir, 'link.txt'));
    assert.deepEqual((await walkFolder(dir)).map(f => f.path), ['b.txt', 'src/a.txt']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('walkFolder rejects a path that is not a folder', async () => {
  await assert.rejects(walkFolder(path.join(fixture, 'nope')), /Not a folder/);
  await assert.rejects(walkFolder(path.join(fixture, 'index.html')), /Not a folder/);
});

test('safeJoin keeps chain paths inside the folder', async () => {
  const base = path.join(tmpdir(), 'deweb-check-safe');
  assert.equal(safeJoin(base, 'a/b.js'), path.join(base, 'a', 'b.js'));
  assert.equal(safeJoin(base, '/a.js'), path.join(base, 'a.js'));
  assert.equal(safeJoin(base, '../evil.js'), null);
  assert.equal(safeJoin(base, 'a/../../evil.js'), null);
  assert.equal(safeJoin(base, 'C:\\evil.js'), null);
  assert.equal(safeJoin(base, ''), null);
  assert.equal(await writeIntoFolder(base, '../evil.js', new Uint8Array([1])), null);
});
