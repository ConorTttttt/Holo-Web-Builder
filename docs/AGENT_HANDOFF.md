# Agent handoff

One block per assignment. Update when you start, pause and finish. Keep it short.

## Template
- **Assignment / agent / branch:**
- **Scope and files/components:**
- **Progress / tests run:**
- **Outstanding / blockers:**
- **Commits / PRs:**

## Active

### GitHub synchronisation and collaboration workflow
- **Agent / branch:** Claude Code / `claude/github-sync-docs`
- **Scope:** `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`, `.gitignore`, `docs/ci-plan.md`,
  this file and `docs/DEVELOPMENT_STATUS.md`. No product code, no DNA changes.
- **Progress:** M3–M6 branches and milestone tags published as sanitised copies; docs written.
  Checks run: history-wide secret/artifact scan; tree diff against originals. No product
  tests run (docs only).
- **Outstanding:** owner review; decide whether and when to open PRs into `main`; enable
  branch protection (see `docs/ci-plan.md`); decide how the local checkout adopts the
  sanitised history (below).
- **Blockers / notes:**
  - The local checkout `/mnt/holochain/openweb-studio` still has the original (unsanitised)
    commits. Do **not** push its branches. Future work should branch from `origin/*`.
    Convert it by fetching `origin` and checking out new branches from the published
    refs; keep the old branches until the owner approves deleting them.
  - Residual mentions of an unreported dependency advisory remain as summaries in several
    reports (M4–M6, `CLAUDE.md`, `docs/security/known-limitations.md`). Owner to decide
    whether to redact further.

### Design Engine feasibility checkpoint
- **Branch:** `codex/de1-foundation`, based on the published sanitised `646991f` history.
- **Scope:** DE-0 and DE-1 backup-copy prototypes, GrapesJS and browser tests, proposed persistence ADR and integration evidence.
- **Review gate:** verify the active local checkout and conductor. Prove rollback preserves existing Redo, review the responsive renderer profile, confirm the Vite lifecycle cause and obtain approval for the authoring format before live Apply.
- **Evidence:** [Integration review](design-engine-integration-review.md).

### Universal Website Importer feasibility

- **Assignment / agent / branch:** IMP-0A/B/C / Codex / `codex/imp0-universal-import`.
- **Scope:** `ui/src/importing/`, detached evidence harnesses and synthetic fixtures, development dependencies and `docs/importing/`. Existing product boundaries were called directly and had no edits.
- **Evidence:** Five attached archives and 15 screens, local DESIGN.md and Tailwind extraction, native v1 backups and isolated Chromium editing on synthetic input. [Acceptance register](importing/evidence.md).
- **Outstanding:** FORM & FIELD archive and mobile source, owner-local baseline reconciliation, pinned live persistence and release checks, responsive parity, worker/time and decode gates. Stop at the IMP-0 review gate.

### IMP-0R acceptance closure

- **Assignment / agent / branch:** Codex / `codex/imp0-universal-import`, resumed from `85ae4ac54ddbc3e47a3e442e380cba4ce238ad7a` in the existing dedicated worktree.
- **Scope:** Detached import acceptance, fixture evidence, targeted diagnostics fixes and isolation experiments. Preserve native authoring, renderer, persistence and both product DNAs.
- **Evidence / state:** Six archives and 18 screens inventoried. Real FORM & FIELD and Flowspace backup and editable component proofs passed. Renderer, worker and image evidence is recorded. Pinned conductor and DNA rebuild gates remain open. [IMP-0R report](importing/imp-0r.md).

### IMP-0L local acceptance

- **Assignment / agent / branch:** IMP-0L / Claude Code / `claude/imp0l-local-acceptance`
  (worktree `/mnt/holochain/ows-imp0l`, from `dd495dd`; Codex's branch untouched).
- **Scope and files:**
  - `ui/src/importing/convert.ts` (editor key order);
  - `ui/tests/e2e/import-live.spec.ts` and an opt-in `import-live` project in `ui/playwright.config.ts`;
  - renderer probes in `ui/tests/import-browser.mjs`;
  - `experiments/imp0l-import-host/` (research only);
  - docs under `docs/importing/` and `docs/adr/renderer-profile-proposal.md`.
  - No product route, launcher, CSP, validator, renderer, format or DNA change.
- **Progress / tests run:**
  - `verify-m6.sh` baseline: FAIL 31/35, explained in the report.
  - Live import suite: host 14 passed + 1 skipped; namespace 15/15.
  - Unit 604 passed + 1 skipped. Typecheck, fmt, isolation probe, renderer probe.
- **Outstanding / blockers:**
  - Private fixture package not on the machine.
  - Owner decisions on renderer option, execution boundary, IMP-1A scope and the verification
    fixes (steps 08/21/27/33).
  - The local unpushed `29e0d06` in `openweb-studio-canonical`.
- **Commits / PRs:** see the branch; no PR opened.

### IMP-0L closure and IMP-1A

- **Assignment / agent / branch:** IMP-1A / Claude Code / `claude/imp0l-local-acceptance`
  (worktree `/mnt/holochain/ows-imp0l`; fresh verification worktree `/mnt/holochain/ows-imp1a-verify`).
- **Scope and files:**
  - `scripts/launcher/import/` (isolated import process), `shared/import-protocol.ts`, and
    launcher wiring (`main.ts`, typed errors, two endpoints);
  - `ui/src/screens/ImportWebsiteDialog.tsx`, `ImportOutcome.tsx`, and honest outcomes in
    `ImportDialog.tsx`;
  - the publish preflight;
  - renderer Option A (`createEditor.ts`);
  - verification fixes (`check-owned-processes.sh`, `verify-m6.sh`, `verify-imp1a.sh`);
  - tests and docs.
  - No DNA, backup, renderer-byte, release-format or CSP change.
- **Tests:** see the IMP-1A report (fresh-worktree `verify-m6` and `verify-imp1a`, Gate B
  10/10, live 15+1, isolation 11/11 ×4, renderer gate 108 measurements).
- **Outstanding:**
  - owner release decision;
  - the `29e0d06` fast-forward proposal;
  - macOS/Windows sandboxes;
  - canvas image-size parity;
  - Profile 2 with DE-1.

### IMP-1B integration and evidence closure

- **Assignment / agent / branch:** IMP-1B / Claude Code / `claude/imp1b-image-resolution`
  (worktree `/mnt/holochain/ows-imp1b`, from `da7c2ee`; `claude/imp0l-local-acceptance` untouched).
- **Scope and files:** `shared/{unresolved-images,optimise-protocol,import-protocol}.ts`,
  `scripts/launcher/import/` (child, host, endpoints, optimise-*), `ui/src/importing/`
  (evidence, mapper, staged controller, image-review UI), `ui/src/screens/ImportWebsiteDialog.tsx`,
  `ui/src/editor/` (canvas `<img>`), tests, `scripts/verify-imp1b.sh`, docs. No DNA, backup,
  export-byte, release or CSP change. New exact build deps: `@jsquash/png|oxipng|webp`.
- **Progress / tests run:** `verify-imp1b.sh` PASS 26/26 on `2329006` (nested imp1a 14/14,
  m6 35/35). Earlier FAIL runs on `8dfe6d8`, `0968218` kept (test-harness causes, fixed).
- **Outstanding / blockers:** owner review of the decisions in `docs/importing/imp-1b.md` §2;
  approved replacement files; browser-chrome zoom (BLOCKED in headless Chromium). Not released.
- **Commits / PRs:** see the branch; no PR opened.
- **Final acceptance (3 Dec 2026):** owner approved the implementation; acceptance PASSED on
  `472c240` (`verify-imp1b` 28/28). Corrections: reconcile keeps its error (Reconnect), dashboard
  row wraps at 200 % zoom, KB sizes. Failed run kept: `ab89708` (26/28, screenshot rewrite).
  Release and default enablement NOT authorised.
- **Owner acceptance (3 Dec 2026):** IMP-1B accepted as a completed milestone; checkpoint
  `6bb7af1` (29/29, fresh worktree `/mnt/holochain/ows-imp1b-verify`). Step-count history
  corrected (proposed script had 28 numbered steps; clean-and-pinned restored as step 27).
  Evidence archived privately. The owner runs a `--site-import` launcher from
  `/mnt/holochain/ows-imp1b` (`.dev/owner-imp1b`): never stop it; verify in a separate worktree.
