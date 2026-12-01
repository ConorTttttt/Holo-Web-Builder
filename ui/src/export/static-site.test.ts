// @vitest-environment jsdom
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32 } from "../../../shared/zip.ts";
import { sample, sampleProjectData } from "../../tests/fixtures/archives/sample.ts";
import { sha256Hex } from "../portable/backup.ts";
import { validateProject, type ValidatedProject } from "../project/validate.ts";
import { STATIC_MANIFEST_PATH, STATIC_MAX_TOTAL_BYTES, generateStaticSite, previewDocument, serializeStaticManifest, type StaticImage } from "./static-site.ts";

const dec = new TextDecoder();
const EXPORT_FIX = path.resolve(import.meta.dirname, "../../tests/fixtures/exports");

async function sampleSite() {
  const s = await sample();
  const r = await generateStaticSite({ name: s.name, lang: "en", project: s.project, images: s.assets });
  if (!r.ok) throw new Error(r.issue);
  return r.site;
}

function dom(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("static website files", () => {
  it("has index.html, styles.css, the used images and the manifest, in path order", async () => {
    const site = await sampleSite();
    const paths = [...site.files.keys()];
    expect(paths).toEqual([...paths].sort());
    expect(paths).toContain("index.html");
    expect(paths).toContain("styles.css");
    expect(paths).toContain(STATIC_MANIFEST_PATH);
    expect(paths.filter((p) => p.startsWith("assets/"))).toHaveLength(2);
    expect(site.omittedPlaceholders).toBe(1);
    expect(site.imagesWithoutDescription).toBe(1);
  });

  it("is a real HTML document: doctype, lang, charset, viewport, title, local stylesheet", async () => {
    const site = await sampleSite();
    const html = dec.decode(site.files.get("index.html"));
    expect(html.startsWith("<!DOCTYPE html>\n")).toBe(true);
    const d = dom(html);
    expect(d.documentElement.lang).toBe("en");
    expect(d.querySelector("meta[charset]")?.getAttribute("charset")).toBe("utf-8");
    expect(d.querySelector('meta[name="viewport"]')?.getAttribute("content")).toBe("width=device-width, initial-scale=1");
    expect(d.title).toBe("Synthetic Bakery");
    expect([...d.querySelectorAll("link")].map((l) => [l.rel, l.getAttribute("href")])).toEqual([["stylesheet", "styles.css"]]);
    expect(d.querySelector("h1")?.textContent).toBe("Synthetic Bakery & Café");
    expect(d.querySelector("section#hero > p b")?.textContent).toBe("every");
    expect(d.querySelectorAll("section")).toHaveLength(2);
  });

  it("contains no scripts, handlers, frames, forms, editor markup or remote resources", async () => {
    const site = await sampleSite();
    const html = dec.decode(site.files.get("index.html"));
    const d = dom(html);
    expect(d.querySelectorAll("script, iframe, object, embed, form, base, svg, style, meta[http-equiv='refresh']")).toHaveLength(0);
    for (const el of d.querySelectorAll("*")) {
      for (const a of el.getAttributeNames()) {
        expect(a.startsWith("on"), `${el.tagName} ${a}`).toBe(false);
        expect(a.startsWith("data-"), `${el.tagName} ${a}`).toBe(false);
        expect(a).not.toBe("style");
        expect(a).not.toBe("contenteditable");
      }
    }
    expect(html).not.toMatch(/gjs|grapes|data-ow|contenteditable|draggable/i);
    // Images are local files only; links are navigation (never an automatic load).
    for (const img of d.querySelectorAll("img")) expect(img.getAttribute("src")).toMatch(/^assets\/[0-9a-f]{64}\.(png|jpg|webp|gif)$/);
    for (const a of d.querySelectorAll("a[href^='http']")) expect(a.getAttribute("rel")).toBe("noopener noreferrer");
    expect(d.querySelector('meta[name="referrer"]')?.getAttribute("content")).toBe("no-referrer");
  });

  it("references only files that exist, with relative paths, and in-page links resolve", async () => {
    const site = await sampleSite();
    const d = dom(dec.decode(site.files.get("index.html")));
    for (const img of d.querySelectorAll("img")) expect(site.files.has(img.getAttribute("src")!)).toBe(true);
    for (const a of d.querySelectorAll("a[href^='#']")) expect(d.getElementById(a.getAttribute("href")!.slice(1))).not.toBeNull();
    expect(d.querySelector('img[alt="A plain landscape test picture"]')).not.toBeNull();
    expect(d.querySelector('img[alt=""]')).not.toBeNull(); // empty description -> decorative, counted for the user
  });

  it("CSS contains only class and id selectors and no external references", async () => {
    const site = await sampleSite();
    const css = dec.decode(site.files.get("styles.css"));
    expect(css).not.toMatch(/url\s*\(|@import|expression|javascript|@font-face|https?:/i);
    const selectors = css.replace(/\/\*[^*]*\*\//g, "").match(/^[^{}@\n][^{}]*(?=\{)/gm) ?? [];
    for (const s of selectors.map((x) => x.trim())) expect(s).toMatch(/^(html, body|body|\.ow-[a-z]+|#[A-Za-z][A-Za-z0-9_-]*)$/);
    expect(css).toContain("@media (max-width: 640px)");
    expect(css).toContain("#hero-title { color: #0f5f63; font-size: 40px; }");
  });

  it("contains no private or machine data (hashes, keys, salts, ids, paths, times)", async () => {
    const site = await sampleSite();
    const all = [...site.files.entries()].filter(([p]) => !p.startsWith("assets/")).map(([, d]) => dec.decode(d)).join("\n");
    for (const bad of [/uhC[AEk]k/, /salt/i, /secret/i, /token/i, /site_?id/i, /op_?id/i, /\/home\//, /\/mnt\//, /\.dev\//, /\b20\d\d-\d\d-\d\d/, /openweb-project\/1/]) expect(all).not.toMatch(bad);
  });
});

describe("canonical manifest and determinism", () => {
  it("lists every file except itself, sorted, with sizes and SHA-256", async () => {
    const site = await sampleSite();
    const m = JSON.parse(dec.decode(site.manifestBytes)) as { format: string; formatVersion: number; generator: string; files: Array<{ path: string; bytes: number; sha256: string }> };
    expect(Object.keys(m)).toEqual(["format", "formatVersion", "generator", "files"]);
    expect(m.format).toBe("openweb-static-site");
    expect(m.files.map((f) => f.path)).toEqual([...site.files.keys()].filter((p) => p !== STATIC_MANIFEST_PATH));
    for (const f of m.files) {
      expect(Object.keys(f)).toEqual(["path", "bytes", "sha256"]);
      expect(f.bytes).toBe(site.files.get(f.path)!.length);
      expect(f.sha256).toBe(await sha256Hex(site.files.get(f.path)!));
    }
    expect(site.manifestDigest).toBe(await sha256Hex(site.manifestBytes));
    expect(dec.decode(site.manifestBytes)).not.toMatch(/\s/);
    // Serialisation does not depend on input order.
    expect(Buffer.from(serializeStaticManifest([...site.listed].reverse())).equals(Buffer.from(site.manifestBytes))).toBe(true);
  });

  it("repeated exports give identical files and digest", async () => {
    const a = await sampleSite();
    const b = await sampleSite();
    expect(a.manifestDigest).toBe(b.manifestDigest);
    for (const [p, d] of a.files) expect(Buffer.from(d).equals(Buffer.from(b.files.get(p)!)), p).toBe(true);
  });

  it("matches the committed fixture (stable across runs)", async () => {
    const site = await sampleSite();
    expect(site.manifestDigest).toBe(readFileSync(path.join(EXPORT_FIX, "synthetic-bakery.manifest-digest.txt"), "utf8").trim());
    const dir = path.join(EXPORT_FIX, "synthetic-bakery");
    const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(path.join(d, f)).isDirectory() ? walk(path.join(d, f)) : [path.relative(dir, path.join(d, f))]));
    expect(walk(dir).sort()).toEqual([...site.files.keys()]);
    for (const [p, d] of site.files) expect(Buffer.from(d).equals(readFileSync(path.join(dir, p))), p).toBe(true);
  });

  it("gives the same digest in a separate process with a different directory, locale, time zone and environment", async () => {
    const site = await sampleSite();
    const here = path.resolve(import.meta.dirname, "../..");
    const script = `
      const { sample } = await import(${JSON.stringify(path.join(here, "tests/fixtures/archives/sample.ts"))});
      const { generateStaticSite } = await import(${JSON.stringify(path.join(here, "src/export/static-site.ts"))});
      const s = await sample();
      const r = await generateStaticSite({ name: s.name, lang: "en", project: s.project, images: s.assets });
      process.stdout.write(r.ok ? r.site.manifestDigest : "FAIL");`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: tmpdir(), env: { PATH: process.env["PATH"] ?? "", TZ: "Pacific/Kiritimati", LANG: "tr_TR.UTF-8", LC_ALL: "tr_TR.UTF-8" }, encoding: "utf8" });
    expect(out).toBe(site.manifestDigest);
  });

  it("changes when the content changes", async () => {
    const s = await sample();
    const a = await generateStaticSite({ name: s.name, lang: "en", project: s.project, images: s.assets });
    const b = await generateStaticSite({ name: s.name + " 2", lang: "en", project: s.project, images: s.assets });
    expect(a.ok && b.ok && a.site.manifestDigest !== b.site.manifestDigest).toBe(true);
  });
});

describe("refusals (nothing is generated)", () => {
  it("unvalidated or malicious project data is refused even if it claims to be validated", async () => {
    const fixtures = path.resolve(import.meta.dirname, "../../tests/fixtures/projects/malicious");
    for (const f of readdirSync(fixtures).filter((x) => x !== "expected.json")) {
      const forged = { data: JSON.parse(readFileSync(path.join(fixtures, f), "utf8")) } as unknown as ValidatedProject;
      const r = await generateStaticSite({ name: "x", lang: "en", project: forged, images: [] });
      expect(r.ok ? "GENERATED" : r.issue, f).toBe("PROJECT_INVALID");
    }
  });
  it("missing or wrong image bytes", async () => {
    const s = await sample();
    const missing = await generateStaticSite({ name: s.name, lang: "en", project: s.project, images: s.assets.slice(0, 1) });
    expect(!missing.ok && missing.issue).toBe("IMAGE_MISSING");
    const swapped = await generateStaticSite({ name: s.name, lang: "en", project: s.project, images: [{ ...s.assets[0]!, data: s.assets[1]!.data }, s.assets[1]!] });
    expect(!swapped.ok && swapped.issue).toBe("IMAGE_INVALID");
  });
  it("invalid language tag or name", async () => {
    const s = await sample();
    expect(await generateStaticSite({ name: s.name, lang: 'en" onload="x', project: s.project, images: s.assets })).toEqual({ ok: false, issue: "LANG_INVALID" });
    expect(await generateStaticSite({ name: "", lang: "en", project: s.project, images: s.assets })).toEqual({ ok: false, issue: "NAME_INVALID" });
  });
  it("output over 5 MiB is refused cleanly (no image is shrunk or dropped)", async () => {
    const imgs: StaticImage[] = [];
    for (let i = 0; i < 6; i++) imgs.push({ sha256: "", mime: "image/png", data: noisePng(560, 560, i + 1) });
    for (const im of imgs) im.sha256 = await sha256Hex(im.data);
    const data = sampleProjectData(imgs[0]!.sha256, imgs[1]!.sha256);
    const wrapper = ((data["pages"] as Array<{ frames: Array<{ component: { components: unknown[] } }> }>)[0]!.frames[0]!.component);
    for (const im of imgs.slice(2)) wrapper.components.push({ type: "ow-image", attributes: { role: "img", "aria-label": "noise", "data-asset": im.sha256 } });
    const v = validateProject(data);
    if (!v.ok) throw new Error("invalid");
    expect(imgs.reduce((n, i) => n + i.data.length, 0)).toBeGreaterThan(STATIC_MAX_TOTAL_BYTES);
    expect(await generateStaticSite({ name: "Big", lang: "en", project: v.project, images: imgs })).toEqual({ ok: false, issue: "TOO_LARGE" });
  });
});

describe("preview document", () => {
  it("is the exported index.html with only the stylesheet and image references inlined", async () => {
    const site = await sampleSite();
    const preview = previewDocument(site);
    expect(preview).not.toContain('href="styles.css"');
    expect(preview).not.toMatch(/src="assets\//);
    // Reverse the two substitutions: the result is exactly the exported page.
    let back = preview.replace(`<style>\n${dec.decode(site.files.get("styles.css"))}</style>`, '<link rel="stylesheet" href="styles.css">');
    back = back.replace(/src="data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)"/g, (_, _m: string, b64: string) => {
      const bytes = Buffer.from(b64, "base64");
      const hit = [...site.files.entries()].find(([p, d]) => p.startsWith("assets/") && Buffer.from(d).equals(bytes));
      return `src="${hit![0]}"`;
    });
    expect(back).toBe(dec.decode(site.files.get("index.html")));
  });
});

/** A valid, incompressible RGB PNG (deterministic noise). */
function noisePng(w: number, h: number, seed: number): Uint8Array {
  let x = seed * 2654435761;
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let i = 0; i < raw.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    raw[i] = i % (w * 3 + 1) === 0 ? 0 : x & 0xff;
  }
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length);
    const v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    v.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const iv = new DataView(ihdr.buffer);
  iv.setUint32(0, w);
  iv.setUint32(4, h);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
