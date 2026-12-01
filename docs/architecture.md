# Architecture

_Status: Milestone 4 (portable projects and static website export). Components marked
**planned** do not exist yet._ Governing documents: [`plan/m0-technical-discovery-plan.md`](plan/m0-technical-discovery-plan.md),
amended by [`plan/2026-11-30-implementation-authorisation.md`](plan/2026-11-30-implementation-authorisation.md),
[`plan/2026-11-30-milestone-2-authorisation.md`](plan/2026-11-30-milestone-2-authorisation.md)
[`plan/2026-11-30-milestone-3-authorisation.md`](plan/2026-11-30-milestone-3-authorisation.md)
and [`plan/2026-11-30-milestone-4-authorisation.md`](plan/2026-11-30-milestone-4-authorisation.md).

Related: [frontend architecture](frontend-architecture.md) · [editor integration](editor-integration.md) ·
[design system](design-system.md) · [launcher security](security/dev-launcher.md) ·
[project validation](security/project-validation.md) · [error handling](security/error-handling.md) ·
[known limitations](security/known-limitations.md) · [schema](schema.md) ·
[private data](security/private-data.md) · [database transition](database-transition.md).

## 1. Layers and separation of concerns

| Concern | Component | Status |
|---|---|---|
| Visual editing | React + GrapesJS core 0.23.9 (`ui/src/editor`) | **implemented (M2)** |
| Application state | `App`, connection state machine, never-saved workspaces (in memory), `SaveController` (save state machine) | **implemented (M2, M3)** |
| Project data contract | schema v1 + validation boundary (`ui/src/project`) | **implemented (M2)** |
| Typed interfaces | `ProjectRepository`, `AssetRepository`, `WebsiteExporter`, `ReleaseRepository` (`ui/src/domain`) | **defined (M2)**; Holochain adapters **(M3)**; exporter **(M4)**; releases still "not available" (M5) |
| Holochain persistence | DNA `site_builder`: private `SiteDraft`, `DraftRevision`, `AssetSalt` (integrity) + own-chain functions (coordinator) | **implemented (M3)** |
| Media storage | `AssetRepository` → private `AssetBlob` entries, deduplicated per owner (replaceable backend) | **implemented (M3)** |
| Website generation | `WebsiteExporter` → `export/static-site.ts` (deterministic files + canonical manifest + SHA-256 digest) | **implemented (M4)** |
| Portable projects | `portable/backup.ts` (`.openweb` build/strict import) + `shared/zip.ts` (deterministic writer, strict reader) + `portable/workflows.ts` | **implemented (M4)** |
| Website preview | `editor/PreviewDialog.tsx`: generated website in a `sandbox=""` srcdoc frame | **implemented (M4)** |
| Publishing | public `PublishedSite` / `Release` records | planned (M5) |
| Public delivery | independent Caddy process | planned (M6) |
| Dev launcher | `scripts/launcher/` (development only) | **implemented (M2)** |
| Dev runtime | `scripts/lib/dev-runtime.ts` | implemented (M1, shutdown hook added in M2) |

## 2. Runtime topology (Milestone 3, as tested)

```
 Browser tab  http://127.0.0.1:<port>      (CSP: script/connect 'self'; no CORS)
   React UI + GrapesJS canvas (about:blank iframe, inherits CSP; images from blob: URLs)
   holds only an in-memory session token and unsaved edits; nothing in browser storage
        │ POST /api/{session,status,holochain/ping,session/end}
        │ POST /api/{sites,revisions,assets}/…   (9 typed endpoints, one zome fn each)
        │ exact Host + exact Origin + application/json + Bearer
 ───────┼──────────────────────────────────────── trust boundary A
 Dev launcher (Node 24, scripts/launcher/main.ts)            [privileged, dev only]
   serves ui/dist · single-use launch link · session store (hashes, memory)
   holds signing key + cap secret (memory) · maps all errors to AppError
   re-validates every request (same project validator + image sniffer as the browser)
        │ AdminWebsocket  Origin "openweb-dev-launcher"      (non-browser origin)
        │ AppWebsocket    Origin "openweb-dev-launcher-app"  + single-use 30 s token
        │ signed calls; grant Listed [ping + 9 persistence fns], revoked + verified on stop
        ▼
 holochain 0.7.1 (project-owned) · data .dev/dna-<hash prefix>/c (persistent, bound to
   one DNA) · in-proc Lair · owner's source chain = the only persistent project store
   network: bootstrap = relay = http://127.0.0.1:<port> (project-owned)
        ▼
 kitsune2-bootstrap-srv 0.5.2 (project-owned, loopback)
```

Test suites start isolated launchers (`--state-dir .dev/t/<id>`), and the M1 smoke test
and the auth-regression script start their own conductors under `.dev/r/<id>`. All of
these can run inside `unshare --user --map-root-user --net` (ADR 0006).

## 3. Trust boundaries and security controls

**A. Browser ↔ launcher** (ADR 0007, [details](security/dev-launcher.md))
- The browser never receives admin/app ports, app tokens, cap secrets, signing keys or
  raw conductor errors. Conductor interfaces accept only non-browser origins.
- Launcher API: loopback bind; exact `Host` (anti-DNS-rebinding); exact `Origin`;
  JSON-only POST; no CORS; Bearer session from a single-use 120 s launch link; one
  session at a time; idle/absolute expiry.
- Signing capability: `Listed` functions only, `assigned` to an in-memory key, revoked
  on controlled shutdown with verification; stale grants and verified stale processes
  cleaned up on the next start after a crash.

**B. Untrusted project data ↔ editor** (ADR 0008, [details](security/project-validation.md))
- Strict allowlist validation before `loadProjectData`; rebuilt objects; runtime guards
  in the editor; post-load re-validation; CSP as the last layer.

**C. Errors ↔ people and logs** ([details](security/error-handling.md))
- Closed set of error codes, catalogue-only messages, allowlisted typed diagnostics.

**D. Conductor ↔ network**
- Project-owned loopback bootstrap/relay; random or per-install network seed; public
  endpoints refused. **Known limitation:** iroh UDP binds `0.0.0.0`/`[::]` (F6); use the
  network namespace for strict isolation.

**E. Integrity validation (DNA)** ([schema §2.1](schema.md), ADR 0010): content rules
for the private entries run on the author's own node (inline validation). Remote
validators can enforce only action-level rules: create-only, private types, no updates,
and deletes limited to the author's own `CapGrant` (ADR 0004). Ownership always comes from
action authorship.

**E2. Save concurrency** (ADR 0011): `Strict` chain-top ordering makes each check-then-
commit atomic. Operation ids make saves idempotent. Ambiguous outcomes are reconciled
before retrying. Stale saves never overwrite.

**F. Untrusted archives ↔ the application** (M4, [import-security](security/import-security.md)):
- 14 layers, from the file size to the CSP.
- The strict ZIP reader (entries must tile the file; streaming-bounded DEFLATE) runs
  before the manifest, checksum, project-validator and image-sniffer checks.
- Everything stays in memory; nothing is extracted.
- Imports persist only through the existing typed endpoints.

**G. Website preview ↔ the application** (M4): the preview is a `sandbox=""` `srcdoc`
frame (opaque origin, no scripts) under the app's CSP. It has no access to the parent,
storage or session (tested).

**H. Exported website ↔ the public** (M5–M6): exported files contain no scripts and load
nothing automatically from other origins. Publishing and hosting are planned.

## 4. Privacy notes (current facts)

- Every action on a source chain is public metadata (author key, timestamp, sequence,
  entry type, entry hash). This includes saves, image uploads and the `CapGrant`/`Delete`
  actions created by launcher sessions. Private entries hide content only, not activity,
  and do not provide anonymity. Two-agent tests and details:
  [security/private-data.md](security/private-data.md).
- The UI stores nothing in localStorage, sessionStorage or cookies (tested).
- No telemetry: GrapesJS telemetry is disabled and CSP blocks any non-self connection.
  Browser tests fail on any request that leaves 127.0.0.1.
- The DNA contains no local paths or usernames (ADR 0005).

## 5. DNA hash, data directories and migration

- DNA hash: M1–M2 `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j` →
  **M3 `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`**. The change comes from
  the new entry types and validation, and from three new pinned integrity dependencies.
  It reproduces from a clean rebuild at another path.
- The launcher's default data directory is per DNA (`.dev/dna-<prefix>/`), and
  `state.json` binds it to one DNA. A directory of another DNA, or an M2-style one, is
  refused before anything starts. Nothing is reset or deleted
  ([database-transition.md](database-transition.md)). This replaces the M2 report's plan
  to delete `.dev/launcher`.
- Future migrations: [schema.md §6](schema.md).

## 6. Persistence architecture (Milestone 3)

```
 Editor (GrapesJS)  ──snapshot──▶ validateProject ──▶ SaveController ──▶ ProjectRepository
   ▲  images: blob: URLs           (browser)          (dirty vs confirmed   (holochain.ts:
   │                                                   save; op ids;         typed launcher
   └─ AssetRegistry ◀── AssetRepository.get ◀───────── reconcile first)     endpoints only)
                                                                                 │
 Launcher: exact-shape checks · validateProject · image sniff · SHA-256 ◀────────┘
      │ one allowlisted zome function per endpoint
      ▼
 Coordinator: own-chain queries · replay → stale → unchanged → asset binding → commit (Strict)
      ▼
 Integrity (author): bounds, JSON shape, digest ⇄ asset binding, same-author/same-site refs
 Integrity (everyone): create-only, private types, no updates/deletes (except own CapGrant)
      ▼
 Source chain (SQLite under .dev/dna-<prefix>/c) — authoritative; append-only
```

- **Revision lifecycle.** Each save adds an immutable `DraftRevision` whose `parent` is
  the previous latest. A restore adds a revision with the earlier content and
  `restored_from`. Nothing is rewritten or removed. Listing and loading read the owner's
  chain.
- **Assets.** Images are uploaded once per owner: identical bytes give the same salted
  entry hash, so the existing blob is returned. Revisions reference images by digest
  (project JSON) plus blob locator (revision `assets`).
- **Storage growth.** Storage is append-only. Every save stores a full copy of the
  project JSON. Images are stored once each. Measured growth and costs are in the M3
  report.

## 7. Portability architecture (Milestone 4)

```
 Export (editor)                                   Import (dashboard)
  saved revision ──repo.loadRevision──┐              .openweb file (untrusted, ≤ 33 MiB)
  its images ─────assetRepo.get───────┤                 │ readZipDirectory (structure, no decompression)
                                      ▼                 │ name allowlist · manifest · sizes
            validate again · sniff · hash               │ extractZipEntry (streaming-bounded) · CRC · SHA-256
        ┌──────────────┴──────────────┐                 │ validateProject (ADR 0008) · sniffImage · decode
  buildBackup (.openweb)     generateStaticSite         ▼
  writeZip (deterministic)   (index.html, styles.css,   put_asset × n  (idempotent, own salt)
  self-check readBackup       assets/, manifest, digest) create_site {new siteId, first revision}  ← one atomic commit
        └──────── browser download ───┘                 open the new website
  (nothing written to Holochain)                       (Holochain: own records only; launcher re-validates)

 Preview: generateStaticSite(current edits) → previewDocument → <iframe sandbox="" srcdoc>
```

- **Full formats:** [`formats/`](formats/). **Decisions:**
  [ADR 0012](adr/0012-portable-project-and-static-export-formats.md).
- **Revision lookup performance:** [ADR 0013](adr/0013-revision-lookup-performance.md).
- **The exported website runs with no Holochain, launcher, editor or network.** This was
  tested with both conductors stopped, behind a throwaway loopback static server.

## 8. Publishing (Milestone 5)

**ADR 0014 accepted:**
- The website DNA and app (`openweb_studio`) are unchanged.
- A **separate publishing DNA in its own app** (`openweb_publishing`) is installed
  additively for the **same agent key**.

```
 Browser ──typed endpoints──▶ Launcher ── reads ──▶ website cell (private, per-installation network)
                                   └──── one atomic write ──▶ publishing cell (public releases; local-only
                                                              or explicit synthetic test network)
```

- **Publish:**
  1. `prepare` reads the saved revision and images from the website cell (read-only).
  2. It regenerates the website files with the deterministic exporter and computes the
     fingerprint.
  3. It issues a bound confirmation.
  4. `confirm` commits [site] + release + link + private binding in **one** publishing
     call. Retries replay by op id.
- **Ordering:** the integrity layer rejects branches and stale predecessors
  (agent-activity walk; ADR 0016).
- **Peer receipt:** signed validation receipts from other agents ("Received by N other
  peers").
- **Verification:** `openweb-release-verification/1` (ADR 0017), in the UI, in the CLI
  and as a library. Files never leave the verifier's machine.
- **Lifecycle:**
  - additive install, recorded intent (`publishing.json`), idempotent restarts;
  - disable/enable only. **Never uninstall**: uninstall deletes databases.
- **Future trust records:** separate DNAs referencing public websites and releases
  (ADR 0015).

## 9. Hosting (Milestone 6, development preview) — ADR 0018 (proposed)

```
 Publisher (OpenWeb Studio)                    Host operator (no publisher keys, no projects)
 ┌──────────────────────────┐                  ┌───────────────────────────────────────────────────┐
 │ launcher + conductor     │  publishing      │ hosting publishing peer (own agent; publishing    │
 │ openweb_studio (private) │  network         │ app only; read grant get_release/site_info/       │
 │ openweb_publishing ──────┼──(synthetic)─────┼─ site_history)  ── or the official Holo Edge Node │
 └───────────┬──────────────┘                  │          │ evidence (holochain-agent, ≤15 min)    │
             │ Export → -website.zip (untrusted)│          ▼                                        │
             └────────────────────────────────►│ openweb-host deploy: inspect → authorise → stage  │
                                               │   → rename → record → atomic `active` swap        │
                                               │ <host>/sites/<label>/releases/<digest> (ro)       │
                                               │          │ mounted read-only                      │
                                               │          ▼                                        │
                                               │ Caddy (host process or static-host-image OCI)     │
                                               └──────────┬────────────────────────────────────────┘
                                                          │ plain HTTP (lab only)
                         visitors' browsers ◄─────────────┤
                         openweb-host verify-served ──────┘ (allow-listed origins; per observation)
```

- **Independent of the editor.** Serving needs no OpenWeb Studio, React, GrapesJS or
  conductor. This was tested with the launcher, the authoring conductor and the hosting
  peer all stopped.
- **Provider boundary.** `scripts/hosting/provider.ts` (`HostingProvider`, small).
  Implemented: `local-static`. Catalogue (`shared/hosting-providers.ts`):
  - Export website files: available;
  - Self-hosted server: development preview;
  - Holo Hosting: not available;
  - My HoloPort: not verified.
- **Storage, deployment, verification and delivery stay separate.** A future storage
  network (e.g. Media Core, deferred) would replace only the transfer of the package to
  the host. The signed manifest and the verification stay as they are.
- **Status vocabulary:** `docs/hosting/hosted-content-verification.md` §3–4.
- **Lab topology and isolation:** `docs/hosting/virtual-hosting-laboratory.md`.
