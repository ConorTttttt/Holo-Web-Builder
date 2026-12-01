# Managed Holo Hosting: what deployment would require (Milestone 6)

_No account was created, no terms were accepted, nothing was provisioned, paid for or
deployed publicly. Everything below comes from public sources (1 December 2026) and the
lab tests. Unknowns are marked as such._

## 1. Findings per topic (owner brief §21)

| Topic | What is known | Source | Status |
|---|---|---|---|
| Supported deployment interface | None public for static sites. For hApps: an Edge Node operator runs `install_happ` with a config file supplied by the app developer ("send the file to the operator or put it on the internet") | USAGE.md | known |
| Account requirements | Managed hosting is arranged by "Start a conversation". A "Cloud Console" with accounts and API keys is listed as shipped (Q2 2025); no public documentation was found | holo.host, roadmap | **unknown details** |
| Authentication | The Holo public API uses JWTs with permissions (`blob.Create` …) | `holo-public-api` source (dormant) | unknown for the current service |
| Application / container registration | Allograph workloads (`WorkloadManifest`): HolochainDhtV1 and extra containers, no static variant. Status of Allograph unclear (repository idle since 2025-08) | `holo-host` | **unknown** |
| Accepted content packages | `.happ` / `.webhapp` URL + optional SHA-256 (Edge Node). Static: none | USAGE.md, #101 | known |
| Provisioning | Holo-operated Edge Node VMs (Hetzner) via OpenTofu in Holo's reference design | `deploy/DESIGN.md` | known (Holo-internal) |
| Persistent storage | `/data` volume per Edge Node | Dockerfile | known |
| Gateway routing / public endpoint | Holo Web Bridge for zome calls; HTTP gateway and DNS "configuration" offered as a service | holo.host | details unknown |
| Custom domains, HTTPS | Not documented for static content (#101 open questions) | #101 | **unknown** |
| Updates, rollback | Edge Node: `uninstall_happ` / reinstall. **Uninstalling deletes the cell's data in 0.7.x** (CLAUDE.md M5 invariant) | happ_tool, M5 | known risk |
| Replication, failover | Several Edge Nodes per hApp (DHT replication). No HTTP failover for static content | DESIGN.md | known |
| Monitoring | log-sender reports (Unyt), Node Manager UI | USAGE.md, node-manager | known |
| Resource limits | Not published | — | **unknown** |
| Pricing | "We scope capacity per deployment rather than publishing a price list" | hosting page | known: none public |
| Payment / accounting | HoloFuel network (Net Zero FZC), Unyt agreements, log-sender | roadmap, USAGE.md | known, out of scope |
| Operator participation | Holo Node OS + Node Manager (Edge Node or Wind Tunnel mode); hosts earn HoloFuel (Q3 2026 "community tested") | holo-node-iso, roadmap | known |
| Acceptable use, abuse handling | Not found | — | **unknown** |
| Self-hosted equivalent | **Yes, for the publishing peer** (Edge Node, tested E2/E3). For static serving: OpenWeb's own `static-host-image` | lab | tested |
| Developer programme | None found; Telegram support group and live-support booking linked from the README | edgenode README | known |

## 2. Exact next integration step

1. **Owner decision:** whether to contact Holo (draft enquiry below). Nothing has been sent.
2. **Technical, after Holo's answer:**
   - **if container hosting is offered:** add a `holo-container` provider that pushes
     `static-host-image` + `sites/` to it, keeping verification on OpenWeb's side;
   - **if only Edge Nodes:** run OpenWeb publishing peers on Holo-operated Edge Nodes once
     a 0.7.x image exists, and keep static serving on independent hosts.

## 3. Access needed

- Holo account or console access, API documentation, and terms (acceptable use, data
  handling, abuse).
- A synthetic, non-public test environment (or permission to run their images against a
  private bootstrap/relay).
- Pricing for a small static site, plus a publishing peer.

## 4. Provider-specific security requirements we would set

- **Holo never receives:** publisher keys, `.openweb` projects, launcher credentials or
  private website data. It receives only the verified website files and the public
  publishing hApp.
- **Deployment credentials** (API keys) would be held by the host operator, never in
  OpenWeb Studio's browser UI (ADR 0007 pattern).
- **Served content** is independently verified over HTTP after every deployment.
- **Advisories:** conductors exposed to public networks need the advisory fixes first.

## 5. Draft technical enquiry to Holo's developers (NOT SENT; owner approval required)

> **Subject: Questions about hosting static websites with verifiable releases on Holo
> infrastructure**
>
> Hello Holo team,
>
> We are building an open-source website builder on Holochain 0.7.1. Each website is a
> small static site (HTML, CSS, images, ≤ 5 MiB) whose exact files are described by a
> SHA-256 manifest. The publisher signs a release record of that manifest on a separate
> Holochain publishing DNA. Any host can verify a package against the signed release
> before serving it.
>
> We tested your Edge Node in an isolated lab. Your official Dockerfile at `main`
> (`ed76b36`, Holochain 0.7.0) and PR #152 (`7d5ce5b`, 0.7.1), built locally, installed our
> publishing hApp with `install_happ` and retrieved releases from our 0.7.1 peers. We have
> some questions:
>
> 1. **0.7.x images.** The published `ghcr.io/holo-host/edgenode:latest` (`v0.2.0-alpha1`,
>    2026-04-23) still contains Holochain 0.6.1-rc.3. It installs a 0.7 hApp bundle, but
>    derives a different DNA hash, and the hdk 0.7 WASM fails to load (missing
>    `__hc__get_init_properties_1`). When will a 0.7.x image be published, and will Holo
>    Nodes (Node Manager `latest-hc…` resolution) move to it?
> 2. **Static hosting.** Issue #101 "Static Site Hosting" was closed as *not planned* on
>    2026-08-29. Is static website hosting planned in another form? Is the SquashFS /
>    blob work in `holo-host` (last commit 2025-08-07) still maintained? Can we see the
>    plan in `holo-host-private#214`?
> 3. **Container hosting.** holo.host mentions "generalized container hosting". Is there
>    a deployment API or console for third-party OCI images? We would deploy a ~90 MB,
>    non-root, read-only Caddy image serving verified files. What are the account,
>    resource limits, networking (public HTTP/HTTPS, custom domains, TLS) and pricing
>    model?
> 4. **Private networks.** `init.sh` overwrites the conductor config from the image
>    template on every start, with public dev-test bootstrap/relay defaults. Is there a
>    supported way to set a private bootstrap/relay (an environment variable or mounted
>    template) for production Edge Nodes?
> 5. **Config file validation.** `happ_config_file` 0.4.0 rejects
>    `modifiers.properties` objects ("expected a string"), while USAGE.md says "any json
>    value". Which is intended? Note also that `install_happ` builds a command from
>    `economics.*` values and runs it with `eval`, so config files can execute commands
>    in the container. Is it intended that config files are trusted?
> 6. **Web Bridge.** Is the Holo Web Bridge `hc-http-gw` 0.4.x? Can it return the raw
>    signed `Record` (action + signature), so that clients can verify responses rather
>    than trust the gateway operator?
> 7. **Security advisories.** The 0.7.x conductors bundle noq-proto 1.1–1.2 and SQLite
>    3.46.1. Is an Edge Node release with the upstream fixes planned?
> 8. **Acceptable use and abuse.** What content policy, abuse handling and takedown
>    process applies to hosted content?
>
> We are not asking for an account at this stage. We want to understand the supported
> integration path before building against it.

(The owner decides whether, when and how to send this. Any personal or organisational
details are added by the owner.)
