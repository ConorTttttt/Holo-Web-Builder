/**
 * IMP-1B unit gate: unresolved-image diagnostics (contract, real importer evidence on synthetic
 * sites, privacy), protocol v2 strictness, and the staged-candidate controller state machine.
 * The importer, mapper, backup reader, static generator and native validators are the REAL
 * product modules. Only browser-only checks (decode, overflow) and the two repositories are test
 * doubles here; the real browser decode and live persistence are covered by the Playwright
 * import-imp1b suite.
 */
import { describe, expect, it } from "vitest";
import { writeZip } from "../../../shared/zip.ts";
import { checkRequest, checkResponse, IMPORT_PROTOCOL } from "../../../shared/import-protocol.ts";
import { checkOptimiseResponse, reduction } from "../../../shared/optimise-protocol.ts";
import { IMAGE_LIMITS, sniffImage } from "../../../shared/image-sniff.ts";
import {
  checkImageReferences, checkUnresolvedImages, editablePlaceholderCount, partitionImageDiagnostics, sanitiseImageLabel, type UnresolvedImage,
} from "../../../shared/unresolved-images.ts";
import { encodePng, png, rgbaPattern, sha256 } from "../../../shared/imp1b-test-images.ts";
import { inspectFiles } from "./inspect.ts";
import { convertDocument } from "./convert.ts";
import { mapImageDiagnostics } from "./image-diagnostics.ts";
import { auditContent, reviewSummary } from "./audit.ts";
import { buildBackup, readBackup, sha256Hex } from "../portable/backup.ts";
import { StagedCandidateController, StageError, type OptimiseCall, type StageChecks } from "./staged-candidate.ts";
import type { AssetRepository, ProjectRepository, ProjectSummary } from "../domain/types.ts";
import type { ConvertResponseHeader } from "../../../shared/import-protocol.ts";

const enc = new TextEncoder();
const html = (body: string, head = "") => `<!doctype html><html lang="en"><head><title>t</title>${head}</head><body>${body}</body></html>`;
const site = (files: Record<string, string | Uint8Array>) => [{ path: "site.zip", bytes: writeZip(Object.entries(files).map(([path, d]) => ({ path, data: typeof d === "string" ? enc.encode(d) : d }))) }];
const small = png(40, 30);
const big = png(640, 640, { level: 0 }); // > 1 MiB (stored, uncompressed IDAT) but very compressible
const bmp = new Uint8Array([0x42, 0x4d, ...new Array(60).fill(0)]);

async function convertSite(files: ReturnType<typeof site>, doc = "index.html") {
  const ins = await inspectFiles(files);
  const c = convertDocument(ins, doc);
  if (!c.ok) throw new Error(`conversion refused: ${c.diagnostics.map((d) => d.code).join(",")}`);
  const placeholders = countPlaceholders(c.project.data);
  const records = await mapImageDiagnostics(c.imageEvidence, c.project.data, placeholders, sha256Hex);
  return { ins, c, records, placeholders };
}
function countPlaceholders(data: Record<string, unknown>): number {
  let n = 0;
  const walk = (x: unknown) => {
    const o = x as { type?: string; attributes?: Record<string, unknown>; components?: unknown[] };
    if (o?.type === "ow-image" && typeof o.attributes?.["data-asset"] !== "string") n++;
    for (const c of o?.components ?? []) walk(c);
  };
  walk((data["pages"] as { frames: { component: unknown }[] }[])[0]!.frames[0]!.component);
  return n;
}
const byReason = (r: UnresolvedImage[]) => Object.fromEntries([...new Set(r.map((x) => x.reason))].map((k) => [k, r.filter((x) => x.reason === k).reduce((n, x) => n + x.componentRefs.length, 0)]));

const ALL_REASONS_PAGE = html(`
  <header><img src="media/missing.png" alt="Missing photo"></header>
  <main>
    <section><img src="https://example.org/remote.png" alt="Remote photo"><img src="https://example.org/shared.png" alt="Shared"></section>
    <section><img src="https://example.org/shared.png" alt="Shared"><img src="media/big.png" alt="Big picture" width="640" height="640"></section>
    <article><img src="media/pic.bmp" alt="Bitmap"><img src="media/truncated.png" alt="Broken"></article>
    <figure><img srcset="media/a.png 1x, media/b.png 2x" alt="Only responsive"></figure>
    <figure><img src="media/ok.png" srcset="media/ok.png 1x, media/ok2.png 2x" alt="With fallback"></figure>
    <svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>
    <img src="media/logo.svg" alt="Logo">
    <div style="background-image: linear-gradient(red, blue)"><p>Gradient card</p></div>
    <p>Text <span class="material-symbols-outlined">home</span></p>
    <span class="material-symbols-outlined">arrow_forward</span>
  </main>`);
const ALL_FILES = { "index.html": ALL_REASONS_PAGE, "media/big.png": big, "media/pic.bmp": bmp, "media/truncated.png": small.subarray(0, 60), "media/ok.png": small, "media/logo.svg": "<svg/>" };

describe("IMP-1B diagnostics contract", () => {
  it("covers all nine reasons from the real importer, with editable and decorative groups distinct", async () => {
    const { records, placeholders, c } = await convertSite(site(ALL_FILES));
    expect(byReason(records)).toEqual({
      missing_local_image: 1, unresolved_remote_image: 3, oversized_image: 1, unsupported_format: 1, invalid_image: 1,
      unsupported_responsive_image: 2, unsupported_svg: 2, unsupported_css_background: 1, missing_font_icon: 2,
    });
    expect(checkUnresolvedImages(records)).toBe(true);
    expect(checkImageReferences(records, c.project.data, placeholders)).toBe(true);
    expect(editablePlaceholderCount(records)).toBe(placeholders);
    // 1 missing + 2 remote + 1 shared group (2) + big + bmp + broken + responsive-only = 8 placeholders.
    expect(placeholders).toBe(8);
    const p = partitionImageDiagnostics(records);
    expect(p.decorative.every((r) => r.supportedActions.join() === "dismiss_decorative" && r.componentRefs.every((x) => x.state === "omitted"))).toBe(true);
    // A responsive picture WITH a valid fallback is not a missing raster.
    const fallback = records.find((r) => r.reason === "unsupported_responsive_image" && r.placeholderState === "fallback_present");
    expect(fallback?.supportedActions).toEqual([]);
    expect(p.editableMissing.some((r) => r === fallback)).toBe(false);
    // The shared remote picture is ONE resource with two placeholders.
    const shared = records.find((r) => r.reason === "unresolved_remote_image" && r.componentRefs.length === 2);
    expect(shared?.sharedReferenceCount).toBe(2);
    // Oversized keeps original dimensions and authored ratio, and offers optimisation.
    const over = records.find((r) => r.reason === "oversized_image")!;
    expect(over.originalDimensions).toEqual({ width: 640, height: 640 });
    expect(over.intendedAspectRatio).toBe(1);
    expect(over.supportedActions).toEqual(["replace_local", "optimise_oversized"]);
    // An SVG <img> never becomes a phantom editable placeholder.
    expect(c.diagnostics.some((d) => d.code === "VECTOR_IMAGE_OMITTED")).toBe(true);
    // Generated section labels only.
    expect(new Set(records.flatMap((r) => r.componentRefs.map((x) => x.sectionLabel)))).toEqual(new Set(["Header 1", "Section 1", "Section 2", "Article 1", "Figure 1", "Figure 2", "Main 1"]));
  });
  it("never exposes source URLs, paths, markup or CSS, and is deterministic", async () => {
    const a = await convertSite(site(ALL_FILES));
    const b = await convertSite(site(ALL_FILES));
    expect(JSON.stringify(a.records)).toBe(JSON.stringify(b.records));
    const text = JSON.stringify(a.records);
    for (const leak of ["example.org", "http", "media/", ".png", ".svg", "gradient", "<", "material", "arrow_forward", "home"]) expect(text).not.toContain(leak);
    expect(a.records.every((r) => /^res_[a-f0-9]{64}$/.test(r.resourceId))).toBe(true);
  });
  it("a vector, CSS and icon-only page has no editable missing-image warning (NODE ATLAS shape)", async () => {
    const { records, placeholders } = await convertSite(site({ "index.html": html(`<section><svg viewBox="0 0 1 1"><rect/></svg><div style="background: radial-gradient(#000, #fff)"><h2>Nodes</h2></div><span class="material-icons">hub</span><img src="data:image/svg+xml;base64,PHN2Zy8+" alt="Map"></section>`) }));
    expect(placeholders).toBe(0);
    expect(partitionImageDiagnostics(records).editableMissing).toEqual([]);
    expect(new Set(records.map((r) => r.reason))).toEqual(new Set(["unsupported_svg", "unsupported_css_background", "missing_font_icon"]));
  });
  it("a clean import yields a validated EMPTY list", async () => {
    const { records, placeholders, c } = await convertSite(site({ "index.html": html(`<h1>Hi</h1><img src="p.png" alt="Ok">`), "p.png": small }));
    expect(records).toEqual([]);
    expect(placeholders).toBe(0);
    expect(checkImageReferences([], c.project.data, 0)).toBe(true);
  });
  it("refuses a conversion whose image findings exceed the budget (never truncated)", async () => {
    const icons = Array.from({ length: 520 }, (_, i) => `<span class="material-icons">i${i}</span>`).join("");
    const ins = await inspectFiles(site({ "index.html": html(`<h1>x</h1><div>${icons}</div>`) }));
    const c = convertDocument(ins, "index.html");
    expect(c.ok).toBe(false);
    expect(c.diagnostics.map((d) => d.code)).toContain("CONVERSION_LIMIT");
  });
  it("guards reject malformed, forged and inconsistent records independently", async () => {
    const { records, c, placeholders } = await convertSite(site(ALL_FILES));
    const mutate = (f: (r: UnresolvedImage[]) => void) => {
      const r = structuredClone(records);
      f(r);
      return r;
    };
    const editable = records.findIndex((r) => r.componentRefs.some((x) => x.state === "placeholder"));
    const bad: unknown[] = [
      mutate((r) => { (r[0] as unknown as Record<string, unknown>)["extra"] = 1; }),
      mutate((r) => { r[0]!.resourceId = "res_abcdef012345"; }),
      mutate((r) => { (r[0] as { reason: string }).reason = "made_up"; }),
      mutate((r) => { r[editable]!.supportedActions = [] as never; }),
      mutate((r) => { r[editable]!.componentRefs[0]!.componentId = "imp-source-99999"; }),
      mutate((r) => { r[editable]!.componentRefs[0]!.state = "omitted"; }),
      mutate((r) => { r[editable]!.altOrLabel = "https://evil.example/x.png"; }),
      mutate((r) => { r[editable]!.componentRefs[0]!.sectionLabel = "Pricing table"; }),
      mutate((r) => { r.reverse(); }),
      mutate((r) => { r.push(structuredClone(r[0]!)); }),
      mutate((r) => { r.splice(editable, 1); }),
    ];
    for (const b of bad) expect(checkImageReferences(b, c.project.data, placeholders)).toBe(false);
    expect(checkImageReferences(records, c.project.data, placeholders + 1)).toBe(false);
    expect(checkUnresolvedImages(new Array(513).fill(records[0]))).toBe(false);
  });
  it("labels come from alt text only and refuse URLs, paths and markup", () => {
    expect(sanitiseImageLabel("Brick workshop, 1970s", "missing_local_image")).toBe("Brick workshop, 1970s");
    for (const x of ["https://x.org/a.png", "www.example.com", "<b>hi</b>", "a/b/c.png", "url(x)", "x‮y"]) expect(sanitiseImageLabel(x, "unsupported_svg")).toBe("Vector graphic");
    expect(sanitiseImageLabel("a".repeat(300), "invalid_image")).toHaveLength(120);
  });
});

describe("IMP-1B protocol v2", () => {
  const attempt = "A".repeat(22);
  const ready = async () => {
    const { c, records, placeholders, ins } = await convertSite(site(ALL_FILES));
    const raw = ALL_REASONS_PAGE;
    const review = reviewSummary(auditContent(raw, ins.documents[0]!, c.project, c.diagnostics));
    const b = await buildBackup({ name: "x", project: c.project, assets: c.assets });
    if (!b.ok) throw new Error("backup");
    return { h: { v: 2, op: "convert", attempt, state: "ready", source: "index.html", language: "en", review, diagnostics: [], unresolvedImages: records, backupBytes: b.backup.bytes.length } as ConvertResponseHeader, len: b.backup.bytes.length, placeholders, review };
  };
  it("accepts a consistent convert reply and refuses v1, missing fields, foreign source and inconsistent counts", async () => {
    const { h, len, placeholders, review } = await ready();
    expect(review.placeholders).toBe(placeholders);
    expect(checkResponse(h, { attempt, op: "convert", source: "index.html" }, len)).not.toBeNull();
    expect(checkResponse({ ...h, v: 1 }, { attempt, op: "convert" }, len)).toBeNull();
    const { unresolvedImages: _, ...missing } = h;
    expect(checkResponse(missing, { attempt, op: "convert" }, len)).toBeNull();
    expect(checkResponse(h, { attempt, op: "convert", source: "other.html" }, len)).toBeNull();
    expect(checkResponse({ ...h, review: { ...h.review!, placeholders: h.review!.placeholders + 1 } }, { attempt, op: "convert" }, len)).toBeNull();
    expect(checkResponse({ ...h, state: "rejected", review: null, backupBytes: 0 }, { attempt, op: "convert" }, 0)).toBeNull(); // records on a refusal
    expect(checkResponse({ ...h, diagnostics: [{ code: ["X"], disposition: "exact", document: "", feature: "f", reason: "r", changes: "none" }] }, { attempt, op: "convert" }, len)).toBeNull();
  });
  it("validates optimise requests with exact keys and closed values", () => {
    const base = { v: 2, op: "optimise", attempt, source: "index.html", files: [{ path: "a.zip", size: 3 }], resourceId: `res_${"a".repeat(64)}`, originalSha256: null, mode: "png-lossless", maxSide: null, quality: null };
    expect(checkRequest(base, 3)).not.toBeNull();
    for (const bad of [{ ...base, extra: 1 }, { ...base, resourceId: "res_abc" }, { ...base, mode: "avif" }, { ...base, quality: 80 }, { ...base, mode: "webp-lossy", quality: 96 }, { ...base, maxSide: 0 }, { ...base, v: 1 }, { ...base, source: null }]) {
      expect(checkRequest(bad, 3)).toBeNull();
    }
    expect(checkRequest({ ...base, mode: "webp-lossy", quality: 80 }, 3)).not.toBeNull();
    expect(IMPORT_PROTOCOL.version).toBe(2);
  });
  it("refuses semantically inconsistent optimise replies", () => {
    const req = { attempt, resourceId: `res_${"b".repeat(64)}`, originalSha256: null, mode: "png-lossless" as const, maxSide: null, quality: null };
    const facts = (bytes: number, format: "png" | "webp") => ({ format, width: 896, height: 1200, bytes, transparency: "opaque", colourProfile: false, metadata: true, animation: false });
    const ok = { v: 2, op: "optimise", attempt, resourceId: req.resourceId, originalSha256: "c".repeat(64), state: "ready", originalBytes: 1_103_465, candidateBytes: 904_503, reason: null,
      proposal: { mode: "png-lossless", original: facts(1_103_465, "png"), proposed: { ...facts(904_503, "png"), metadata: false }, sha256: "d".repeat(64), reductionPercent: reduction(1_103_465, 904_503),
        pixelEqualityVerified: true, transparencyChange: "unchanged", colourProfileChange: "none", metadataChange: "removed", animationChange: "none", resized: false } };
    expect(checkOptimiseResponse(ok, req, 1_103_465 + 904_503)).not.toBeNull();
    const variants: [string, unknown][] = [
      ["lossless without proven equality", { ...ok, proposal: { ...ok.proposal, pixelEqualityVerified: false } }],
      ["over the cap", { ...ok, candidateBytes: 1_048_577, proposal: { ...ok.proposal, proposed: { ...ok.proposal.proposed, bytes: 1_048_577 } } }],
      ["proposal keeps metadata", { ...ok, proposal: { ...ok.proposal, proposed: { ...ok.proposal.proposed, metadata: true } } }],
      ["wrong format for mode", { ...ok, proposal: { ...ok.proposal, proposed: { ...ok.proposal.proposed, format: "webp" } } }],
      ["foreign resource", { ...ok, resourceId: `res_${"e".repeat(64)}` }],
      ["stale attempt", { ...ok, attempt: "B".repeat(22) }],
      ["unknown field", { ...ok, note: "x" }],
      ["wrong reduction", { ...ok, proposal: { ...ok.proposal, reductionPercent: 50 } }],
      ["unchanged dimensions but resized", { ...ok, proposal: { ...ok.proposal, resized: true } }],
    ];
    for (const [, v] of variants) expect(checkOptimiseResponse(v, req, 1_103_465 + 904_503)).toBeNull();
    expect(checkOptimiseResponse(ok, { ...req, originalSha256: "f".repeat(64) }, 1_103_465 + 904_503)).toBeNull(); // pinned digest
    expect(checkOptimiseResponse(ok, req, 1_103_465 + 904_503 + 1)).toBeNull(); // payload length
  });
});

// ---- staged-candidate controller ----------------------------------------------------------

/** Browser-only checks replaced by deterministic equivalents (the real decode runs in Playwright). */
const checks: StageChecks = {
  prepare: async (file) => {
    const data = new Uint8Array(await file.arrayBuffer());
    if (data.length === 0 || data.length > IMAGE_LIMITS.maxBytes) return { ok: false };
    const s = sniffImage(data);
    if (!s.ok) return { ok: false };
    return { ok: true, value: { data, mime: s.info.mime, sha256: (await sha256Hex(data)) as never, width: s.info.width, height: s.info.height } };
  },
  decode: async (assets) => assets.every((a) => { const s = sniffImage(a.data); return s.ok && s.info.width === a.width && s.info.height === a.height; }),
  overflow: async () => [],
};
interface Calls { puts: number; creates: { siteId: string; opId: string; name: string }[]; lists: number }
function repos(behaviour: { createReplies?: ("ok" | "lost" | "reject")[]; listFinds?: boolean[] } = {}) {
  const calls: Calls = { puts: 0, creates: [], lists: 0 };
  const created: ProjectSummary[] = [];
  const assets: AssetRepository = {
    put: async (i) => { calls.puts++; return { ok: true, value: { sha256: i.sha256, locator: `uhCkk${"a".repeat(48)}` as never, mime: i.mime, width: 1, height: 1 } } as never; },
    get: async () => ({ ok: false, error: { code: "NOT_FOUND" } }) as never,
  };
  const summary = (siteId: string, name: string): ProjectSummary => ({ id: `uhCkk${"b".repeat(48)}` as never, siteId, name, storage: "holochain" as never, createdAt: 1, lastSavedAt: 1, latestRevision: `uhCkk${"c".repeat(48)}` as never, revisionCount: 1 });
  const project = {
    create: async (i: { siteId: string; name: string; first: { opId: string } }) => {
      calls.creates.push({ siteId: i.siteId, opId: i.first.opId, name: i.name });
      const r = behaviour.createReplies?.shift() ?? "ok";
      if (r === "lost") { created.push(summary(i.siteId, i.name)); return { ok: false, error: { code: "LAUNCHER_UNREACHABLE", message: "x" } }; }
      if (r === "reject") return { ok: false, error: { code: "VALIDATION_FAILED", message: "x" } };
      const s = summary(i.siteId, i.name);
      created.push(s);
      return { ok: true, value: { summary: s, created: true } };
    },
    list: async () => { calls.lists++; const find = behaviour.listFinds?.shift(); return { ok: true, value: find === false ? [] : [...created] }; },
  } as unknown as ProjectRepository;
  return { calls, project, assets };
}
const SHARED_PAGE = html(`<section><img src="https://example.org/one.png" alt="Shared one"><p>a</p><img src="https://example.org/one.png" alt="Shared one"></section>
  <section><img src="media/big.png" alt="Big"><img src="p.png" alt="Stored"></section>`);
async function controllerFor(page = SHARED_PAGE, extra: Record<string, string | Uint8Array> = {}, r = repos()) {
  const files = site({ "index.html": page, "media/big.png": big, "p.png": small, ...extra });
  const { c, records, ins } = await convertSite(files);
  const review = reviewSummary(auditContent(page, ins.documents[0]!, c.project, c.diagnostics));
  const b = await buildBackup({ name: "Imported website", project: c.project, assets: c.assets });
  if (!b.ok) throw new Error("backup");
  const rb = await readBackup(b.backup.bytes);
  if (!rb.ok) throw new Error("read");
  const convert = { state: "ready" as const, review, diagnostics: [], language: "en", source: "index.html", unresolvedImages: records };
  const stage = await StagedCandidateController.create({ content: rb.content, inspect: { tokenFiles: [], resources: { embeddedImages: 0, localImages: 0, missingImages: 0, externalImages: 0, fonts: 0, icons: 0, stylesheets: 0 } }, convert }, "Site", r.project, r.assets, checks);
  return { stage, records, r };
}
const blob = (b: Uint8Array) => new Blob([b as Uint8Array<ArrayBuffer>]);
const sharedTarget = (stage: StagedCandidateController) => {
  const rec = stage.view().candidate.unresolved.find((x) => x.componentRefs.length === 2)!;
  return { rec, ids: rec.componentRefs.map((x) => x.componentId!).sort() };
};
const ackAll = (stage: StagedCandidateController) => { const v = stage.view(); for (const f of v.candidate.review.acknowledge) stage.acknowledge(v.candidate.revision, f.id, true); };

describe("IMP-1B staged candidate controller", () => {
  it("single replacement by default: one component changes, ids/alt/styles kept, revision advances, every acknowledgement cleared", async () => {
    const { stage, r } = await controllerFor();
    const { rec, ids } = sharedTarget(stage);
    ackAll(stage);
    expect(stage.view().canCreate).toBe(true);
    const before = structuredClone(stage.view().candidate.content.project.data);
    const replacement = png(64, 48, { seed: 7 });
    expect(await stage.replaceLocal({ revision: 0, resourceId: rec.resourceId, componentId: ids[0]! }, blob(replacement) as File)).toBe(true);
    const v = stage.view();
    expect(v.candidate.revision).toBe(1);
    expect(v.acknowledged).toEqual([]);
    expect(v.canCreate).toBe(false);
    const recAfter = v.candidate.unresolved.find((x) => x.resourceId === rec.resourceId)!;
    expect(recAfter.componentRefs.map((x) => x.componentId)).toEqual([ids[1]]);
    expect(v.candidate.figures.placeholders).toBe(stage.view().candidate.figures.placeholders);
    const after = JSON.stringify(v.candidate.content.project.data);
    expect(after).toContain(`"data-asset":"${sha256(replacement)}","id":"${ids[0]}"`);
    expect(after).toContain('"aria-label":"Shared one"');
    expect(JSON.stringify(before["styles"])).toBe(JSON.stringify(v.candidate.content.project.data["styles"]));
    expect(v.candidate.content.assets.map((a) => a.sha256)).toContain(sha256(replacement));
    expect(r.calls.puts + r.calls.creates.length).toBe(0); // no durable write while staging
  });
  it("grouped replacement only with the exact current same-resource set", async () => {
    const { stage } = await controllerFor();
    const { rec, ids } = sharedTarget(stage);
    await expect(stage.replaceLocal({ revision: 0, resourceId: rec.resourceId, componentId: ids[0]!, group: [ids[0]!] }, blob(small) as File)).rejects.toMatchObject({ code: "TARGET_SET_CHANGED" });
    await expect(stage.replaceLocal({ revision: 0, resourceId: rec.resourceId, componentId: ids[0]!, group: [...ids, "imp-source-1"] }, blob(small) as File)).rejects.toMatchObject({ code: "TARGET_SET_CHANGED" });
    expect(await stage.replaceLocal({ revision: 0, resourceId: rec.resourceId, componentId: ids[0]!, group: ids }, blob(small) as File)).toBe(true);
    expect(stage.view().candidate.unresolved.some((x) => x.resourceId === rec.resourceId)).toBe(false);
    // Dedup by digest: the stored picture and the new one are the same bytes → one asset.
    expect(stage.view().candidate.content.assets.filter((a) => a.sha256 === sha256(small))).toHaveLength(1);
  });
  it("garbage-collects staged bytes no longer referenced; a failed replacement leaves the previous candidate and approvals", async () => {
    const { stage } = await controllerFor();
    const { rec, ids } = sharedTarget(stage);
    const x = png(20, 20, { seed: 1 });
    const y = png(20, 20, { seed: 2 });
    await stage.replaceLocal({ revision: 0, resourceId: rec.resourceId, componentId: ids[0]! }, blob(x) as File);
    const over = stage.view().candidate.unresolved.find((z) => z.reason === "oversized_image")!;
    await stage.replaceLocal({ revision: 1, resourceId: over.resourceId, componentId: over.componentRefs[0]!.componentId! }, blob(y) as File);
    expect(stage.view().candidate.content.assets.map((a) => a.sha256)).toEqual(expect.arrayContaining([sha256(x), sha256(y)]));
    ackAll(stage);
    const acks = stage.view().acknowledged;
    const ok = await stage.replaceLocal({ revision: 2, resourceId: rec.resourceId, componentId: ids[1]! }, blob(new Uint8Array([1, 2, 3])) as File);
    expect(ok).toBe(false);
    expect(stage.view().lastError).toBe("IMAGE_REJECTED");
    expect(stage.view().candidate.revision).toBe(2);
    expect(stage.view().acknowledged).toEqual(acks);
    expect(() => stage.acknowledge(1, acks[0]!, false)).toThrow(StageError); // stale revision
    // An over-cap file never becomes an asset.
    expect(await stage.replaceLocal({ revision: 2, resourceId: rec.resourceId, componentId: ids[1]! }, blob(big) as File)).toBe(false);
    expect(stage.view().candidate.content.assets.every((a) => a.data.length <= IMAGE_LIMITS.maxBytes)).toBe(true);
  });
  it("binds optimiser proposals to revision, resource, pinned original and mode; approval re-validates; stale proposals are refused", async () => {
    const { stage } = await controllerFor();
    const over = stage.view().candidate.unresolved.find((z) => z.reason === "oversized_image")!;
    const target = { revision: 0, resourceId: over.resourceId, componentId: over.componentRefs[0]!.componentId! };
    const proposed = encodePng(640, 640, rgbaPattern(640, 640), { level: 9 });
    const report = (mode: "png-lossless") => ({ mode, original: { format: "png", width: 640, height: 640, bytes: big.length, transparency: "opaque", colourProfile: false, metadata: false, animation: false },
      proposed: { format: "png", width: 640, height: 640, bytes: proposed.length, transparency: "opaque", colourProfile: false, metadata: false, animation: false }, sha256: sha256(proposed),
      reductionPercent: reduction(big.length, proposed.length), pixelEqualityVerified: true, transparencyChange: "unchanged", colourProfileChange: "none", metadataChange: "none", animationChange: "none", resized: false }) as never;
    const seen: (string | null)[] = [];
    const good: OptimiseCall = async (q) => { seen.push(q.originalSha256); return { ok: true, resourceId: q.resourceId, originalSha256: sha256(big), report: report("png-lossless"), original: big, candidate: proposed }; };
    expect(proposed.length).toBeLessThanOrEqual(IMAGE_LIMITS.maxBytes);
    expect(await stage.propose(target, "png-lossless", { maxSide: null, quality: null }, good)).toBe(true);
    expect(await stage.propose(target, "png-lossless", { maxSide: null, quality: null }, good)).toBe(true);
    expect(seen).toEqual([null, sha256(big)]); // pinned after the first proven reply
    expect(stage.view().proposals).toHaveLength(1); // same mode/target replaced, not duplicated
    const foreign: OptimiseCall = async () => ({ ok: true, resourceId: `res_${"0".repeat(64)}`, originalSha256: sha256(big), report: report("png-lossless"), original: big, candidate: proposed });
    expect(await stage.propose(target, "png-lossless", { maxSide: null, quality: null }, foreign)).toBe(false);
    expect(stage.view().lastError).toBe("INVALID_PROPOSAL");
    const p = stage.view().proposals[0]!;
    expect(await stage.approve(p.proposalId, target, "f".repeat(64)).catch((e: StageError) => e.code)).toBe("STALE_PROPOSAL");
    expect(await stage.approve(p.proposalId, target, p.sha256)).toBe(true);
    expect(stage.view().candidate.revision).toBe(1);
    expect(stage.view().candidate.unresolved.some((z) => z.reason === "oversized_image")).toBe(false);
    expect(stage.view().candidate.content.assets.some((a) => a.sha256 === sha256(proposed))).toBe(true);
    expect(stage.view().candidate.content.assets.some((a) => a.sha256 === sha256(big))).toBe(false); // never the original
    expect(stage.view().proposals).toEqual([]);
  });
  it("cancellation discards a late result and keeps the candidate", async () => {
    const { stage } = await controllerFor();
    const over = stage.view().candidate.unresolved.find((z) => z.reason === "oversized_image")!;
    let release!: () => void;
    const slow: OptimiseCall = (q) => new Promise((res) => { release = () => res({ ok: true, resourceId: q.resourceId, originalSha256: sha256(big), report: {} as never, original: big, candidate: small }); });
    const pending = stage.propose({ revision: 0, resourceId: over.resourceId, componentId: over.componentRefs[0]!.componentId! }, "png-lossless", { maxSide: null, quality: null }, slow);
    expect(stage.view().phase).toBe("rebuilding");
    stage.cancel();
    expect(stage.view().phase).toBe("review");
    release();
    expect(await pending).toBe(false);
    expect(stage.view().proposals).toEqual([]);
    expect(stage.view().candidate.revision).toBe(0);
  });
  it("freezes the operation at the first write, refuses late changes and double create, and reconciles before retrying the SAME operation", async () => {
    const r = repos({ createReplies: ["lost", "ok"], listFinds: [false] });
    const { stage } = await controllerFor(SHARED_PAGE, {}, r);
    stage.setName("My import");
    ackAll(stage);
    const creating = stage.createWebsite(0);
    expect(() => stage.setName("Late")).toThrow(StageError);
    await expect(stage.createWebsite(0)).rejects.toMatchObject({ code: "NOT_READY_TO_CREATE" });
    expect(stage.canDiscard()).toBe(false);
    await creating;
    expect(stage.view().phase).toBe("uncertain");
    await expect(stage.retry()).rejects.toMatchObject({ code: "RECONCILE_FIRST" });
    expect(() => stage.discard()).toThrow(StageError);
    await stage.reconcile(); // list says absent (the lost create is not yet visible)
    expect(stage.view().phase).toBe("retry-ready");
    await stage.retry();
    expect(stage.view().phase).toBe("created");
    expect(r.calls.creates).toHaveLength(2);
    expect(r.calls.creates[0]).toEqual(r.calls.creates[1]); // same siteId, opId and frozen name
    expect(r.calls.creates[0]!.name).toBe("My import");
  });
  it("a lost reply that DID commit is found by reconciliation (no second website)", async () => {
    const r = repos({ createReplies: ["lost"] });
    const { stage } = await controllerFor(SHARED_PAGE, {}, r);
    ackAll(stage);
    await stage.createWebsite(0);
    expect(stage.view().phase).toBe("uncertain");
    await stage.reconcile();
    expect(stage.view().phase).toBe("created");
    expect(r.calls.creates).toHaveLength(1);
  });
  it("a check that fails with an ended session keeps that typed error (so the dialog offers Reconnect) and stays unresolved", async () => {
    const r = repos({ createReplies: ["lost"] });
    const { stage } = await controllerFor(SHARED_PAGE, {}, r);
    ackAll(stage);
    await stage.createWebsite(0);
    (r.project as unknown as { list: () => Promise<unknown> }).list = async () => ({ ok: false, error: { code: "SESSION_EXPIRED", message: "Session ended." } });
    await stage.reconcile();
    expect(stage.view().phase).toBe("uncertain");
    expect(stage.view().saveFailure).toMatchObject({ outcome: "unknown", error: { code: "SESSION_EXPIRED" } });
    expect(() => stage.discard()).toThrow(StageError);
  });
  it("a confirmed rejection may return to review with fresh approvals and fresh ids next time", async () => {
    const r = repos({ createReplies: ["reject", "ok"] });
    const { stage } = await controllerFor(SHARED_PAGE, {}, r);
    ackAll(stage);
    await stage.createWebsite(0);
    expect(stage.view().phase).toBe("not-created");
    stage.returnToReview();
    expect(stage.view().acknowledged).toEqual([]);
    ackAll(stage);
    await stage.createWebsite(stage.view().candidate.revision);
    expect(r.calls.creates[0]!.siteId).not.toBe(r.calls.creates[1]!.siteId);
  });
  it("missing or inconsistent diagnostics fail closed", async () => {
    const files = site({ "index.html": SHARED_PAGE, "media/big.png": big, "p.png": small });
    const { c, ins } = await convertSite(files);
    const review = reviewSummary(auditContent(SHARED_PAGE, ins.documents[0]!, c.project, c.diagnostics));
    const b = await buildBackup({ name: "x", project: c.project, assets: c.assets });
    const rb = b.ok ? await readBackup(b.backup.bytes) : null;
    if (!rb?.ok) throw new Error("read");
    const r = repos();
    await expect(StagedCandidateController.create({ content: rb.content, inspect: { tokenFiles: [], resources: {} as never }, convert: { state: "ready", review, diagnostics: [], language: "en", source: "index.html", unresolvedImages: [] } }, "x", r.project, r.assets, checks))
      .rejects.toMatchObject({ code: "BAD_RESOURCE_REFERENCE" });
  });
});
