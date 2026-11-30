import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { TOOLS, handleMessage, serveStdio } from '../src/mcp.js';
import { loadScanFile } from '../src/sites.js';
import { fakeChain } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = path.join(here, 'fixtures', 'site');
const siteContent = { 'index.html': '<!doctype html>\n<title>fixture</title>\n<script src="assets/app.js"></script>\n', 'assets/app.js': 'console.log("fixture app");\n', 'robots.txt': 'User-agent: *\n' };
const deps = { makeChain: () => fakeChain(siteContent), loadScan: () => loadScanFile(path.join(here, 'fixtures', 'data')) };

test('tool list: compare_build, site_files, list_sites, all read-only with required inputs', async () => {
  const reply = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.deepEqual(reply.result.tools.map(t => t.name), ['compare_build', 'site_files', 'list_sites']);
  assert.deepEqual(TOOLS.find(t => t.name === 'compare_build').inputSchema.required, ['site', 'folder']);
  assert.deepEqual(TOOLS.find(t => t.name === 'site_files').inputSchema.required, ['site']);
  assert.ok(TOOLS.every(t => t.annotations.readOnlyHint === true && t.annotations.destructiveHint === false));
});

test('initialize negotiates a protocol version; notifications get no reply', async () => {
  const reply = await handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
  assert.equal(reply.result.protocolVersion, '2025-03-26');
  assert.equal(reply.result.serverInfo.name, 'deweb-check');
  assert.ok(reply.result.capabilities.tools);
  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
  assert.equal((await handleMessage({ jsonrpc: '2.0', id: 9, method: 'nope' })).error.code, -32601);
});

test('tools/call compare_build, site_files and list_sites with fake chain and fixtures', async () => {
  const cmp = await handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'compare_build', arguments: { site: '0#105', folder: fixture } } }, deps);
  const report = JSON.parse(cmp.result.content[0].text);
  assert.equal(report.summary.match, 3);
  assert.equal(report.summary.allMatch, true);
  assert.equal(report.site.agreement, 'agreed');
  const files = await handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'site_files', arguments: { site: '0#105' } } }, deps);
  assert.equal(JSON.parse(files.result.content[0].text).files.length, 3);
  const list = await handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_sites', arguments: {} } }, deps);
  assert.equal(JSON.parse(list.result.content[0].text).sites.length, 2);
});

test('tool errors are reported as isError results, bad names as JSON-RPC errors', async () => {
  const bad = await handleMessage({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'compare_build', arguments: { site: '0#105', folder: path.join(fixture, 'missing') } } }, deps);
  assert.equal(bad.result.isError, true);
  assert.match(bad.result.content[0].text, /Not a folder/);
  const missing = await handleMessage({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'site_files', arguments: {} } }, deps);
  assert.equal(missing.result.isError, true);
  const unknown = await handleMessage({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'send_transaction', arguments: {} } }, deps);
  assert.equal(unknown.error.code, -32602);
});

test('serveStdio answers one JSON line per request', async () => {
  const stdin = new PassThrough(); const stdout = new PassThrough();
  const done = serveStdio({ stdin, stdout, deps });
  stdin.write('{"jsonrpc":"2.0","id":1,"method":"tools/list"}\n');
  stdin.write('not json\n');
  stdin.end('{"jsonrpc":"2.0","id":2,"method":"ping"}\n');
  await done;
  stdout.end();
  let text = ''; for await (const chunk of stdout) text += chunk;
  const lines = text.trim().split('\n').map(l => JSON.parse(l));
  assert.equal(lines.length, 3);
  assert.ok(lines.some(l => l.id === 1 && l.result.tools.length === 3));
  assert.ok(lines.some(l => l.error?.code === -32700));
  assert.ok(lines.some(l => l.id === 2 && l.result && Object.keys(l.result).length === 0));
});
