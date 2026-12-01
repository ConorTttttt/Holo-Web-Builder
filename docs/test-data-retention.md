# Test-data retention policy (approved, Milestone 5)

_Status: **approved by the owner** (M5 implementation authorisation §13), with these
boundaries:
- only positively identified, disposable, project-owned test data may be removed
  automatically;
- meaningful failure evidence is preserved;
- benchmark results, patches, scripts and representative fixtures are preserved;
- developer-created website databases are never removed automatically;
- active conductor data is never removed;
- unexpected resolved paths and symbolic links are rejected;
- the Downloads recovery copy is never deleted._

## 1. Classes of local data

| Class | Location | Contains | Retention |
|---|---|---|---|
| A. Developer databases | `.dev/dna-*/`, `.dev/launcher/` (none currently in the active checkout) | the developer's own websites, agent keys | **Never deleted automatically or by policy.** Only on an explicit owner instruction naming the directory. |
| B. Recovery copies | `/mnt/holochain/offloaded/sf/Downloads/openweb-studio` | M1-era checkout | Kept until the owner approves deletion. |
| C. Disposable test conductors | `.dev/r/<id>/c`, `.dev/t/<id>/c` | synthetic keys and data created by tests | Eligible for removal (§2) |
| D. Evidence | `.dev/logs/**`, `.dev/r/<id>/*.log`, `.dev/t/<id>/{launcher.log,state.json}`, `.dev/playwright/` | logs, summaries, configs, screenshots | Kept for the current and previous milestone. Older evidence is summarised in reports, then eligible on approval. |
| E. Build artefacts | `target/`, `.dev/m3-baseline-target/`, `.dev/advisory-candidate/` | rebuildable binaries | Rebuildable. Removal does not need data approval, but is reported (size). |
| F. Benchmark worktree | `.dev/m3-baseline` | source at tag `m3-private-persistence` + committed patch | Reconstructible: `scripts/m4-revision-bench.sh` re-creates it (verified M5). Removed with `git worktree remove` after the owner's approval; a benchmark run re-creates it, and it is removed again afterwards. |
| F2. M4 launcher worktree | `.dev/m4-launcher` | tag `m4-portability-and-export` source (+ copied UI build and hApp), used by `ui/tests/contract/m5-upgrade.test.ts` | Reconstructible by the test itself; remove with `git worktree remove` when no longer needed (needs no data approval: no user data) |
| G. Committed fixtures | `ui/tests/fixtures/**`, `docs/milestone-reports/*-screenshots/` | representative data | Never deleted by cleanup. |

## 2. Rule for class C (standing approval, within the owner's boundaries above)

A directory may be removed by `scripts/clean-test-runs.ts` **only if all of these hold**,
and the removal is recorded in the next report:

1. Its resolved real path matches `<repo>/.dev/{r,t}/<id>/c` exactly, and neither it nor
   anything inside it is a symbolic link.
2. No process has it in its command line, working directory or open files.
3. It is older than the current milestone's final verification run. Data from the
   *current* milestone stays until its report is accepted.
4. Before removal, `conductor.log` and `conductor-config.yaml` are copied to
   `.dev/logs/cleanup-<milestone>/conductor-logs/`, and an inventory (paths and sizes) is
   written next to them.
5. Its content looks like a conductor directory (`conductor-config.yaml`, `databases`,
   `ks`) or a known synthetic transition fixture (`transition.spec.ts` placeholders).
   Anything else is reported, not removed.

The script must not take globs or paths from outside these rules.

## 3. Practical cadence

- After the owner accepts a milestone report: remove class C from that milestone (§2),
  and report the count and size.
- Every verification script prints the class C total at the end, so growth is visible.
- Expected growth: about 60–70 MB per test conductor; about 50 conductors per full
  verification, roughly 3 GB per run.

## 4. Never

- Delete classes A, B or G without a named instruction.
- Delete anything outside the repository's `.dev/` (except the owner-approved recovery
  copy, when approved).
- Use `rm` on paths built from untrusted input, or follow symbolic links.
