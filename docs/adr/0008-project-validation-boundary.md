# ADR 0008 — Strict allowlist validation before GrapesJS, plus runtime guards and CSP

- **Status:** Accepted
- **Milestone:** 2

## Context
GrapesJS project JSON can describe any component type, arbitrary attributes (including
`on*` handlers), `script` properties, HTML strings in `components`/`content`, head
elements, CSS with `url()`/`@import`, media and state rules, assets with remote URLs,
symbols and data sources. GrapesJS's parser options (`allowScripts`, `allowUnsafeAttr`,
`allowUnsafeAttrValue`) apply only to HTML parsing, not to project JSON, so they are not
a security boundary.

GrapesJS 0.23.9 defaults also matter:
- `telemetry: true` posts to `https://app.grapesjs.com` unless the hostname contains
  "localhost" (we serve on 127.0.0.1, so it **would** send);
- `cssIcons` loads Font Awesome from cdnjs;
- `storageManager` autosaves to localStorage;
- `canvas.allowExternalDrop: true` parses things dropped from outside the app (HTML,
  links, files, `text/json` component definitions).

## Decision
1. **One schema** (`ui/src/project/schema.ts`) drives both the validator and the GrapesJS
   component definitions.
2. **Validator** (`ui/src/project/validate.ts`): strict allowlist and reject-on-any-issue.
   It rebuilds a fresh object from allowlisted fields; GrapesJS never receives the input
   object. Only `validateProject` can create a `ValidatedProject`, and only a
   `ValidatedProject` is passed to `loadProjectData`.
3. **GrapesJS configuration:** telemetry off, no remote icon CSS, no storage, no uploads,
   strict parser, bold/italic-only rich text, plain-text paste, external drops disabled,
   copy/paste of components disabled.
4. **Runtime guard:** removes any component whose type is not allowlisted, and strips
   non-allowlisted attributes, both on add and on every attribute update, whatever code
   path caused it.
5. **Post-load check:** after applying JSON, the editor's own output is validated again;
   if that fails, the previous content is restored.
6. **CSP** on the app (inherited by the about:blank canvas): no inline or remote script,
   `connect-src 'self'`, `img-src 'self' data:`, `font-src 'self'`, no objects, no `<base>`,
   no forms, no framing.

## Consequences
- Some legitimate GrapesJS features are unavailable by design (custom HTML, embeds,
  media queries, hover states, classes, assets). Each needs a schema change and review.
- A GrapesJS upgrade can change the JSON shape. The round-trip tests will fail visibly
  rather than silently accepting new fields.
- Details and the threat list: [`../security/project-validation.md`](../security/project-validation.md).
