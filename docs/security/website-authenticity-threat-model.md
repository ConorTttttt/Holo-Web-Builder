# Website authenticity: preliminary threat model

_Milestone 5 architecture gate, 1 December 2026. Preliminary. It covers the signed
publication design (ADR 0014) and the future authenticity capability (ADR 0015,
provisional name "OpenWeb Trust")._

## 1. Scope and assets

**Assets:**
- the public website identity (`PublishedSite` hash);
- the publisher key;
- release records;
- website files;
- the person's private drafts;
- **a visitor's correct judgement of who published what**.

**Out of scope for M5:**
- hosting;
- domains and DNS;
- browsers;
- reputation systems.
Their threats are listed to show what M5 does **not** solve.

## 2. Security properties M5 provides (and nothing more)

| ID | Property | Basis |
|---|---|---|
| P1 | A release record was authored by the holder of agent key K, and has not been altered | Holochain action signatures, validated by every peer |
| P2 | A release belongs to site S, and S was created by K; a release's `previous` is K's earlier release of S | publishing integrity validation (ADR 0014 §7) |
| P3 | A set of files matches release R exactly: every file, size and hash; nothing extra or missing | `openweb-release-verification/1` + deterministic manifest |
| P4 | Published records cannot be silently rewritten | immutability rules; content-addressed hashes |

**M5 does NOT provide:**
- that K is any particular person or organisation;
- that a domain belongs to K;
- that a release is the **latest**;
- that the content is safe or truthful;
- that the site is currently hosted.

## 3. Threats

Legend:
- **M5:** mitigated by Milestone 5.
- **Partial:** M5 helps, but more is needed.
- **Future:** needs a later capability.
- **Out:** outside OpenWeb's control.

| # | Threat | Description | Status | Mitigation now / later |
|---|---|---|---|---|
| T1 | Website cloning | Attacker copies the files and hosts them elsewhere | **Partial** | Files still verify against R (P3). Integrity proves *sameness*, not *origin of the hosting*. A clone is indistinguishable without a binding from site to domain or host (T2, T10). Later: domain attestations, hosting verification. |
| T2 | Lookalike domains | `examp1e.org` | **Future/Out** | Domain attestation tells visitors which domain a publisher claims. It cannot stop lookalikes. Browser UX, Safe Browsing-style lists, and WebAuthn (which binds credentials to the real origin) are the established defences. |
| T3 | Organisation impersonation | Publisher claims to be "Bank X" | **Future** | M5 records carry no names or claims at all. Later: third-party organisation credentials (VC 2.0) from issuers the verifier chooses to trust. |
| T4 | Copied verification badges | A page displays an "OpenWeb verified" image | **M5 (by design)** | The verifier never relies on anything inside the page. The UI and docs state that on-page badges prove nothing. No badge asset is provided. |
| T5 | Malicious publisher | Legitimate key, harmful content | **Out/Future** | A valid signature is not trustworthiness (stated in the UI and the verifier output). Later: independent reports (T13–T16). |
| T6 | Compromised hosting provider | Host serves altered files | **M5** for detection | Altered files fail P3 (tested: one changed byte → refused). Prevention needs client-side verification at load (future extension/gateway). Dynamic server responses are not covered (T17). |
| T7 | Compromised publisher key | Attacker signs new releases as K | **Future** | Indistinguishable from K in M5. Needs rotation/compromise notices and recovery (open owner decision). The publishing DNA's immutability preserves evidence of what was signed and when. |
| T8 | Domain ownership change | Domain expires and is re-registered | **Future** | Domain attestations must be time-limited (`validUntil`) and re-checked. Old attestations must not be honoured after expiry (`domain-verification.md` §4). |
| T9 | Replayed or outdated releases | Host serves an old, validly signed release | **Partial** | M5 shows release order and timestamps, and marks "latest known *to this agent*". It **cannot** prove global latest (partial visibility). Later: freshness attestations or a "latest" claim with a short validity. |
| T10 | Fraudulent credentials | Fake issuer, or attestations for the wrong party | **Future** | Verifiers choose trusted issuers (VC 2.0: verification ≠ truth of claims). Status lists for revocation. Never auto-trust an issuer because it is in the network. |
| T11 | False phishing reports | Competitor reports a legitimate site | **Future** | Reports are claims by identifiable reporters. They are weighted, never auto-actioned. Appeals. See the threat-intelligence research. |
| T12 | Sybil attacks | Many fake agents inflate reports or attestations | **Future** | Agent keys are free to create, so counts of agents mean nothing. Needs costly or vetted identities (membrane proofs, issuer allow-lists, stake). |
| T13 | Malicious verification service | Verifier lies about domain control | **Future** | Multiple independent verifiers; transparency logging of attestations (RFC 9162 ideas); the attestation states its method and evidence. |
| T14 | Partial network visibility | An agent sees only some releases or notices | **Partial** | Always phrased as "observed by this agent". Bounded polling. Show *when* last checked. Never claim completeness. |
| T15 | Stale revocation information | Verifier has an old status | **Future** | Status freshness shown; validity windows; fail safe (unknown ≠ valid). |
| T16 | Privacy of threat-intel lookups | Querying a URL leaks browsing | **Future** | Hash-prefix lookup, as Safe Browsing does; local lists; never send full URLs by default. |
| T17 | Dynamic content outside the manifest | Server-side or JavaScript content, third-party resources | **M5 (static only)** | M5 exports are static, script-free, with no external resources (M4). The verifier rejects unlisted files. Any future dynamic content is explicitly **not covered** by a release. |
| T18 | Private data leaking through publication | Drafts, ids or salts in public records | **M5** | ADR 0014 §8; separate DNA; nonce in binding; tests (F5) |
| T19 | Unauthorised release for someone else's site | Agent B publishes into A's site | **M5** | Integrity: site, previous and link author must match (F4, F5) |
| T20 | Silent rewrite of history | Update or delete of a release | **M5** | Updates and deletes invalid. Old releases remain. "Re-releasing old content" makes a new record. |
| T21 | Conductor network exposure | `noq-proto` 1.2.0 DoS (advisory) | **Partial** | Isolated networks only. A candidate with `noq-proto` 1.5.0 is under evaluation (advisory-assessment.md §6). |
| T22 | Phishing of the publisher (key theft) | Attacker tricks a user into exporting or using keys | **Partial** | Keys never leave Lair. The launcher never exposes them (ADR 0007). Phishing-resistant authentication (WebAuthn) for any future online account. |

## 4. What M5 deliberately does not claim (UI and docs wording)

- "Release committed locally" ≠ "published to the network" ≠ "observed by another
  agent" ≠ "hosted".
- "Files match this release, signed by key K" ≠ "this website is safe" ≠ "this is
  organisation X".
- "Latest release known to this agent" ≠ "latest release".

## 5. Open questions for later milestones

1. Identity recovery and rotation model (owner decision; blocks T7).
2. Who may issue domain or organisation attestations, and how verifiers choose them.
3. Moderation, appeals and legal exposure for reports (T11).
4. Browser integration: extension, gateway or native app; its own threat model.

## 6. Milestone 5 results (implementation evidence)

| Threat | Status after M5 | Evidence |
|---|---|---|
| T1 Website cloning | **Partial, as designed.** Cloned files verify as identical to the release. Only an explicit expected website or publisher distinguishes them | Verifier test "files copied onto an unauthorised website"; release-verification.md §6 |
| T4 Copied badges | **Addressed.** No badge exists, and the verifier never reads page content | Verifier test (badge file → `UNEXPECTED_FILE`); Playwright: no "secure / phishing protected / verified business" text |
| T5 Malicious publisher | Out of scope. A valid release from an unknown key is never presented as authorised (`files-match-release-unknown-publisher`) | Vitest + Playwright |
| T6 Compromised host | **Detected** when files are checked: one altered byte fails | Sweettest, Vitest, Playwright (altered ZIP) |
| T9 Replayed / outdated releases | **Partial.** Historical releases are reported as historical when a successor is visible. "Latest" is always qualified | Vitest + Playwright ("historical") |
| T14 Partial visibility | **Reported, never hidden.** Incomplete or truncated history gives `not-established` | Vitest |
| T18 Private data leaking | **Addressed.** Separate DNA, private binding with nonce, evidence scan | Sweettest two-agent tests; Playwright evidence scan |
| T19 Unauthorised release / link | **Addressed** at the integrity layer | Sweettest (another agent's forged release and link refused) |
| T20 Silent rewrite | **Addressed.** Updates and deletes are invalid. Branches and stale predecessors are refused (ordering rule) | Sweettest, ADR 0016 |
| Conflicting histories | Integrity refuses them from honest conductors. Verifiers report `CONFLICT_OBSERVED` if one appears | ADR 0016, Vitest |
| T7, T8, T10–T13, T15, T16 | **Unchanged: future capabilities** | ADR 0015 |
