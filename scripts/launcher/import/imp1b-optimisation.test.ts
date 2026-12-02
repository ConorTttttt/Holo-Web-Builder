/**
 * IMP-1B optimiser in the PRODUCTION sandbox (cgroup scope + bubblewrap + Node permission model,
 * the bundled child with its embedded codecs) through runImport, i.e. exactly the launcher path.
 * Requires `npm run build:import-child` and working isolation; a missing control FAILS this suite
 * (it is a mandatory gate, never skipped).
 *
 * Pixel equality is checked WITHOUT the codec under test: originals and PNG proposals are decoded
 * by an independent reference PNG decoder; WebP proposals by libwebp in this process and compared
 * with that independent decode. Hidden RGB under fully transparent pixels is part of the check.
 */
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { writeZip } from "../../../shared/zip.ts";
import { apng, chunk, corruptCrc, encodePng, headerOnlyPng, png, rgbaPattern, sha256 } from "../../../shared/imp1b-test-images.ts";
import { decodePngReference } from "../../../shared/png-reference-decode.ts";
import { OPT, type Mode, type OptimiseFields } from "../../../shared/optimise-protocol.ts";
import { cancelImport, IMPORT_LIMITS_HOST, probeIsolation, runChild, runImport, type Isolation } from "./host.ts";
import { parseRunRequest } from "./endpoints.ts";

const require = createRequire(import.meta.url);
const enc = new TextEncoder();
let iso: Isolation;
let n = 0;
const attempt = () => `imp1bopt${String(++n).padStart(14, "0")}`;
const site = (img: Uint8Array, extra = "") => [{ path: "s.zip", bytes: writeZip([{ path: "index.html", data: enc.encode(`<!doctype html><html lang="en"><body><h1>Shop</h1><img src="big.png" alt="Big"><img src="https://example.org/r.png" alt="Remote">${extra}</body></html>`) }, { path: "big.png", data: img }]) }];
let webpDecode: (b: Uint8Array) => Uint8Array;

async function resourceOf(files: ReturnType<typeof site>) {
  const c = await runImport(iso, "convert", attempt(), "index.html", files);
  if (!c.ok || c.op !== "convert" || c.header.state !== "ready") throw new Error("conversion failed");
  const over = c.header.unresolvedImages.find((r) => r.reason === "oversized_image");
  const remote = c.header.unresolvedImages.find((r) => r.reason === "unresolved_remote_image")!;
  return { over: over?.resourceId, remote: remote.resourceId };
}
const fields = (resourceId: string, mode: Mode, over: Partial<OptimiseFields> = {}): OptimiseFields => ({ resourceId, originalSha256: null, mode, maxSide: null, quality: null, ...over });
async function optimise(files: ReturnType<typeof site>, f: OptimiseFields, deadlineMs?: number) {
  return runImport(iso, "optimise", attempt(), "index.html", files, deadlineMs, f);
}
const scopesLeft = () => (spawnSync("systemctl", ["--user", "list-units", "owimport-*", "--all", "--no-legend"], { encoding: "utf8" }).stdout ?? "").trim();

beforeAll(async () => {
  iso = await probeIsolation(true);
  if (!iso.available) throw new Error(`isolation unavailable (${iso.reason}): this mandatory IMP-1B gate cannot run`);
  const { default: make } = await import("@jsquash/webp/codec/dec/webp_dec.js");
  const mod = await WebAssembly.compile(readFileSync(require.resolve("@jsquash/webp/codec/dec/webp_dec.wasm")));
  const dec = await (make as (o: object) => Promise<{ decode(b: Uint8Array): { data: Uint8ClampedArray } }>)({
    noInitialRun: true, locateFile: () => "embedded.wasm",
    instantiateWasm(i: WebAssembly.Imports, done: (x: WebAssembly.Instance, m: WebAssembly.Module) => void) { const x = new WebAssembly.Instance(mod, i); done(x, mod); return x.exports; },
  });
  webpDecode = (b) => new Uint8Array(dec.decode(b).data);
}, 60_000);
afterAll(() => {
  expect(scopesLeft()).toBe("");
});

describe("IMP-1B optimiser: proposals (real sandbox, real codecs)", () => {
  // 600×500 RGBA with partly and FULLY transparent pixels whose RGB is non-zero (hidden colour),
  // stored uncompressed (> 1 MiB) with colour signalling (gAMA) and metadata (tEXt).
  const rgba = rgbaPattern(600, 500, { alpha: true });
  const original = encodePng(600, 500, rgba, { level: 0, gamma: true, metadataBytes: 64 });
  const files = site(original);
  let rid = "";
  beforeAll(async () => {
    expect(original.length).toBeGreaterThan(OPT.assetBytes);
    expect(original.length).toBeLessThanOrEqual(OPT.inputBytes);
    expect(rgba.some((_, i) => i % 4 === 3 && rgba[i] === 0 && (rgba[i - 1]! | rgba[i - 2]! | rgba[i - 3]!) !== 0)).toBe(true); // sentinel present
    rid = (await resourceOf(files)).over!;
  }, 60_000);

  for (const mode of ["png-lossless", "webp-lossless"] as const) {
    it(`${mode}: strictly below the cap, same dimensions, exact RGBA (independent decode, hidden RGB included), metadata and profile removed and reported`, async () => {
      const r = await optimise(files, fields(rid, mode));
      expect(r.ok && r.op === "optimise" && r.header.state === "ready").toBe(true);
      if (!r.ok || r.op !== "optimise" || r.header.state !== "ready") return;
      const p = r.header.proposal;
      expect(r.candidate.length).toBeLessThan(OPT.assetBytes);
      expect(sha256(r.original)).toBe(sha256(original));
      expect(r.header.originalSha256).toBe(sha256(original));
      expect(sha256(r.candidate)).toBe(p.sha256);
      expect([p.proposed.width, p.proposed.height]).toEqual([600, 500]);
      expect(p.pixelEqualityVerified).toBe(true);
      const decoded = mode === "png-lossless" ? decodePngReference(r.candidate).data : webpDecode(r.candidate);
      expect(Buffer.compare(Buffer.from(decodePngReference(r.original).data), Buffer.from(rgba))).toBe(0);
      expect(Buffer.compare(Buffer.from(decoded), Buffer.from(rgba))).toBe(0);
      expect(p.original).toMatchObject({ colourProfile: true, metadata: true, transparency: "transparent" });
      expect(p.proposed).toMatchObject({ colourProfile: false, metadata: false, transparency: "transparent" });
      expect([p.colourProfileChange, p.metadataChange, p.transparencyChange, p.animationChange, p.resized]).toEqual(["removed", "removed", "unchanged", "none", false]);
    }, 90_000);
  }
  it("lossy WebP is explicit, labelled lossy and never claims equality (changed-pixel negative control)", async () => {
    const r = await optimise(files, fields(rid, "webp-lossy", { quality: 40 }));
    expect(r.ok && r.op === "optimise" && r.header.state === "ready").toBe(true);
    if (!r.ok || r.op !== "optimise" || r.header.state !== "ready") return;
    expect(r.header.proposal.mode).toBe("webp-lossy");
    expect(r.header.proposal.pixelEqualityVerified).toBe(false);
    expect(Buffer.compare(Buffer.from(webpDecode(r.candidate)), Buffer.from(rgba))).not.toBe(0);
  }, 90_000);
  it("explicit downscale keeps proportions, is resampled and never claims pixel equality", async () => {
    const r = await optimise(files, fields(rid, "png-lossless", { maxSide: 300 }));
    expect(r.ok && r.op === "optimise" && r.header.state === "ready").toBe(true);
    if (!r.ok || r.op !== "optimise" || r.header.state !== "ready") return;
    const p = r.header.proposal;
    expect([p.proposed.width, p.proposed.height, p.resized, p.pixelEqualityVerified, p.transparencyChange]).toEqual([300, 250, true, false, "resampled"]);
    // A maxSide that would not shrink the picture is refused (no silent no-op "resize").
    const same = await optimise(files, fields(rid, "png-lossless", { maxSide: 4000 }));
    expect(same.ok && same.op === "optimise" ? same.header.reason : "x").toBe("invalid_resize");
  }, 90_000);
  it("binding: a foreign or non-oversized resource id and a wrong pinned original digest are refused", async () => {
    const { remote } = await resourceOf(files);
    for (const f of [fields(`res_${"0".repeat(64)}`, "png-lossless"), fields(remote, "png-lossless"), fields(rid, "png-lossless", { originalSha256: "a".repeat(64) })]) {
      const r = await optimise(files, f);
      expect(r.ok && r.op === "optimise" ? [r.header.state, r.header.reason] : "x").toEqual(["rejected", "resource_unavailable"]);
    }
    // The pinned digest of the real original is accepted.
    const ok = await optimise(files, fields(rid, "png-lossless", { originalSha256: sha256(original) }));
    expect(ok.ok && ok.op === "optimise" && ok.header.state).toBe("ready");
  }, 120_000);
});

describe("IMP-1B optimiser: refusals (no proposal on any failure)", () => {
  const padded = (p: Buffer) => {
    // Insert a large ancillary chunk before IEND so the file is over the native cap.
    const iend = p.length - 12;
    return Buffer.concat([p.subarray(0, iend), chunk("tEXt", Buffer.concat([Buffer.from("C\0"), Buffer.alloc(OPT.assetBytes + 16, 65)])), p.subarray(iend)]);
  };
  const cases: [string, Buffer, string][] = [
    ["corrupt CRC", corruptCrc(png(600, 500, { level: 0 })), "invalid_image"],
    ["truncated container", png(600, 500, { level: 0 }).subarray(0, 1_200_000), "invalid_image"],
    ["over 4096 px per side (bomb header)", padded(headerOnlyPng(5000, 10)), "input_limit"],
    ["16-bit PNG", padded(headerOnlyPng(64, 64, 16, 6)), "unsupported_image"],
    ["animated PNG", padded(apng(64, 64)), "unsupported_image"],
    ["not PNG or WebP (JPEG signature)", Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(OPT.assetBytes + 100, 7)]), "unsupported_image"],
    ["output over the cap (incompressible noise)", png(640, 640, { noisy: true, level: 0 }), "output_limit"],
  ];
  for (const [name, bytes, reason] of cases) {
    it(name, async () => {
      expect(bytes.length).toBeGreaterThan(OPT.assetBytes);
      const files = site(bytes);
      const { over } = await resourceOf(files);
      expect(over).toBeDefined();
      const r = await optimise(files, fields(over!, "png-lossless"));
      expect(r.ok).toBe(true);
      if (!r.ok || r.op !== "optimise") return;
      expect([r.header.state, r.header.reason, r.header.proposal, r.original.length, r.candidate.length]).toEqual(["rejected", reason, null, 0, 0]);
    }, 90_000);
  }
});

describe("IMP-1B optimiser: process scope, deadline, cancellation, hostile replies", () => {
  // Incompressible noise: lossless WebP encoding takes several seconds, so the deadline and the
  // cancellation really interrupt a running, synchronous WebAssembly encoder.
  const slow = site(png(640, 640, { noisy: true, level: 0 }));
  const files = site(png(600, 500, { level: 0 }));
  let rid = "";
  let slowId = "";
  beforeAll(async () => {
    rid = (await resourceOf(files)).over!;
    slowId = (await resourceOf(slow)).over!;
  }, 60_000);
  it("a deadline kills the scope (synchronous WASM included): no proposal, no scope left", async () => {
    const t = performance.now();
    const r = await optimise(slow, fields(slowId, "webp-lossless"), 2500);
    expect(performance.now() - t).toBeLessThan(10_000);
    expect(r.ok ? "ok" : r.error.code).toBe("IMPORT_DEADLINE");
    expect(scopesLeft()).toBe("");
  }, 60_000);
  it("cancellation kills the running optimiser; a foreign attempt cannot cancel it; the next request works", async () => {
    const a = attempt();
    const running = runImport(iso, "optimise", a, "index.html", slow, undefined, fields(slowId, "webp-lossless"));
    await new Promise((r) => setTimeout(r, 2000));
    expect(cancelImport("foreign".padEnd(22, "x"))).toBe(false);
    expect(cancelImport(a)).toBe(true);
    const r = await running;
    expect(r.ok ? "ok" : r.error.code).toBe("IMPORT_CANCELLED");
    expect(scopesLeft()).toBe("");
    const again = await optimise(files, fields(rid, "png-lossless"));
    expect(again.ok && again.op === "optimise" && again.header.state).toBe("ready");
  }, 120_000);
  it("hostile optimise replies (stale, smuggled field, foreign resource, v1, digest lie, over-cap or non-image payload) never reach the browser", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "owimp1b-"));
    try {
      const hostile = path.join(dir, "hostile-child.mjs");
      copyFileSync(path.join(import.meta.dirname, "test-fixtures/hostile-child.mjs"), hostile);
      for (const mode of ["opt-stale", "opt-smuggle", "opt-foreign", "opt-v1", "opt-digest-lie", "opt-oversized", "opt-not-an-image"]) {
        const r = await runChild(iso, hostile, "optimise", attempt(), `${mode}.html`, files, { ...IMPORT_LIMITS_HOST, deadlineMs: 20_000 }, fields(rid, "png-lossless"));
        expect(r.ok ? `ok:${mode}` : r.error.code).toBe("IMPORT_FAILED");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(scopesLeft()).toBe("");
  }, 120_000);
  it("the launcher endpoint decodes optimise requests strictly (exact keys, closed values, canonical base64)", () => {
    const body = { attempt: "A".repeat(22), op: "optimise", source: "index.html", files: [{ path: "s.zip", dataBase64: "AAAA" }], resourceId: `res_${"a".repeat(64)}`, originalSha256: null, mode: "webp-lossless", maxSide: null, quality: null };
    expect(parseRunRequest(body)?.optimise).toEqual({ resourceId: body.resourceId, originalSha256: null, mode: "webp-lossless", maxSide: null, quality: null });
    for (const bad of [{ ...body, extra: 1 }, { ...body, mode: "png" }, { ...body, quality: 10 }, { ...body, source: null }, { ...body, resourceId: "res_1" }, { ...body, files: [{ path: "s.zip", dataBase64: "AA=A" }] }]) {
      expect(parseRunRequest(bad)).toBeNull();
    }
    const { resourceId: _r, ...convertish } = body;
    expect(parseRunRequest({ ...convertish, op: "convert" })).toBeNull(); // optimise fields on another op
  });
});
