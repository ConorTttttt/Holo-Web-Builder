/** IMP-1B: the native image boundary that every replacement and proposal must pass (unchanged). */
import { describe, expect, it } from "vitest";
import { IMAGE_LIMITS, sniffImage } from "./image-sniff.ts";
import { apng, headerOnlyPng, png } from "./imp1b-test-images.ts";

describe("IMP-1B native image boundary (unchanged 1 MiB native cap)", () => {
  it("recognises a real PNG and rejects spoofed signatures, truncation and unsupported inputs", () => {
    const good = png(32, 17, { alpha: true });
    expect(sniffImage(good)).toEqual({ ok: true, info: { mime: "image/png", width: 32, height: 17, frames: 1 } });
    for (const bad of [good.subarray(0, 8), good.subarray(0, good.length - 1), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), Buffer.from("BMfake"), Buffer.from("RIFFfakeWEBP")]) {
      expect(sniffImage(bad).ok).toBe(false);
    }
  });
  it("rejects dimensions and the pixel budget before any decode (bomb headers)", () => {
    expect(sniffImage(headerOnlyPng(IMAGE_LIMITS.maxSide + 1, 1))).toEqual({ ok: false, reason: "dimensions" });
    expect(sniffImage(headerOnlyPng(8192, 8192))).toEqual({ ok: false, reason: "too-many-pixels" });
    expect(sniffImage(headerOnlyPng(0, 10))).toEqual({ ok: false, reason: "dimensions" });
  });
  it("enforces the inclusive 1 MiB byte ceiling, even for otherwise valid images", () => {
    const b = png(16, 16, { metadataBytes: IMAGE_LIMITS.maxBytes });
    expect(IMAGE_LIMITS.maxBytes).toBe(1_048_576);
    expect(b.length).toBeGreaterThan(IMAGE_LIMITS.maxBytes);
    expect(sniffImage(b)).toEqual({ ok: false, reason: "too-large" });
  });
  it("documents its header-only scope: a corrupt compressed stream needs a real decode", () => {
    expect(sniffImage(headerOnlyPng(16, 16)).ok).toBe(true);
  });
  it("an APNG is not treated as a still picture by the optimiser container check", async () => {
    const { inspectRaster } = await import("../scripts/launcher/import/optimise-container.ts");
    expect(() => inspectRaster(apng(8, 8))).toThrowError(/unsupported_image/);
  });
});
