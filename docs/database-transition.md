# Database transition (Milestones 3–4)

The M3 integrity zome changes the DNA hash:
`uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j` →
`uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`.
A conductor cell created for the old DNA cannot run the new one, and the new DNA is a
different network.

## What changed

| | Milestone 2 | Milestone 3 |
|---|---|---|
| Default launcher data directory | `.dev/launcher/` | `.dev/dna-<first 12 characters after "uhC0k">/`. For this DNA: `.dev/dna-1Png_QbXJTmE/` |
| Binding to a DNA | none | `state.json` records `dnaHash` (bundle hash from the pinned `hc dna hash`) |
| Directory of another DNA | silently reused | **refused before anything starts**, files unchanged (`CONDUCTOR_FAILED DNA_MISMATCH`) |
| Directory with conductor data but no recorded DNA (M2 style) | reused | **refused**, files unchanged |

The owner instruction overrides the M2 report's §16.7, which proposed deleting
`.dev/launcher`. Nothing is deleted. There is no automatic reset.

## Existing data inventory (30 November 2026, before M3 work)

| Location | Contents | Size | Action |
|---|---|---|---|
| `.dev/launcher/` | M2 default dev-conductor directory | **absent** at the start of M3, in both this checkout and the Downloads copy. Nothing records whether it was ever created: M2's tests used isolated `.dev/t/` directories. | none (the M3 launcher would still never open it) |
| `.dev/r/` (54 run directories) | M1/M2 smoke and auth-regression reports and logs; conductor data already cleaned | 1.0 MB | kept, untouched |
| `.dev/t/` (16 run directories) | M2 launcher-test run directories | 420 KB | kept, untouched |
| `.dev/sandboxes/`, `.dev/logs/`, `.dev/playwright/` | M1/M2 logs and reports | < 400 KB | kept, untouched |
| `/mnt/holochain/offloaded/sf/Downloads/openweb-studio` | Previous checkout (recovery copy, M1 data) | 7.7 GB (measured, read-only `du`) | **untouched** (owner instruction) |

M3 test runs create **new** directories under `.dev/t/` and `.dev/r/`, plus
`.dev/repro/` for the reproducibility check (removed after it passes). The developer's
own data lives in the new per-DNA directory.

## Why per-DNA directories
- **Nothing is reused by accident.** A cell for one DNA is never opened by a launcher
  built for another, so a DNA change cannot corrupt, reset or mix data.
- **Old data stays usable.** Checking out an older commit and running the launcher
  selects that commit's directory again.
- **Deletion is a deliberate act.** `npm run dev:clean-runs` touches only `.dev/r` and
  `.dev/t`, never `.dev/dna-*` or `.dev/launcher`.

## Evidence
`ui/tests/e2e/transition.spec.ts` (run in both host and namespace verification):
- **Directory of another DNA.** A directory recorded for the M1/M2 DNA hash is refused
  with no process started. It is byte-identical afterwards (SHA-256 of every file,
  except the launcher's own append-only log).
- **M2-style directory.** One containing conductor data without a recorded DNA is
  refused the same way.
- **Fresh directory.** It is bound to the M3 DNA and reopens normally.

## Migrating real data later
Real users do not exist yet, so M3 needs no data migration. For the future, see
[schema.md §6](schema.md): read the old cell, re-create the data in the new DNA, and key
on `site_id` and digests, not on action hashes.

## Milestone 4: no DNA change
- **M4 changed only the coordinator** (targeted reads, ADR 0013) and the UI. The DNA
  hash is still `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I` (checked at the
  start and end of `verify-m4.sh`).
- **Existing data directories keep working with no transition**, because coordinator
  code is not part of the DNA.
- **The DNA-changing alternative was not built.** A private per-revision index entry
  would need its own transition. The owner preferred the coordinator-only route, and its
  measurements are in ADR 0013.
- **The portable backup is the content-transition vehicle for a future DNA change.** It
  was verified in M4: export → import into another installation with another agent,
  with content and images intact and surviving a restart.
  - It moves the **latest saved revision only**. Signed history, website identities
    (action hashes) and authorship stay with the old cell.
  - It is therefore **not** a full migration and must not be described as one.

## Milestone 5: publishing app added alongside (no website DNA change)

> **WARNING: in holochain 0.7.1, uninstalling an app DELETES its cell databases**
> (`conductor.rs` `uninstall_app` → `delete_cell_databases`).
> - Never uninstall `openweb_studio`: that would delete the private websites and their
>   signed history.
> - Never uninstall `openweb_publishing`: that would delete the private publication
>   bindings.
> - Use `disableApp` / `enableApp` (or `--publishing disabled`) instead.
> - The launcher contains no uninstall call, and a test asserts it never logs one.

**What happens when an M5 launcher first opens an M4 data directory:**
- The website app, website DNA (`uhC0k1Png…DB67I`), network seed, agent and data are
  untouched.
- `publishing.json` is written first: the publishing DNA bundle hash and a private
  `openweb-publishing-local-<random>` seed.
- The `openweb_publishing` app is then installed **for the same agent key**, enabled and
  granted.

**Lifecycle cases:**
- **Repeated start:** no second install.
- **Crash between install and enable:** enabled on the next start.
- **Crash after writing `publishing.json`:** installed on the next start with the
  recorded seed.
- **`publishing.json` naming another publishing DNA or network:** publishing is
  `unavailable`, and nothing is changed or reset. The editor keeps working.

**Evidence** (`ui/tests/contract/m5-upgrade.test.ts`, run against the **original M4
launcher** built from tag `m4-portability-and-export`):
- The M4 website chain is an **unchanged prefix** after the upgrade, a release, restarts
  and rollback. Only launcher session-grant `CapGrant`/`Delete` pairs are appended, as on
  every launcher start since M2.
- The M4 launcher reopens the upgraded directory with identical websites, revisions,
  contents and image.
- Publishing disabled → the editor API works. Re-enabled → the release is intact.

**DNA hashes:**
- Website: unchanged, `uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I`.
- Publishing: new bundle hash `uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs`.
  Each installation's publishing *network* hash also depends on its seed.
