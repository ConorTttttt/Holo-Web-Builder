import { describe, expect, it } from "vitest";
import type { ConvertResponseHeader, InspectResponseHeader, ReviewFigures, WireDiagnostic } from "../../../shared/import-protocol";
import { reviewImport } from "./review-policy";

const inspect = (over: Partial<InspectResponseHeader> = {}): InspectResponseHeader => ({
  v: 1, op: "inspect", attempt: "A".repeat(22), state: "ready", documents: [], tokenFiles: [], backupBytes: 0, diagnostics: [],
  resources: { embeddedImages: 0, localImages: 0, missingImages: 0, externalImages: 0, fonts: 0, icons: 0, stylesheets: 0 }, ...over,
});
const figures = (over: Partial<ReviewFigures> = {}): ReviewFigures => ({
  textOriginal: 100, textShared: 100, textRetention: 1, headingsOriginal: 5, headingsNative: 5, linksOriginal: 4, linksNative: 4,
  imagesOriginal: 2, imagesNative: 2, placeholders: 0, groupsOmitted: 0, duplicateNavigation: 0, ...over,
});
const diag = (code: string, disposition: WireDiagnostic["disposition"] = "unsupported"): WireDiagnostic => ({ code, disposition, document: "index.html", feature: "f", reason: "r", changes: "none" });
const convert = (review: ReviewFigures | null, diagnostics: WireDiagnostic[] = [], state: ConvertResponseHeader["state"] = "ready"): ConvertResponseHeader => ({
  v: 1, op: "convert", attempt: "A".repeat(22), state, source: "index.html", language: "en", review, diagnostics, backupBytes: state === "ready" ? 10 : 0,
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
    const o = reviewImport(inspect(), convert(figures({ duplicateNavigation: 1, placeholders: 5 }), [diag("VISIBILITY_REVIEW", "decision"), diag("IMAGE_TOO_LARGE", "decision")]), { overflowAt: [390, 768] });
    expect(ids(o)).toEqual(expect.arrayContaining(["navigation", "visibility", "images", "too-large", "overflow"]));
    expect(o.acknowledge.find((f) => f.id === "overflow")?.detail).toContain("390 px and 768 px");
  });

  it("removed scripts, design-token files and unfetched resources are information, not refusals", () => {
    const o = reviewImport(inspect({ tokenFiles: [{ id: "design.md", tokens: 164 }], resources: { embeddedImages: 0, localImages: 0, missingImages: 0, externalImages: 15, fonts: 0, icons: 0, stylesheets: 0 } }),
      convert(figures(), [diag("SCRIPT_BLOCKED", "unsafe"), diag("HANDLER_BLOCKED", "unsafe")]), null);
    expect(o.refusals).toEqual([]);
    expect(o.information.map((f) => f.id)).toEqual(expect.arrayContaining(["removed", "tokens-design.md", "external"]));
  });
});
