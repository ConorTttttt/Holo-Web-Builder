# ADR 0017: Verification semantics: separate properties, explicit context, no score

- **Status:** accepted (Milestone 5; owner instruction M5 implementation §5–§6; ADR 0015
  approved in principle).
- **Specification:** `docs/formats/release-verification.md`.

## Decision

1. **The context is explicit.**
   - A release is identified by **(publishing network, public website, release)**.
     Verification states which network it trusts, and optionally which website,
     publisher, release and fingerprint it expects.
   - Identical content never implies an identical website (tested: two agents, same
     files, different identities).
2. **"Authorised" is relative to an expectation.**
   - Without an expected website or publisher, the best possible result is
     `files-match-release-unknown-publisher`.
   - A valid signed release from an unknown key is never presented as legitimate.
3. **Evidence provenance is part of the result.**
   - Only evidence retrieved by an agent of the publishing network counts as a valid
     signed record. Holochain validates records before returning them.
   - Gateway or pasted evidence is parsed strictly and reported as `not-established`.
   - No offline signature format was invented: re-verifying Holochain action signatures
     outside a conductor would need a byte-exact reimplementation of its serialization.
     That is deferred.
4. **Currency and conflicts come from visible history and are qualified.**
   - "Latest known to this verifier" and "historical" are reported.
   - Conflicts (two releases with the same predecessor, or two first releases) are
     reported.
   - Incomplete or truncated history makes these `not-established`.
5. **Future properties are fixed as `not-implemented`.** They are listed so their absence
   is visible: domain control, real-world identity, organisation, credential status,
   revocation and safety.
6. **Independence.** The verifier re-implements the manifest rules from the
   specification. It imports nothing from the editor or exporter, so a bug in the
   generator cannot hide itself.

## Consequences

- **The verifier is honest but limited:** no domain binding and no browser integration
  (see ADR 0015 and the threat model).
- **For the CLI, evidence must currently come from an OpenWeb Studio installation**, or
  any agent on the publishing network that implements `publishing-protocol.md` §5.
  Offline signature re-verification is future work.
