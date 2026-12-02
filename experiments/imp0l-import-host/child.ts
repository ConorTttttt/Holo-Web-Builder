/**
 * IMP-0L research prototype: the short-lived import process. Reads ONE framed request from
 * stdin, runs the unchanged detached importer, writes ONE framed response to stdout, exits.
 * It opens no files of its own choosing (input arrives on stdin), and is started by host.ts
 * without network, with an empty environment, an empty working directory, Node's permission
 * model and a kernel memory cap.
 */
import { buildBackup } from "../../ui/src/portable/backup.ts";
import { inspectFiles } from "../../ui/src/importing/inspect.ts";
import { convertDocument } from "../../ui/src/importing/convert.ts";
import { ImportLimit, type Diagnostic } from "../../ui/src/importing/model.ts";
import { checkRequest, frame, PROTOCOL, unframe, type ResponseHeader, type WireDiagnostic } from "./protocol.ts";

const chunks: Buffer[] = [];
let size = 0;
const limit = 4 + PROTOCOL.maxHeaderBytes + PROTOCOL.maxRequestPayload;

const reply = (h: Omit<ResponseHeader, "v">, payload?: Uint8Array): void => {
  process.stdout.write(frame({ v: 1, ...h }, payload), () => process.exit(0));
};
const wire = (d: Diagnostic): WireDiagnostic => ({
  code: d.code, disposition: d.disposition, document: d.document, feature: d.feature.slice(0, 80), reason: d.reason.slice(0, 400),
  ...(d.location === undefined ? {} : { offset: d.location }),
});

process.stdin.on("data", (c: Buffer) => {
  size += c.length;
  if (size > limit) process.exit(3); // the host will report a protocol failure
  chunks.push(c);
});
process.stdin.on("end", async () => {
  const f = unframe(new Uint8Array(Buffer.concat(chunks)), PROTOCOL.maxRequestPayload);
  const req = f && checkRequest(f.header, f.payload.length);
  if (!f || !req) process.exit(4);
  let offset = 0;
  const files = req.files.map(({ path, size: n }) => ({ path, bytes: f.payload.subarray(offset, (offset += n)) }));
  const base = { attempt: req.attempt, truncated: false };
  try {
    const inspection = await inspectFiles(files);
    const source = req.source ?? (inspection.documents.length === 1 ? inspection.documents[0]?.id : undefined);
    const diags = [...inspection.diagnostics];
    if (source === undefined) return reply({ ...base, state: "rejected", diagnostics: [...diags.map(wire), { code: "SOURCE_REQUIRED", disposition: "decision", feature: "source document", reason: "Choose one of the inspected documents." }], backupBytes: 0 });
    const c = convertDocument(inspection, source);
    diags.push(...c.diagnostics);
    if (!c.ok) return reply({ ...base, state: "rejected", diagnostics: diags.map(wire), backupBytes: 0 });
    const b = await buildBackup({ name: "Imported website", project: c.project, assets: c.assets });
    if (!b.ok || b.backup.bytes.length > PROTOCOL.maxBackupBytes) return reply({ ...base, state: "rejected", diagnostics: diags.map(wire), backupBytes: 0 });
    return reply({ ...base, state: "ready", diagnostics: diags.map(wire), backupBytes: b.backup.bytes.length }, b.backup.bytes);
  } catch (e) {
    // A budget refusal is a complete, explicit outcome; anything else is a generic failure.
    const code = e instanceof ImportLimit ? `BUDGET_${e.boundary.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`.slice(0, 64) : "IMPORT_FAILED";
    return reply({ ...base, state: e instanceof ImportLimit ? "rejected" : "failed", diagnostics: [{ code, disposition: "rejected", feature: "import", reason: "The selection could not be processed within the import limits." }], backupBytes: 0 });
  }
});
