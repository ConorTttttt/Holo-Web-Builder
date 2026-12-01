# Hosted-content verification: `openweb-hosted-verification/1` (Milestone 6)

**Implementation:**
- `scripts/hosting/hosted-verify.ts`: the library;
- `openweb-host verify-served`: the CLI.

It extends `openweb-release-verification/1` (ADR 0017, `docs/formats/release-verification.md`)
from "files someone gave me" to "files this origin served me".

## 1. Inputs

| Input | Source |
|---|---|
| Origin (`http(s)://host[:port]`) | the person verifying |
| Release evidence | a **Holochain agent of the publishing network**: the verifier's own peer, or the host peer's evidence file. The expected manifest digest comes from here, never from the host |
| Expected network, website, publisher (release optional) | the person's independently established context |

## 2. Procedure

1. **Destination check, before any request.**
   - The origin must be a bare `http(s)` origin: no credentials, path, query or fragment.
   - It must be in the explicitly configured allow-list.
   - In Milestone 6 it must be a **project-owned test host**: `127.0.0.0/8`,
     `localhost`/`::1`, or a `172.16.0.0/12` lab bridge.
   - Otherwise the result is `DESTINATION_REFUSED`, with no request made.
     **Arbitrary internet fetching is not possible.**
2. **Requests.** `GET /`, `GET /openweb-manifest.json`, then `GET` of every path listed in
   the manifest:
   - path segments are percent-encoded;
   - only manifest paths that pass the strict path check are requested;
   - at most 1,000 files.
3. **Every request:**
   - `redirect: manual`: a 3xx is **never followed**. It is reported as `REDIRECT`, or as
     `CROSS_ORIGIN_REDIRECT` when the `Location` leaves the origin;
   - a 5 s timeout (`TIMEOUT`);
   - at most 2 MiB per response and 8 MiB in total (`RESPONSE_TOO_LARGE`; declared and
     streamed sizes are both enforced);
   - `Cache-Control: no-cache` and `Accept-Encoding: identity` are sent. If the host
     compresses anyway, the **decoded** body is verified: this is the representation
     that must equal the exported file bytes.
4. **Per file:**
   - status must be 200 (`HTTP_STATUS`);
   - the media type must match the extension (`WRONG_CONTENT_TYPE`: `text/html`,
     `text/css`, `application/json`, `image/png|jpeg|webp|gif`);
   - size and SHA-256 are recorded.
5. **The root page** (`/`) must be byte-identical to `index.html`
   (`ROOT_DIFFERS_FROM_INDEX`).
6. **Hygiene probes:**
   - `/assets/` must not return a listing (`DIRECTORY_LISTING`);
   - a random missing path must be 404 (`MISSING_NOT_404`). Otherwise a catch-all could
     hide missing files.
7. **Verdict.** The fetched files go through the M5 `verifyWebsiteFiles` and `evaluate`
   with the expected context. Properties 1–8 come out unchanged; the six future
   properties are always `not-implemented`.

## 3. Statuses (the only hosting statuses OpenWeb shows)

| Status | When |
|---|---|
| **Hosted content verified** | conclusion `files-match-authorised-release`, no host issue, no newer release known |
| **Older release hosted** | as above, but the verifier's evidence shows a newer release of the website |
| **Hosted content mismatch** | files differ, missing or unexpected; a release of another website or publisher; or any host issue (wrong type, redirect, listing, wrong status, timeout of a file) |
| **Host unreachable** | neither the root page nor the manifest could be fetched (connection refused, timeout), or the destination was refused |
| **Verification unavailable** | the files could be fetched, but the evidence is insufficient (`source: unverified`, missing site record, …) |

**Every report carries** the origin, `observedAt`, and every response (path, status,
bytes, SHA-256, content type, encoding, cache-control).

## 4. Status vocabulary across the product (owner brief §24)

| State | Evidence that establishes it |
|---|---|
| Saved privately | a confirmed save (M3) |
| Exported | an export of a saved revision (M4) |
| Release recorded | the publishing commit (M5) |
| Validation receipts received | signed receipts from other agents (M5). **Not** proof of ongoing availability |
| Release independently retrieved | a network `get` by another agent (hosting peer or Edge Node) |
| Deployment completed | the `active` switch confirmed by re-reading (deployment-protocol §2.8) |
| Hosted content verified / mismatch / older release hosted / host unreachable / verification unavailable | this document, with origin and observation time |

"Deployment completed" alone **never** shows "hosted". Only an HTTP verification does, and
only for that origin and time. **A local lab address is never described as "public" or
"live".**

## 5. What a pass does not mean (always shown; `HOSTED_LIMITS_TEXT`)

- It applies only to what this verifier received from this origin at the time shown.
- It does not show future availability, or that every visitor receives the same content:
  a host can serve different content to different clients.
- It does not verify domain control, the publisher's real-world identity, or the
  organisation. Nothing about safety is assessed.
- **An exact copy of a website on another origin also passes.** Tested with two isolated
  origins (`docs/milestone-reports/m6-holo-hosting.md` §12). The only defence is checking
  the origin the person expects. Domain binding is future work
  (`docs/research/domain-verification.md`).

**Never displayed:** "Website secure", "Phishing protected", "Verified organisation",
"Verified domain". There is no trust score.
