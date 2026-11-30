# Project validation boundary

Code: `ui/src/project/{schema,values,validate}.ts` · Fixtures:
`ui/tests/fixtures/projects/` (1 valid, 30 malicious) · Tests: `validate.test.ts` (101),
`roundtrip.test.ts`, `operations.test.ts`, `ui/tests/e2e/security.spec.ts` (7, in browser).

**Rule:** all project data is untrusted. Nothing reaches GrapesJS `loadProjectData` unless
`validateProject()` accepts it, and then only the freshly rebuilt object is passed on.

## What is accepted (schema v1, `openweb-project/1`)

- Root keys: `assets` (must be empty), `styles`, `pages` (exactly 1), `symbols` (empty),
  `dataSources` (empty). Any other key → `UNKNOWN_FIELD`.
- Page: `frames` (exactly 1), optional `type: "main"`, optional `id`. Frame: `component`,
  optional `id`.
- Wrapper: `type: "wrapper"`, optional `stylable` (GrapesJS's background list only),
  `head` exactly `{type:"head"}`, `docEl` exactly `{tagName:"html"}`, `components`.
- Components: only `ow-section, ow-container, ow-heading, ow-paragraph, ow-image,
  ow-button, ow-columns, ow-column, ow-spacer, ow-divider`, with keys `type, tagName,
  attributes, components` only. Nesting follows `ALLOWED_CHILDREN`. Fixed tags (headings
  h1–h4). Columns hold 2–4 columns.
- Text components (heading, paragraph, button) contain only `textnode` (`{type, content}`
  with plain text) and inline `b/strong/i/em/br`.
- Attributes: `id` (`^[A-Za-z][A-Za-z0-9_-]{0,63}$`, unique), `data-ow` (must equal the
  type), button `href` (approved link destinations), image `role="img"`, `aria-label` (plain
  text ≤ 300) and, from M3, `data-asset`: exactly 64 lowercase hex digits (a SHA-256
  digest). URLs, data URIs and bytes are never accepted for images.
- Where it runs (M3): in the browser before every load, save and JSON apply; in the
  **launcher** (same code, imported by Node) on every save/create request and again on
  every load before returning; the integrity zome adds structural checks (size, top-level
  shape, `data-asset` ⇄ asset list) on the author's node.
- Link destinations: `#section-id`, `https://…`, `http://…` (no credentials), `mailto:…`,
  `tel:…`. Control characters, whitespace, bidi/zero-width characters, relative paths,
  `//host`, and every other scheme are refused.
- Styles: rules with exactly one `#<id>` selector that exists on the page, and only
  `selectors` + `style` keys (no media, states or at-rules). 28 allowlisted properties,
  each with a value grammar (hex/rgb colours, bounded lengths, enums, three local font
  stacks). Belt-and-braces tripwire: `url(`, `image-set`, `expression`, `javascript`,
  `@`, `\`, `/*`, `; { } < > ! ` and `&#` are always refused.
- Limits: 256 KiB of JSON (checked before parsing), 2,000 components, depth 24,
  2,000 style rules, 40 properties per rule, 10,000 characters per text, 2,048 per URL.

## Threats and where they are stopped

| Threat | Stopped by |
|---|---|
| `<script>`, script components, `script` property | type allowlist / key allowlist |
| Inline event handlers (`onclick`, `onerror` …) | attribute allowlist; runtime guard strips them on add and on update; CSP blocks inline handlers |
| `javascript:`, `data:`, obfuscated schemes | URL grammar; GrapesJS `allowUnsafeAttrValue: false`; CSP |
| Custom HTML via `components: "<…>"` or `content` | `components` must be an array of objects; `content` only on `textnode` (rendered as escaped text) |
| SVG (inline, components, data URIs) | no SVG type; `background-image` not allowed; `url(` tripwire |
| CSS `@import`, `url()` to remote hosts, tracking pixels | property and value grammars; no at-rules; CSP `img-src 'self' data:`, `font-src 'self'`, `connect-src 'self'` |
| Remote assets | `assets` must be empty; `assetManager.upload: false` |
| Malicious component definitions (`icon` HTML, `traits`, `toolbar`) | key allowlist; GrapesJS UI that would render `icon` is not used |
| `<head>` injection | `head` must be exactly `{type:"head"}` |
| Prototype pollution | `__proto__`, `constructor`, `prototype` keys refused anywhere; plain-object check; result rebuilt from scratch; getters never invoked |
| Oversize / deep nesting / component bombs | byte limit before parse; depth and count limits stop the walk |
| Paste and external drag-and-drop | plain-text paste in canvas; `canvas.allowExternalDrop: false` |
| GrapesJS telemetry, remote icon CSS | `telemetry: false`, `cssIcons: ""`; CSP `connect-src 'self'`; Playwright fails any non-loopback request |

## Defence in depth (tested)

`security.spec.ts` writes hostile markup **directly into the canvas DOM**, bypassing the
validator, to prove the CSP blocks inline scripts, `onerror` handlers, remote images,
remote CSS backgrounds and remote stylesheets. Each Playwright test also fails on any
request that leaves 127.0.0.1, any JS dialog, or any unexpected CSP violation.

## Messages shown to people

Each issue has a fixed plain-language explanation (`ISSUE_TEXT`) and a path built only
from identifier-like keys. Hostile key names appear as `‹invalid name›`, so nothing from
the input is echoed as text.
