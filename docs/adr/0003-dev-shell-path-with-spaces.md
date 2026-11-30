# ADR 0003 — Dev-shell workaround for a checkout path containing spaces

- **Status:** Superseded in Milestone 2 (workaround removed; see "Resolution" below)
- **Milestone:** 1

## Context
The checkout lives at `…/Downloads/Holochain Web Builder` (spaces). `nix develop` sets
`out=$PWD/outputs/out`, and the nixpkgs stdenv adds `-rpath $out/lib` to `NIX_LDFLAGS`.
The linker splits the unquoted path, so every native build script failed:
`rust-lld: error: cannot open Web`, `cannot open Builder/outputs/out/lib`.

## Decision
`flake.nix` `shellHook` strips exactly that `-rpath $out/lib` entry from `NIX_LDFLAGS`.
That directory never exists in a dev shell, so nothing depends on it. The Holonix input is
unchanged.

Related path-length issue: Lair's Unix socket lives under the conductor data directory and
Linux limits socket paths to 107 bytes. Run directories are therefore short
(`.dev/r/<8 hex>/c`), and `writeConductorConfig` fails early with a clear message if the
limit would be exceeded.

## Consequences / alternatives
- Simplest permanent alternative: move the checkout to a path without spaces (owner's
  choice; it is the owner's folder). The workaround can then be removed.
- Other tools may still mishandle spaces; scripts quote paths and use
  `CARGO_ENCODED_RUSTFLAGS` rather than space-split `RUSTFLAGS` (see ADR 0005).

## Resolution (Milestone 2, 30 November 2026)
The owner approved moving the project to a path without spaces. The project now lives at
`/mnt/holochain/openweb-studio` (same drive as other projects). The move was a `cp -a`
copy, verified before anything else changed:
- every file outside `target/` byte-identical (SHA-256), except `.git/index` (stat cache);
  `git fsck` clean; HEAD unchanged;
- no tracked file referenced the old path; only disposable M1 smoke-run configs under
  `.dev/r/` did;
- with the workaround **removed** (the `-rpath $out/lib` entry is present again in
  `NIX_LDFLAGS`), `npm test` built natively and passed 4/4 Sweettests, and the DNA hash
  (`uhC0kY3Zpuk…Zg1j`) and both WASM SHA-256 digests were identical to Milestone 1.

The original directory was left in place, untouched, for the owner to delete. It had
already been renamed to a path without spaces (`…/Downloads/openweb-studio`) before
Milestone 2 started.

Still in force: short run directories for the 107-byte Lair socket limit, and quoting
paths / `CARGO_ENCODED_RUSTFLAGS` in scripts (cheap, and safe for any future path).
