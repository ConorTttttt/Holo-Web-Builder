# Frontend architecture (Milestone 2)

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
                                                                          │ (user edits;
                                                                          │  runtime guards)
editor.getProjectData() ──► validateProject ──► snapshot (workspace) / JSON dialog
```

## State that the UI shows (never guessed)

| State | Shown as |
|---|---|
| Unsaved changes | status bar "Unsaved changes" (from the undo history); `beforeunload` warning |
| Temporary workspace | toolbar badge "Temporary · not saved"; status "Storage: temporary workspace in this tab (not saved to Holochain)"; dashboard section "Temporary workspaces · Not saved" |
| Holochain available | "Local Holochain connected" (session valid and conductor running) |
| Holochain unavailable | "Local Holochain unavailable" (no launcher), "Not connected to Holochain" (launcher present, no session), "Local Holochain not ready", "Connection ended" |
| Validation errors | JSON dialog: "Not applied …" + plain explanation per issue; inspector field errors |
| Unsupported operations | Save to Holochain / Export / Publish are `aria-disabled` but focusable; activating them states the milestone in which they arrive |

The temporary workspace is created **only** by an explicit "Create website" action. It is
never a fallback when Holochain is unavailable, and it is never described as saved.

## Accessibility

Native elements with visible labels; `aria-pressed` toggles; native `<dialog>` modals
(focus trap, Esc); `role="status"`/`aria-live` for status and results; skip links;
keyboard alternatives for every drag-and-drop operation (Enter/Space to insert,
Alt+↑/↓ or buttons to move, Delete, Undo/Redo); visible `:focus-visible` rings; WCAG AA
text contrast for the token palette. A screen-reader audit has not been done (M2
limitation).
