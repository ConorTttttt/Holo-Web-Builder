# Release verification `openweb-release-verification/1`

_Status: implemented in Milestone 5 (`shared/release-verify.ts`, CLI
`scripts/openweb-verify.ts`, UI "Verify website files").
[ADR 0017](../adr/0017-verification-semantics.md)._

## 1. Inputs

1. **Website files:** a directory, or an `openweb-static-site/1` `-website.zip`. They
   are read in memory, with the strict ZIP reader and no extraction to disk.
2. **Release evidence** (`openweb-release-evidence/1`, JSON; §3). Its `source` says how it
   was obtained:
   - **`holochain-agent`:** retrieved by an agent of the publishing network. Holochain
     returns only records that passed validation, so the signature and integrity rules
     were checked.
   - **`unverified`:** anything else (a gateway response, a pasted file). Never treated
     as a valid signed record.
3. **Verification context** (`publishing-protocol.md` §1):
   - the publishing network (required);
   - optionally: the expected public website, publisher, release and fingerprint.

## 2. File rules (independent re-implementation of `static-website.md` §4)

- `openweb-manifest.json` must exist.
- It must be **canonical**:
  - UTF-8, no BOM, no whitespace;
  - keys exactly `format, formatVersion, generator, files`;
  - files sorted by path, each with exactly `path, bytes, sha256` in lowercase hex.
  It is re-serialized and compared byte for byte.
- `format == "openweb-static-site"` and `formatVersion == 1`; anything else is
  unsupported.
- **Paths:** safe relative ZIP paths, no directories, the manifest not listed.
- **Every listed file** must be present with the listed size and SHA-256. **No other
  file** may be present.
- **The fingerprint** is SHA-256 of the manifest bytes as supplied.
- **Limits:** 1,000 files, 8 MiB in total, 512 KiB manifest.

**Issue codes:**
- `MANIFEST_MISSING`, `MANIFEST_INVALID`, `MANIFEST_NOT_CANONICAL`, `MANIFEST_UNSUPPORTED`;
- `UNSAFE_PATH`, `MISSING_FILE`, `SIZE_MISMATCH`, `ALTERED_FILE`, `UNEXPECTED_FILE`;
- `TOO_LARGE`, `ARCHIVE_INVALID`.

## 3. Evidence format

```json
{ "protocol": "openweb-release-evidence/1",
  "source": "holochain-agent" | "unverified",
  "network": { "protocol": "openweb-publishing/1", "publishingDna": "uhC0k…" },
  "observedAt": 1764590000000,
  "release": { "release": "uhCkk…", "site": "uhCkk…", "previous": null | "uhCkk…", "author": "uhCAk…",
               "committedAt": 1764589990000, "schemaVersion": 1, "manifestFormat": "openweb-static-site/1",
               "digestAlgorithm": "sha-256", "manifestDigest": "<64 hex>" },
  "site": null | { "site": "uhCkk…", "author": "uhCAk…", "createdAt": 1764589000000 },
  "history": null | { "releases": [ …same shape as release… ], "unavailable": 0, "truncated": false } }
```

Parsing is strict:
- exact key sets;
- typed HoloHash prefixes;
- lowercase hex;
- at most 1,000 history entries;
- unknown fields refused.

OpenWeb Studio produces evidence with `/api/verify/evidence`. It is available from
"Download evidence" in the Verify dialog.

## 4. Report: separate properties, no score

| # | Property id | Verified when | Otherwise |
|---|---|---|---|
| 1 | `files-match-manifest` | §2 passes | `failed` (file issues listed) / `not-checked` (no files) |
| 2 | `manifest-matches-release` | file fingerprint = release digest (and = the expected digest, if given) | `failed` |
| 3 | `valid-holochain-release` | `source = holochain-agent`, network = expected, protocol/version/format/algorithm supported, release = expected | `failed` (wrong network, protocol, release) / `not-established` (unverified source) |
| 4 | `expected-website` | release site = expected site and site author = release author | `failed` / `not-established` (site record unavailable) / `not-checked` (no expectation) |
| 5 | `expected-publisher` | release author = expected key | `failed` / `not-checked` |
| 6 | `release-currency` | `LATEST_KNOWN` (no successor in a complete visible history) or `HISTORICAL` (a successor is visible) | `not-established` (history incomplete or missing) |
| 7 | `conflicting-histories` | `NONE_OBSERVED` in a complete visible history | `failed` `CONFLICT_OBSERVED` (two releases share a predecessor, or two first releases) / `not-established` |
| 8 | `evidence-sufficient` | agent source, expected network, observed ≤ 15 min ago, history complete | `not-established` / `failed` |
| — | `domain-control`, `real-world-identity`, `organisation-identity`, `credential-status`, `revocation-status`, `website-safety` | **never** in M5 | always `not-implemented` |

**Conclusion** (a summary of 1–5, never a trust score):

| Conclusion | When |
|---|---|
| `files-match-authorised-release` | 1, 2 and 3 verified, **and** the expected website or publisher verified |
| `files-match-release-unknown-publisher` | 1–3 verified, but no website or publisher was expected: nothing shows **whose** website it is |
| `files-do-not-match` | 1 or 2 failed |
| `release-not-authorised` | 3, 4 or 5 failed |
| `insufficient-evidence` | anything else |

**Always shown with any result:**
- "Publisher identity has not been independently verified."
- A matching release does not mean the website is safe or belongs to any organisation.
- A badge on a web page proves nothing.

**"Latest" is always "latest known to this verifier":** a newer release may exist
elsewhere on the network.

## 5. CLI

```bash
node scripts/openweb-verify.ts --files site-website.zip --evidence evidence.json \
     --network uhC0k… --site uhCkk… --publisher uhCAk… [--release uhCkk…] [--digest <hex>] [--json]
```

- **Exit codes:** 0 = files match the authorised release; 1 = any other conclusion;
  2 = usage or unreadable input.
- **Without `--evidence`** it checks file integrity only, and never exits 0.

## 6. Why content integrity alone does not stop phishing

**A fingerprint proves that files are unchanged. It does not say whose they are.**
- A phisher can copy a legitimate website's files exactly.
- The fingerprint still matches, and the files still verify against the legitimate
  release.
- Serving those files from a lookalike domain is phishing with perfectly "intact"
  content.

**Protection needs a binding** between the website the person is looking at (its domain
or host) and the expected publisher or public website. M5 has no such binding:
- domain attestations come later (`research/domain-verification.md`);
- browsers do not run this verifier.

The verifier therefore answers "do these files equal what key K released for public
website S?", and only when you tell it which K or S you expect. It never answers "is this
website legitimate?".
