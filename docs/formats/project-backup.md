# Editable project backup format — `openweb-studio-project` version 1

_Status: implemented in Milestone 4 (`ui/src/portable/backup.ts`, `shared/zip.ts`).
Decision record: [ADR 0012](../adr/0012-portable-project-and-static-export-formats.md).
The extension and internal names are reversible engineering decisions (owner, M4 §6)._

This document is meant to be sufficient for an independent implementation.

## 1. Purpose and scope
- A backup holds **one saved revision of one website**: its name, its editable project
  data, and exactly the images that revision uses.
- It lets a person keep their website independently of an OpenWeb Studio installation,
  and import it into another installation, under another Holochain agent.
- It is independent of Holochain's storage. There are no action hashes, entry hashes,
  agent keys, salts, site ids, timestamps or database content.

**Content portability is not identity recovery.**
- A backup restores **content**.
- It does **not** restore or transfer the Holochain agent (signing keys), the signed
  revision history, the original website identity, or proof of who authored it.
- Importing always creates a **new** website owned by the importing agent.
- Recovering an agent identity is a separate, open owner decision (DECISIONS.md §E).

## 2. Container
- **File extension** `.openweb`. **Media type** `application/zip` (a dedicated type is
  not registered).
- A ZIP archive (PKWARE APPNOTE 6.3), single disk, without ZIP64, encryption or a data
  descriptor requirement.
- **Writers SHOULD** use:
  - STORED entries (method 0);
  - general-purpose flag 0x0800 (UTF-8 names);
  - time 0 and date 0x0021 (1980-01-01);
  - external attributes `0o100644 << 16`;
  - no extra fields and no comment.
  OpenWeb Studio does exactly this, which makes identical content byte-identical.
- **Readers MUST** accept:
  - methods 0 (STORED) and 8 (DEFLATE), so a backup re-zipped by another tool still
    imports;
  - an optional `assets/` directory entry.
- **Readers MUST refuse** everything else (§5).

## 3. Entries

| Path | Required | Content |
|---|---|---|
| `manifest.json` | yes | §4. Written first by OpenWeb Studio; position is not significant to readers |
| `project.json` | yes | The project document: UTF-8 JSON, schema `openweb-project/1` ([schema.md §4](../schema.md)). OpenWeb Studio writes the canonical form (the validator's rebuilt object, `JSON.stringify`, no whitespace) |
| `assets/<sha256>.<ext>` | one per referenced image | Raw image bytes. `<sha256>` is the lowercase hex SHA-256 of the bytes; `<ext>` is `png`, `jpg`, `webp` or `gif` and must match the media type |
| `assets/` | optional | Directory entry, ignored |

No other entry is allowed.

## 4. `manifest.json`

```json
{"format":"openweb-studio-project","formatVersion":1,"projectSchema":"openweb-project/1",
 "editor":"grapesjs/0.23.9","website":{"name":"Synthetic Bakery"},
 "files":[{"path":"assets/77dc…fec3.jpg","mediaType":"image/jpeg","bytes":4627,"sha256":"77dc…fec3"},
          {"path":"assets/b555…eb0.png","mediaType":"image/png","bytes":1500,"sha256":"b555…eb0"},
          {"path":"project.json","mediaType":"application/json","bytes":2971,"sha256":"…"}]}
```

| Field | Type | Rule |
|---|---|---|
| `format` | string | exactly `openweb-studio-project` |
| `formatVersion` | integer | `1`. A reader that sees a higher number reports "made by a newer version" |
| `projectSchema` | string | `openweb-project/1` |
| `editor` | string | informational, `^[a-z0-9][a-z0-9.+/-]{0,39}$` |
| `website.name` | string | 1–120 characters; no surrounding spaces; no control, bidi or zero-width characters |
| `files[]` | array | every entry except `manifest.json`, once each: `{path, mediaType, bytes, sha256}` with exactly these keys; `bytes` is the decompressed size; `sha256` is lowercase hex of the decompressed bytes |

**Canonical serialisation** (what OpenWeb Studio writes; readers MUST NOT require it):
- UTF-8, no BOM, no whitespace;
- keys in the order shown;
- `files` sorted by `path` in byte order.

Objects must have exactly the listed keys. `__proto__`, `constructor` and `prototype` are
refused anywhere.

## 5. Import: required checks, in order
A reader MUST treat every byte as untrusted and MUST NOT extract to a filesystem.
OpenWeb Studio keeps everything in memory.

1. **Size before reading:** the file is at most **33 MiB**.
2. **ZIP structure, before any decompression:**
   - the end record is found with its comment running exactly to the end of the file;
   - no ZIP64 locator; single disk;
   - at most **204** entries;
   - the central directory ends exactly where the end record starts;
   - every central record matches its local header (name, flags, method, CRC and sizes,
     or zero sizes when a data descriptor is used);
   - the entries **tile the file exactly**, from byte 0 to the central directory: no
     two entries overlap, and no byte is unaccounted for (no prepended, interior or
     hidden data; only a declared data descriptor may follow an entry);
   - methods 0 or 8 only; no encryption flags;
   - Unix file types: regular files and directories only (**symlinks and devices are
     refused**);
   - paths: printable ASCII; relative; no `\` or `:`; no empty, `.` or `..` segments;
     at most 255 bytes; **unique, also when compared case-insensitively**;
   - declared sizes: at most 1 MiB per entry and **32 MiB in total**; STORED
     `compressed == uncompressed`; DEFLATE ratio at most 1100.
3. **Names, before any decompression:** only `manifest.json`, `project.json`,
   `assets/<64 hex>.(png|jpg|webp|gif)` and `assets/`. Anything else is refused
   (scripts, nested archives, `__MACOSX/`, `.svg`, …).
4. **Manifest:**
   - decompressed with a 64 KiB limit;
   - parsed as UTF-8 JSON;
   - shape-checked (§4), including the format id, version and project schema;
   - each asset's file name must equal its `sha256`, and its extension its `mediaType`.
5. **Exactly the listed files:** no unlisted entry, no missing entry, and each entry's
   declared size equals the manifest's `bytes`.
6. **Each file:**
   - decompressed with a hard limit (256 KiB for `project.json`, 1 MiB per image),
     **counted while streaming**: a stream producing more than it declared is aborted.
     Declared sizes are never trusted alone;
   - decompressed size and **CRC-32** verified;
   - **SHA-256** equal to the manifest's.
7. **Project:** the full ADR 0008 validator (allowlisted components, attributes, URLs and
   styles; no scripts, handlers, embeds, remote resources or `url()`). Failures name only
   validator issue codes.
8. **Images:**
   - signature, **complete container structure** (no truncation, no trailing bytes) and
     resource limits: the shared sniffer, identical to the integrity zome's;
   - sniffed type equal to `mediaType`;
   - in the browser, a real decode at the declared size.
9. **Consistency:** the set of `data-asset` digests in the project equals the set of
   images in the archive (no missing image, no unused image), at most 200.

## 6. Persisting an import (OpenWeb Studio with the Milestone 3 DNA)
1. Choose a new random `siteId` (UUID v4) and operation id **once per import attempt**.
2. **Stage 1:** store each image with `put_asset`.
   - Idempotent: the same bytes for the same owner give the same record, so a retry
     writes nothing new.
   - The importing owner's own salt is used. The original owner's salt is never in the
     backup.
3. **Stage 2:** one `create_site {siteId, name, first: {project, assets (the importing
   owner's locators), opId}}`.
   - The website and its first revision are committed **atomically** (one zome call,
     Strict chain ordering).
   - It is idempotent by `siteId`: a lost response retried does not create a second
     website.
4. Open the new website.

**Interruptions** (tested by Sweettest `tests/import.rs`):

| Interrupted after | What exists | What the person sees | Recovery |
|---|---|---|---|
| nothing | nothing | the dialog's error | try again |
| some or all images (stage 1) | private `AssetBlob` entries (and, the very first time, the owner's `AssetSalt`); **no website** | no new website; "No website was added. Try again…" | retry: images are deduplicated (0 new entries), then stage 2 |
| a failed stage 2 | as above; **nothing from stage 2** (atomic) | same | same |
| stage 2 committed, response lost | the website | retry returns the same website (`created: false`) | none needed |

**Orphaned entries.**
- An abandoned import leaves its images as private `AssetBlob` entries that no revision
  references. They are invisible in the app.
- They cannot be deleted: entries are immutable, and a Holochain delete would only mark
  them.
- Each costs its image size (≤ 1 MiB) plus one action, once per distinct image per owner:
  a later import or upload of the same image reuses it.
- **Storage growth from abandoned imports is therefore bounded by the distinct images
  attempted.** It is documented, not reclaimed.

## 7. Prototype limits (provisional)

| Limit | Value | Why |
|---|---|---|
| `.openweb` file | 33 MiB | 32 MiB content + ZIP framing |
| Total decompressed | 32 MiB | Bounds browser memory during import; a project with more image data cannot be backed up (clean refusal before anything is downloaded) |
| Entries | 204 | 200 images + manifest + project + directory |
| `project.json` | 256 KiB | the approved revision limit |
| Image | 1 MiB each | the approved image limit |
| `manifest.json` | 64 KiB | far above 201 file entries |

A refused export or import changes nothing: the saved website and any unsaved edits stay
as they were. Images are never recompressed and content is never dropped to fit a limit.

## 8. Versioning
- `formatVersion` changes when the container or manifest changes incompatibly.
- `projectSchema` changes when the project document changes (a future converter runs
  before validation).
- Readers refuse versions they do not know, with a clear message.
