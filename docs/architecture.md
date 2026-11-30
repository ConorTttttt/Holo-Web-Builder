# Architecture

_Status: Milestone 2 (visual editor foundation + development launcher). Components marked
**planned** do not exist yet._ Governing documents: [`plan/m0-technical-discovery-plan.md`](plan/m0-technical-discovery-plan.md),
amended by [`plan/2026-11-30-implementation-authorisation.md`](plan/2026-11-30-implementation-authorisation.md)
and [`plan/2026-11-30-milestone-2-authorisation.md`](plan/2026-11-30-milestone-2-authorisation.md).

Related: [frontend architecture](frontend-architecture.md) · [editor integration](editor-integration.md) ·
[design system](design-system.md) · [launcher security](security/dev-launcher.md) ·
[project validation](security/project-validation.md) · [error handling](security/error-handling.md) ·
[known limitations](security/known-limitations.md).

## 1. Layers and separation of concerns

| Concern | Component | Status |
|---|---|---|
| Visual editing | React + GrapesJS core 0.23.9 (`ui/src/editor`) | **implemented (M2)** |
| Application state | `App`, connection state machine, temporary workspaces (explicit, in memory) | **implemented (M2)** |
| Project data contract | schema v1 + validation boundary (`ui/src/project`) | **implemented (M2)** |
| Typed interfaces | `ProjectRepository`, `AssetRepository`, `WebsiteExporter`, `ReleaseRepository` (`ui/src/domain`) | **defined (M2)**; M2 adapters report "not available" |
| Holochain persistence | DNA `site_builder`: integrity + coordinator zomes | M1 connectivity (`ping`) only; drafts **planned (M3)** |
| Media storage | `AssetRepository` → private `AssetBlob` entries (replaceable) | planned (M3) |
| Website generation | `WebsiteExporter` (deterministic files + manifest) | planned (M4) |
| Publishing | public `PublishedSite` / `Release` records | planned (M5) |
| Public delivery | independent Caddy process | planned (M6) |
| Dev launcher | `scripts/launcher/` (development only) | **implemented (M2)** |
| Dev runtime | `scripts/lib/dev-runtime.ts` | implemented (M1, shutdown hook added in M2) |

## 2. Runtime topology (Milestone 2, as tested)

```
 Browser tab  http://127.0.0.1:<port>      (CSP: script/connect 'self'; no CORS)
   React UI + GrapesJS canvas (about:blank iframe, inherits CSP)
   holds only an in-memory session token
        │ POST /api/{session,status,holochain/ping,session/end}
        │ exact Host + exact Origin + application/json + Bearer
 ───────┼──────────────────────────────────────── trust boundary A
 Dev launcher (Node 24, scripts/launcher/main.ts)            [privileged, dev only]
   serves ui/dist · single-use launch link · session store (hashes, memory)
   holds signing key + cap secret (memory) · maps all errors to AppError
        │ AdminWebsocket  Origin "openweb-dev-launcher"      (non-browser origin)
        │ AppWebsocket    Origin "openweb-dev-launcher-app"  + single-use 30 s token
        │ signed calls; grant Listed [site_builder.ping], revoked + verified on stop
        ▼
 holochain 0.7.1 (project-owned) · data .dev/launcher/c (persistent) · in-proc Lair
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

**E. Integrity validation (DNA)**: unchanged since M1 (scaffold placeholder plus the
`CapGrant` self-delete rule, ADR 0004). The M3 rules are specified in [`schema.md`](schema.md).

**F. Exported website ↔ public** (M4–M6): planned.

## 4. Privacy notes (current facts)

- Every action on a source chain is public metadata (author key, timestamp, sequence,
  entry type). This includes the `CapGrant`/`Delete` actions created by launcher sessions.
  Private entries (M3) hide content only, not activity, and do not provide anonymity.
- The UI stores nothing in localStorage, sessionStorage or cookies (tested).
- No telemetry: GrapesJS telemetry is disabled and CSP blocks any non-self connection.
  Browser tests fail on any request that leaves 127.0.0.1.
- The DNA contains no local paths or usernames (ADR 0005).

## 5. DNA hash and migration

- DNA hash (unchanged since M1, re-verified after the project move):
  `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j`.
- Milestone 2 made **no** integrity-zome, integrity-dependency, `dna.yaml` or build-flag
  changes.
- The persistent dev conductor in `.dev/launcher` uses a random per-install network seed.
  The first integrity change in M3 makes it incompatible; delete `.dev/launcher` then
  (it holds only synthetic data).
