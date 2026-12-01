# Deployment protocol: `openweb-deployment/1` (Milestone 6, development preview)

**Implementation:**
- `scripts/hosting/package.ts`: inspection and authorisation;
- `scripts/hosting/release-store.ts`: storage and activation;
- `scripts/hosting/publishing-peer.ts`: the host's own evidence;
- `scripts/openweb-host.ts`: the CLI.

**Decision record:** ADR 0018.

## 1. Roles and trust

| Party | Has | Never has |
|---|---|---|
| Publisher (OpenWeb Studio) | private website app, publishing app, signing key | — |
| Host operator | a **hosting publishing peer** (own agent, publishing app only), the host directory, the web server | the publisher's keys, the private website app, `.openweb` projects, launcher credentials |
| Package | website files only (`-website.zip`) | any identity: it is **untrusted** |

The host learns **what to expect** from the **operator**. The operator obtains it through
an independent channel, for example from the website owner in person or from a
previously verified record:
- the publishing network (publishing DNA hash);
- the public website (site action hash);
- the publisher key;
- the release action hash.

The host learns **what was signed** only from its **own publishing peer**: a network
`get` returns only records that its conductor validated.

## 2. Steps (each is enforced; the CLI exits non-zero at the first failure)

1. **Observe.** `openweb-host observe` starts the hosting peer and retrieves the release,
   the site record and the visible history. It writes `openweb-release-evidence/1`
   (`source: "holochain-agent"`, `network.publishingDna` = the peer's own cell DNA).
2. **Inspect the package** (`inspectPackage`), in memory only:
   - **ZIP structure:** at most 6 MiB, at most 200 entries, at most 5 MiB of files.
     Refused: traversal, absolute and drive paths, duplicates (also by case), symlink
     entries, encrypted and ZIP64 entries, overlapping entries, prepended data, and
     DEFLATE ratios above 200.
   - **Exact layout:** `index.html`, `styles.css`, `openweb-manifest.json`,
     `assets/<sha256>.<png|jpg|webp|gif>`. Nothing else is accepted: hidden, executable,
     script or SVG files, other paths, or a `.openweb` project (`EDITABLE_PROJECT`).
   - **Canonical manifest and every listed file** (size and SHA-256); no unlisted files.
   - **Content checks:** asset names equal their content hash; image bytes match their
     extension; HTML and CSS are valid UTF-8.
3. **Authorise** (`authoriseDeployment`). All of the following must hold, or the
   deployment is refused with the code shown:

   | Condition | Refusal |
   |---|---|
   | The evidence comes from a Holochain agent | `EVIDENCE_NOT_FROM_HOST_PEER` |
   | The evidence is ≤ 15 min old and not from the future | `EVIDENCE_STALE` |
   | Same publishing network | `WRONG_NETWORK` |
   | The expected release | `WRONG_RELEASE` |
   | Supported record/manifest versions | `UNSUPPORTED_RELEASE` |
   | Package fingerprint = release digest | `FILES_DO_NOT_MATCH_RELEASE` |
   | Release of the expected website, and site owner = release author | `WRONG_WEBSITE` |
   | Signed by the expected publisher | `WRONG_PUBLISHER` |
   | Not superseded, unless `--allow-historical` | `HISTORICAL_RELEASE` |

4. **Stage.** Write the verified bytes into `staging/<label>.<digest>.<random>/`:
   - each file is created exclusively (`wx`) and synced, then set read-only (0444);
   - directories are synced, then set to 0555.
5. **Store.** One `rename(2)` to `sites/<label>/releases/<manifest digest>/`, then sync the
   parent directory.
6. **Record.** Write `state/<label>/records/<digest>.json` (temp file + rename). The
   record holds public data only: release, site, publisher, network, `verifiedAt`,
   `evidenceObservedAt` and `historicalAtVerification`.
7. **Activate.**
   - Create the symlink `sites/<label>/.active.<random>` → `releases/<digest>`, then
     `rename(2)` it over `sites/<label>/active`, and sync the directory.
   - Append `{at, action, digest, release, previous}` to `state/<label>/activations.jsonl`.
8. **Confirm.** Re-read `active`. The CLI reports success only after this.
9. **Verify as served** (`openweb-host verify-served`, §8 of
   `hosted-content-verification.md`). A deployment is **not** reported as "hosted"
   until this passes.

## 3. Directory layout and permissions

```
<host>/                0700   never served
  host.json                   {"format":"openweb-host/1"}
  sites/               0755   the only tree a web server may read (mounted read-only)
    <label>/           0755
      releases/<digest>/ 0555  files 0444; nothing but the verified website
      active -> releases/<digest>
  state/<label>/       0700   records/, activations.jsonl, quarantine/
  staging/             0700
  locks/<label>.lock          {"pid","at"}, created with O_EXCL
```

- Labels match `^[a-z0-9][a-z0-9-]{0,62}$`. Each website has its own lock, directory and
  listener, so files of one website are never under another website's served root.
- **A web server's document root is not a security boundary on its own.** The host
  directory places records and logs **outside** `sites/`, and the container mounts only
  `sites/` read-only. Tests also request traversal paths through Caddy
  (`scripts/hosting/caddy.test.ts`).

## 4. Retries, interruptions and concurrency

- **Idempotent.** The release directory name is the manifest digest. A retry finds the
  directory, re-verifies its bytes against the verified package, and continues.
  - Changed bytes in a non-active copy are moved to `quarantine/` and stored again.
  - Changed bytes in the **active** release are never moved; the operator gets
    `AT_REST_MISMATCH`.
- **Crash leftovers:**
  - staging directories and temporary `.active.*` links of that website are removed
    under its lock;
  - `recover` does this for every website;
  - a missing activation log line is repaired by the retry.
- **Tested kill points** (`hosting-faults.test.ts`; process exits 137):
  - after validation;
  - mid-staging;
  - before the store rename;
  - after the store rename;
  - after the record;
  - between link creation and the rename;
  - after activation, before the log line;
  - during rollback.

  In every case the website served is a complete release (the old one, or the new one
  if the crash came after the rename), and one retry finishes with exactly one directory
  and one log entry.
- **Concurrency.** One deployment per website. A second deployment gets `BUSY` (exit 3),
  never a mixed state, and can simply retry. A lock left by a dead process is taken over.

## 5. Rollback

`openweb-host rollback --to <digest|release>`:
- re-verifies the stored bytes;
- refuses a changed copy (`AT_REST_MISMATCH`), so the current release keeps serving;
- switches `active` with the same atomic rename, and appends `"rollback"` to the log.

**Holochain publication history is never touched.** The publishing network still shows
the newer release as the latest known. A verifier therefore reports the rolled-back site
as **"Older release hosted"**, which is accurate.

## 6. Mixed-version page views (measured)

The switch is atomic for **each request**, but not for a **page view**. A browser fetches
`index.html`, then `styles.css`, then the images, as separate requests.

- **Measured** (`caddy.test.ts`, "an activation between two requests"):
  - HTML of v1, then an activation, then `styles.css` returns **v2's stylesheet**;
  - v1's image returns **404** (v2 does not contain it).
- **Mitigations without a format change** (implemented):
  - HTML, CSS and manifest are sent with `Cache-Control: no-cache`, so a reload is
    consistent;
  - assets are content-addressed and `immutable`.
- **A stronger guarantee** needs release-specific URLs, for example `/r/<digest>/…` with
  the root page redirecting to the active release, or a release-scoped stylesheet name.
  - The first changes visible URLs and search-engine behaviour.
  - The second changes the export format.
  - **Neither was implemented. Owner approval is requested** (milestone report,
    "Outstanding owner decisions").

## 7. Exit codes and messages

| Exit | Meaning |
|---|---|
| 0 | done |
| 1 | refused / does not verify (JSON with a `refusal` code) |
| 2 | usage |
| 3 | `BUSY`: another deployment of the website is in progress |
| 4 | internal failure (fixed message; raw errors are never printed) |

**Test-only fault injection** requires **both** `OPENWEB_HOST_TEST_FAULTS=1` and
`OPENWEB_HOST_FAULT=<point>`.
