# Dependency inventory

_Last updated: Milestone 4, 1 December 2026._ Full generated lists:
[`dependencies/rust-crates.tsv`](dependencies/rust-crates.tsv) (837 crates; the M3 changes added only dependency **edges**, no new crate versions) and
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
| serde_json | `=1.0.154` | **integrity** zome (M3: structural check of project JSON) | MIT OR Apache-2.0 |
| sha2 | `=0.10.9` | **integrity** + coordinator (M3: SHA-256 of image bytes; no SHA-256 host function exists in hdi 0.8.1/hdk 0.7.1) | MIT OR Apache-2.0 |
| serde_bytes | `=0.11.19` | both zomes (M3: msgpack `bin` encoding of digests and image bytes) | MIT OR Apache-2.0 |
| site_builder_testkit | local, `publish = false` | **test-only** coordinator WASM for Sweettest (never in `dna.yaml` or the hApp) | (project code, no licence selected) |
| holochain (feature `test_utils`, `wasmer-sys-cranelift`) | `0.7.1` | Sweettest only (dev-dependency) | **CAL-1.0** |
| tokio | `1.49` → lockfile | Sweettest only | MIT |

Licence summary for the **WASM dependency graph** (259 crates, an upper bound computed
from `cargo metadata --filter-platform wasm32-unknown-unknown`): predominantly
MIT/Apache-2.0 permissive. **M3:** serde_json, sha2 0.10.9 and serde_bytes were already in
this upper bound (through hdi's own dependencies). Using them directly in the integrity
zome adds no new crate and no new licence. They are compiled into the integrity WASM, so
they are part of what determines the DNA hash.

### 2.1 Rust advisory scan (M3, first run)

`cargo audit --no-fetch --stale` used the user-installed `cargo-audit` (not part of the
dev shell) and the local RustSec database dated 12 Nov 2026. It ran offline and sent
nothing.

| Scope (from the TSV) | Vulnerabilities | Warnings |
|---|---|---|
| **WASM graph (shipped in the DNA)** | **0** | unmaintained: `paste` 1.0.15, `pin-utils` 0.1.1, `proc-macro-error` 1.0.4 (all compile-time/utility crates) |
| test/build-only (Sweettest links the conductor crate) | 11: `libsqlite3-sys` 0.35.0 (SQLite CVE), `quinn-proto` 0.11.14 (5: remote panic/DoS), `ruzstd` 0.8.3 (decompression bomb), `zip` 8.6.0 (4: extraction) | 5: `ansi_term`, `proc-macro-error2`, `rustls-pemfile` (unmaintained); `lru` 0.17.0, `memmap2` 0.6.2 (unsound) |

**Milestone 4 investigation.** All 11 advisories and the conductor binary's actual
dependency versions are in [`security/advisory-assessment.md`](security/advisory-assessment.md).
- **The binary's crate set** was verified independently of our lockfile, from its Nix
  derivation's source `Cargo.lock` and from paths embedded in the binary.
- **quinn-proto, zip and ruzstd** are not linked into the conductor we run.
- **The binary's QUIC stack** is `noq-proto` 1.2.0, which shares three of the quinn
  flaws (fixed in `noq-proto` 1.4/1.5).
- **SQLite** in the binary is SQLCipher based on SQLite 3.46.1.

**Exposure note (M3, superseded in part by the above).** The project's lockfile pins these only for tests. However, the Holonix
`holochain` 0.7.1 **binary** that the launcher runs is built from upstream's own
lockfile, and very likely contains the same `quinn-proto` and `libsqlite3-sys` versions.
In development, the conductor talks only to project-owned loopback peers, and the
namespace runs have no external network, so remote-peer exposure is minimal. This needs
an upstream fix or upgrade before any real network use. None of these were introduced
by M3: the crate versions are unchanged since M1.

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

Approved but **not installed**: eslint and typescript-eslint (strict `tsc` is the gate
for now), and fflate. M4 implemented its own small strict ZIP reader and writer instead
(`shared/zip.ts`, ADR 0012): deterministic output, strict refusal rules, platform
`DecompressionStream`, no new dependency.

Not installed by Playwright: no browser download (`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1`
at install; tests use `/opt/google/chrome`, ADR 0009).

Removed from the scaffold default: `@holochain/hc-spin`, `concurrently`, `get-port-cli`
(see ADR 0002).

### 3.3 Local resources

No web fonts (system font stacks only), no icon fonts (23 inline SVG paths written for this
project), no CDN resources. The favicon is a local SVG written for this project.

### 3.4 Milestone 3 npm changes

None. No npm package was added, removed or upgraded. `npm audit`: see the M3 report.

### 3.5 Milestone 4 changes
- **npm: none.** No package was added, removed or upgraded. ZIP and DEFLATE use our own
  `shared/zip.ts` and the platform `DecompressionStream`; SHA-256 uses WebCrypto.
- **Rust: no new crate or version.**
  - One new dependency **edge**: `serde_json` (already pinned `=1.0.154` in the workspace
    and used by the integrity zome) as a dev-dependency of the coordinator, for the
    benchmark.
  - The coordinator gained a cargo feature `io-stats`. It is benchmark-only and never
    part of the hApp.
- **The DNA hash is unchanged.**

## 4. Regenerating

```bash
nix develop -c cargo metadata --format-version 1 --locked              # Rust graph + licences
nix develop -c cargo metadata --format-version 1 --locked --filter-platform wasm32-unknown-unknown
nix develop -c npm ls --all                                            # npm tree
# npm TSV: generated from package-lock.json (packages → version, license, dev/optional flags, resolved)
```
The TSV files were produced from these outputs (see headers in each file).

## Milestone 5 architecture gate (1 December 2026)
- **No new npm or Rust dependency, and no version change.**
- `experiments/m5-publishing-feasibility/` is a separate Cargo workspace whose
  `Cargo.lock` is a copy of the product lockfile. It uses only crates already pinned
  (hdi, hdk, serde, serde_bytes, holochain_serialized_bytes; dev: holochain, tokio, sha2,
  serde_json).
- **Advisory candidate conductor** (evaluation only, not a project dependency). It was
  built from the unmodified `holochain-0.7.1.crate` with our lockfile's resolution:
  - `kitsune2_*` 0.5.4;
  - iroh 1.5.0;
  - `noq-*` 1.5.0;
  - rusqlite 0.37.0.
  Details: `security/advisory-assessment.md` §6.

## Milestone 5 implementation (1 December 2026)
- **No new npm or Rust dependency and no version change.** `Cargo.lock` changed only to
  add the new workspace crates:
  - `publishing_integrity`;
  - `publishing`;
  - `publishing_testkit` (test-only, never in the hApp).
  They use only already-pinned crates: hdi 0.8.1, hdk 0.7.1, serde, serde_bytes,
  holochain_serialized_bytes; dev: holochain 0.7.1, tokio, serde_json.
- **New TypeScript modules** use only existing dependencies:
  - `shared/release-verify.ts` (verifier; Web Crypto SHA-256; the project's strict ZIP
    reader);
  - `scripts/openweb-verify.ts` (CLI);
  - `scripts/lib/artifact-scan.ts`, `scripts/scan-artifacts.ts`;
  - `scripts/launcher/publishing.ts`;
  - `ui/src/publishing/*`.
- **Advisory candidate conductor:** evaluation only, **not adopted** (owner decision).
  Build inputs, binary fingerprint and results: `security/advisory-assessment.md` §6–7.

## Milestone 6 (1 December 2026)
**No new npm or Rust dependency and no version change.** `package-lock.json` and
`Cargo.lock` are unchanged. All new TypeScript (`scripts/hosting/**`,
`scripts/openweb-host.ts`, `shared/hosting-providers.ts`, `ui/src/publishing/HostingOptions.tsx`)
uses existing dependencies and Node built-ins.

| Component | Version / pin | Licence | Where | Role |
|---|---|---|---|---|
| Caddy | 2.11.4 (pinned nixpkgs via `flake.lock`; `/nix/store/nrv72kxy…-caddy-2.11.4`) | Apache-2.0 | dev shell + `static-host-image` | static web server (admin API off) |
| BusyBox | 1.37.0 (pinned nixpkgs) | GPL-2.0-only | `static-host-image` only | in-container health check (`wget`). **Licence note:** an image that *distributes* BusyBox carries GPL-2.0 source obligations. This matters only if the image is ever distributed; part of the open licence review (D07) |
| `openweb-static-host:m6` | image id `sha256:40737ae75e3eb730e2d2e0e9f2839ade0894d83446b70fc8086300b039dada5e`, tarball sha256 `e236868a40644d9aaa7c06cf419fcb24f8e14d4da0c1f88c51d1468100804f19` (identical on `nix build --rebuild`) | (contents above) | flake output | OCI static host |
| Docker Engine | 29.1.3 (system package, rootful) | Apache-2.0 | **host tool, not a project dependency** | lab containers |
| Holo Edge Node images | published `sha256:bd6336f1…` (0.6.1-rc.3); local builds of official recipes `ed76b36` (0.7.0) and `7d5ce5b` (0.7.1) | CAL-1.0 (repository `LICENSE.md`) | **test only**, never shipped | compatibility tests |
| `kitsune2-bootstrap-srv` | from the pinned Holonix (unchanged) | Apache-2.0 | dev shell | lab bootstrap + relay (now also on a lab bridge) |

- **Not used:** the system Caddy 2.6.2 service, `holo-cli`/SquashFS tooling, `hc-http-gw`,
  HWC and h2hc-linker. They were researched only.
- **Advisories:**
  - Caddy's Go module tree was not scanned (`govulncheck` is not installed). Recheck
    before any public use.
  - The Edge Node conductors' crates are in `docs/security/hosting.md` §2.

## IMP-1B image optimiser (2 December 2026)

Exact pins in `package.json` / `package-lock.json` (devDependencies: they are build inputs).
They are **embedded** at build time into the isolated import child
(`scripts/launcher/.build/import-child.mjs`, via `scripts/launcher/import/optimise-build.ts`):
the four `.wasm` binaries become part of the child file whose SHA-256 the launcher pins and
self-tests. No runtime file, network, worker, native addon or subprocess.

| Package | Version | Licence (package / codec) | Role |
|---|---|---|---|
| @jsquash/png | 3.1.1 | Apache-2.0 / `codec/LICENSE.codec.md` (BSD-3-Clause text, Google) | PNG decode to 8-bit RGBA (single-threaded wasm-bindgen build) |
| @jsquash/oxipng | 2.3.0 | Apache-2.0 / MIT (OxiPNG, Joshua Holmer) | Lossless PNG encode from raw RGBA (`optimise_raw`, level 3, `optimize_alpha=false`) |
| @jsquash/webp | 1.5.0 | Apache-2.0 / BSD-3-Clause (libwebp, Google) | WebP lossless/lossy encode (`exact: 1`) and decode (Emscripten, no SIMD/threads build used) |
| wasm-feature-detect | 1.10.1 | Apache-2.0 | Transitive dependency of the jSquash packages (not called by the child) |

Rejected: Sharp/libvips (native addon, conflicts with the isolation policy), Python/Pillow,
external services. Resizing is bounded premultiplied bilinear JavaScript (no resize codec).
`npm audit`: **0 vulnerabilities** (2 Dec 2026, after adding the three packages).

Notices to preserve on any future distribution of the import child (packaging is an open owner
decision): Apache-2.0 (jSquash, wasm-feature-detect), MIT (OxiPNG), BSD-3-Clause copyright and
disclaimer (libwebp; and the text shipped as the PNG codec's `LICENSE.codec.md`). Test-only:
`shared/imp1b-test-images.ts` and `shared/png-reference-decode.ts` use only `node:zlib`.
