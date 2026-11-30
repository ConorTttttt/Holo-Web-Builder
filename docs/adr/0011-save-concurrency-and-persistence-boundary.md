# ADR 0011: Save concurrency, idempotency and the persistence boundary

- **Status:** accepted (Milestone 3). Builds on ADR 0007 (the launcher signs; the
  browser holds no credentials), which the owner approved on 30 November 2026.

## Context

The owner asked for four things:
- explicit saving;
- no silent overwrites from multiple windows;
- source-chain transaction semantics rather than an application-level "latest" check
  alone;
- honest handling of interrupted saves and ambiguous results, with reconciliation
  before any retry.

They also asked that the browser↔launcher boundary validate on both sides and expose
only the required operations.

## Decision

### 1. Transactions: Strict chain-top ordering is the compare-and-swap
- `save_revision` reads the latest revision of the site and compares it with
  `expected_parent`. Then it commits, all in **one** zome call.
- Holochain 0.7.1 runs a zome call against one chain snapshot. The default
  `ChainTopOrdering::Strict` makes the flush fail with `HeadMoved` if **any** action
  was committed to the chain in between, and then nothing is written.
- So the check-then-write cannot be split by another writer. This is proven by
  Sweettest: 8 racing calls produce exactly 1 commit. Through the launcher API, 4 racing
  requests produce 1 OK and 3 `STALE_REVISION`.
- A `HeadMoved` caused by an *unrelated* write (for example an image upload in the same
  moment) is safe to retry because nothing was written. The launcher retries it up to 3
  times. The retry re-evaluates staleness, so a racing *save* of the same site surfaces
  as `STALE_REVISION`, never as an overwrite.

### 2. Idempotency: operation ids bound to a snapshot
- The browser generates a 128-bit `op_id` for each save attempt. It is bound to one exact
  content snapshot and one expected parent (`SaveController`).
- The zome checks replay **before** staleness. A repeated request whose `op_id` is
  already on the chain returns that revision as `replayed`. Reusing an `op_id` for
  different content is refused.
- `create_site` is idempotent through the browser-generated `site_id`. A lost response to
  the first save can therefore never create two websites.

### 3. Ambiguity: reconcile first, then save newer edits
- These outcomes are **ambiguous**: launcher `TIMEOUT`/`NETWORK` (reported to the browser
  as `SAVE_OUTCOME_UNKNOWN`), `LAUNCHER_UNREACHABLE`, `CONDUCTOR_UNAVAILABLE` and
  `INTERNAL`. In each case the request may or may not have committed.
- The browser keeps that exact request as *pending*. The next save re-sends it **first**:
  - `replayed`: it had committed, and the baseline moves to it;
  - `created`: it had not;
  - `STALE`: someone else saved first.
  Only after that are newer edits saved, as a new operation.
- **Conclusive** answers drop the pending request: `STALE`, `VALIDATION_FAILED`,
  `INVALID_INPUT`, `OVERSIZED`, `UNSUPPORTED_MEDIA` and `NOT_FOUND`. So do requests that
  provably never ran (session ended, `CONFLICT`), unless an earlier attempt of the same
  request was already ambiguous.
- The editor shows "Saved to your local Holochain" only after a confirmed `created`,
  `replayed` or `unchanged` answer. Its content is never modified by a failed save.

### 4. Stale saves: explicit choice, history kept
On `STALE_REVISION` the editor keeps the user's content and offers two choices:
- **Save mine as the newest version** (rebase: the latest becomes the parent, and a new
  revision is added on top). The other window's revision stays in the history.
- **Discard mine and load the latest.**

Nothing is overwritten without the user choosing it. Even then, nothing is removed.

### 5. Persistence boundary (browser ↔ launcher ↔ zome)

| Layer | Validates |
|---|---|
| Browser | `validateProject` before save and after load; asset bytes sniffed, decoded and hashed before upload; loaded images re-sniffed and digest-checked |
| Launcher | exact key sets; hash, UUID and op-id formats; names; the **same** `validateProject` (imported from `ui/src/project`, Node type-stripping); the **same** image sniffer; SHA-256 of uploads; per-path body limits; re-validates stored projects and image bytes before returning them |
| Coordinator | site ownership (own chain), replay, stale and unchanged checks, asset bindings to own blobs, bounds |
| Integrity | ADR 0010 table (author side), immutability (everyone) |

- Exposed operations: exactly the nine persistence functions plus `ping`. They appear in
  the `Listed` grant and in a fixed handler table, one endpoint per function.
- Function names are literals in code. Request data never selects a function.
  `/api/zome/*` and similar paths return 404.

### 6. Reconnecting without losing edits
- Reloading a page ends its session (M2, by design), so a lost session would otherwise
  force the user to lose unsaved work.
- The editor therefore accepts a **pasted launch link** and establishes a new session in
  place. The link is single use, same origin only, and never stored.
- This is also how a window recovers after a full launcher and conductor restart.

## Consequences
- **Concurrency is per agent chain.** Two different agents cannot edit one website.
  Collaboration remains an open owner decision.
- **Lock-step writes.** Every write on the owner's chain (including image uploads)
  serialises with saves. A racing upload can cause a retried save. It never causes a
  lost one.
- **Single session.** The launcher still allows one browser session at a time. A second
  window takes the session over, and the first reconnects with a new link. "Two windows"
  are therefore tested as sequential sessions plus true concurrency at the API and zome
  levels.
