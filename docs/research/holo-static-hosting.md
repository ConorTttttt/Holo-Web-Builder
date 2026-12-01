# Holo native static website hosting: current state (Milestone 6 research)

_Researched 1 December 2026 from source code, issues, releases, the container registry and
official web pages. Nothing here relies on announcements alone. Exact revisions are in §6._

## 1. Answer in brief

**There is no Holo static website hosting product or interface that OpenWeb Studio can use
today.**
- The tracking issue, `Holo-Host/edgenode#101` "Static Site Hosting", was **closed as
  _not planned_** on 2026-08-29 by Holo's issue-tracker bot (`state_reason: not_planned`).
  It has no linked pull request and no closing comment.
- The publicly visible implementation pieces are fragments in `Holo-Host/holo-host`, a
  repository whose last commit is **2025-08-07** (15 months ago):
  - a SquashFS pack/unpack command;
  - a JWT-authenticated blob-upload endpoint on Holo's centralised public API.
- No public code serves a SquashFS archive over HTTP.
- No supported deployment API, CLI, account flow, domain or TLS process exists for static
  sites.
- Holo's own product pages list **EdgeNodes, "generalized container hosting" and the Holo
  Web Bridge**. Static websites are not mentioned. The only route offered is "Start a
  conversation"; there is no self-service sign-up and no price list.

## 2. The 14 questions (owner brief §6)

| # | Question | Finding (evidence) |
|---|---|---|
| 1 | Is a static website hosting product available? | **No.** Not on holo.host product, hosting-services or roadmap pages (fetched 2026-12-01). Issue #101 closed *not planned*. |
| 2 | Can website archives be uploaded? | **Not by an outside user.** `POST /protected/v1/blob` (`holo-host/rust/holo-public-api/src/controllers/blob/create.rs`) needs a Holo-issued JWT with the `blob.Create` permission. It stores a BLAKE3-addressed blob plus MongoDB metadata. No public deployment of it is documented, and no account process exists for outside users. |
| 3 | Accepted archive / storage formats | SquashFS through `holo-cli static-content pack` (`rust/holo-cli/src/static_content.rs`, `rust/util_libs/squashfs`, backhand crate). A `--fallback` argument is parsed and ignored. Blobs are opaque bytes. |
| 4 | Upload or deployment CLI? | `holo-cli static-content pack|unpack` builds or extracts an archive locally. It has no upload or deploy command. |
| 5 | Supported API? | None for static sites. The workload model (`WorkloadManifest` in `rust/util_libs/db/src/schemas/workload.rs`) has `None`, `ExtraContainerPath`, `ExtraContainerStorePath`, `ExtraContainerBuildCmd` and `HolochainDhtV1`. **There is no static-content variant.** |
| 6 | Files stored across independent Holo nodes? | Not implemented. The #101 discussion (2025-11-21) describes a "decentralised, content addressable, object store" as *started* with "work … still needed". |
| 7 | HTTP routing | The designed path is: public HTTP→NATS gateway, then the node agent, then a local HTTP server (#101 comment). `holo-gateway/src/routes/gateway.rs` forwards only the `HolochainHTTP` super-protocol, not static content. |
| 8 | Domains | Unresolved in #101 ("we need to clarify … user experience"). Holo's hosting page lists "HTTP gateway and DNS configuration" as a custom service. |
| 9 | HTTPS certificates | Unresolved in #101 (TLS at the gateway; the owner provides keys, or ACME through Holo). |
| 10 | Updates and rollback | No implementation found. |
| 11 | Deployment ownership | A Holo account JWT, for the blob API only. No cryptographic binding to content publishers. |
| 12 | Capacity and availability | No implementation for static content. EdgeNode resource accounting (log-sender → Unyt) covers hApp conductors. |
| 13 | Managed account required? | The only upload path is behind Holo's account system. No self-service sign-up exists ("Start a conversation"). |
| 14 | Can operators run it independently? | The pieces that exist (pack/unpack, blob API) are public source, but `holo-host` has **no licence file** (reuse rights are unclear), and there is **no serving component** to run. |

## 3. What Holo's own reference deployment does with static files

`edgenode/deploy/DESIGN.md` (at `ed76b36`) is Holo's infrastructure-as-code reference for a
hApp:
- the **UI and `.happ` bundle are hosted on Cloudflare Pages**;
- the joining service and log collector run on Cloudflare Workers;
- EdgeNode containers run on Hetzner VMs.

Holo's current reference architecture therefore serves static web content from
**conventional static hosting**, with Holochain nodes alongside. That is OpenWeb's Option A/C.

## 4. Compatibility of OpenWeb's export with SquashFS (if it is ever offered)

The format conversion itself would be safe. Wrapping `openweb-static-site/1` in SquashFS
would not change a single signed byte:
- The archive holds the same files at the same relative paths: `index.html`,
  `styles.css`, `assets/<sha256>.<ext>` and `openweb-manifest.json`.
- The manifest digest is computed over `openweb-manifest.json`, which lists sizes and
  SHA-256 of each file. A container format does not enter the digest.
- A host can therefore verify after unpacking, exactly as `scripts/hosting/package.ts`
  does for ZIP.

Two observations about the `holo-host` SquashFS code (at `5a34461`, not a security review):
- `unpack_archive` builds output paths by string concatenation of archive paths
  (`format!("{}{}", output_path, package_file)`), with no path validation of its own.
  **Not tested:** whether the `backhand` reader already rejects or normalises `..`
  components. Until that is shown, a host should validate paths first, as OpenWeb's ZIP
  reader does.
- `create_archive` uses `file.replace(&source_dir, "")`, which also rewrites any later
  occurrence of the source path inside a file name.

**Recommendation:** do not adopt SquashFS until Holo publishes a supported pipeline that
consumes it. If one appears, add a provider-specific *packaging step*. Never change
OpenWeb's export format or manifest for it.

## 5. What does exist and is usable

| Component | Status | Usable for OpenWeb now? |
|---|---|---|
| EdgeNode container (`ghcr.io/holo-host/edgenode`) | Implemented, public, pre-release tags (`v0.2.0-alpha1`) | Yes, as an always-on **publishing peer** for Holochain data. See `edgenode-deployment.md` for the version gap. |
| "Generalized container hosting" (holo.host) | Named on the product page; no public deployment interface found | Not without Holo involvement (`holo-managed-integration.md`) |
| Holo Web Bridge | Product page entry; on the roadmap as Q2 2025 "Shipped". The public implementation is `holochain/hc-http-gw` | For read-only zome calls; trust is in the gateway operator (`holochain-native-content-hosting.md` §3) |
| Holo Node OS / Node Manager | Implemented (`holo-node-iso` v1.6.2, `node-manager` v6.2.6) | It runs the EdgeNode image under Podman Quadlet. Physical hardware: unverified |
| SquashFS pack/unpack, blob API | Dormant fragments | No |

## 6. Sources and exact revisions (all fetched 2026-12-01)

| Source | Revision / version | Date |
|---|---|---|
| github.com/Holo-Host/edgenode `main` | `ed76b36f0e09d6e20feaa6bf0b4adac5b2d8d2e6` | 2026-10-06 |
| edgenode PR #152 `bump-hc-7.1` (open) | `7d5ce5b` | 2026-11-05 |
| edgenode issue #101 | closed `not_planned` | 2026-08-29 |
| github.com/Holo-Host/holo-host `main` | `5a34461adbdbffd8f4ebb8314bd217525c21f5b2` | 2025-08-07 |
| github.com/Holo-Host/node-manager | `5063276e2319f2a49be40b2a321ca6137bdf5102`, release v6.2.6 | 2026-11-23 |
| github.com/Holo-Host/holo-node-iso | `8b5527113638f12be336f839ceebebe1606b82f4`, release v1.6.2 | 2026-07-09 |
| github.com/Holo-Host/holo-web-conductor | `0c391226e78769d44ccb4661881ed8998b15f903` | 2026-08-28 |
| github.com/Holo-Host/h2hc-linker | `cab242d32c988fe5e4e9fd06ebc82ed043541aa2` | 2026-08-28 |
| github.com/Holo-Host/joining-service | `10240f95545477c954ab7aa1ae230c965bceec12` | 2026-10-30 |
| github.com/holochain/hc-http-gw | `8556a11e3f09f5a59ca2c2b86d7871ddf0c6a251`, tag v0.4.1 | 2026-11-10 |
| holo.host, /product/hosting-services/, /product/roadmap/, /resources/always-on-holochain-node-guide/ | no page dates shown | fetched 2026-12-01 |
| developer.holochain.org running-network-infrastructure, packaging-and-distribution | no page dates shown | fetched 2026-12-01 |

**Not accessible:** `Holo-Host/holo-host-private#214`, the detailed static-hosting plan
that #101 refers to, is private. Its contents are unknown. This is listed in the enquiry
(`docs/hosting/holo-managed-integration.md` §5).
