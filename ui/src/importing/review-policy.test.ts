import { describe, expect, it } from "vitest";
import type { ConvertResponseHeader, InspectResponseHeader, ReviewFigures, WireDiagnostic } from "../../../shared/import-protocol";
import type { UnresolvedImage } from "../../../shared/unresolved-images";
import { reviewImport } from "./review-policy";

const record = (reason: UnresolvedImage["reason"], refs: { id: string | null; state: "placeholder" | "omitted" | "fallback_present" }[], n: number): UnresolvedImage => ({
  resourceId: `res_${n.toString(16).padStart(64, "0")}`, reason, altOrLabel: "Image",
  componentRefs: refs.map((r, i) => ({ componentId: r.id, sourceRef: `finding-${n * 10 + i + 1}`, sectionLabel: "Body", state: r.state })),
  originalDimensions: null, intendedAspectRatio: null, placeholderState: refs.every((r) => r.state === refs[0]!.state) ? refs[0]!.state : "mixed",
  sharedReferenceCount: new Set(refs.filter((r) => r.id !== null).map((r) => r.id)).size,
  supportedActions: (reason === "unsupported_svg" || reason === "unsupported_css_background" || reason === "missing_font_icon" ? ["dismiss_decorative"]
    : !refs.some((r) => r.state === "placeholder") ? [] : reason === "oversized_image" ? ["replace_local", "optimise_oversized"] : ["replace_local"]) as never,
}) as UnresolvedImage;

const inspect = (over: Partial<InspectResponseHeader> = {}): InspectResponseHeader => ({
  v: 2, op: "inspect", attempt: "A".repeat(22), state: "ready", documents: [], tokenFiles: [], backupBytes: 0, diagnostics: [],
  resources: { embeddedImages: 0, localImages: 0, missingImages: 0, externalImages: 0, fonts: 0, icons: 0, stylesheets: 0 }, ...over,
});
const figures = (over: Partial<ReviewFigures> = {}): ReviewFigures => ({
  textOriginal: 100, textShared: 100, textRetention: 1, headingsOriginal: 5, headingsNative: 5, linksOriginal: 4, linksNative: 4,
  imagesOriginal: 2, imagesNative: 2, placeholders: 0, groupsOmitted: 0, duplicateNavigation: 0, ...over,
});
const diag = (code: string, disposition: WireDiagnostic["disposition"] = "unsupported"): WireDiagnostic => ({ code, disposition, document: "index.html", feature: "f", reason: "r", changes: "none" });
const convert = (review: ReviewFigures | null, diagnostics: WireDiagnostic[] = [], state: ConvertResponseHeader["state"] = "ready", unresolvedImages: UnresolvedImage[] = []): ConvertResponseHeader => ({
  v: 2, op: "convert", attempt: "A".repeat(22), state, source: "index.html", language: "en", review, diagnostics, unresolvedImages, backupBytes: state === "ready" ? 10 : 0,
});
const ids = (o: ReturnType<typeof reviewImport>) => o.acknowledge.map((f) => f.id);

describe("import review policy", () => {
  it("a clean conversion needs no acknowledgement and is not refused", () => {
    const o = reviewImport(inspect(), convert(figures()), { overflowAt: [] });
    expect(o.refusals).toEqual([]);
    expect(o.acknowledge).toEqual([]);
  });

  it("high text retention does not hide lost links (COMMON GROUND desktop: 766/769 words, 2/25 links)", () => {
    const o = reviewImport(inspect(), convert(figures({ textOriginal: 769, textShared: 766, textRetention: 0.996, linksOriginal: 25, linksNative: 2 }), [diag("LINKED_CONTAINER")]), null);
    expect(o.refusals).toEqual([]);
    expect(ids(o)).toEqual(expect.arrayContaining(["links", "linked"]));
    expect(ids(o)).not.toContain("text");
  });

  it("text below 98 % needs acknowledgement; below 80 % is refused", () => {
    expect(ids(reviewImport(inspect(), convert(figures({ textShared: 93, textRetention: 0.93 })), null))).toContain("text");
    const bad = reviewImport(inspect(), convert(figures({ textShared: 70, textRetention: 0.7 })), null);
    expect(bad.refusals.length).toBe(1);
  });

  it("losing every heading or all text is refused even with a high overall figure", () => {
    expect(reviewImport(inspect(), convert(figures({ headingsNative: 0 })), null).refusals).toHaveLength(1);
    expect(reviewImport(inspect(), convert(figures({ textShared: 0, textRetention: 0 })), null).refusals.length).toBeGreaterThanOrEqual(1);
  });

  it("rejected findings and failed conversions are refused", () => {
    expect(reviewImport(inspect(), convert(figures(), [diag("BUDGET_NODES", "rejected")]), null).refusals).toHaveLength(1);
    expect(reviewImport(inspect(), convert(null, [], "rejected"), null).refusals.length).toBeGreaterThanOrEqual(1);
  });

  it("duplicate navigation, hidden content, missing images, oversized images and overflow each need acknowledgement", () => {
    const o = reviewImport(inspect(), convert(figures({ duplicateNavigation: 1, placeholders: 1 }), [diag("VISIBILITY_REVIEW", "decision"), diag("IMAGE_TOO_LARGE", "decision")], "ready",
      [record("oversized_image", [{ id: "imp-source-1", state: "placeholder" }], 1)]), { overflowAt: [390, 768] });
    expect(ids(o)).toEqual(expect.arrayContaining(["navigation", "visibility", "images", "too-large", "overflow"]));
    expect(o.acknowledge.find((f) => f.id === "overflow")?.detail).toContain("390 px and 768 px");
  });

  it("removed scripts, design-token files and unfetched resources are information, not refusals", () => {
    const o = reviewImport(inspect({ tokenFiles: [{ id: "design.md", tokens: 164 }], resources: { embeddedImages: 0, localImages: 0, missingImages: 0, externalImages: 15, fonts: 0, icons: 0, stylesheets: 0 } }),
      convert(figures(), [diag("SCRIPT_BLOCKED", "unsafe"), diag("HANDLER_BLOCKED", "unsafe")]), null);
    expect(o.refusals).toEqual([]);
    expect(o.information.map((f) => f.id)).toEqual(expect.arrayContaining(["removed", "tokens-design.md", "external"]));
  });

  it("IMP-1B: image findings come from the typed records, decorative notices are separate", () => {
    // A generic IMAGE_TOO_LARGE code alone no longer creates the oversized acknowledgement.
    expect(ids(reviewImport(inspect(), convert(figures(), [diag("IMAGE_TOO_LARGE", "decision")]), null))).not.toContain("too-large");
    const recs = [
      record("unsupported_svg", [{ id: null, state: "omitted" }], 1),
      record("unsupported_css_background", [{ id: "imp-source-4", state: "omitted" }, { id: null, state: "omitted" }], 2),
      record("missing_font_icon", [{ id: null, state: "omitted" }], 3),
      record("unsupported_responsive_image", [{ id: "imp-source-9", state: "fallback_present" }], 4),
    ];
    const o = reviewImport(inspect(), convert(figures(), [], "ready", recs), null);
    expect(ids(o)).toEqual(expect.arrayContaining(["decorative", "image-other"]));
    expect(ids(o)).not.toContain("images");
    expect(o.acknowledge.find((f) => f.id === "decorative")?.count).toBe(3); // icons are covered by "icons", not twice
    expect(o.acknowledge.find((f) => f.id === "image-other")?.count).toBe(1);
  });
  it("IMP-1B: a vector-only page has no missing-image warning", () => {
    const o = reviewImport(inspect(), convert(figures({ placeholders: 0 }), [], "ready", [record("unsupported_svg", [{ id: null, state: "omitted" }], 1)]), null);
    expect(ids(o)).not.toContain("images");
    expect(ids(o)).not.toContain("too-large");
  });
});
