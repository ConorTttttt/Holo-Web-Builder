# Milestone 0 — Technical discovery and implementation plan

**Status:** approved by the owner on 30 November 2026, **subject to the amendments in
[`2026-11-30-implementation-authorisation.md`](2026-11-30-implementation-authorisation.md)**,
which take precedence where they differ.
Recorded as delivered at the end of discovery (read-only; nothing was installed or
written to the repository during discovery). Facts below are as observed on 30 Nov 2026;
corrections discovered later are noted in the milestone reports, not edited in here.

---

## 1. Environment (as observed during discovery)

| Item | Finding | Implication |
|---|---|---|
| OS / HW | Ubuntu 26.04.1 x86_64, 12 cores, 30 GiB RAM | Supported (Nix/Holonix Linux) |
| Free memory | ~8.2 GiB available. ~10 `holochain` conductors, a kitsune2 bootstrap (:10001), Caddy (:8091, admin :2019) and Vite already running for other projects | Risk: Holochain recommends 16 GB+; builds + 2–3 conductors + Playwright will be tight |
| Disk | Project volume 584 GB free; root (Nix store) 49 GB free, `/nix/store` 74 GB | Sufficient |
| Nix | 2.25.4, daemon active, flakes enabled, `holochain-ci.cachix.org` substituter + key configured | Holonix path is ready |
| Holochain (global, cargo) | `holochain`/`hc` **0.7.0**, `lair-keystore` 0.7.1, `kitsune2-bootstrap-srv` 0.5.1 | One patch behind the recommended set; do not use globals |
| Rust | 1.99.0, `wasm32-unknown-unknown` installed | Holonix brings its own pinned toolchain |
| Node | 22.23.4, npm 10.9.9 (bun 1.4 present; no pnpm/yarn) | npm (scaffold default) |
| Caddy | 2.6.2 at `/usr/bin/caddy`; another instance holds admin :2019 | Use our own port with `admin off` |
| Playwright | chromium-1254 browsers already cached | Usable |
| AppArmor | `apparmor_restrict_unprivileged_userns=1` | `hc-spin`'s Electron needs a sudo AppArmor profile → avoid `hc-spin` |
| Network | developer.holochain.org, GitHub, npm, crates.io, cachix reachable | Dependency fetch possible once approved |
| Repo | Not a git repo; only the 4 spec `.md` files | Nothing to preserve beyond them |
| Permissions | Regular user; sudo needs a password | Plan requires no sudo |

## 2. Verified Holochain stack

Checked against the official compatibility page, crates.io, npm and the Holonix
`main-0.7` `flake.lock` (30 Nov 2026):

| Component | Brief baseline | Verified | Source |
|---|---|---|---|
| holochain / hc | 0.7.1 | ✅ 0.7.1 "recommended" | compatibility page; Holonix lock `holochain-0.7.1` |
| hdk / hdi | 0.7.1 / 0.8.1 | ✅ max stable on crates.io | crates.io |
| @holochain/client | 0.21.1 | ✅ npm `latest` | npm |
| hc-scaffold / hc-spin | 0.700.1 | ✅ | Holonix lock `v0.700.1`; npm |
| lair-keystore | 0.7.1 | ✅ (0.9.0 exists but is **not** in the 0.7 set) | compatibility page; Holonix |
| kitsune2 bootstrap srv | — | 0.5.2 (global is 0.5.1) | compatibility page; Holonix |
| grapesjs | — | 0.23.9, BSD-3-Clause | npm |

**Install method:** official Holonix flake `github:holochain/holonix?ref=main-0.7`, locked
in the project's `flake.lock`; every build/test command runs inside `nix develop -c …`.

**Scaffold findings (source at tag v0.700.1):**
- Built-in UI templates are only `svelte` and `headless`; there is no React template.
  The official headless instructions say to add the UI with Vite.
- The scaffold generates **Sweettest** Rust tests (`holochain::sweettest`, a feature of the
  `holochain` crate). `npm test` = `build:happ && cargo test`. No Tryorama, no Playground.
- It also generates `.github/workflows/test.yaml` (kept local; nothing is pushed).

**Owner-relevant findings:**
1. `hdk`, `hdi`, `holochain`, `hc-scaffold` and `@holochain/client` are **CAL-1.0**
   (Cryptographic Autonomy License); `hc-spin` MIT; `holochain_cli`/bootstrap Apache-2.0.
   Relevant to D07; not a blocker for a private proof.
2. Packaging: docs list `kangaroo-electron` and `kangaroo-tauri` as officially supported;
   Launcher "on hold"; p2p Shipyard is source-available. `@holochain/client` 0.21.1 documents
   a Tauri transport that keeps the signing key out of the webview.

## 3. Architecture and trust boundaries

```
 Browser (dev UI, http://127.0.0.1:<vite>)                    ← untrusted-ish
   React + TS strict + GrapesJS core (allowScripts:false, upload:false)
   ProjectRepository / ReleaseRepository (typed adapters)
   Preview: sandboxed iframe (srcdoc, no allow-scripts)
        │ AppWebsocket: token (single-use) + allowed_origins + signed zome calls
 ───────┼──────────────────────────────────────── trust boundary A
 Dev launcher (Node/TS, dev-only, 127.0.0.1)                   ← privileged
   owns AdminWebsocket; persistent conductor data under .dev/ (gitignored)
   attachAppInterface({allowed_origins: <vite origin>}), issueAppAuthenticationToken,
   grantSigningKey → hands token + session signing creds to UI (memory only)
        │
 Conductor 0.7.1 + Lair ── private: SiteDraft, DraftRevision, AssetBlob, PublishBinding
        │                └ public:  PublishedSite, Release, link → DHT → Agent B
 ───────┼──────────────────────────────────────── trust boundary B
 Exporter (pure TS) → dist dir/ZIP + manifest.json + SHA-256 digest
 Caddy (separate process, admin off, own port) → ordinary browser    ← public
```

- Admin interface never reachable from web content; the browser only gets an app interface
  restricted by origin and a single-use token.
- Dev-only compromise: a browser dev UI must hold a zome-call signing key for the session;
  held in memory only, regenerated per launch, never in `localStorage`, documented as dev-only.
- The GrapesJS canvas iframe is same-origin with the editor; acceptable only with scripts,
  `on*` attributes, `javascript:` URLs, SVG and custom HTML blocked. Preview and published
  output get separate origins/sandboxing.
- Holochain holds signed state and public release records; it is not an HTTP server or CDN.
- No `hc-spin`: ephemeral (no persistent data dir) and needs sudo here.

## 4. Repository structure (scaffold preserved)

```
/                       4 spec docs (unchanged)
flake.nix, flake.lock   (scaffold --setup-nix; holonix main-0.7)
Cargo.toml, Cargo.lock  (workspace)
package.json, package-lock.json  (scaffold; workspaces: ["ui"])
workdir/                happ.yaml, web-happ.yaml
dnas/site_builder/workdir/dna.yaml
dnas/site_builder/zomes/integrity/site_builder/
dnas/site_builder/zomes/coordinator/site_builder/  (+ tests/ sweettest)
ui/                     Vite react-ts
scripts/                dev launcher, serve-export
tests/fixtures/         synthetic images, malicious archives
docs/                   architecture, schema, milestone reports, adr, dependency inventory
README.md, CLAUDE.md, .gitignore
```

## 5. Holochain data model (v0, single DNA, one zome pair)

| Entry | Visibility | Fields | Integrity validation (deterministic) |
|---|---|---|---|
| `SiteDraft` | private | `site_uuid`, `schema_version: u16`, `name` (≤120) | UUID format, bounds; update/delete rejected (proof) |
| `DraftRevision` | private | `site_draft: ActionHash`, `parent: Option<ActionHash>`, `schema_version`, `project_json`, `asset_refs` | encoded ≤ 256 KiB; `site_draft`/`parent` are correct types **and same author**; update/delete rejected |
| `AssetBlob` | private | `sha256`, `mime`, `bytes` | ≤ 1 MiB; MIME allowlist; sha256 matches bytes |
| `PublishBinding` | private | `site_uuid`, `published_site: ActionHash` | local mapping for publish retry |
| `PublishedSite` | **public** | `schema_version`, `display_name: Option<String ≤120>` | create only; no private UUID/draft hashes |
| `Release` | **public** | `published_site`, `previous: Option<ActionHash>`, `schema_version`, `digest_alg`, `manifest_digest: [u8;32]`, `locator: Option<String>` | `published_site` is a PublishedSite authored by the **same agent**; `previous` same author/site; update/delete rejected |
| Link `SiteReleases` | public | base PublishedSite → target Release | link author = base author; target is Release for that base; deletes rejected |

Ownership is derived from action authorship. Stale-write detection is coordinator-level
(integrity cannot prove non-existence). Typed errors:
`INVALID | STALE | OVERSIZED | UNAUTHORIZED | UNAVAILABLE | NOT_FOUND`.
Every integrity change alters the DNA hash; all networks stay throwaway until reviewed.

## 6. Editor integration (GrapesJS core)

`storageManager: { type: 'openweb', autosave: false, autoload: false }` plus
`editor.Storage.add('openweb', {load, store})` backed by `ProjectRepository`; persist only
`getProjectData()`; `getDirtyCount()` + `update` event drive save status; `deviceManager`
presets; one home page via `pageManager.pages`; export via `getHtml/getCss({component})`.
Parser `allowScripts/allowUnsafeAttr/allowUnsafeAttrValue` off; `assetManager.upload: false`;
small block allowlist; keyboard alternatives; memory adapter only in tests, visibly labelled.

## 7. Publishing workflow

Allowlist serializer → `index.html`, `styles.css`, `assets/<sha256>.<ext>` → canonical
manifest (sorted, no timestamps, excludes itself) → SHA-256 digest → explicit review and
sign → `PublishedSite` (once, with local binding for retry) + `Release` (with
`expected_previous`) → statuses kept distinct → Caddy on its own port → stop conductor →
browser still loads. Editable backup `openweb-project/1` restores content as a new site.

## 8. Tests and milestones

| # | Milestone | Evidence |
|---|---|---|
| 1 | Scaffold + trivial real zome call | versions pinned; WASM + hApp build; Sweettest passes |
| 2 | Editor shell + typed repositories + JSON round-trip | Vitest + Playwright |
| 3 | Private drafts in real Holochain | restart persistence; offline; stale/oversize rejection |
| 4 | Backup + static export | determinism; malicious fixtures rejected; import restores |
| 5 | Public release, two agents | B observes release; B cannot read private data; forged writes rejected by validation |
| 6 | Independent hosting | Caddy serves after the conductor stops |
| 7 | Full check suite | all commands and results recorded |

Isolated test network: random network seed per run; Sweettest in-process; manual runs use
a project-owned loopback bootstrap/relay. No public bootstrap/relay.

## 9. Decisions requested at discovery (all subsequently approved)

1. Dev environment (D08): this host + project-pinned Holonix `main-0.7`.
2. Local `git init`, no remote.
3. Proof dependencies (React, React DOM, TypeScript, Vite, GrapesJS 0.23.9,
   @holochain/client 0.21.1, Vitest, Playwright, ESLint, fflate).
4. Implementation plan sections 3–8.

Reversible assumptions: private `AssetBlob` entries; dev-only Node launcher; out-of-band
sharing of PublishedSite hashes; caps 256 KiB / 1 MiB / 5 MiB.
Deferred: audience (D01), licence (D07 incl. CAL-1.0), governance (D09), packaging OS,
collaboration, domains, identity recovery.
