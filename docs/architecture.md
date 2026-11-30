# Architecture

_Status: Milestone 1 (scaffold + real Holochain connectivity). Components marked
**planned** do not exist yet._ The authoritative plan is
[`plan/m0-technical-discovery-plan.md`](plan/m0-technical-discovery-plan.md), as amended by
[`plan/2026-11-30-implementation-authorisation.md`](plan/2026-11-30-implementation-authorisation.md).

## 1. Layers and separation of concerns

| Concern | Component | Status |
|---|---|---|
| Visual editing | React + GrapesJS core shell (`ui/`) | planned (M2) |
| Application state | UI state + typed repository interfaces `ProjectRepository`, `ReleaseRepository`, `AssetRepository`, `WebsiteExporter` | planned (M2) |
| Holochain persistence | DNA `site_builder`: integrity zome `site_builder_integrity`, coordinator zome `site_builder` | **scaffolded; M1 connectivity extern only** |
| Media storage | `AssetRepository` → private `AssetBlob` entries (replaceable) | planned (M3) |
| Website generation | `WebsiteExporter` (deterministic files + manifest) | planned (M4) |
| Publishing | public `PublishedSite` / `Release` records | planned (M5) |
| Public delivery | independent Caddy process serving exported files | planned (M6) |
| Dev runtime | `scripts/lib/dev-runtime.ts` (conductor + bootstrap/relay lifecycle) | **implemented (M1)** |

## 2. Runtime topology (Milestone 1, as tested)

```
 scripts/m1-smoke.ts  (Node 24, @holochain/client 0.21.1)      [privileged dev side]
   │  AdminWebsocket  ws://127.0.0.1:<admin>   Origin: openweb-dev-launcher (only)
   │  AppWebsocket    ws://127.0.0.1:<app>     Origin: openweb-m1-smoke-client (only)
   │                  + single-use token (30 s) + signed calls with a capability
   │                    listed to [site_builder, ping], revoked at session end
   ▼
 holochain 0.7.1  (project-owned process, config written by dev-runtime.ts)
   data:      .dev/r/<id>/c/            (gitignored)
   keystore:  in-process Lair, random per-run passphrase via stdin (never logged)
   network:   bootstrap_url = relay_url = http://127.0.0.1:<port>  (loopback only)
   ▼
 kitsune2-bootstrap-srv 0.5.2 (project-owned, 127.0.0.1, embedded iroh relay)
```

Optional isolation: the whole stack runs inside `unshare --user --map-root-user --net`
(loopback-only network namespace). See ADR 0006.

## 3. Trust boundaries and security controls

**A. Browser/UI ↔ privileged dev runtime** (UI from M2)
- The admin interface is never exposed to web content. Its `allowed_origins` is a single
  non-browser origin, and the admin port binds to loopback.
- App interfaces are attached per session with a single allowed origin and accept only
  single-use tokens with 30 s expiry.
- Signing capabilities use `GrantedFunctions::Listed` (never `All`), are assigned to one
  session signing key, are revoked when the session ends, and are held in memory only.
- **Error hygiene (required for M2):** conductor error strings can include sensitive
  material. Observed: `Call was not authorized with reason BadCapGrant, cap secret Some(<secret>) …`.
  The launcher and UI must map conductor errors to typed, plain-language errors and must
  never display or log raw conductor messages.

**B. Conductor ↔ network**
- Development and test networks use only project-owned loopback bootstrap/relay services
  and a random network seed per run. Public endpoints are refused by `writeConductorConfig`.
- **Known limitation:** kitsune2 0.5.4's iroh endpoint binds UDP on `0.0.0.0` / `[::]`
  (no bind-address option). TCP listeners are loopback-only (verified by the socket audit).
  For strict isolation, use the network namespace.

**C. Integrity validation (DNA)**
- Current rules (M1): the scaffold's placeholder rejects all app entries and links, which
  is acceptable because none are defined yet. Deletes are rejected **except** an author
  deleting their own `CapGrant` (ADR 0004). That rule uses public action metadata only.
- Planned rules (M3/M5) are specified in [`schema.md`](schema.md).

**D. Exported website ↔ public** (M4–M6): planned. Allowlist serializer, CSP, sandboxed
preview, independent static server.

## 4. Privacy notes (current facts)

- Every action on a source chain is public metadata: author key, timestamp, sequence
  number and entry type. This includes the `CapGrant` and `Delete` actions created by dev
  sessions and, from M3, the actions for private draft entries. **Private entries hide entry
  content only.** They do not hide activity or provide anonymity.
- The DNA contains no local filesystem paths or usernames (ADR 0005).

## 5. DNA hash and migration

- Current DNA hash (M1): `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j`.
- Any integrity zome change, integrity dependency change, or `dna.yaml` change produces a
  new DNA hash and therefore a new, incompatible network. Until the schema is reviewed, all
  networks are throwaway (random network seeds) and hold synthetic data only.
- The DNA hash is reproducible across checkout paths on this toolchain (ADR 0005).
