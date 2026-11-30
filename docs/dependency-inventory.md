# Dependency inventory

_Last updated: Milestone 2, 30 November 2026._ Full generated lists:
[`dependencies/rust-crates.tsv`](dependencies/rust-crates.tsv) (837 crates, unchanged since M1) and
[`dependencies/npm-packages.tsv`](dependencies/npm-packages.tsv) (127 entries from `package-lock.json`, with scope).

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
| Google Chrome (tests only) | 153.0.8010.52 (system) | Google Chrome ToS (proprietary binary; Chromium BSD-3-Clause) | `/opt/google/chrome`; driven by Playwright with its sandbox on (ADR 0009). Not bundled or distributed |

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

### 3.1 Shipped in the UI bundle (runtime)

| Package | Version | Licence | Notes |
|---|---|---|---|
| react / react-dom / scheduler | 19.3.1 / 19.3.1 / 0.28.0 | MIT | UI framework |
| grapesjs | 0.23.9 | BSD-3-Clause | Editing engine (core only, **no Studio SDK**). Telemetry disabled by config (see `editor-integration.md`) |
| backbone / underscore | 1.4.1 / 1.13.8 | MIT | GrapesJS dependencies |
| codemirror / codemirror-formatting | 5.63.0 / 1.0.0 | MIT | GrapesJS dependencies (bundled; its code viewer is not used) |
| @types/backbone, @types/jquery, @types/underscore | — | MIT | Type declarations only (no runtime code) |

Notices to preserve on any future distribution: React (MIT), GrapesJS (BSD-3-Clause
requires the copyright notice and disclaimer), Backbone/Underscore/CodeMirror (MIT).

### 3.2 Development and test only (not shipped)

| Package | Version | Licence | Role |
|---|---|---|---|
| @holochain/client | 0.21.1 | **CAL-1.0** | Dev launcher and scripts (Node). **No longer used by the browser bundle** (ADR 0007) |
| typescript | 6.0.3 | Apache-2.0 | Type checking (pinned below `latest`; see M1) |
| @types/node / @types/react / @types/react-dom / @types/ws | 24.19.4 / 19.3.3 / 19.3.0 / 8.18.2 | MIT | Types |
| vite / @vitejs/plugin-react | 8.4.0 / 6.3.0 | MIT | Build and preview server |
| vitest | 5.1.2 | MIT | Unit tests |
| jsdom | 31.0.1 | MIT | DOM for headless GrapesJS tests |
| @playwright/test | 1.65.1 | Apache-2.0 | Browser tests (drives the system Chrome; no browser downloaded) |
| ws | 8.23.1 | MIT | Pinned explicitly: raw WebSocket in the app-auth probe (was transitive) |
| @msgpack/msgpack | 3.1.3 | ISC | Pinned explicitly: frame encoding in the app-auth probe (was transitive) |
| lightningcss (+ platform binaries) | 1.33.0 | **MPL-2.0** | Vite's CSS tool, build-time only; file-level copyleft would matter only if modified and distributed |
| lru-cache | 11.5.4 | BlueOak-1.0.0 | Transitive build tool dependency (permissive) |

Licence totals (127 lockfile entries): MIT 91, MPL-2.0 12 (all lightningcss build
binaries), ISC 8, Apache-2.0 7, BSD-3-Clause 4, BSD-2-Clause 2, CAL-1.0 1, BlueOak-1.0.0 1,
plus the unlicensed workspace link `openweb_studio-ui` (the project itself; D07 open).

`npm audit`: **0 vulnerabilities** (30 Nov 2026; see the M2 report for the exact run).

Approved but **not installed** in M2: eslint and typescript-eslint (strict `tsc` is the
gate for now), fflate (needed for archives in M4).

Not installed by Playwright: no browser download (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`
at install; tests use `/opt/google/chrome`, ADR 0009).

Removed from the scaffold default: `@holochain/hc-spin`, `concurrently`, `get-port-cli`
(see ADR 0002).

### 3.3 Local resources

No web fonts (system font stacks only), no icon fonts (23 inline SVG paths written for this
project), no CDN resources. The favicon is a local SVG written for this project.

## 4. Regenerating

```bash
nix develop -c cargo metadata --format-version 1 --locked              # Rust graph + licences
nix develop -c cargo metadata --format-version 1 --locked --filter-platform wasm32-unknown-unknown
nix develop -c npm ls --all                                            # npm tree
# npm TSV: generated from package-lock.json (packages → version, license, dev/optional flags, resolved)
```
The TSV files were produced from these outputs (see headers in each file).
