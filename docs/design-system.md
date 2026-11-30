# Design system (provisional)

The visual identity is **provisional** (working name, no brand decision). It is built so
the look can change in one place: `ui/src/styles/tokens.css`.

## Principles
Modern and minimal; professional; neutral light backgrounds; white panels; dark charcoal
text; one restrained deep-teal accent; subtle borders; moderate rounding; consistent
spacing; clear focus; accessible controls. No decorative imagery, no web fonts, no icon
fonts.

## Tokens (`tokens.css`)

| Group | Tokens | Values |
|---|---|---|
| Neutrals | `--ow-color-bg`, `-surface`, `-surface-sunken`, `-text`, `-text-muted`, `-border`, `-border-strong` | #f4f5f6, #fff, #eef0f2, #1f2328, #5b636b, #d9dee3, #b6bfc8 |
| Accent | `--ow-color-accent`, `-accent-hover`, `-accent-soft`, `-accent-text` | #0f5f63 (deep teal), #0b4a4d, #e2f0f0, #0b4a4d |
| Status | `success`, `warning`, `danger`, `info` (+ `-soft`) | green, amber, red, blue |
| Type | `--ow-font-sans` (system stack), `--ow-font-mono`, sizes `xs…3xl` (12–40 px), weights, leadings | |
| Space | `--ow-space-1…16` | 4 px base scale |
| Shape | `--ow-radius-sm/md/lg/pill`, `--ow-border` | 4 / 6 / 10 px |
| Elevation | `--ow-shadow-sm/md/lg` | |
| States | `--ow-focus-ring`, `--ow-focus-outline`, `--ow-hover-overlay`, `--ow-disabled-opacity`, `--ow-transition` (0 ms with reduced motion) | |
| Layout | toolbar 56 px, status bar 32 px, side panels 272/296 px | |

Measured contrast (WCAG 2 formula): text on white 15.8:1; muted text on white 6.1:1 and on
the page background 5.6:1; accent on white 7.4:1; white on accent 7.4:1; accent text on
accent-soft 8.6:1; status text on its soft background: warning 6.5, danger 5.8, success
5.7, info 7.0. All meet WCAG AA for normal text (≥ 4.5:1).

## Components (`ui/primitives.tsx` + `components.css`)
`Button` (primary / secondary / ghost / danger; sm / md / lg; `aria-pressed` state),
`IconButton` (needs a label; tooltip = label), `Icon` (23 local inline SVG paths),
`StatusPill` (success / warning / danger / neutral), badges (`temporary`, `dev`),
`Notice` (info / warning / danger / success; danger uses `role="alert"`), `Field`
(label + hint + error, wired with `aria-describedby`/`aria-invalid`), `Dialog` (native
`<dialog>`), segmented control, tabs, cards.

## Rules
- Components use tokens only (no raw colours or sizes in component CSS). The exceptions
  are the canvas's built-in element styles (`editor/components.ts`, `CANVAS_CSS`): they
  belong to the *website being edited*, not the app, and will become the export's base
  stylesheet in M4.
- Disabled-but-explained actions use `aria-disabled="true"` so they stay focusable.
