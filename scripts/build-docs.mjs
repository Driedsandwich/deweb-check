// Copy what the static page (docs/) needs: the vendored kernel, the shared source files and the scan data.
// GitHub Pages serves only docs/, so the page cannot import ../vendor. Run: npm run build:docs
import { cp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const docs = path.join(root, 'docs');
const exists = p => access(p).then(() => true, () => false);

await rm(path.join(docs, 'vendor'), { recursive: true, force: true });
await rm(path.join(docs, 'js'), { recursive: true, force: true });
await mkdir(path.join(docs, 'js'), { recursive: true });
await mkdir(path.join(docs, 'data'), { recursive: true });
await cp(path.join(root, 'vendor', 'tapekit-kernel', 'src'), path.join(docs, 'vendor', 'tapekit-kernel', 'src'), { recursive: true });
await cp(path.join(root, 'vendor', 'tapekit-kernel', 'LICENSE'), path.join(docs, 'vendor', 'tapekit-kernel', 'LICENSE'));
// Browser-safe sources only (no fs): the relative import '../vendor/tapekit-kernel/src/index.js' works from docs/js/ too.
for (const file of ['compare.js', 'chain.js', 'sites.js']) await cp(path.join(root, 'src', file), path.join(docs, 'js', file));

// Scan data: the full scan when it exists, otherwise the sample (same rule as the CLI).
const full = path.join(root, 'data', 'sites_20261130.json');
const source = (await exists(full)) ? full : path.join(root, 'data', 'sites_sample.json');
const scan = JSON.parse(await readFile(source, 'utf8'));
// The page only needs counts and sizes, so drop paths and hashes from the copy.
const slim = { ...scan, sample: source !== full, sites: scan.sites.map(s => ({ ...s, files: s.files.map(f => ({ size: f.size, nodes_agree: f.nodes_agree })) })) };
await writeFile(path.join(docs, 'data', 'sites.json'), JSON.stringify(slim));
console.log(`docs built: ${path.relative(root, source)} -> docs/data/sites.json (${scan.sites.length} sites)`);
