# Holochain-native public content and HTTP gateways (Milestone 6 research)

_Option D of ADR 0018, and the owner brief §20 (Holo Web Bridge / HTTP gateway).
Researched 1 December 2026; revisions in `holo-static-hosting.md` §6._

## 1. Option D in one paragraph

Website files would be stored as public Holochain entries, or in content storage
associated with a DNA, and browsers would reach them through an HTTP gateway.

**Not recommended now.** It would add:
- a new public content DNA (excluded in M6);
- storage and replication overhead: each file held by every validating authority, with a
  4 MB entry limit (`ENTRY_SIZE_LIMIT`, holochain_integrity_types 0.7.1);
- a gateway in the delivery path of every page view.

It would give **no integrity guarantee to an ordinary browser** beyond what the static
host already gives. The browser trusts whichever server answers either way. The existing
architecture already gives verifiers what Option D would: a signed manifest digest on the
publishing network. A future content-addressed storage network (Media Core, deferred by
the owner) fits behind the same boundary (ADR 0018 §5).

## 2. Holo Web Bridge = the Holochain HTTP Gateway

- **Name.** holo.host calls it "Holo Web Bridge": "HTTP endpoints that make your DHT data
  readable by any browser". The roadmap lists "Web Bridge" as shipped in Q2 2025.
- **Implementation.** The public implementation is `holochain/hc-http-gw` (crate
  `holochain_http_gateway`, v0.4.x for Holochain 0.7.x; tag v0.4.1, `8556a11`,
  2026-11-10).
- **Packaging.** It is **not** bundled in the EdgeNode image. The `gw` block of an
  EdgeNode hApp config file (`enable`, `allowedFns`, `dnsProps`) is not read by
  `install_happ`.

**Behaviour** (from `spec.md` and the README):

| Aspect | hc-http-gw 0.4.x |
|---|---|
| Request | `GET /{dna-hash}/{coordinator-id}/{zome}/{fn}?payload=<base64url JSON>`; other methods 405 |
| Exposure | Allow-listed apps (`HC_GW_ALLOWED_APP_IDS`) and functions per app (`HC_GW_ALLOWED_FNS_<app>`). Nothing is exposed by default; `*` exposes all functions of an app |
| Authentication | None for HTTP clients. The gateway signs zome calls itself (`ClientAgentSigner`), with credentials it authorises through the conductor's **admin** API |
| Limits | Payload 10 KiB (`HC_GW_PAYLOAD_LIMIT_BYTES`), zome-call timeout 10 s, at most 50 app connections. **No rate limiting.** |
| Response | 200 with the zome function's return value as JSON; 400/403/404/405/500 as JSON errors |
| Network | Whatever the conductor it is attached to is configured for |

## 3. Can a verifier trust a gateway response?

**No, not by itself.**
- The response is the JSON the gateway produced. It carries no signature that binds it to
  a Holochain record. A gateway operator, or anyone on the path without TLS, can return
  any `author`, `manifest_digest` or history.
- OpenWeb's verifier already models this. Evidence with `source: "unverified"` is never
  treated as a valid signed release (`shared/release-verify.ts`, property 3
  `UNVERIFIED_SOURCE`). The test "without evidence from a Holochain agent, verification
  is unavailable" in `scripts/hosting/hosted-verify.test.ts` shows that this still holds
  for hosted content.

**What would make gateway responses checkable** (future work; needs approval because it
changes the publishing coordinator, though not the DNA's integrity):
1. A read function that returns the **raw signed action and entry**: `Record`, including
   `signature` and the serialized action.
2. An independent verifier would then:
   - recompute the action hash;
   - check the Ed25519 signature against the author key embedded in the action;
   - check that the entry hash matches.

   That proves authorship and content of **that record**. Until then, trust rests with
   the gateway operator.
3. Even then, a gateway can **withhold** newer releases (a freshness attack). Completeness
   and currency still need a Holochain agent's view, or several independent gateways.

**Do not expose through any gateway:**
- the private website app;
- `publish`;
- admin APIs;
- `my_publication(s)`, which return private bindings.

The functions that could be safely exposed are `get_release`, `site_info` and
`site_history`. They are read-only and return public data.

## 4. Static site availability versus the gateway

Static files are served by an ordinary web server and **do not depend on any gateway**.
This is tested:
- authoring launcher stopped;
- hosting peer stopped;
- Edge Node stopped.

See `docs/milestone-reports/m6-holo-hosting.md` §9. A gateway would only add an optional
public way to *look up* release evidence.

## 5. Holo Web Conductor (HWC) and h2hc-linker

- **HWC** (`Holo-Host/holo-web-conductor`, alpha, CAL-1.0) is a browser **extension** that
  runs zero-arc Holochain agents and reaches the DHT through `h2hc-linker`.
- **Holochain version.** The linker's compatibility table lists Holochain 0.6.1-rc.x for
  v0.1.x.
- **Not suitable as a dependency for OpenWeb visitors:**
  - visitors must not need an extension (owner brief §11);
  - it is alpha;
  - its Holochain line (0.6.x) is not OpenWeb's (0.7.1).
- **Possible future role:** a browser-side verifier for people who opt in. It is listed
  in `docs/research/openweb-trust.md` §6 (browser verification); nothing is implemented.
