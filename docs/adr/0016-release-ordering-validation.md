# ADR 0016: Release ordering enforced by agent-activity validation

- **Status:** **accepted** (Milestone 5; owner instruction M5 implementation §4: "if
  stronger validation is reliable and reasonably scalable, implement it before finalising
  the publishing DNA").
- **Scope:** publishing DNA `openweb_publishing` only. No new entry type. No change to
  ownership semantics: ownership still comes only from action authorship.
- **Evidence:**
  - `experiments/m5-publishing-feasibility/zomes/coordinator/tests/ordering.rs` (O1–O6);
  - the product Sweettest `dnas/publishing/zomes/coordinator/publishing/tests/publishing.rs`;
  - logs `.dev/logs/m5/ordering-{correctness,measure,propagation}.log`.

## Question

Can the integrity layer reject a release whose `previous` is not the author's latest
earlier release of the same site? That covers:
- a duplicate predecessor (an application-level branch);
- a stale predecessor;
- a repeated first release.
It must do so deterministically, without mutable global state, wall-clock decisions or
non-deterministic DHT queries.

## Rule

It runs in the `RegisterAgentActivity` op of a `Release` create, at the agent-activity
authorities and in the author's inline validation:

1. Read the release entry (by the entry hash in the signed action).
2. **Anchor** = `previous`, or, for a first release, the site's `PublishedSite` action.
   Releases of a site cannot precede the site's creation.
3. `must_get_agent_activity(author, ChainFilter::until_hash(action.prev_action, anchor).include_cached_entries())`.
   This is a walk of the author's **own linear chain**, fixed by hashes inside the signed
   action. It is deterministic by construction. In 0.7.1, incomplete data yields
   `UnresolvedDependencies` (retried by the conductor), never `Invalid`.
4. If any `Release` of the **same site** appears between the anchor and this action, the
   release is invalid ("release history must be linear").

**Application-level branching vs source-chain forks:**
- **Branching** means two releases naming the same `previous` on one valid linear chain.
  This rule rejects it.
- **A source-chain fork** means two actions with the same `prev_action`, which needs a
  modified conductor. Holochain's system validation detects it at the agent-activity
  authorities and issues warrants. `must_get_agent_activity` "follows the linear chain
  path and excludes any forked actions" (hdi 0.8.1 docs).
- Releases on two forks of one author's chain are therefore a fork problem, outside this
  rule.

## Correctness results (the coordinator bypassed through a test-only zome)

| Case | Result |
|---|---|
| First release; correct sequential releases | accepted |
| Repeated first release (`previous = None` after one exists) | **refused** |
| Duplicate predecessor (r1 already superseded by r2) | **refused** |
| Stale predecessor (two behind) | **refused** |
| Cross-site predecessor | refused (structural rule) |
| Interleaved releases of two sites | accepted. Other sites' releases do not count |
| Releases committed **without** a `SiteReleases` link | still count. The rule reads the chain, not links, so a missing link cannot hide a release from ordering |
| Official coordinator: site + first release in one commit (chain top still in the scratch space) | accepted. A branch attempt afterwards is refused |
| Missing dependency at commit (release naming a site that does not exist) | commit refused (`IncompleteCommit(DepMissingFromDht)`); nothing written |
| Delayed dependencies: a second agent joins after 5 releases and validates as an authority | converges; **0 invalid ops** on both conductors |
| Concurrent publications (4 windows × 3 rounds) | exactly 1 commits per round. The others: `HeadMoved` or `STALE_RELEASE` |

## Cost measurements

**Setup:** synthetic, one machine, in-process conductors. Latency is one release commit,
including inline validation. **Control** = the identical DNA without the rule, built
from the same source with the `ordering` feature off.

| Releases already on the chain | Case | Control p50 | **With rule p50** | Note |
|---|---|---|---|---|
| 10 / 100 / 500 | next release of the same site | 15 / 18 / 23 ms | **15 / 18 / 24 ms** | walk length 1–3 actions: no measurable cost |
| 10 / 100 / 500 | release of a site after n/5 releases of another site | 16 / 20 / 25 ms | **18 / 40 / 135 ms** | linear in releases since this site's previous one |
| 10 / 100 / 500 | FIRST release of a site created before everything else | 13 / 17 / 24 ms | **49 / 241 / 1,049 ms** | worst case: the whole chain (≈1 ms per action) |

Memory (test process including conductors) rose with the number of conductors created in
the run. It is not a per-call cost. Peak process RSS: 1.7 GB with the rule against
0.9 GB for the control after their 500-release runs, measured in separate conductors of
the same process.

**Propagation to a second agent** (two conductors, same network):

| History | Next release seen by B (control / rule) | Next release fully integrated | Backlog catch-up when B first joins (control / rule) | Invalid ops |
|---|---|---|---|---|
| 30 | 1.96 / 1.89 s | 2.46 / 2.40 s | 4.0 / **48.2 s** | 0 |
| 100 | 1.94 / 3.08 s | 2.45 / 3.60 s | 3.0 / **62.8 s** | 0 |
| 300 | 2.81 / 1.97 s | 3.39 / 2.50 s | 2.5 / **165.1 s** | 0 |

## Decision and its limits

**Adopted.** It is reliable (deterministic; every case above), and its cost is bounded
and predictable:

- **The author.** No extra cost for normal publishing:
  - The official coordinator creates the site in the same commit as its first release
    (walk length 0).
  - Later releases walk back only to the previous release of that site.
  - The worst case is linear in the author's publishing chain since that anchor: about
    1 ms per action on this machine. It is reached only when a site created long ago
    receives its first release after many releases of other sites. The official
    coordinator never does this.
- **A newly joining validator** catches up slowly on a long backlog: about 0.5 s per
  release here.
  - The cause: it receives ops out of order. Each walk waits as `UnresolvedDependencies`
    until the author's earlier actions are integrated, then retries with backoff.
  - It converged in every run.
  - Retrieving releases is **not** delayed: record authorities do not run this rule.
- **Globally guaranteed linearity is NOT claimed.**
  - Honest conductors cannot author a branch: inline validation refuses it.
  - A modified conductor that skips inline validation can publish one. Agent-activity
    authorities then mark it invalid and issue a warrant.
  - Record authorities may still serve the record through `get`, and 0.7 documents
    automatic blocking as a future feature.
  - Verifiers therefore still **detect** conflicts in the history they can see.
    `openweb-release-verification/1` property 7 reports conflicting histories.

**Unbounded scans:** the walk is bounded by the author's own chain length. It never
scans other agents' data or the network. A future DNA version could bound it further, for
example by recording the latest-release position, if real publishing histories grow
large. That would be a new DNA, not a coordinator change.

**Rejected alternatives:**
- **Coordinator-only linearity:** not enforceable against modified coordinators.
- **Link-based checks:** links are optional discovery records. An unlinked release would
  escape the check (tested).
- **`UntilTimestamp` filters:** wall-clock based; rejected by the owner's constraints.
