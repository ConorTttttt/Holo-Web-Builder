/**
 * IMP-1B STILL acceptance runner (owner-run; private fixture outside git):
 *
 *   node scripts/launcher/import/acceptance-still.ts <still-archive.zip> <document-id> [out.json]
 *   node scripts/launcher/import/acceptance-still.ts --private <dir with manifest.json> [out.json]
 *
 * Runs the REAL production path: probeIsolation → isolated convert → isolated optimise
 * (png-lossless, then webp-lossless) through runImport, i.e. the bubblewrap + cgroup sandbox and
 * the bundled child with its embedded codecs, then the launcher's independent reply validation.
 * Additionally checks pixel equality WITHOUT the codec under test: the original and the PNG
 * proposal are decoded by an independent reference PNG decoder (shared/png-reference-decode.ts),
 * the WebP proposal is decoded by libwebp in this process, and all three RGBA buffers compared.
 * Writes measurements only (sizes, digests, dimensions, timings): never image bytes.
 * Exit 0 only if BOTH lossless proposals are strictly below 1 MiB with exact RGBA equality.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
import { createHash, randomBytes } from "node:crypto";
import { probeIsolation, runImport } from "./host.ts";
import { OPT, type Mode } from "../../../shared/optimise-protocol.ts";
import { decodePngReference } from "../../../shared/png-reference-decode.ts";

import { resolve } from "node:path";
const args = process.argv.slice(2);
let archive: string | undefined, documentId: string | undefined, outFile: string | undefined;
if (args[0] === "--private") {
  const dir = args[1]!;
  const m = (JSON.parse(readFileSync(resolve(dir, "manifest.json"), "utf8")) as { name: string; archive: string; document: string }[]).find((x) => /still/i.test(x.name));
  if (!m) throw new Error("STILL is not in the private manifest");
  [archive, documentId, outFile] = [resolve(dir, m.archive), m.document, args[2]];
} else [archive, documentId, outFile] = args;
if (!archive || !documentId) throw new Error("usage: acceptance-still.ts <archive.zip> <document-id> [out.json]");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const attempt = () => randomBytes(16).toString("base64url");
const iso = await probeIsolation(true);
if (!iso.available) { console.error(`isolation unavailable: ${iso.reason}`); process.exit(2); }
const files = [{ path: basename(archive), bytes: new Uint8Array(readFileSync(archive)) }];
const t0 = performance.now();
const conv = await runImport(iso, "convert", attempt(), documentId, files);
if (!conv.ok || conv.op !== "convert" || conv.header.state !== "ready") { console.error("conversion failed"); process.exit(1); }
const convertMs = Math.round(performance.now() - t0);
const over = conv.header.unresolvedImages.filter((r) => r.reason === "oversized_image" && (r.supportedActions as readonly string[]).includes("optimise_oversized"));
if (over.length !== 1) { console.error(`expected one optimisable oversized image, found ${over.length}`); process.exit(1); }
const resourceId = over[0]!.resourceId;
const { default: makeDec } = await import("@jsquash/webp/codec/dec/webp_dec.js");
const decWasm = readFileSync(new URL(import.meta.resolve("@jsquash/webp/codec/dec/webp_dec.wasm")));
const mod = await WebAssembly.compile(decWasm);
const webpDec = await (makeDec as (o: object) => Promise<{ decode(b: Uint8Array): { width: number; height: number; data: Uint8ClampedArray } }>)({ noInitialRun: true, locateFile: () => "embedded.wasm", instantiateWasm(imports: WebAssembly.Imports, done: (i: WebAssembly.Instance, m: WebAssembly.Module) => void) { const i = new WebAssembly.Instance(mod, imports); done(i, mod); return i.exports; } });

let pinned: string | null = null;
let originalRgba: Uint8Array | null = null;
const results: Record<string, unknown>[] = [];
let ok = true;
for (const mode of ["png-lossless", "webp-lossless"] as Mode[]) {
  const t = performance.now();
  const r = await runImport(iso, "optimise", attempt(), documentId, files, undefined, { resourceId, originalSha256: pinned, mode, maxSide: null, quality: null });
  const ms = Math.round(performance.now() - t);
  if (!r.ok || r.op !== "optimise") { results.push({ mode, outcome: r.ok ? "wrong-op" : r.error.code, ms }); ok = false; continue; }
  const h = r.header;
  if (h.state !== "ready") { results.push({ mode, outcome: h.state, reason: h.reason, ms }); ok = false; continue; }
  pinned = h.originalSha256;
  const ref = decodePngReference(r.original);
  originalRgba ??= ref.data;
  const cand = mode === "png-lossless" ? decodePngReference(r.candidate).data : new Uint8Array(webpDec.decode(r.candidate).data);
  const independentEqual = Buffer.compare(Buffer.from(originalRgba), Buffer.from(cand)) === 0;
  const p = h.proposal;
  const pass = r.candidate.length < OPT.assetBytes && p.pixelEqualityVerified && independentEqual && p.proposed.width === p.original.width && p.proposed.height === p.original.height;
  ok &&= pass;
  results.push({ mode, outcome: "ready", ms, originalBytes: r.original.length, originalSha256: h.originalSha256, originalDimensions: `${p.original.width}x${p.original.height}`,
    candidateBytes: r.candidate.length, candidateSha256: sha(r.candidate), recomputedCandidateSha256: sha(r.candidate) === p.sha256, candidateDimensions: `${p.proposed.width}x${p.proposed.height}`,
    reductionPercent: p.reductionPercent, strictlyBelowCap: r.candidate.length < OPT.assetBytes, childPixelEquality: p.pixelEqualityVerified, independentRgbaEquality: independentEqual,
    original: { transparency: p.original.transparency, colourProfile: p.original.colourProfile, metadata: p.original.metadata },
    changes: { transparency: p.transparencyChange, colourProfile: p.colourProfileChange, metadata: p.metadataChange, animation: p.animationChange }, pass });
}
const report = { fixture: basename(archive), archiveSha256: sha(files[0]!.bytes), resourceId, convertMs, childDigest: iso.childDigest, results, accepted: ok };
console.log(JSON.stringify(report, null, 2));
if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 2));
process.exit(ok ? 0 : 1);
