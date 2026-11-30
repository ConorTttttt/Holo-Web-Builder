# Dependency inventory

_Last updated: Milestone 1, 30 November 2026._ Full generated lists:
[`dependencies/rust-crates.tsv`](dependencies/rust-crates.tsv) (837 crates) and
[`dependencies/npm-packages.tsv`](dependencies/npm-packages.tsv) (18 packages).

> This is an engineering inventory, **not a legal review**. No outbound project licence has
> been selected (owner decision D07 is open). The scaffold inserted **no** LICENSE file and no
> `license` field. Nothing here is distributed.

## 1. Toolchain (from `flake.lock`, Holonix `main-0.7` @ `a6cdfbd3`, 2 Nov 2026)

| Tool | Version | Licence (upstream) | Provenance |
|---|---|---|---|
| holochain (conductor) | 0.7.1 | CAL-1.0 | Holonix → `holochain/holochain` tag `holochain-0.7.1` |
| hc (holochain_cli) | 0.7.1 | Apache-2.0 | Holonix |
| lair-keystore | 0.7.1 | MIT OR Apache-2.0 | Holonix → `holochain/lair` v0.7.1 |
| hc-scaffold | 0.700.1 | CAL-1.0 | Holonix → `holochain/scaffolding` v0.700.1 (generator only; not shipped) |
| kitsune2-bootstrap-srv | 0.5.2 | Apache-2.0 | Holonix → `holochain/kitsune2` v0.5.2 (dev/test only) |
| rustc / cargo | 1.95.0 | MIT OR Apache-2.0 | Holonix rust-overlay |
| Node.js / npm | 24.18.0 / 11.16.0 | MIT (Node) / Artistic-2.0 (npm) | nixpkgs `nixos-26.05` |
| binaryen | 129 | Apache-2.0 | scaffold `flake.nix` |
| Caddy (planned M6) | 2.6.2 (system) | Apache-2.0 | `/usr/bin/caddy`, not yet used |

## 2. Rust (pinned in workspace `Cargo.toml`, resolved in `Cargo.lock`)

| Crate | Pin | Used by | Licence |
|---|---|---|---|
| hdi | `=0.8.1` | integrity zome (compiled into WASM) | **CAL-1.0** |
| hdk | `=0.7.1` | coordinator zome (compiled into WASM) | **CAL-1.0** |
| holochain_serialized_bytes | `=0.0.57` | both zomes | Apache-2.0 |
| serde | `1.0` → 1.0.228 | both zomes | MIT OR Apache-2.0 |
| holochain (feature `test_utils`, `wasmer-sys-cranelift`) | `0.7.1` | Sweettest only (dev-dependency) | **CAL-1.0** |
| tokio | `1.49` → lockfile | Sweettest only | MIT |

Licence summary for the **WASM dependency graph** (259 crates, an upper bound computed
from `cargo metadata --filter-platform wasm32-unknown-unknown`): predominantly
MIT/Apache-2.0 permissive.

Flagged for the licence review:

| Licence | Crates | Scope | Note |
|---|---|---|---|
| **CAL-1.0** | hdk 0.7.1, hdi 0.8.1 (WASM); holochain 0.7.1 (tests) | compiled into the DNA | Network-copyleft-style licence with user-data/key provisions; central to D07 |
| MPL-2.0 | colored 3.1.1 (WASM graph), option-ext 0.2.0 (test) | file-level copyleft | Notices + source of modified MPL files |
| Unicode-3.0 | icu_* / zerovec / yoke / … (18) | WASM graph | Permissive, notice required |
| CDLA-Permissive-2.0 | webpki-roots 1.0.12 | WASM graph (upper bound) | Permissive data licence |
| CDDL-1.0 | inferno 0.12.8 | test/build only | Not shipped |
| bzip2-1.0.6 | libbz2-rs-sys 0.2.7 | test/build only | Permissive |
| dual with GPL/LGPL option | self_cell (Apache-2.0 OR GPL-2.0-only), r-efi (MIT OR Apache-2.0 OR LGPL-2.1+) | test/build only | Permissive option available |

## 3. npm (exact pins; `package-lock.json`)

| Package | Version | Licence | Role |
|---|---|---|---|
| @holochain/client | 0.21.1 | **CAL-1.0** | conductor client (dev scripts now, UI from M2) |
| typescript | 6.0.3 | Apache-2.0 | type-checking. **Pinned below `latest` (7.0.2)** because typescript-eslint 8.74.0 requires `>=4.8.4 <6.1.0` |
| @types/node | 24.19.4 | MIT | types for Node 24 |
| Transitive (via client) | see TSV | ISC / MIT / BSD-3-Clause | @msgpack/msgpack 3.1.3, libsodium-wrappers 0.8.4, ws 8.23.1, … |

`npm audit` at install: **0 vulnerabilities** (30 Nov 2026).

Approved but **not yet installed** (Milestone 2+): react, react-dom, vite, grapesjs 0.23.9
(BSD-3-Clause), vitest, @playwright/test, eslint, typescript-eslint, fflate.

Removed from the scaffold default: `@holochain/hc-spin`, `concurrently`, `get-port-cli`
(see ADR 0002).

## 4. Regenerating

```bash
nix develop -c cargo metadata --format-version 1 --locked              # Rust graph + licences
nix develop -c cargo metadata --format-version 1 --locked --filter-platform wasm32-unknown-unknown
nix develop -c npm ls --all                                            # npm tree
```
The TSV files were produced from these outputs (see headers in each file).
