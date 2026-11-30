/**
 * TypeScript image sniffer: same fixtures and the same expectations as the
 * Rust integrity sniffer (Sweettest `assets_are_validated_…`), so the browser,
 * the launcher and the zome agree on what an allowed image is.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { sniffImage } from "./image-sniff.ts";

const dir = path.resolve(import.meta.dirname, "../ui/tests/fixtures/images");
const read = (f: string): Uint8Array => new Uint8Array(readFileSync(path.join(dir, f)));

describe("sniffImage", () => {
  it.each([
    ["landscape.png", "image/png", 320, 200, 1],
    ["landscape.jpg", "image/jpeg", 320, 200, 1],
    ["landscape.webp", "image/webp", 240, 160, 1],
    ["animated.gif", "image/gif", 64, 48, 3],
  ])("identifies %s", (f, mime, width, height, frames) => {
    const r = sniffImage(read(f));
    expect(r).toEqual({ ok: true, info: { mime, width, height, frames } });
  });

  it.each([
    ["vector.svg", "not-an-allowed-image"],
    ["html-named.png", "not-an-allowed-image"],
    ["truncated.png", "not-an-allowed-image"],
    ["polyglot-png-html.png", "not-an-allowed-image"],
    ["huge-dimensions.png", "dimensions"],
    ["oversized-noise.png", "too-large"],
  ])("rejects %s (%s)", (f, reason) => {
    expect(sniffImage(read(f))).toEqual({ ok: false, reason });
  });

  it("never throws on arbitrary truncations or random bytes", () => {
    const png = read("landscape.png");
    for (let n = 0; n < png.length; n += 7) expect(sniffImage(png.slice(0, n)).ok).toBe(false);
    let seed = 7;
    for (let i = 0; i < 500; i++) {
      const b = new Uint8Array(1 + (i % 64));
      for (let k = 0; k < b.length; k++) b[k] = (seed = (seed * 1103515245 + 12345) & 0xff);
      expect(() => sniffImage(b)).not.toThrow();
    }
  });
});
