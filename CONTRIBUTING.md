# Contributing

Applies equally to human contributors and AI development agents. The full rules are in
[AGENTS.md](AGENTS.md); this is the short workflow. The repository is **private**.

1. **Sync:** `git fetch --all --tags --prune`; read `docs/DEVELOPMENT_STATUS.md` and
   `docs/AGENT_HANDOFF.md`; check open PRs for overlapping work.
2. **Branch** from the latest integrated base: `<agent-or-name>/<topic>` (or `fix/`,
   `feature/`, `research/`). Use a separate worktree for concurrent work
   (`git worktree add ../ows-<topic> <branch>`).
3. **Claim your scope** in `docs/AGENT_HANDOFF.md` (files touched, deliverables).
4. **Develop** with small commits, tests, and doc updates. Use the pinned flake:
   `nix develop -c npm test`, `npm run typecheck`, `npm run test:unit`, `cargo fmt --check`.
5. **Before pushing:** confirm no secrets, runtime data, unsent security drafts or build
   artifacts are staged (AGENTS.md §7). Push your branch; never force-push shared branches.
6. **Open a pull request** to `main` with: summary, verification run (and what was *not*
   run), security notes, DNA-hash impact (`[DNA HASH CHANGE]` or "none"), docs updated.
7. **Review and merge:** owner approval is required for milestones and architecture. CI
   (see `docs/ci-plan.md`) must be green, but green CI alone is not approval.
8. **Finish:** update the status and handoff docs; report the remote commit hash.

Commit messages: imperative, scoped (`UI:`, `Docs:`, `Coordinator:`, `Verification:`). Mark
DNA-affecting commits `[DNA HASH CHANGE]`. Do not commit generated files or personal data.
