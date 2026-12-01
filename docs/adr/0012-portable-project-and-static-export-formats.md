# ADR 0012: Portable project backup and static website export

- **Status:** accepted for Milestone 4. No DNA change.
- **Specifications:** [`formats/project-backup.md`](../formats/project-backup.md),
  [`formats/static-website.md`](../formats/static-website.md),
  [`security/import-security.md`](../security/import-security.md).

## Context

The owner asked for two distinct kinds of portability (M4 §4):
1. an editable project backup and import format;
2. a standalone static website.

Both had to work against the existing Milestone 3 DNA, offline, without new services,
and without leaking credentials, salts or Holochain metadata.

## Decisions

1. **Two formats, never confused.**
   - **Editable project (`.openweb`)** holds one saved revision: the manifest, the
     canonical project JSON and the referenced images. It is only for importing into
     OpenWeb Studio.
   - **Website files (`-website.zip`)** hold `index.html`, `styles.css`, images and a
     canonical manifest. They are for hosting and cannot be imported for editing.
   - The UI names them "Editable project — continue editing in OpenWeb Studio" and
     "Website files — host your website anywhere".
2. **One saved revision, not history.**
   - A backup contains the selected (latest saved) revision only. Full signed-history
     export is deferred (owner M4 §6).
   - Exports always come from a saved revision. Unsaved editor state is either saved
     explicitly first or left out, and the person is told which (M4 §7).
3. **Holochain-independent content.**
   - **Excluded:** action/entry hashes, agent keys, signatures, `site_id`, `op_id`,
     timestamps, `AssetSalt`, capability secrets, session tokens and database files.
   - Images are keyed by SHA-256, which is stable across DNAs and agents (schema.md §6).
4. **Import = new website, existing functions only.**
   - Stage 1 is `put_asset` for each image; stage 2 is one atomic `create_site` with a
     new UUID and the first revision.
   - There is no new zome function, launcher endpoint or capability. The launcher
     re-validates each piece exactly as for normal saves (ADR 0011).
   - Tested in Sweettest `tests/import.rs`:
     - another agent imports;
     - interruption after every step, including a restart;
     - idempotent retries;
     - no overwrite;
     - no transfer of salts or history.
5. **Our own small, strict ZIP (`shared/zip.ts`) instead of a library.**
   - fflate had been approved in M2, but a small strict ZIP gives:
     - a byte-deterministic writer (STORED, fixed times and attributes);
     - a reader that refuses everything outside a narrow subset (no ZIP64, encryption,
       symlinks, overlapping entries, prepended data or ambiguous metadata);
     - bounded streaming decompression through the platform `DecompressionStream`
       (Chrome and Node 24);
     - no new dependency and no network install.
   - **Cost:** about 300 lines we own. Tested by 40+ unit tests and 71 committed hostile
     archives.
   - **Reversible:** fflate could replace the internals behind the same functions.
6. **Static generation from the validated project, never from canvas HTML.**
   - A small generator walks the validator's rebuilt object.
   - One base stylesheet (`project/site-styles.ts`) is shared by the editor canvas and
     the export, so they agree. It adds responsive rules (columns stack below 640 px).
7. **Determinism and digest.**
   - The output depends only on its inputs.
   - The canonical manifest (sorted, no timestamps, excludes itself) is hashed with
     SHA-256. This is the future release digest; no release record is created (M5).
8. **The preview is the generated website.**
   - The exported `index.html` and `styles.css` are rendered with only the stylesheet
     link and image paths inlined (tested by reversing the substitution).
   - The frame is `sandbox=""` (opaque origin, no scripts) and inherits the app CSP.
   - Widths are real frame widths, so the website's own media queries respond.
9. **Downloads, not filesystem access.**
   - Files reach the person as browser downloads (a `blob:` URL and `download`).
   - The launcher gains no file-writing path and the browser no filesystem API.
10. **Limits.**
    - Backups: 33 MiB file, 32 MiB decompressed, 204 entries.
    - Static export: 5 MiB in total (owner).
    - Refusals happen before anything is downloaded or saved, and never alter the
      website or unsaved edits.

## Interface change
`WebsiteExporter.exportStatic` (an M2 placeholder) now takes
`{name, lang, project, assets}` instead of only the project. A website needs its title,
language and image references. The return type gained `omittedPlaceholders` and
`imagesWithoutDescription`.

## Consequences
- **Moving to another installation or agent is content portability, not identity
  recovery.** History, the original identity and authorship proofs stay with the original
  agent's chain.
- **An abandoned import can leave unreferenced private image entries.** They are bounded
  by the distinct images attempted, reused on retry, and not deletable (immutable
  entries).
- **The backup format doubles as the vehicle for future DNA migrations of latest
  content.** It does not migrate signed history, and must not be described as a full
  migration.
