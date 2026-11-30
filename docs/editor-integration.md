# Editor integration (GrapesJS core 0.23.9)

GrapesJS is the editing engine only. All panels are OpenWeb Studio React components. All
APIs below were checked against `node_modules/grapesjs/dist/index.d.ts` and the shipped
`grapes.mjs` 0.23.9.

## Configuration (`ui/src/editor/createEditor.ts`)

| Option | Value | Why |
|---|---|---|
| `telemetry` | `false` | Default `true` POSTs to `https://app.grapesjs.com/api/gjs/telemetry/collect` unless the hostname contains "localhost". We use 127.0.0.1, so it would send. |
| `cssIcons` | `""` | Default loads Font Awesome from cdnjs |
| `storageManager` | `false` | Default autosaves to localStorage (`gjsProject`) |
| `panels.defaults` | `[]` | No default GrapesJS chrome |
| `assetManager` | `{ upload: false, embedAsBase64: false, assets: [] }` | Assets arrive in M3 |
| `parser.optionsHtml` | `allowScripts/allowUnsafeAttr/allowUnsafeAttrValue: false` | Second layer only (not a boundary) |
| `richTextEditor.actions` | `["bold", "italic"]` | No links or other markup from the rich-text editor |
| `canvas` | `{ scripts: [], styles: [], frameStyle: CANVAS_CSS, allowExternalDrop: false }` | No external resources; refuse drops from outside the app |
| `deviceManager.devices` | Desktop (full), Tablet 768 px, Mobile 375 px | **Widths only**, no `widthMedia`, so no media-query styles are created |
| `avoidInlineStyle` | `true` | Styles become `#id` rules (validated) |
| `undoManager.trackSelection` | `false` | Undo tracks edits, not selection |
| Keymaps | `core:copy`, `core:paste` removed; `alt+up` / `alt+down` added (move) | |

## Component types (`components.ts`)
One GrapesJS type per schema type (`ow-*`). Each has a fixed tag, a `data-ow` marker,
`traits: []`, `script: ""`, and `draggable`/`droppable` functions based on
`canContain(parent, child)` from the schema. GrapesJS calls both as
`(source, target, index)` (verified in the sorter source). Text types extend `text`,
`ow-divider` is `void`. Base canvas styles (`CANVAS_CSS`) are not part of project data.

## Runtime guards
- `component:add`: after the component is attached (a microtask; it has no parent at
  add time), remove it if its type is not allowlisted. Otherwise strip attributes outside
  the per-type allowlist.
- `component:update:attributes`: strip disallowed attributes again.
- `canvas:frame:load`: plain-text paste (`insertText`), and links never navigate.
- Inline formatting from the rich-text editor reports `type === ""` (not `"default"`)
  in 0.23.9; the guard handles both.

## Drag and drop
- Palette buttons are native `draggable` elements. **Native HTML5 drags must use
  `Blocks.__startDrag / __drag / __endDrag`** (what GrapesJS's own `BlockView` uses). The
  public `startDrag/endDrag` pair switches the frame to "custom" mode, which tracks
  `pointermove`, and browsers do not fire `pointermove` during a native drag. This was
  found by tracing; the public methods silently drop nothing.
- GrapesJS's sorter is rate-limited: a drop is placed only after a `dragover` has been
  processed at rest. Real users always pause; automated drags must hover briefly (see
  `editor.spec.ts`).
- Keyboard alternative: activate a palette item to insert after/inside the selection
  (`operations.insertBlock`), following the same `canContain` rules.

## Project data API
- Load: `editor.loadProjectData(structuredClone(validated.data))`, then
  `UndoManager.clear()`.
- Read: `editor.getProjectData()` → `validateProject()` (JSON dialog, snapshots).
- Round trip proven lossless and idempotent in jsdom (Vitest) and in Chrome (Playwright).

- Replace (M3: restore / load latest): `loadProjectData` + `UndoManager.clear()`, then
  `trigger("update")`; the canvas asset style is re-injected if a frame was rebuilt.

## Images (M3)
- An `ow-image` keeps its `div[role=img]` markup; the stored image is referenced by
  `data-asset="<sha256>"`. The editor's `AssetRegistry` turns verified bytes into
  same-origin `blob:` URLs and writes a canvas-only `<style id="ow-asset-css">` mapping
  each digest to its URL (background, `aspect-ratio`). That style element is not part of
  the project, is never saved and is restored after canvas frame reloads.
- `storageManager: false` and `assetManager.upload: false` stay: GrapesJS never stores or
  uploads anything itself. External drops remain refused.

## State
- Never-saved websites: "Unsaved changes" comes from `UndoManager.hasUndo()` (as in M2).
- Saved websites (M3): dirty = the current `contentKey(name, validated JSON, image
  digests)` differs from the last **confirmed** save (debounced 150 ms; undoing back to the
  saved state clears it). GrapesJS's `getDirtyCount()` is not used (tied to its autosave).
- Ctrl/Cmd+S: a GrapesJS keymap (`force`, `prevent`) inside the canvas and a window
  listener elsewhere; overlapping saves are refused by the save controller.
- Selection, undo/redo and device state come from editor events
  (`update component:* undo redo device:select`).
