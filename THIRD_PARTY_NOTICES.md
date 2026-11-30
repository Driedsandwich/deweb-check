# Third-party notices

## TapeKit kernel

- Where: `vendor/tapekit-kernel/` (the kernel `src/`, `index.d.ts` and `LICENSE`), also copied into `docs/vendor/tapekit-kernel/` by `npm run build:docs`.
- Source: https://github.com/TapeOutProtocol/TapeKit, kernel directory, commit `ebf861bced` (2026-11-23). Vendored unchanged; see `vendor/tapekit-kernel/SOURCE.txt`.
- License: MIT, Copyright (c) 2026 TapeOutProtocol. The full license text is in `vendor/tapekit-kernel/LICENSE`.

deweb-check uses the kernel for name parsing, the X Layer network configuration, multi-operator reads at a pinned block,
site resolution (TAP-10 status), the file manifest, per-file reads with SHA-256 verification and the SHA-256 helper.
TapeKit and TapeOut are projects of their respective owners; deweb-check is an independent tool and is not endorsed by them.

No other third-party code is bundled. deweb-check has no npm dependencies.
