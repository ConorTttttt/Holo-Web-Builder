# ADR 0003 — Dev-shell workaround for a checkout path containing spaces

- **Status:** Accepted (reversible)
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
