# IMP-1A · smallest useful production import (plan for owner approval)

**Status** Implemented on `claude/imp0l-local-acceptance` (see [IMP-1A report](imp-1a.md)); off by default, Linux only, awaiting owner release review. The plan below is the approved scope. Requires owner approval of this scope, the execution
boundary ([execution boundary](execution-boundary.md)) and the renderer interim
([renderer proposal](../adr/renderer-profile-proposal.md), Option A or "preview-only").

## Outcome

A person chooses **Import website**, selects local HTML/CSS files, a website ZIP or a supported
Google Stitch export, reviews an honest report and a generated preview, and creates **one new
private editable website**. Nothing is written until they confirm. Existing websites, open
editors and unsaved work are never touched.

## In scope

| Area | Scope | Reuses |
| --- | --- | --- |
| Entry | **Import website** beside the existing **Import project** (restore). Labelled file picker, keyboard accessible; drop optional. | `ImportDialog` patterns, `Dialog`, `Notice` |
| Inputs | `.html/.htm` + `.css` + approved rasters (PNG/JPEG/GIF/WebP) as loose files; one `.zip`; Stitch ZIP profile (Tailwind v3 literal config, DESIGN.md tokens as *inspection only*). `.openweb` is refused here and routed to Import project. | `ui/src/importing/*` unchanged in behaviour; `shared/zip.ts` |
| Execution | Launcher-hosted isolated child process with deadline, cancel, attempt id, memory cap where available. | `experiments/imp0l-import-host/` (protocol, host, child) promoted after review |
| Canonical source | List every document (name, language, width hint, exact-duplicate and similarity evidence). Exactly one must be chosen; identical bytes may be auto-grouped but never auto-chosen by filename. | `inspectFiles` comparisons |
| Conversion | Native v1 only (`openweb-project/1`, one page), existing validator, existing limits. | `convertDocument`, `validateProject` |
| Review | Grouped findings (below), counts, per-finding source location, generated preview at 390/768/1,440 px. | `previewDocument`, sandboxed iframe |
| Images | Browser real decode of each candidate raster before Confirm is enabled; oversized images refused with guidance (no automatic recompression in 1A). | `prepareImage`, `imagesDecode` |
| Create | Confirm → `persistImport` (idempotent images, one atomic `create_site`, attempt-fixed `siteId`) → open editor. | M4 restore path, unchanged |
| Name | Defaults to the source title, editable, existing name rules. | `validName` |

## Required fixes found by IMP-0L live acceptance

1. **Unknown outcome wording.** When the create request's response is lost (network reset, or a
   launcher crash after commit), the dialog says "No website was added", but a website **was**
   committed. Retrying with the same attempt yields exactly one website, so data is safe; the
   text is false. IMP-1A must distinguish *refused* (nothing written) from *outcome unknown*:
   "We could not confirm whether the website was created. Check Your websites before trying
   again." It should also offer to check `sites/list` for the attempt's `siteId`, which needs no
   new zome call. Apply the same fix to the existing **Import project** dialog, which shares the
   text.
2. **Retry after launcher restart.** The dialog's attempt survives, but its session does not.
   Retry is refused ("This window is not connected"). The dialog needs the existing in-place
   **Reconnect** flow, so the same attempt (same `siteId`) can be retried without reloading.
   Reloading creates a new attempt and therefore a deliberate second copy.
3. **Editor-canonical output.** The converter must emit attributes in the editor's
   serialisation order (fixed in this branch: `editorKeyOrder`). Otherwise every imported
   website opens as "Unsaved changes" and gains a redundant revision. Keep the byte-exact
   round-trip assertion (live spec, first test) as a gate for every new mapping.
4. **One launcher session at a time.** A second window or tool takes over the session. The
   import dialog must handle `SESSION_REQUIRED` like Save does (reconnect in place), never as
   "nothing was added".

## Out of scope for 1A

Insert into an existing website; multi-page; persisted themes/tokens (DE-1); responsive
authoring; renderer profile 2; fonts, SVG, icons; interactions/forms; remote resources or
provider connections; automatic image recompression; AI assistance.

## Review gates: refuse, require acknowledgement, or allow

Each finding has a disposition (existing `Disposition`). Confirm is enabled only when every
**blocking** item is resolved and every **acknowledgement** item is ticked individually or by
group with its count shown.

| Condition | Rule | Why |
| --- | --- | --- |
| Any `rejected` diagnostic, input over a budget, diagnostics cap reached, conversion `ok:false`, process killed/timed out | **Refuse** (no candidate shown) | Partial results must not look like a conversion |
| No canonical document chosen, or chosen document differs from others with no explicit choice | **Block** | Never merge or guess |
| Visibility findings (`hidden`, closed `details`, `dialog`, CSS-hidden, responsive variants) > 0 | **Acknowledge per group**, listing affected text; preview marks them | Hidden content may now be visible (or vice versa) |
| Duplicate navigation (≥ 2 groups with the same link-label set, e.g. desktop + mobile nav flattened) | **Acknowledge**, offer "keep first only" | Observed in FORM & FIELD at 390 px |
| Missing images (`IMAGE_PLACEHOLDER`) | **Acknowledge** with count; placeholders stay editable; explain they are *not* exported until replaced | Canvas/export placeholder difference |
| Missing fonts, icons, external stylesheets | **Acknowledge** | Appearance will differ |
| Unsupported linked components (links wrapping cards/containers that lose the link) | **Acknowledge per link**, show destination text | Behaviour loss |
| Unresolved or relative links, placeholder `#` links | **Acknowledge** | Navigation loss |
| Unsupported winning CSS groups, approximated layout | Inform, counted; no tick required unless the generated preview overflows | Approximation is expected |
| Generated preview horizontally overflows at 390 or 768 px | **Acknowledge** with the widths | IMP-0R FORM & FIELD finding |
| Text retention below 95 % matched occurrences | **Acknowledge** with the unmatched list | Loss accounting |
| Text retention below 80 %, or zero editable components | **Refuse** ("This file cannot be imported faithfully") | Badly degraded |

Wording never says "faithful", "exact" or "identical" unless every finding for that element is
`exact`/`faithful`. The confirmation summary repeats: chosen source, counts of placeholders,
acknowledged groups, and "Saved privately on this device. Not published."

## Tests (definition of done)

- Unit: refusal matrix above; diagnostics cap; attempt id; stale result; size pre-checks.
- Launcher: child deadline, cancel, kill, memory-cap adaptor (Linux), body caps, typed errors
  without raw text.
- Playwright (host and namespace): the `import-live` suite in this branch extended to start
  from source files instead of a prepared `.openweb`; all fault cases; keyboard-only flow;
  screen-reader status messages; no external requests; CSP violations zero.
- Real fixtures: FORM & FIELD and Flowspace (private, local), Evergreen Health and Beyond
  Borders held back for independent acceptance.
- Regression: verify-m6 set unchanged; both DNA hashes unchanged; release fixtures unchanged.

## Estimated touch points

`ui/src/screens/` (new dialog), `ui/src/importing/` (child-process host, review model),
`scripts/launcher/` (two endpoints, child supervisor), `shared/launcher-api.ts` (paths, caps),
`docs/security/import-security.md`, `docs/formats/` (no change expected), tests.
**No DNA, integrity, backup format, renderer or release format change.**
