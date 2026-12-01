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
