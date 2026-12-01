# Domain verification for published websites: research (deferred implementation)

_Milestone 5 architecture gate, 1 December 2026. **Not implemented**; implementation needs
a later approved milestone. Established mechanisms are cited; OpenWeb proposals are
marked as such._

## 1. What is being proved, and what is not

| Claim | Can a challenge prove it? |
|---|---|
| Whoever answered controlled the domain's DNS, or its HTTP origin, **at the moment of the check** | yes |
| That party also controls publisher key K | yes, if the challenge binds K (§3) |
| The domain belongs to an organisation / brand / legal owner | **no**: that needs organisation credentials, not DNS |
| The domain will still be controlled tomorrow | **no**: that needs expiry and re-checks |

## 2. Established mechanisms

**ACME (RFC 8555, Proposed Standard).**
- The purpose is to "verify that the requester has effective control of the domain".
- **`http-01` (§8.3).** A resource at `/.well-known/acme-challenge/<token>` contains the
  key authorization (`token.thumbprint` of the account key). It is fetched over plain
  HTTP.
- **`dns-01` (§8.4).** A TXT record at `_acme-challenge.<domain>` contains the base64url
  SHA-256 digest of the key authorization.
- **Security (§10.2).** The challenge must be completable only by someone who holds the
  account key and "controls the identifier in question". The listed mitigations include
  querying DNS with a DNSSEC-validating resolver.

**CAA with `accounturi`/`validationmethods` (RFC 8657).** Lets a domain restrict which
account keys and which validation methods may obtain certificates. It is a precedent for
binding a domain to a specific key.

**DNSSEC (RFC 4033).** Provides "origin authentication and integrity protection for DNS
data". It is "not designed to provide confidentiality" and "provides no protection
against denial of service attacks". Unsigned zones give no such assurance.

## 3. Proposed OpenWeb design (future)

1. **Challenge binds the site and the key.**
   - The publisher's app produces the challenge value:
     `base64url(SHA-256("openweb-domain/1" || site_hash || agent_key || nonce))`
     — a SHA-256 hash, not new cryptography.
   - It is published as either:
     - TXT `_openweb-challenge.<domain>`, or
     - `https://<domain>/.well-known/openweb-challenge/<nonce>`.
   - The nonce comes from the verifier and is single-use.
2. **Independent verifier(s).**
   - Each verifier performs the lookup from more than one network vantage point, using
     DNSSEC validation where the zone is signed.
   - It then issues a **VC 2.0 attestation**:
     - subject: (`site`, `agent_key`, `domain`);
     - `method`;
     - `validFrom` = check time, `validUntil` = short (for example 30–90 days);
     - `credentialStatus` (Bitstring Status List) for early revocation.
3. **No network in integrity validation.**
   - Holochain validation must be deterministic. Validators store and check only the
     attestation's **signature and structure**, never perform the DNS lookup.
   - Whether to trust a verifier is the **reader's** choice (VC 2.0 §1.1), never a
     validation rule.
4. **Re-verification and expiry.** Attestations expire. A domain that lapses or changes
   hands simply stops being re-attested. Verifiers must never extend an old attestation
   without a fresh challenge.
5. **Where records live:** a future trust DNA (ADR 0015), or off-chain VCs referenced by
   site hash.

## 4. Failure cases

| Case | Effect | Handling |
|---|---|---|
| Domain expires, is re-registered by someone else | New owner can answer new challenges for *their* key; old attestations for the previous key expire | short `validUntil`; show attestation date; never "verified forever" |
| Compromised DNS provider or registrar | Attacker answers a challenge | multiple vantage points; DNSSEC; CAA-like policy record naming the expected agent key; transparency log of attestations so owners can monitor (CT-style) |
| BGP/DNS spoofing toward one verifier | false attestation | multi-perspective validation; several independent verifiers |
| Malicious verifier | false attestations | reader chooses verifiers; attestations logged and auditable; revocation |
| Publisher key compromise | attacker re-attests | compromise notices (future); owner monitoring |
| Lookalike domain correctly attested to an attacker | attestation is *true* for that domain | domain attestation does not solve lookalikes; display the exact domain; combine with threat intel and browser defences |

## 5. Distinctions shown to people (proposed wording)

- "This website's files were published by key K." (M5)
- "Domain example.org was shown to be controlled by key K on 1 Dec 2026, according to
  verifier V. This expires on …" (future)
- Never "verified business" from domain control alone.

## 6. Prerequisites before implementation

1. Hosting (M6), so the HTTP method has a target.
2. A decision on who operates verifiers, and on liability.
3. Identity recovery and rotation (open).
4. Privacy review: attestations publicly link a domain to a key.
