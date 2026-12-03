# Development status

Last updated: 2026-12-01 (GitHub sync session). Keep concise; update every session.

| Item | State |
|---|---|
| Latest completed milestone | **M6** independent hosting and Holo integration; complete, **awaiting owner review** |
| Last owner-accepted milestone | M4 accepted; M5 verified and integrated locally (tag `m5-verifiable-publishing`); M6 pending review |
| Current milestone | None started. **M7 not started** (needs owner approval) |
| `origin/main` | M1 only (`4374986`). Not advanced: later milestones await owner approval to merge |
| Active branches | `milestone-3-private-persistence`, `milestone-4-portability`, `milestone-5-publishing`, `milestone-6-holo-hosting`, `claude/github-sync-docs` (this workflow) |
| Active agent assignments | Claude: GitHub sync and collaboration docs (this branch). Others: none recorded |
| Bugs | None recorded in the repo; log new ones in Notion and link here |
| Outstanding decisions | See `DECISIONS.md` (licence D07, hosting D05 provisional, governance, identity recovery) and proposed ADR 0018 |
| Security blockers | Conductor binary advisories unresolved (QUIC library, bundled SQLite, UDP wildcard bind): **no public network participation**. Unsent upstream disclosure drafts are held locally, not in git |
| Next recommended | Owner review of M6 and decision on merging M3–M6 into `main` via PR; resolve advisories; then M7 scoping |

**History note:** branches on GitHub are *rewritten copies* of the local ones (same trees
except two removed sensitive doc paths, new hashes after `f85c7f0`). Local-only originals
exist in `/mnt/holochain/openweb-studio`. See `docs/AGENT_HANDOFF.md`.

**Recent commits (GitHub):** see `git log origin/milestone-6-holo-hosting`; tags
`m3-private-persistence`, `m4-portability-and-export`, `m5-verifiable-publishing`.

## Design Engine feasibility checkpoint · 2 December 2026

The dedicated `codex/de1-foundation` branch carries the DE-0 backup comparison, DE-1 theme inspector prototype, and the production integration review. DE-0 at `fa9b0357ae3fdf1cf7861b1ca88c63495218250e` is an ancestor of the DE-1 prototype at `9ba9505abb49d26224c104fd6f5965bdc0a85850`. The checkpoint is incomplete for production integration. The authoritative checkout and conductor need local verification. [Integration review](design-engine-integration-review.md)

## Universal Importer feasibility · 2 December 2026

`codex/imp0-universal-import` starts at the sanitised remote Design Engine checkpoint `333e9d47e4fa3935aa4849e7734e307c8e005353`. The detached local importer and synthetic native editing proof are available for review. Five supplied archives, 15 screens and their design systems were inspected. FORM & FIELD input and conductor-backed acceptance are outstanding. Shared production editor, validation, renderer, backup/release formats and both DNAs have no changes from this assignment. IMP-1 awaits approval. [IMP-0 evidence and architecture](importing/README.md)

## Universal Importer acceptance · IMP-0R · 2 December 2026

Six supplied Stitch archives and 18 viewport documents have detached validation and backup evidence. FORM & FIELD and Flowspace passed native edit and reopen checks in Chromium. Equal internal viewport measurements exposed a box-sizing difference and FORM & FIELD export overflow. Production use remains gated on owner review, pinned conductor and rebuilt DNA evidence, and an approved renderer and worker policy. [IMP-0R report](importing/imp-0r.md)

## Universal Importer local acceptance · IMP-0L · 2 December 2026

`claude/imp0l-local-acceptance` starts at `dd495dd`. Results:

- **Live gates pass:** against the pinned 0.7.1 conductor and launcher, on synthetic candidates
  only. Host 14 passed + 1 offline-only skip; network namespace 15/15.
- **Real fixtures:** FORM & FIELD and Flowspace are still unavailable on this machine.
- **DNAs:** both rebuilt hashes equal the approved values and are reproducible.
- **`verify-m6.sh`:** FAIL 31/35. Three failures are fresh-checkout or repository defects that
  pass with their preconditions supplied. Step 33 matched the owner's running conductor, which
  was not touched.
- **Importer fix:** the importer no longer opens imported sites as "Unsaved changes" (attribute
  key order).
- **Production import:** not enabled. Owner review is required.

[IMP-0L report](importing/imp-0l.md)

## Website import · IMP-1A · 2 December 2026

`claude/imp0l-local-acceptance`. With the real fixtures (SHA-256 verified, held outside git):

- **FORM & FIELD and Flowspace** pass every live gate, and **Gate B passes 10/10**: Import
  website from the original ZIP or HTML files → isolated conversion → review → private website →
  edit → restart → restore → independent backup owner → export → signed release.
- **Website import** is implemented for Linux in an isolated sandbox:
  - cgroup limits plus bubblewrap plus Node's permission model;
  - adversarial tests 11/11;
  - fail closed;
  - **off by default** (`--site-import`).
- **Renderer Option A** (canvas = v1 export layout, 0 px over 108 measurements); export bytes
  are unchanged.
- **Verification:** steps 08/21/27/33 fixed.
- **No DNA change.**
- **Awaiting owner release review.** [IMP-1A report](importing/imp-1a.md)

## IMP-1B image resolution · 2 December 2026

Branch `claude/imp1b-image-resolution` (from approved IMP-1A baseline `da7c2ee`). Integration
candidate, **not accepted, not released**; website import stays off by default.
Typed unresolved-image diagnostics (protocol v2), isolated jSquash optimiser in the existing
sandbox, staged-candidate controller and review UI, canvas `<img>` renderer parity.
Candidate `2329006`: `verify-imp1b` PASS 26/26 (nested `verify-imp1a` 14/14, `verify-m6` 35/35);
STILL PNG 904,503 B and WebP 731,488 B, both lossless with exact RGBA; all six original fixtures
pass; renderer 0 px over 702 + 180 + 24 measurements. Browser-chrome zoom BLOCKED; approved
replacement files not supplied. [Report](importing/imp-1b.md)

**3 December 2026:** owner approved the IMP-1B implementation and decisions; final acceptance
PASSED on `472c240` (`verify-imp1b` 28/28, nested imp1a 14/14, m6 35/35), including actual browser
zoom 75–200 % in a headed browser, accessibility and interruption safety. Not released, not
enabled by default; release authorisation pending.

**3 December 2026 — IMP-1B ACCEPTED** by the owner as a completed engineering milestone.
Checkpoint `6bb7af1` (`verify-imp1b` 29/29, fresh worktree; tag `imp1b-accepted`, local).
Linux-only, fail-closed, disabled by default; local `--site-import` use approved. Not merged into
`main`, not released; public distribution and public network participation not authorised. Next:
project consolidation and Design Engine assessment (`docs/plan/consolidation-and-design-engine-assessment.md`)
for review; no implementation milestone started.
