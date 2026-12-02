# Universal Website Importer · IMP-0 review

IMP-0 is an isolated feasibility study of converting externally authored source into existing editable OpenWeb v1 components. The owner review gate is open. IMP-0R inspected six Stitch archives and 18 viewport documents, including FORM & FIELD. Its mobile member is verified inside the archive. The separately named standalone attachment remains unavailable. Evergreen Health and Beyond Borders remain reserved.

- [Architecture, security and production gates](architecture.md)
- [Official Google source register and connector proposal](google-research.md)
- [Component, CSS and design system compatibility](compatibility.md)
- [IMP-0R acceptance report and IMP-1 prerequisites](imp-0r.md)
- [**IMP-1B: image resolution, isolated optimiser, renderer parity (integration candidate)**](imp-1b.md) · [acceptance runbook](../imp1b-acceptance.md)
- [**IMP-1A: real-fixture acceptance, isolated importer, Import website, Gate A/B register**](imp-1a.md)
- [IMP-0L local acceptance: live conductor, faults, release, DNAs, register](imp-0l.md)
- [Import execution boundary: isolated launcher-hosted process (implemented for Linux)](execution-boundary.md)
- [Website import isolation threat model](../security/website-import-isolation.md)
- [IMP-1A plan: smallest production import](imp-1a-plan.md)
- [Renderer profile proposal (ADR, proposed)](../adr/renderer-profile-proposal.md)
- [Historical IMP-0 feasibility evidence](evidence.md)
- [Import review and visual acceptance specification](review.md)
- [Machine-readable fixture summary](fixture-summary.json)

## Reproduce

Run from the checkout, preferably in the project flake. Supply local copies of the original archives to the inventory harness. It prints evidence JSON to stdout without extracting archive members to disk or emitting candidate source text. The full report includes source class and selector strings. Keep it local because those strings can contain private resource references. The checked-in summary holds counts, hashes, archive paths and capability findings.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run test:unit -- ui/src/importing shared/zip.test.ts ui/src/project/validate.test.ts ui/src/portable/backup.test.ts ui/src/editor/roundtrip.test.ts ui/src/export/static-site.test.ts shared/release-verify.test.ts shared/release-verify.fixture.test.ts
node ui/tests/import-inventory.ts /absolute/path/to/local-fixture.zip
OPENWEB_CHROMIUM=/usr/bin/chromium node ui/tests/import-browser.mjs /absolute/path/to/local-evidence
```

The browser command accepts optional arguments for a local archive, explicit member path and website name after the output directory. It writes candidate and edited backups, equal-viewport comparisons and representative screenshots in that private directory. Only synthetic runs render a separately authored source reference. The worker and image commands are in the [IMP-0R report](imp-0r.md).

## Baseline

| Reference | Verified GitHub commit |
| --- | --- |
| Remote default, M1 | `4374986ad34658ddcee8fab0186173a069bb8259` |
| M6 | `fe6319f6470cc6d0b09b6418067d7a4c7f7351ff` |
| Collaboration instructions | `646991f32c3a800adf8e3ca02610868f05a6e009` |
| DE-0 | `fa9b0357ae3fdf1cf7861b1ca88c63495218250e` |
| DE-1 | `9ba9505abb49d26224c104fd6f5965bdc0a85850` |
| Remote Design Engine checkpoint and IMP-0 base | `333e9d47e4fa3935aa4849e7734e307c8e005353` |

Fetched refs and tags from the private repository on 2026-12-02. The checkpoint descends from all four milestone and design references listed above. The default branch has no unique commits over the checkpoint. The remote had no open PRs. The dedicated worktree was created from the sanitised GitHub history under `codex/imp0-universal-import`. The prior local checkout `/mnt/holochain/openweb-studio` is absent here. Owner-local commits or approvals remain unverified.

The repository handoff records the Claude GitHub synchronisation assignment awaiting review and the Design Engine checkpoint awaiting verification. The Notion assignment roster labels proposals as planned roles. IMP-0 touches only its own module, feasibility tests, dev dependency metadata and documentation. No conflicting shared product files were changed. The project hub's earlier local-ahead observation remains plausible for the unavailable local checkout. [Project Hub](https://app.notion.com/p/429b6c6d5c0481cab8bfc31875ef5e6e) · [Agent assignments](https://app.notion.com/p/429b6c6d5c0481a8a84ee842e6f5aa9e)

Project versions from the locks and configuration are GrapesJS 0.23.9, React/React DOM 19.3.1, Vite 8.4.0, TypeScript 6.0.3, Vitest 5.1.2, Playwright 1.65.1, Holochain 0.7.1, HDK 0.7.1, HDI 0.8.1 and `@holochain/client` 0.21.1. Node 24.22.3 and npm 11.19.1 ran the Cloud checks. Chromium 156.0.8078.79 ran with its sandbox enabled.
