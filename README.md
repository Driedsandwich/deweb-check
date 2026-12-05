# deweb-check

Compare your local build folder with the copy of your site stored on chain, file by file, before and after publishing to **TapeOut DeWEB** (website files stored on the X Layer blockchain). It tells you which files match, which differ, which are missing on either side, and how many chunks you would have to upload again (DeWEB stores each file in chunks of 24,000 bytes, so a changed file is uploaded again chunk by chunk). It works on a site that is already on chain; for a site that has never been published there is nothing to compare yet.

Read-only. It never signs or sends a transaction and never asks for a wallet or a key. Node.js 20+, plain ES modules, no npm dependencies.

- Web page: https://driedsandwich.github.io/deweb-check/
- Demo video (2 min 35 s): https://youtu.be/6T7-ajbGkXg

## Who it is for

The publisher of a DeWEB site, who wants to know before a release "is what I am about to upload what is already there?" and after a release "did every file really arrive?". It works with any public site (the demo below uses a live published site), and it is built around your own build folder rather than watching the whole ecosystem (see [How it differs](#how-it-differs)).

How we reach them (plan): the open-source CLI, GitHub Action and browser page are the entry points; teams that need history or alerts are offered hosted automation.

## How it uses TapeOut on X Layer

- **TAP-10 access layer** (TAP-10 is TapeOut's standard for reading DeWEB sites): on TapeOut, a DeWEB site belongs to a taped-out circuit, and a circuit is identified by the processor contract it lives in and its id there. So a site is named `processor#circuit` (for example `0#105`: processor 0, circuit 105), which is the same site as the on-chain name `105.2.0.tape`. The status of a site comes from the TapeKit kernel's TAP-10 resolution: `ok` (published and paid), `unpaid` (files on chain but the name is not paid for, so official clients do not display it), `not-opened` (the circuit has no file container yet), `store-changed` (the file store contract is not the version the kernel trusts, so it refuses to read), and a few name errors. `unpaid` sites can still be compared (their files exist on chain); every other non-`ok` status stops the run with the reason.
- **SiteRegistry** (`0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6` on X Layer, from the kernel config): `pathCount` and `pathsRange` give the file list; `fileInfo` gives size, content type, declared SHA-256, update time and chunk count per file; `read` and `readRange` return the stored bytes.
- **DomainBinding** (`0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9`): `isLive` and `isContainerLive` tell whether the site is paid for ("live").
- **TapeKit kernel** (vendored unchanged in `vendor/tapekit-kernel/`, MIT, TapeOutProtocol/TapeKit at `ebf861bced`): name parsing, the `XLAYER_MAINNET` network configuration, multi-operator reads at one pinned block, site resolution, the manifest and per-file reads with SHA-256 verification. deweb-check adds the comparison (`src/compare.js`), a small helper that reads every file's `fileInfo` in one batch (`src/chain.js`), the CLI, the Action, the MCP server and the web page.

Only `eth_call`, `eth_blockNumber` and `eth_getStorageAt` are sent (all read-only).

### How a read is checked

Every read is sent to two independent operators (default: OKX at `https://rpc.xlayer.tech` and dRPC at `https://xlayer.drpc.org`) at one **pinned block**. A read counts as checked only when both give the same answer. If they answer differently the run stops and reports a **split**; it is never shown as checked. If fewer than two operators answer it is reported as **unavailable**. A run with fewer than two different operators configured is refused.

## Quick start: command line

```sh
git clone https://github.com/Driedsandwich/deweb-check && cd deweb-check
node bin/deweb-check.js list                         # sites from the 2026-11-30 scan
node bin/deweb-check.js site 0#105                   # status, container, holder, live, pinned block, files
node bin/deweb-check.js fetch 0#105 ./copy           # download the chain copy, every file verified by SHA-256
node bin/deweb-check.js compare 0#105 ./dist         # compare your build with the chain copy
node bin/deweb-check.js compare 0#105 ./dist --json  # machine-readable
node bin/deweb-check.js compare 0#105 ./dist --no-bytes   # declared hash only, faster
```

`<site>` is `processor#circuit` or any name the kernel accepts (`tape://105.2.0.tape`, `105.2.0`, a container address). Options: `--rpc <url>` (repeat, at least two operators; or `DEWEB_CHECK_RPC=url1,url2`).

Results per file:

| Result | Meaning |
| --- | --- |
| `match` | Same SHA-256 as declared on chain, and (unless `--no-bytes`) the stored bytes have the right length and hash to it. With `--no-bytes` it is printed as `match (hash only)`. |
| `differs` | The chain declares a different SHA-256. |
| `missing-on-chain` | You have the file, the chain does not. |
| `missing-locally` | The chain has the file, your folder does not. |
| `chain-incomplete` | The chain declares your file's hash, but the stored bytes do not hash to it or have the wrong length (typically an unfinished upload). |
| `no-hash` | The chain lists the file but declares no hash, so it cannot be checked. |

The summary counts the files and 24,000-byte chunks to upload again (`differs` + `missing-on-chain` + `chain-incomplete`; `no-hash` cannot be judged and is not counted). Exit code of `compare`: `0` every file matches, `1` anything else (differs, missing on either side, chain incomplete, or no hash to compare), `2` usage error or a read that could not be checked (including split operators). `fetch` exits `0` when every file was written and verified, `1` when a file was refused (for example an unfinished upload), `2` on the same errors.

### Demo (real chain)

The demo uses a real published site on X Layer. `fetch 0#105` downloaded its 4 files from chain (each file checked against its declared SHA-256). I copied the folder, appended one line to `style.css` and ran `compare` (run again on 2026-12-06):

```
$ echo '/* local change */' >> ./local_changed/style.css
$ node bin/deweb-check.js compare 0#105 ./local_changed
Site           0#105 = 105.2.0.tape
Pinned block   77,725,350
Operators      agreed: OKX (https://rpc.xlayer.tech) and dRPC (https://xlayer.drpc.org)
Chain bytes    read and hashed for every hash match
Chain reads    54 JSON-RPC calls in 28 HTTP requests (both operators counted)

RESULT   PATH                        LOCAL    CHAIN
-------  --------------------------  -------  -------
match    .well-known/taperelay.json  222      222
match    app.js                      169,441  169,441
match    index.html                  1,222    1,222
differs  style.css                   6,371    6,352

4 files: 3 match, 1 differ, 0 missing on chain, 0 missing locally, 0 chain incomplete, 0 no hash.
To upload again: 1 file, 1 chunk of 24,000 bytes (differs + missing on chain + chain incomplete).
Not everything matches.
```

The exit code is 1. The unchanged copy reports 4 match and exits 0.

An unfinished upload on the real chain: site `231#1` declares 121 files. `fetch 231#1` wrote 120 verified files and refused one, exit code 1:

```
not written: programs/program-eb68f0502c83434d/vendor/three/build/three.core.js: incomplete (stored bytes do not match the declared SHA-256 or size, not written)
```

## Quick start: GitHub Action

```yaml
- uses: Driedsandwich/deweb-check@main
  with:
    site: '0#105'     # processor#circuit of your site
    folder: dist      # your build output
```

The job fails unless every file matches (the same rule as exit code 0). Inputs: `site`, `folder`, `no-bytes` (`'true'` to skip reading stored bytes), `rpc` (comma separated URLs). Add the step after your build step in a workflow file such as `.github/workflows/deweb-check.yml`; a complete workflow (checkout, Node.js, build, then this step) is in [`examples/deweb-check.yml`](examples/deweb-check.yml). The action needs no secrets.

## Quick start: MCP server

MCP (Model Context Protocol) is the standard way AI assistants and agents such as Claude Desktop call outside tools. `bin/deweb-check-mcp.js` is an MCP server over stdio (newline-delimited JSON-RPC, no dependencies). Example client configuration:

```json
{ "mcpServers": { "deweb-check": { "command": "node", "args": ["/path/to/deweb-check/bin/deweb-check-mcp.js"] } } }
```

Tools (all read-only): `compare_build(site, folder, verify_bytes?)`, `site_files(site)`, `list_sites()`.

## Quick start: web page

`docs/` is a static page for GitHub Pages (serve the `docs` folder). Press **Choose folder**, pick your build output, name the chain site, press **Load**. The browser hashes your files with WebCrypto and never uploads them; it reads the chain straight from the two RPC endpoints (public JSON-RPC servers that answer chain reads) through the vendored kernel (both allow CORS from `https://driedsandwich.github.io`; on 2026-11-30 the published page loaded `0#105` from both operators and compared a picked folder; from other origins the browser may block the reads). A second view lists the sites from the scan.

`docs/js/`, `docs/vendor/` and `docs/data/sites.json` are copies made by `npm run build:docs` (GitHub Pages serves only `docs/`); a test fails if they drift from `src/`, `vendor/` and `data/`.

## Scope and limits

- Read-only. deweb-check cannot upload, fix or publish anything; it only tells you what to upload again.
- It is a checker, not a viewer: it never displays or serves a site. `compare` and `fetch` also read `unpaid` sites (`deweb-check site` shows the status), because TAP-10 §6.3 states that on-chain data is public and that the fee is enforced by viewers ("shells"), which must display only `ok` sites. This lets a holder check an upload before paying.
- It trusts two public RPC operators agreeing at one block. A read is adopted only when both give the same answer at the pinned block; a disagreement is reported, never treated as checked. This is not a light client or a proof.
- The scan (`data/sites_20261130.json`, shown by `list` and in the page) is a dated snapshot of 2026-11-30: 94 containers with DeWEB files and 2,771 files, `fileInfo` from two operators that agreed at block 77,243,105, "live" from `DomainBinding.isContainerLive`. The counts are a **lower bound**: 85 circuits could not be read in that scan, so containers behind them may be missing from the list. If `data/sites_20261130.json` is missing the tools fall back to `data/sites_sample.json`, a 4-site sample.
- `no-hash` files and files over the kernel's per-file limit (350 chunks, 8,400,000 bytes) cannot be verified; a site with more than the kernel's manifest limit (5,000 paths) is truncated and flagged.
- Byte verification reads every file whose hash matches, so a large site costs many RPC calls (the output prints the count). `--no-bytes` skips that.
- Publishing a site needs a wallet and gas, so the demo compares a real published site, fetched from chain, with a local copy where one file was changed.
- The page's live chain reading was exercised on the published page in Chrome on 2026-11-30 (site `0#105`); it uses the same code path (`src/chain.js`) as the CLI.

## How it differs

- **TapeOut Audit** is an ecosystem integrity monitor: it re-hashes DeWEB files from two operators and signs reports.
- **TapeUp** is a universal ledger on DeWEB with page-version verification.
- **deweb-check** is for a site's own publisher: it compares their local build output with the chain copy and lists what to upload again, before and after a release.

## Business model (plan)

The CLI, the Action and the browser page stay free and open source. The revenue plan is hosted release checking with history and team alerts, plus a multi-site plan for studios that publish many DeWEB sites. These plans are not yet validated with users.

## Why people would pay and keep using it

The check is needed again at every release, and again whenever a team wants to confirm that nothing drifted or that an upload finished. Teams that publish often are expected to pay for automation, retained history and alerts instead of repeating a manual check each time (a hypothesis to test with early users).

## What we built during the event

Built during X Layer TapeOut Accelerate by one person with AI coding assistance: the Node.js CLI (no npm dependencies), the GitHub Action, the browser page and the MCP server, plus the read-only scan of X Layer. The real-chain demo detects a one-file change on a published site (0#105). The scan found 94 containers holding DeWEB files (a lower bound), and both operators agreed on all 2,771 file records at the pinned block. The self-test workflow runs the Action against that real site on GitHub. All 33 offline tests pass.

## What is next

Hosted automated checking with history and team alerts, then multi-site workflows for studios.

## Tests

```sh
node --test test/*.test.mjs
```

Offline: no test calls the network. `test/compare.test.mjs` is the fixed acceptance test for `src/compare.js`; the other tests cover the CLI, folder walking, the MCP tool list, the split report (with a fake fetch) and the docs copies.

## License

MIT, holder "Driedsandwich" (see [LICENSE](LICENSE)). The vendored TapeKit kernel is MIT, Copyright (c) 2026 TapeOutProtocol; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
