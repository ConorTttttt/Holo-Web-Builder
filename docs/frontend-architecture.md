# Frontend architecture (Milestone 3)

React 19.3 + strict TypeScript 6.0 + Vite 8, GrapesJS core 0.23.9 as the editing engine.
No router, state or UI library: the platform and React cover what M2 needs.

```
ui/src/
  main.tsx                 entry; imports launcher/client first (captures fetch)
  App.tsx                  4 routes via the History API: / · /websites · /settings · /editor/<tmp-id>
  screens/                 WelcomeScreen, DashboardScreen, SettingsScreen, AppHeader
  editor/                  EditorScreen (layout) · useGrapesEditor (owns the instance)
                           createEditor (secure config + runtime guards) · components (types)
                           operations (insert/move/delete… keyboard alternatives)
                           Palette · Layers · Inspector · ProjectJsonDialog
  project/                 schema (single source of truth) · values (URL/CSS grammars) · validate
  domain/                  types (ProjectRepository, AssetRepository, WebsiteExporter,
                           ReleaseRepository, branded ids, Result) · unavailable (M2 adapters)
  launcher/                client (API, session token in closure) · useConnection (state machine)
  workspace/               temporaryWorkspaces (explicit, in-memory, labelled) · example template
  ui/primitives.tsx        design-system components and local SVG icons
  styles/                  tokens · base · components · screens · editor
shared/ (repo root)        app-errors · launcher-api · csp   (used by UI, launcher and scripts)
```

## Separation of concerns

| Concern | Where | Depends on GrapesJS? |
|---|---|---|
| Visual editing | `editor/*` | yes (only here) |
| Application state | `App`, `useConnection`, `temporaryWorkspaces` | no |
| Project data contract | `project/*` | no |
| Persistence / media / export / release interfaces | `domain/*` | no |
| Holochain access | launcher API (`launcher/client`) → dev launcher → conductor | no |

## Data flow

```
template / pasted JSON ──► validateProject ──► ValidatedProject ──► editor.loadProjectData
saved revision (launcher, re-validated) ──► validateProject ──┘          │ (user edits;
                                                                         │  runtime guards)
editor.getProjectData() ──► validateProject ──► snapshot ──► SaveController ──► ProjectRepository
                                                  │                              (holochain.ts)
                         contentKey(name, JSON, image digests) ─► dirty vs last confirmed save
image file ──► prepareImage (size, sniff, decode, SHA-256) ──► AssetRepository.put ──► AssetRegistry
                                                    (blob: URL + canvas-only CSS; JSON gets the digest)
```

- `ui/src/domain/holochain.ts` is the only file that knows about the launcher endpoints.
  Screens and the editor use the repository interfaces (`types.ts`) and the save state
  machine (`editor/saveController.ts`, unit-tested without React).
- Never-saved websites are temporary workspaces with a pre-chosen `siteId`. The first
  confirmed save converts one in place, without remounting the editor (undo history is
  kept), and changes the address to `/sites/<id>`.

## State that the UI shows (never guessed)

| State | Shown as |
|---|---|
| Never saved | Badge "Temporary · not saved"; status "Storage: not saved yet (only in this window)"; dashboard section "Not saved yet" |
| Saved | Badge "Saved in your local Holochain"; status "Storage: private, in your local Holochain · last saved HH:MM:SS"; changes "All changes saved" only when the content equals the last **confirmed** save |
| Unsaved changes | "Unsaved changes"; leave dialog (Stay / Leave without saving / Save and leave); `beforeunload` warning; also while a save is unconfirmed |
| Saving / saved | "Saving…" then "Saved to your local Holochain at HH:MM:SS" (only after confirmation) |
| Save problems | Floating notice with the catalogue message and "Your changes are still here": **stale** (Save mine as the newest version / Discard mine and load the latest), **not confirmed** (Check and save again: re-sends the same operation), **failed** (Try again or Reconnect) |
| Holochain connection | "Local Holochain connected" / "unavailable" / "not ready" / "Connection ended"; in the editor, a notice with **Reconnect** (paste a new launch link; edits kept) |
| Saved websites | Loaded from the owner's chain: "Loading…", error with "Try again", empty-state guidance, or cards with the last-saved time and version count. When not connected: "Not connected… Nothing is shown rather than guessing." |
| Images | Inspector: choose/replace/remove; "Image stored in your local Holochain"; refusals use the catalogue (`UNSUPPORTED_MEDIA`, `OVERSIZED`); "already stored, so no new copy was made" for duplicates |
| Unsupported operations | Export and Publish are `aria-disabled` but focusable and state the milestone. Deleting websites is omitted, with a note that it would not erase history |

A temporary workspace is created **only** by an explicit "Create website" action. It is
never a fallback when Holochain is unavailable, and it is never described as saved.

## Accessibility

Native elements with visible labels; `aria-pressed` toggles; native `<dialog>` modals
(focus trap, Esc); `role="status"`/`aria-live` for status and results; skip links;
keyboard alternatives for every drag-and-drop operation (Enter/Space to insert,
Alt+↑/↓ or buttons to move, Delete, Undo/Redo); visible `:focus-visible` rings; WCAG AA
text contrast for the token palette. A screen-reader audit has not been done (M2
limitation).
