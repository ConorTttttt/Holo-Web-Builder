# Decentralised phishing reporting and threat intelligence: research (not implemented)

_Milestone 5 architecture gate, 1 December 2026. Milestone 5 implements **none** of this.
It records constraints so that later designs do not undermine privacy or fairness._

## 1. Established approaches

**Centralised blocklists** (for example Google Safe Browsing).
- Clients check URLs against curated lists.
- **Safe Browsing v5** (developers.google.com/safe-browsing/reference) sends only hash
  prefixes: "Only a 4-byte hash prefix of the URL hashed is in the request". The response
  contains full hashes of known threats with that prefix, matched locally. This
  **privacy-preserving lookup pattern** is worth reusing.
- The page also states "The Safe Browsing API is for non-commercial use only". Any
  integration needs a licence review.

**Community feeds** (for example APWG, PhishTank-style reporting).
- Human reports are triaged before listing.
- Their known problems: false reports, latency, and gaming.

**Transparency logs** (RFC 9162, Rekor). Make claims auditable after the fact. They
detect; they do not prevent.

## 2. Threats specific to a decentralised report network

| Threat | Why it is hard here |
|---|---|
| Sybil reports (T12) | Holochain agent keys cost nothing; counts of reporting agents are meaningless without costly or vetted identity |
| False or malicious reports (T11) | Reports can destroy a legitimate small publisher's reputation; there is no central moderator |
| Reporter retaliation and privacy | Public reports reveal who reported whom |
| Lookup privacy (T16) | Asking the network "is this URL bad?" reveals browsing to peers |
| Poisoning and stale data | Partial visibility; old reports never expire on an append-only DHT |
| Legal exposure | Defamation, data-protection and takedown obligations for anyone hosting reports |

## 3. Design constraints (proposed for any future OpenWeb design)

1. **Separate network** (trust DNA, ADR 0015), never the publishing DNA. Report rules
   must not affect publishing validity.
2. **Reports are claims by identifiable reporters**, never facts:
   - each report carries its evidence and an expiry;
   - aggregation is local to the reader, using issuers or reporters the reader chooses
     to trust;
   - **no global score**.
3. **Sybil resistance from outside the key system:**
   - vetted reporter credentials (VC 2.0) from organisations the reader trusts;
   - membrane proofs for a curated reporter network;
   - or rate-limited, costly participation.
   Never "N agents said so".
4. **Privacy-preserving lookups:**
   - hash-prefix or local-list matching, as Safe Browsing does;
   - no full URLs sent to peers by default;
   - consider downloading curated lists rather than querying.
5. **Appeals and expiry.** Publishers can respond with a signed statement. Reports expire
   unless renewed. A UI shows dispute status.
6. **Combine, do not replace.** Existing browser protections and feeds remain primary.
   OpenWeb data adds provenance (who published which files), not judgement.

## 4. What publishing records already enable (M5, no new code)

- Reports can reference an **immutable** site identity and a specific release digest:
  "this content", not "this URL today".
- File verification lets anyone check that reported content really is that release (P3).

## 5. Recommendation

Do not build reporting until all of these are decided:
- identity and recovery;
- reporter vetting;
- moderation and legal responsibility;
- the privacy model.

The first step is research with real users and organisations (DECISIONS.md §F), not code.
