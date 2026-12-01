# OpenWeb Trust: research notes (provisional name)

_Milestone 5 architecture gate, 1 December 2026. Research only: **nothing here is
implemented** beyond the signed publication and verification of Milestone 5 (ADR 0014,
ADR 0015). Each section separates **established technology** (with its specification)
from **proposed OpenWeb functionality**._

Sources were read on 1 December 2026; the quotes are short.

## 1. Goal and non-goals

**Goal:**
- Help people tell authorised websites apart from impersonation, phishing and
  unauthorised modification.
- Complement HTTPS/TLS, DNS, WebAuthn and existing threat-intelligence services; do not
  replace them.

**Non-goals for now:**
- a global trust score;
- a central registry;
- new cryptography;
- new authentication systems.

## 2. Building blocks

### 2.1 Persistent cryptographic website identity

**Established.** Content-addressed, signed records:
- Holochain actions are signed with the author's Ed25519 key and hashed.
- Holochain validation "must always yield the same true/false outcome for a given
  operation regardless of who is validating them and when" (developer.holochain.org,
  concepts/7_validation).

**OpenWeb (M5, proposed in ADR 0014):**
- **Identity.** The `PublishedSite` create-action hash is the stable public site
  identity, owned by its author key.
- **Limit.** It is a *cryptographic* identity: it says "the same key, every time". It is
  not a name, domain or organisation.

### 2.2 Publisher identity and ownership

**Established.**
- An agent key proves control of a private key, nothing more.
- Real-world identity needs third-party attestations. W3C Verifiable Credentials Data
  Model 2.0 is a W3C Recommendation (15 May 2025).
- VC 2.0 itself warns: "Verification of a credential does not imply evaluation of the
  truth of claims encoded in the credential." Verifiers "validate the included claims
  using their own business rules".

**OpenWeb.**
- **Ownership** = authorship of the `PublishedSite` (M5, validated).
- **Identity claims about that key** = future VCs from issuers chosen by the verifier.
  No OpenWeb-run authority is assumed.

### 2.3 Signed publication records

**OpenWeb (M5).**
- The `Release` is the signed statement: (site, previous, manifest format, digest
  algorithm, SHA-256 digest).
- It is signed by Holochain's action signature, so no separate signature format is
  needed (the brief §13 asks not to introduce one without review).

**Established parallels:**
- **Transparency logs** (Certificate Transparency, RFC 9162, *Experimental*; Sigstore
  Rekor, "an immutable, tamper-resistant ledger of metadata"). Logs "do not themselves
  prevent misissuance, but they ensure that interested parties … can detect such
  misissuance".
- **The OpenWeb analogue.** The publishing DHT is an append-only, validated record set,
  but it offers **no global inclusion or consistency proofs**. Partial visibility is real
  (T14). A CT-style log of releases or attestations could be added later if completeness
  matters.

### 2.4 Independent content verification

**Established:**
- Subresource Integrity (W3C *Working Draft*, 20 March 2026) verifies that a fetched
  subresource matches a hash.
- It covers only `script`/`link` elements that carry an `integrity` attribute, and needs
  CORS.
- It does not cover whole sites or the top-level document.

**OpenWeb (M5):**
- The static-website manifest (`openweb-static-site/1`) lists every file with its size
  and SHA-256.
- The release carries the SHA-256 of the canonical manifest.
- `openweb-release-verification/1` checks:
  - the whole file set;
  - unexpected or missing files;
  - the digest;
  - and, separately, that the digest came from a validated release.
- It is usable without the editor.

### 2.5 Domain ownership verification

See `domain-verification.md`.
- **Established:** ACME `http-01`/`dns-01` challenges (RFC 8555), CAA (RFC 8657) and
  DNSSEC (RFC 4033).
- **OpenWeb (future):** independent verifiers issue time-limited domain-control
  attestations about a `PublishedSite`. Integrity validation never performs network
  lookups.

### 2.6 Credential expiry and revocation

**Established:**
- VC 2.0 `validFrom`/`validUntil` bound the validity period.
- `credentialStatus` is used to discover "whether it is suspended or revoked".
- Bitstring Status List (W3C Recommendation, 15 May 2025): a "privacy-preserving,
  space-efficient, and high-performance mechanism".
  - Revocation is "not reversible"; suspension is reversible.
  - Herd privacy needs lists of at least 131,072 entries, with indexes assigned randomly.

**OpenWeb (future):** domain and organisation attestations would be VCs with short
validity and a status list. The verifier shows freshness, and treats an unknown status
as unknown, never as valid.

### 2.7 Publisher key recovery, rotation, ownership transfer, compromise

**Established.** In general use, key rotation needs a statement from the old key, or a
recovery authority, naming the new key.

**Holochain.**
- The pages read (developer.holochain.org, 0.7 compatibility list) document no DPKI or
  Deepkey component for 0.7.
- **Status: not confirmed available.** OpenWeb must not depend on it until verified.

**OpenWeb (future, blocked on the open identity-recovery decision).** Records in a trust
DNA (ADR 0015):
- **Successor statement:** "key K1 names K2 as successor for site S", signed by K1, with
  optional countersignatures.
- **Compromise notice:** K1, or a designated recovery party, says "K1 compromised after
  time T".

Consequences:
- Releases already signed remain historically attributable.
- Verifiers decide what to do with releases after T.
- An ownership transfer is a successor statement plus the recipient's acceptance.
- None of this is in the M5 schema, by design.

### 2.8 Independent browser verification

**Established:**
- Browsers verify TLS certificates (domain control at issuance), and do nothing for
  content provenance.
- WebAuthn Level 3 (W3C Recommendation, 25 August 2026) scopes credentials "to a given
  WebAuthn Relying Party", so a lookalike origin cannot use them. It is the established
  phishing-resistant *authentication*.

**OpenWeb (future, M6+):** verification must run **outside the page**. Options:
- a browser extension;
- a local gateway;
- the desktop app.

Each needs its own threat model. An on-page badge is never evidence (T4).

### 2.9 Distributed phishing reporting, Sybil resistance, privacy-preserving threat intelligence

See `decentralised-threat-intelligence.md`.

## 3. Separation of DNAs (recommended)

| DNA | Writers | Content | Trust model |
|---|---|---|---|
| Website (M4, private) | owner only | drafts, images | private |
| Publishing (M5) | owners | `PublishedSite`, `Release`, links | facts about the owner's own records |
| Trust (future) | verifiers, issuers, reporters | attestations, notices, reports *about others* | depends on issuer choice; moderation; Sybil controls |

The reasons for keeping them apart are in ADR 0015.

## 4. Open standards interoperability summary

| Standard | Status (source) | Role for OpenWeb |
|---|---|---|
| HTTPS/TLS | established | hosting transport, domain-bound certificates (M6) |
| DNSSEC (RFC 4033) | Standards Track | origin authentication and integrity of DNS data; **not** confidentiality, **not** DoS protection; strengthens `dns-01` checks |
| ACME (RFC 8555) | Proposed Standard | challenge design for domain-control attestations |
| CAA accounturi (RFC 8657) | Proposed Standard | precedent for binding issuance to an account key |
| W3C VC 2.0 + Bitstring Status List | Recommendations (May 2025) | envelope for third-party attestations and their revocation |
| WebAuthn L3 | Recommendation (Aug 2026) | phishing-resistant authentication for any future online service |
| Certificate Transparency (RFC 9162) / Rekor | Experimental / deployed | design reference for detectable, auditable attestation logs |
| Safe Browsing v5 | Google API | hash-prefix lookups ("Only a 4-byte hash prefix … is in the request"); its terms restrict commercial use |

## 5. Recommendation

- **M5:** ship only the publishing records and the verifier, with the honest
  property-by-property output (ADR 0015).
- **Next trust step (after hosting in M6):** a prototype of domain-control attestations
  (`dns-01`/`http-01` style) by an independent verifier, as VC 2.0. This needs a
  decision first on who runs verifiers.
- **Defer reporting networks** until identity, Sybil resistance and moderation are
  decided.

## 6. Integration points for future protocols (owner M5 implementation §15)

Nothing below is implemented. Each item is a separate, independently versioned protocol
that **references** M5 identifiers. None of them adds fields to `openweb-publishing/1`.

| Future capability | Integration point with M5 | Notes |
|---|---|---|
| Domain-control attestations | Subject (`PublishedSite` hash, publisher key, domain). Issued by an independent verifier after an ACME-style challenge bound to both | domain-verification.md |
| W3C Verifiable Credentials | VC 2.0 envelope for every third-party claim; `credentialSubject.id` = publisher key or public website; `validFrom`/`validUntil` | The verifier adds properties 9+ ("domain control: verified by V until …") |
| Organisation identity | A credential about a publisher key from an issuer the *reader* chooses | Never inferred from a key or a release |
| Key rotation | A successor statement signed by the current key, naming a new key for a public website | Needs the identity-recovery decision. Old releases stay attributable to the old key |
| Ownership transfer | Successor statement + recipient acceptance; verifiers follow the chain of statements | A new owner publishes under a *new* public website, or the transfer record links the two |
| Revocation | Bitstring Status List for credentials; revocation notices for attestations | Verifier: unknown status = not established |
| Compromise recovery | A compromise notice by the key or a designated recovery party: "releases after time T are not authorised" | Verifiers evaluate releases against notices; immutable history keeps the evidence |
| Credential expiry | `validUntil`, plus freshness of the evidence (`observedAt`, already in M5 evidence) | Property 8 already handles stale evidence |
| Browser verification | Extension or gateway running `openweb-release-verification/1` outside the page, with an expected website or publisher from a domain attestation | An on-page badge is never evidence |
| Distributed threat intelligence | Reports reference a public website hash and a release digest ("this content"), in a separate network | Sybil, moderation and privacy constraints: decentralised-threat-intelligence.md |

**What M5 already provides for these protocols:**
- **Stable identifiers:** network, public website, release, publisher.
- **Versioning:** `protocol`, `schema_version`, `manifest_format`, `digest_algorithm`.
- **Ownership and ordering rules** enforced by validation.
- **A verifier** that reports separate properties and leaves room for new ones without
  changing the meaning of existing ones.
