# ADR 0018: Hosting architecture and the hosting provider interface

- **Status:** proposed (Milestone 6). Owner review required; DECISIONS.md D05 remains
  PROVISIONAL.
- **Date:** 1 December 2026.
- **Context documents:**
  - `docs/research/holo-hosting-integration.md`;
  - `docs/research/holo-static-hosting.md`;
  - `docs/research/holochain-native-content-hosting.md`;
  - `docs/research/holoport-compatibility.md`.

## Context

OpenWeb Studio produces a deterministic static website (`openweb-static-site/1`, ADR 0012)
and records signed releases of its manifest digest on a separate publishing network
(ADR 0014, 0016, 0017). The owner wants websites hosted on Holo-compatible infrastructure
where it is actually supported, without lock-in to any provider.

**Research findings** (1 December 2026, from source, issues, registries and official pages):

- **No static website hosting.** Holo has no static website hosting product or
  deployment interface. Static-site issue #101 was closed *not planned*, and the
  SquashFS/blob fragments have been dormant since 2025-08.
- **No self-service container hosting.** Holo advertises "generalized container hosting"
  without a public self-service interface; access is through "Start a conversation".
- **EdgeNode is real but on an older Holochain.** EdgeNode (OCI container: Holochain
  conductor + tools) is real and runs on Holo Node OS / HoloPorts. Its **published** image
  bundles Holochain **0.6.1-rc.3**. The 0.7.0 and 0.7.1 recipes exist in the repository
  but are unpublished.
- **The web bridge requires trusting the operator.** Holo Web Bridge
  (= `hc-http-gw`) exposes allow-listed zome calls as unsigned JSON.
- **Holo serves its own static files conventionally.** Holo's own reference deployment
  serves the UI and bundle from Cloudflare Pages, i.e. conventional static hosting.

## Options evaluated

Scale: ● good, ◐ partial, ○ poor or unavailable.

| Criterion | A. Conventional host + Holochain records | B. Native Holo static hosting | C. OCI static-host container (Holo container hosting later) | D. Holochain-native content + gateway |
|---|---|---|---|---|
| Available now | ● | ○ not offered | ● locally; ◐ on Holo (needs Holo access) | ◐ gateway exists; content DNA would be new |
| Fits the OpenWeb export unchanged | ● | ◐ SquashFS wrapper possible | ● | ○ files become entries |
| Deployment complexity | low | unknown | low to medium | high |
| Resources | small (measured: Caddy host process ≈ 50 MB RSS; static-host container ≈ 11–12 MiB cgroup memory) | unknown | tiny + container runtime | a conductor per gateway; every validating authority stores every file |
| Delivery performance | static file speed | unknown | static file speed | a zome call per request |
| Browser / search engine | ● plain HTTP(S) | ● presumably | ● | ◐ gateway URLs |
| Security | small surface (no admin API, read-only content) | unknown | same as A, plus container isolation | gateway and admin credentials in the request path |
| Privacy | host sees visitors (like any web host) | same | same | same, plus the gateway operator |
| Content verification | ● independent HTTP verification against the signed digest | ● same verifier | ● same | ◐ only trusted if a Holochain agent checks |
| Availability | per host; several hosts are independent copies | unknown | per container | per gateway + DHT |
| Operator independence | ● any web server | ○ Holo only | ● any OCI runtime | ◐ |
| Cost | lowest | unknown pricing | low | highest |
| Long-term maintenance | low | depends on Holo | low | high |

## Decision (proposed)

1. **Now: A + C.**
   - **Who checks.** The host operator runs a **hosting publishing peer**: an
     independent agent on the publishing network, holding only the publishing app.
   - **What is checked.** Before activation the host verifies every package against
     the signed release (`scripts/hosting/package.ts`).
   - **How it is stored and served.** It then stores it immutably
     (`release-store.ts`) and serves it with Caddy, either on the host or in the
     reproducible `static-host-image`.
   - **After deployment.** Served content is verified independently over HTTP
     (`hosted-verify.ts`).
2. **Holo's role now: an always-on publishing peer (EdgeNode).** It adds independent
   availability of the **release records**, not of the website files. This needs a
   0.7.x EdgeNode image (§Consequences).
3. **Later, only when Holo offers it:**
   - deploy the same `static-host-image` through Holo's container hosting (C), or adopt a
     native static product (B);
   - either is added as a new provider behind the same interface, with a
     provider-specific packaging step if needed;
   - **the export format and manifest never change for a provider.**
4. **D is not pursued.** A gateway may later expose **read-only release evidence**
   (`get_release`, `site_info`, `site_history`). Its answers stay `unverified` until signed
   records are returned and checked.

## Provider interface (small by design)

`scripts/hosting/provider.ts`:

```ts
interface HostingProvider {
  capabilities(): ProviderCapabilities;
  prepare(label, packageBytes, evidence, expected, opts?): Promise<PrepareResult>;  // verify + authorise
  deploy(prepared): Promise<{ stored; activated; previous }>;                        // store + activate
  status(label): DeploymentStatus;
  endpoint(label): string | null;
  rollback(label, digestOrRelease): Promise<{ previous; active }>;
  verifyServed(label, evidence, context): Promise<HostedReport>;                     // independent HTTP check
}
```

- **Out of scope:** payments, marketplaces, accounts, storage networks and DNS/TLS. Each
  needs its own review.
- **Inputs.** The interface takes the **evidence of the host's own peer** and the
  operator's **expectation**. Neither comes from the package.
- **Catalogue.** `PROVIDER_CATALOGUE` lists:
  - Holo Hosting: *not available*;
  - My HoloPort: *unverified*;
  - Self-hosted server: *development preview*;
  - Export website files: *available*.

## Consequences

- OpenWeb websites can be hosted today by anyone with a static web server, without
  OpenWeb Studio, React, GrapesJS or any conductor. This was tested with every OpenWeb
  and Holochain process stopped.
- **Browser-level consistency during activation is not guaranteed.** Measured: one page
  view can get the new stylesheet with the old HTML (`docs/hosting/deployment-protocol.md`
  §6). Fixing it would need release-specific URLs, which is a hosting layout or export
  change. It is **not made** without separate approval.
- **The published Edge Node image cannot serve as an OpenWeb peer yet.** Its conductor
  is 0.6.1-rc.3:
  - it installs the bundle, but derives another DNA hash, so it is another network;
  - the hdk 0.7.1 WASM does not load (missing host import).

  The **official 0.7.0 and 0.7.1 recipes**, built locally and unmodified, work
  (E2, E3). Upstream needs to publish a 0.7.x image; PR #152 (0.7.1) is open. OpenWeb is
  **not** downgraded, and no conductor fork is introduced.
- **Domain, TLS, organisation identity, revocation and safety** remain outside the
  verified properties.
