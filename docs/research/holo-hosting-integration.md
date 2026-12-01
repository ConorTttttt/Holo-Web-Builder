# Holo Hosting integration: current state and route (Milestone 6 research)

_Researched 1 December 2026. Detailed evidence:_
- _`holo-static-hosting.md`: native static hosting, sources and revisions §6;_
- _`holochain-native-content-hosting.md`: web bridge / gateway, HWC;_
- _`holoport-compatibility.md`: HoloPort / Holo Node;_
- _`docs/hosting/edgenode-deployment.md`: Edge Node tests;_
- _`docs/hosting/holo-managed-integration.md`: managed service requirements and the
  draft enquiry._

## 1. Capability map

Status vocabulary (owner brief §5):
- **I-P:** implemented and publicly available;
- **I-A:** implemented but requires provider access;
- **X:** experimental (alpha / pre-release);
- **D:** under development;
- **R:** roadmap only;
- **Dep:** deprecated or dormant;
- **U:** unverified.

| Component | Status | Evidence (2026-12-01) |
|---|---|---|
| Holo EdgeNode container | **X** (pre-release tags only; `latest` = `v0.2.0-alpha1`, Holochain 0.6.1-rc.3) | registry tags; image config; `edgenode` releases |
| EdgeNode for Holochain 0.7.0 | **D** (merged recipe `ed76b36`, **no published image**) | `main` Dockerfile; registry |
| EdgeNode for Holochain 0.7.1 | **D** (open PR #152, `7d5ce5b`) | PR list |
| `happ_config_file`, `install_happ`, `list_happs` | **I-P** (`happ_config_file` 0.4.0) | binaries in the image; tested |
| Holo Node OS (Fedora CoreOS ISO) | **I-P** (v1.6.2) | `holo-node-iso` releases |
| Holo Node Manager | **I-P** (v6.2.6) | `node-manager` releases |
| HolOS (buildroot ISO) | **Dep** (superseded by Holo Node OS) | roadmap Q1 2026; `edgenode/holos` |
| HoloPort / HoloPort+ hardware | **U** (no hardware) | — |
| Holo Hosting (managed) | **I-A**: "Start a conversation", "capacity scoped per deployment", no self-service, no price list | holo.host pages |
| "Generalized container hosting" | **I-A / U** (named product, no public interface found) | hosting-services page |
| Static website hosting | **Not available.** Issue #101 closed *not planned* (2026-08-29) | issue API |
| SquashFS archive tool (`holo-cli static-content`) | **Dep** (pack/unpack only; repository idle since 2025-08-07) | `holo-host` source |
| Distributed blob storage | **Dep / D** (blob upload behind a Holo JWT; a decentralised store "started", "work still needed") | `holo-public-api`, #101 |
| HTTP gateway for static content (Allograph NATS gateway) | **Dep / D** (forwards the Holochain HTTP super-protocol only) | `holo-gateway` source |
| Holo Web Bridge (= `holochain/hc-http-gw` 0.4.x) | **I-P** as open source; **I-A** as a Holo service | roadmap "Shipped" Q2 2025; crate |
| Holo Web Conductor (browser extension) | **X** (alpha/beta; Holochain 0.6.1-rc.x line) | README, linker compatibility table |
| h2hc-linker | **X** | README |
| Joining service | **X** | README |
| Allograph infrastructure (NATS, orchestrator, host agent) | **Dep / I-A** (Holo-internal; repository idle since 2025-08) | `holo-host` |
| Cloud Console API / refreshed console | **I-A** (roadmap "Shipped" Q2 2025; no public documentation found) | roadmap |
| DNS and TLS for hosted content | **I-A** ("HTTP gateway and DNS configuration" as a custom service); static-site TLS unresolved in #101 | hosting page, #101 |
| Resource accounting (log-sender → Unyt) | **X** (EdgeNode optional service; "experimental support") | USAGE.md |
| HoloFuel / Unyt | **I-A** ("HoloFuel Network" live Q4 2026, operated by Net Zero FZC) | roadmap. **Out of scope** (no payments) |

**Earlier references re-checked:**
- the 2025 always-on node guide now points to Holo Node OS;
- developer.holochain.org's infrastructure page now uses `kitsune2_bootstrap_srv`
  v0.5.0 behind TLS;
- the packaging page says "Launcher development is on hold".

## 2. The shortest real route to Holo-compatible hosting

1. **Today, implemented and tested:**
   - OpenWeb's static website is served by any static host, and checked against the
     signed release by the host's own publishing peer;
   - the **official Edge Node recipe** (0.7.0 and 0.7.1) runs OpenWeb's publishing hApp
     unchanged, retrieves releases, and can authorise deployments.
2. **When Holo publishes a 0.7.x Edge Node image:** HoloPorts in Edge Node mode can be
   always-on OpenWeb publishing peers. No OpenWeb change is needed.
3. **When Holo opens container hosting** to OpenWeb (or an operator runs Podman on a Holo
   Node): run `static-host-image` there, deployed through the same provider interface.
4. **If Holo ever ships static hosting:** add a provider with a packaging step (e.g.
   SquashFS). The signed files and manifest stay unchanged.

## 3. Reuse rather than build

| Need | Reuse |
|---|---|
| Always-on public-record peer | Holo Edge Node (official) |
| Node OS and fleet management | Holo Node OS + Node Manager |
| Static serving | Caddy (or any web server) |
| Bootstrap/relay | `kitsune2-bootstrap-srv` (official) |
| Read-only HTTP lookups of releases (optional) | `hc-http-gw`, trusted only as `unverified` evidence |
| Verification, packaging, deployment policy | **OpenWeb's own** (`shared/release-verify.ts`, `scripts/hosting/`); nothing equivalent exists upstream |

**Not built:** a storage network, a hosting DNA, a marketplace, payments, a gateway, or
our own fork of any Holo component.
