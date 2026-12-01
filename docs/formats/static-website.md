# Static website export format — `openweb-static-site` version 1

_Status: implemented in Milestone 4 (`ui/src/export/static-site.ts`, generator
`openweb-studio-static/1`). Decision record: [ADR 0012](../adr/0012-portable-project-and-static-export-formats.md)._

## 1. Output

```
index.html               the page
styles.css               base component styles + the website's own rules
assets/<sha256>.<ext>    the images the page shows, unchanged
openweb-manifest.json    canonical manifest of the files above (not of itself)
```

- **Download.** Delivered as `<name>-website.zip`: a deterministic STORED ZIP of exactly
  these files, the same writer as backups.
- **Needs only a browser or a static file server.** It does not depend on Holochain,
  GrapesJS, React, OpenWeb Studio, the launcher, CDNs, web fonts, authentication or any
  service.
- **It cannot be imported back for editing.** The editable form is the project backup.
  OpenWeb Studio never rehydrates the editor from exported HTML (DESIGN_BRIEF §3).

## 2. `index.html`
- **Document.** `<!DOCTYPE html>`, `<html lang>` (language chosen at export, BCP 47,
  default `en`), `<meta charset="utf-8">`,
  `<meta name="viewport" content="width=device-width, initial-scale=1">`,
  `<meta name="referrer" content="no-referrer">`, `<title>` (the website name) and one
  `<link rel="stylesheet" href="styles.css">`.
- **Semantic elements, one per component.**

  | Component | Element |
  |---|---|
  | section | `<section>` |
  | container, columns, column | `<div>` |
  | heading | `h1`–`h4` (default `h2`) |
  | paragraph | `<p>` with `b`/`strong`/`i`/`em`/`br` only |
  | button | `<a href>` |
  | image | `<img src="assets/…" alt width height>` |
  | spacer | `<div aria-hidden="true">` |
  | divider | `<hr>` |

  Each element carries the class `ow-<kind>` and its `id` if it has one.
- **Editor markup removed.** `data-ow`, `data-asset`, `role="img"`/`aria-label` on
  image placeholders, GrapesJS ids and classes, `contenteditable` and draggable state
  are all absent.
- **Image text.** `alt` is the image description. Empty when none was given; the export
  dialog says how many. Image elements without a chosen picture (editor placeholders)
  are left out and counted.
- **Links** are the approved destinations only: `#id`, `https:`, `http:`, `mailto:`,
  `tel:`.
  - `http(s)` links get `rel="noopener noreferrer"`.
  - Links are navigation started by a visitor's click. The page never loads anything
    automatically from another origin.
- **Never present:** scripts, event handlers, inline styles, iframes, objects, forms,
  `<base>`, SVG, meta refresh, comments or whitespace text that could change the layout
  inside the body.
- **Escaping.** All text and attributes are escaped (`& < > "`) even though the
  validator already limits them.

## 3. `styles.css`
1. **The shared base stylesheet** (`ui/src/project/site-styles.ts`, also used by the
   editor canvas), with class selectors.
   - **Responsive rules:** at `max-width: 640px`, columns stack and section padding
     shrinks to 32 px/16 px. Images have `max-width: 100%`.
2. **The website's own rules,** in their saved order: `#<id> { property: value; … }`.
   Only the 28 allowlisted properties and value grammars of the validator are allowed.
   There are no `url()`, `@import` or `@font-face` rules and no other selectors.

## 4. `openweb-manifest.json` and the content digest

```json
{"format":"openweb-static-site","formatVersion":1,"generator":"openweb-studio-static/1",
 "files":[{"path":"assets/…png","bytes":1500,"sha256":"…"},{"path":"index.html","bytes":2312,"sha256":"…"},{"path":"styles.css","bytes":1960,"sha256":"…"}]}
```

- **Canonical bytes:**
  - UTF-8, no BOM, no whitespace;
  - keys in exactly this order;
  - `files` sorted by `path` in byte (code unit) order;
  - `bytes` as integers and `sha256` as lowercase hex of the file bytes;
  - the manifest itself is not listed.
- **The content digest** is SHA-256 of these exact bytes. It is shown in the export
  dialog as the "content fingerprint" and is the value a Milestone 5 release record would
  sign. No release record is created now.

## 5. Determinism
- **The output depends only on the inputs:**
  - the validated project (the saved revision's canonical JSON);
  - the website name;
  - the language;
  - the image bytes;
  - `generator`.
- **The output does not depend on** the time, randomness, locale, time zone, environment
  variables, paths, user or machine. Identical inputs give byte-identical files and the
  same digest.
- **Tested:**
  - repeated generation;
  - a separate Node process with another directory, locale and time zone;
  - committed fixture comparison (`ui/tests/fixtures/exports/`);
  - repeated real exports through the UI, which give identical ZIP bytes;
  - exports after launcher and conductor restarts.
- **Remaining sources of variation (by design):**
  - the language field;
  - a new `generator` version;
  - re-encoding of the project by a future schema converter.
  The ZIP is also byte-identical today, but only the files and manifest are promised.

## 6. Limits
- **5 MiB in total, manifest included** (approved provisional limit).
- Larger output is refused cleanly ("no files were created"). Images are never shrunk or
  dropped to fit.

## 7. Limitations
- **Single page only;** multi-page sites are out of scope.
- **The appearance matches the editor canvas for the supported components,** because
  both use the same base styles. Differences:
  - an image is an `<img>` with `object-fit: contain`, where the canvas uses a
    background with `contain`;
  - placeholders are omitted.
- **Responsive behaviour covers the built-in layout only** (stacking columns, padding,
  image scaling). Fixed widths a person sets explicitly are respected and may overflow
  on small screens.
- **Fonts are system font stacks;** rendering differs slightly between operating systems.
- **The exported HTML sets no Content Security Policy.** A `<meta>` CSP with `'self'` is
  unreliable for pages opened from disk. Recommended host headers are a Milestone 6
  hosting concern; the content itself never needs anything beyond `'self'`.
