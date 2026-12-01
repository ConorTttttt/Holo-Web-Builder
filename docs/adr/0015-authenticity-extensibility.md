# ADR 0015: Future website authenticity ("OpenWeb Trust") builds on publishing records without speculative fields

- **Status:** **ACCEPTED in principle** by the owner on 1 December 2026 (M5 implementation
  authorisation §2). M5 implements only the publishing records and the verifier
  (ADR 0017). No trust, reputation or identity entry type exists.
- **Owner instruction:** M5 supplementary requirement §1–§10.
- **Research:**
  - `docs/security/website-authenticity-threat-model.md`
  - `docs/research/openweb-trust.md`
  - `docs/research/domain-verification.md`
  - `docs/research/decentralised-threat-intelligence.md`

## Decision

1. **Milestone 5 publishes only what M5 can prove.** The publishing schema of ADR 0014 §7
   has no fields for:
   - domains, organisations or credentials;
   - trust scores;
   - key rotation, transfer or revocation;
   - hosting.
   No integrity entry type is added for hypothetical future functionality.

2. **What M5 must get right, because later protocols will reference it:**
   - **Stable public website identifier:** the `PublishedSite` create-action hash. It is
     immutable and content-addressed. Its owner is its validated author.
   - **Cryptographically attributable publisher:** the author agent key. Every action is
     signed by it, and every validator checks the signature.
   - **Immutable release records** with explicit ownership validation (ADR 0014 §7).
   - **Deterministic content manifest** `openweb-static-site/1` and its SHA-256 digest,
     already specified (`docs/formats/static-website.md`). Named format and algorithm
     fields allow later versions without reinterpreting old records.
   - **A versioned verification protocol:** `openweb-release-verification/1` (§3 below).
     It is separate from the editor and usable by anyone.

3. **Future authenticity protocols are separate, independently versioned records that
   *reference* a `PublishedSite` (and optionally a `Release`), never fields inside them:**

   | Future capability | Shape (proposal, not implemented) | Where |
   |---|---|---|
   | Verified domain association | Signed, time-limited attestation by an independent verifier: "agent K controlled domain D for site S at time T (method dns-01/http-01)". Carried as a W3C VC 2.0 credential with `validFrom`/`validUntil` | separate trust DNA or off-chain VC; `docs/research/domain-verification.md` |
   | Organisation credential / identity attestation | Third-party VC about the publisher key; the verifier chooses which issuers to trust | trust DNA or off-chain |
   | Publisher key rotation / ownership transfer | Signed statement by the current key naming a successor, countersigned or attested; identity continuity is a claim, not a fact inferred from keys | trust DNA; requires the open identity-recovery decision |
   | Revocation / compromise notices | Notice by the owner key or a recovery authority; status lists (VC Bitstring Status List) for credentials | trust DNA |
   | Hosting verification | Attestation that a URL served files matching a release digest at time T | trust DNA; M6 hosting |
   | Security assessments, threat intelligence | Reports *about* a site by independent parties, never by the publisher; Sybil-resistant aggregation is required before any use | separate network; `docs/research/decentralised-threat-intelligence.md` |

4. **Architectural boundary.**
   - Website DNA: private.
   - Publishing DNA: public, owner-authored facts.
   - Future **trust DNA(s)**: claims made **by others** about sites and publishers.
   - Why separate: these DNAs have different writers, different validation and different
     abuse models. A trust DNA changes far more often, and needs moderation and Sybil
     controls that must not affect publishing.
   - Holochain's per-DNA membranes and validation fit this split; one DNA cannot give
     each kind of record a different trust model.
   - The same agent key can author in all of them (ADR 0014, fact H4).

5. **Standards, not inventions:**
   - SHA-256 and Ed25519, via Holochain's signatures;
   - W3C VC 2.0 and Bitstring Status List for third-party claims;
   - ACME-style `dns-01`/`http-01` challenges for domain control;
   - transparency-log ideas (RFC 9162, Rekor) for detection, not prevention.
   No custom signature format or cryptographic algorithm is introduced. A detached
   signature over the manifest is **not** added in M5: the Holochain-signed `Release`
   is the signature.

## The verification protocol `openweb-release-verification/1` (M5)

Inputs:
- **(a)** website files: a directory or a `-website.zip`;
- **(b)** an expected digest;
- **(c)** optionally, a release record obtained from the publishing network.

The verifier reports **separately**, never as one badge:

| Property | M5 can establish? | How |
|---|---|---|
| 1. File integrity: the files match their manifest (sizes, SHA-256, nothing missing, altered or unexpected) | **Yes** | recompute per `docs/formats/static-website.md` |
| 2. The manifest matches the supplied digest | **Yes** | SHA-256 of the canonical manifest |
| 3. The digest comes from a valid signed release by agent K, for public site S | **Yes, when (c) was retrieved from the network by a Holochain agent** (validated record; author from the signed action). An unsigned digest alone is **not** proof of authorship. | publishing DNA |
| 4. K is a recognised publisher / real-world identity | **No** (needs attestations) | future |
| 5. A domain is associated with S | **No** | future |
| 6. An organisation is verified | **No** | future |
| 7. Current credential or revocation status | **No** | future |
| 8. The website is secure or trustworthy | **No**, and never implied by 1–3 | never from M5 |

The utility prints a statement of what was **not** checked. It shows no generic
"verified" or "secure" badge. A verification badge *on the page itself* proves nothing:
anyone can copy it. Independent verification happens outside the page.

## Consequences

**Positive:**
- No speculative schema debt in the publishing DNA.
- Later protocols can be designed and versioned independently: domain verification,
  credentials, rotation, threat intelligence.
- Each new protocol builds on stable identifiers that M5 already validates.

**Negative:**
- A browser cannot verify anything without a tool that can reach the publishing network
  or receive a validated record from one. That is M6+ work (hosting, an extension, or a
  gateway).
- Until then, verification is a desktop or CLI utility.

**Deferred decisions** (owner):
- identity recovery and rotation (already open);
- who may issue attestations;
- moderation of reports;
- the name "OpenWeb Trust" (provisional).
