# AGENTS.md — shared instructions for all development agents

Applies to Claude Code, Codex, ChatGPT and any other authorised agent or human.
`CLAUDE.md` holds Claude-specific detail and defers to this file. `DECISIONS.md` records
owner decisions; the most recent owner instruction wins over everything else.

## 1. Objectives
OpenWeb Studio is a local-first visual website builder on Holochain: private drafts,
portable export/import, verifiable signed releases, and independent or Holo-based hosting.
Privacy, data preservation and verifiability outrank feature speed.

## 2. Architecture and layout
- `dnas/` Holochain DNAs: site builder (integrity + coordinator zomes) and publishing.
- `workdir/` happ/DNA bundle manifests. `shared/` shared types.
- `ui/` Vite web app (editor, preview, export/import, hosting UI), Playwright and vitest tests.
- `scripts/` dev runtime, launcher, build, verification (`verify-mN.sh`), hosting lab.
- `docs/` architecture, ADRs (`docs/adr/`), formats, security, plan, milestone reports.
- `experiments/` throwaway feasibility code (synthetic DNAs; never product DNA).
Read `docs/architecture.md` and the latest `docs/milestone-reports/` entry first.

## 3. Commands (always inside the pinned flake)
```bash
nix develop -c npm run build:happ        # zomes → WASM → .dna → .happ
nix develop -c npm test                  # build + Sweettest
nix develop -c npm run typecheck         # scripts + UI
nix develop -c npm run test:unit         # vitest
nix develop -c npm run lint:zomes        # clippy, must stay at 0 warnings
nix develop -c cargo fmt --all -- --check
bash scripts/verify-m6.sh                # latest full milestone verification
```
Never use the global `holochain`/`hc`. Never `cargo build` zomes directly (ADR 0005).
Paths may contain spaces; quote them. Limit builds (`CARGO_BUILD_JOBS=6`).

## 4. Standards and testing
- Rust: rustfmt, clippy clean. TypeScript: strict, `typecheck` clean.
- Holochain tests are Sweettest only (no Tryorama/Playground).
- Every behaviour change ships with tests; bug fixes with a regression test.
- Verify Holochain APIs against the exact pinned versions (holochain 0.7.1, hdk =0.7.1,
  hdi =0.8.1, @holochain/client 0.21.1), not memory.
- Report what failed and what was skipped, verbatim; never claim unverified success.

## 5. GitHub synchronisation policy (standing requirement)
Remote: private `ConorTttttt/Holo-Web-Builder` (`origin`). It must stay private.
**Session start:** confirm the repo path and branch; inspect the working tree; `git fetch
--all --tags --prune`; review other agents' branches/PRs and `docs/AGENT_HANDOFF.md`;
choose or create your branch; integrate relevant remote changes before editing affected files.
**During work:** small meaningful commits; push coherent, security-checked checkpoints to
your branch (features, fixes, docs, tests, milestone reports).
**Session end:** run verification; commit; push your branch; update
`docs/DEVELOPMENT_STATUS.md` and `docs/AGENT_HANDOFF.md`; report the remote commit hash,
unfinished work and known failures. Failing/incomplete work may be pushed only to its own
branch, clearly labelled incomplete, and is never merged into `main`.
**Before every push** run the checks in §7. Routine pushes of dev branches are authorised;
force-push, history rewrites of shared branches, and pushes to `main` are not.

## 6. Branching and collaboration
- `main` = latest integrated, verified, owner-approved state. Change it only through a
  reviewed pull request; never force-push it.
- Branches: `<agent>/<topic>` (`claude/m7-editor`, `codex/typography`, `chatgpt/arch-review`),
  or `fix/…`, `feature/…`, `research/…`. Use separate Git worktrees for concurrent work.
- Do not commit to another agent's active branch without coordination. Never discard another
  agent's work to resolve a conflict. Product/architecture conflicts go in
  `docs/AGENT_HANDOFF.md` for owner decision.
- Before starting: check handoff doc and open PRs for overlap; record scope, shared files and
  expected deliverables in the handoff doc.
- Merge only after: diff review, conflict resolution without losing functionality,
  regression tests, §7 checks, compatibility with existing data/formats, docs updated.
- Keep DNA changes in separate commits from UI/test changes.

## 7. Security restrictions (check before every push)
- Never commit: keys, Lair keystores, capability secrets, tokens, API/AI-provider
  credentials, `.env` files, conductor databases, `.dev/`, logs with sensitive data,
  user websites/images, `target/`, `node_modules`, bundles (`.happ`/`.dna`), personal data.
- **Never commit unsent security-disclosure drafts or vulnerability reproductions.**
  They stay local (git-ignored). Do not publish vulnerability details.
- `.gitignore` does not remove files from history: scan new commits (`git diff
  origin/<branch>..HEAD`) for secrets before pushing; if sensitive material is already in
  history, stop and report the paths and commits without exposing values.
- Never log or surface raw conductor errors (they can contain capability secrets).
- Dev/test networks: loopback bootstrap/relay and a random network seed only; never public
  bootstrap/relay URLs; never `hc sandbox generate`.
- Host protection: use only project-owned processes and free loopback ports; no sudo; do not
  touch other conductors, Caddy, bootstrap or relay services; stop what you start.
- Not authorised without owner approval: making the repo public, public deployment or
  network participation, external communications, changing the licence, spending money.

## 8. Holochain DNA preservation
Any change under `zomes/integrity/`, integrity dependencies, `dna.yaml` or build flags
changes the DNA hash. Never change either product DNA without approval; if approved, mark
the commit `[DNA HASH CHANGE]`, isolate it, and call it out in the report. Check with
`scripts/check-dna-reproducible.sh`. Validation must not require fetching private entry
content; ownership comes from action authorship. Keep the `CapGrant` self-delete rule (ADR 0004).

## 9. Data preservation
Existing saved websites, export/import formats (`docs/formats/`) and backups must keep
working. Never delete private website databases or test data without owner approval.
Schema changes need an ADR and migration notes.

## 10. UI/UX requirements
Follow `DESIGN_BRIEF.md` and `docs/design-system.md`: plain language for non-technical
users, honest status wording (never imply published/saved when not), accessible controls,
desktop/tablet/mobile checked, screenshots in the milestone report for visible changes.

## 11. Documentation
Update affected docs with each change: ADRs for decisions, `docs/security/`, schema and
format docs, milestone report, `docs/DEVELOPMENT_STATUS.md`, `docs/AGENT_HANDOFF.md`.
Notion is the planning/feedback hub; GitHub holds code, technical docs and PRs. Link them
where practical; never claim a Notion update that did not happen.

## 12. Milestone approval gates
Work proceeds milestone by milestone. After a milestone report, **stop and wait for owner
review**; do not start the next milestone, merge unapproved architectural changes, or make
open decisions (audience, licence, governance, hosting, pricing, packaging, identity
recovery, collaboration). Passing tests alone is not approval. Do not add a LICENSE file.
