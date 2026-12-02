/**
 * Canvas / generated preview / static export geometry parity (IMP-0L renderer Option A).
 *
 *   node ui/tests/renderer-parity.mjs <private-output-dir> [private-manifest.json]
 *
 * Projects: the committed native project and editable backup (existing websites), synthetic
 * importer candidates (Field Notes and a box-model study) and, when a private manifest is given,
 * real importer candidates. Each is rendered at six identical internal viewport widths and three
 * device scale factors (100 %, 125 %, 200 %, the CSS-pixel effect of browser zoom at a fixed CSS
 * viewport), in the product editor canvas, the generated preview (sandboxed iframe) and the
 * static export. Every element with an id is compared by x and width. The "before" column
 * reproduces the pre-Option-A canvas by re-adding the old `border-box` reset. Exported bytes are
 * never modified. No external request is allowed. Results stay in the private output directory.
 */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { writeZip } from "../../shared/zip.ts";
import { inspectFiles } from "../src/importing/inspect.ts";
import { convertDocument } from "../src/importing/convert.ts";
import { readBackup } from "../src/portable/backup.ts";
import { validateProject } from "../src/project/validate.ts";
import { generateStaticSite, previewDocument } from "../src/export/static-site.ts";

const [outDir, manifestPath] = process.argv.slice(2);
if (!outDir) throw new Error("usage: renderer-parity.mjs <private-output-dir> [private-manifest.json]");
await mkdir(outDir, { recursive: true });
const root = import.meta.dirname;
const read = async (p) => new Uint8Array(await readFile(resolve(root, p)));
const WIDTHS = [320, 390, 768, 1024, 1440, 1920];
const SCALES = [1, 1.25, 2];
const HEIGHT = 820;
const TOLERANCE = 0.5;

// ---- projects ---------------------------------------------------------------------------
const projects = [];
{
  const v = validateProject(JSON.parse(new TextDecoder().decode(await read("fixtures/projects/valid-basic.json"))));
  assert(v.ok);
  projects.push({ id: "existing-valid-basic", kind: "existing", name: "Valid basic", project: v.project, assets: [] });
  const b = await readBackup(await read("fixtures/archives/valid/synthetic-bakery.openweb"));
  assert(b.ok);
  projects.push({ id: "existing-synthetic-bakery", kind: "existing", name: b.content.name, project: b.content.project, assets: b.content.assets });
}
const fromSource = async (id, kind, name, files, document) => {
  const c = convertDocument(await inspectFiles(files), document);
  assert(c.ok, `${id}: ${[...new Set(c.diagnostics.map((d) => d.code))].join(",")}`);
  projects.push({ id, kind, name, project: c.project, assets: c.assets });
};
const png = await read("fixtures/images/landscape.png");
await fromSource("synthetic-field-notes", "synthetic", "Field Notes", [{ path: "s.zip", bytes: writeZip([
  { path: "index.html", data: await read("fixtures/importing/site.html") }, { path: "styles/site.css", data: await read("fixtures/importing/site.css") }, { path: "media/local.png", data: png }]) }], "index.html");
await fromSource("synthetic-box-model", "synthetic", "Box Model Study", [{ path: "b.zip", bytes: writeZip([
  { path: "index.html", data: await read("fixtures/importing/responsive.html") }, { path: "responsive.css", data: await read("fixtures/importing/responsive.css") }, { path: "media/local.png", data: png }]) }], "index.html");
if (manifestPath) {
  const base = dirname(resolve(manifestPath));
  for (const [i, m] of JSON.parse(await readFile(manifestPath, "utf8")).entries()) {
    if (!m.archive) continue;
    const bytes = new Uint8Array(await readFile(resolve(base, m.archive)));
    await fromSource(`private-${i + 1}`, "real", m.name, [{ path: basename(m.archive), bytes }], m.document);
  }
}

// ---- browser --------------------------------------------------------------------------------
const chunks = await build({ configFile: false, logLevel: "error", publicDir: false,
  build: { write: false, minify: false, lib: { entry: resolve(root, "import-browser-entry.ts"), formats: ["es"], fileName: "editor" } } });
const editorJs = [chunks].flat().flatMap((o) => o.output).find((i) => i.type === "chunk")?.code;
assert(editorJs);
const editorCss = await readFile(resolve(root, "../../node_modules/grapesjs/dist/css/grapes.min.css"));
const origin = "http://127.0.0.1:39174";
const browser = await chromium.launch({ executablePath: process.env.OPENWEB_CHROMIUM || "/opt/google/chrome/chrome", chromiumSandbox: true });
const external = [];
let currentSite = null;

const metrics = (fromCanvas) => {
  const doc = fromCanvas ? window.proof.editor.Canvas.getDocument() : window.document;
  const win = doc.defaultView;
  const out = {};
  for (const el of doc.querySelectorAll("[id]")) {
    if (el.closest("head")) continue;
    const r = el.getBoundingClientRect();
    out[el.id] = { x: r.x, w: r.width, img: el.matches('img, [data-ow="image"]'), asset: el.matches("img") || el.hasAttribute("data-asset") };
  }
  const over = [...doc.querySelectorAll("[id]")].filter((e) => e.getBoundingClientRect().right > win.innerWidth + 1).map((e) => e.id);
  return { vw: win.innerWidth, ids: out, overflow: doc.documentElement.scrollWidth > win.innerWidth, overflowIds: over.slice(0, 12),
    placeholders: doc.querySelectorAll('[data-ow="image"]:not([data-asset])').length, boxSizing: win.getComputedStyle(doc.body).boxSizing };
};
/** Layout elements only (images are compared separately: the canvas draws them as blocks). */
function compare(a, b, images = false) {
  let dx = 0, dw = 0, worst = null, n = 0;
  for (const [id, r] of Object.entries(a.ids)) {
    const o = b.ids[id];
    if (!o) continue;
    if (images ? !(r.img && r.asset && o.asset) : r.img) continue; // placeholders are not exported
    n++;
    const ex = Math.abs(r.x - o.x), ew = Math.abs(r.w - o.w);
    if (Math.max(ex, ew) > Math.max(dx, dw)) worst = id;
    dx = Math.max(dx, ex);
    dw = Math.max(dw, ew);
  }
  return { compared: n, maxDx: +dx.toFixed(2), maxDw: +dw.toFixed(2), worst };
}

const results = [];
try {
  for (const scale of SCALES) {
    const context = await browser.newContext({ serviceWorkers: "block", deviceScaleFactor: scale });
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) { external.push(url.origin); return route.abort(); }
      const [kind, ...rest] = url.pathname.slice(1).split("/");
      const rel = rest.join("/");
      if (kind === "editor") {
        if (rel === "entry.js") return route.fulfill({ body: editorJs, contentType: "text/javascript" });
        if (rel === "grapes.css") return route.fulfill({ body: editorCss, contentType: "text/css" });
        return route.fulfill({ contentType: "text/html", body: '<!doctype html><style>html,body,#canvas{height:100%;margin:0}</style><link rel="stylesheet" href="grapes.css"><div id="canvas"></div><script type="module">window.proof=await import("./entry.js");</script>' });
      }
      if (kind === "export" && currentSite?.files.has(rel)) {
        const t = rel.endsWith(".html") ? "text/html" : rel.endsWith(".css") ? "text/css" : rel.endsWith(".png") ? "image/png" : rel.endsWith(".jpg") ? "image/jpeg" : rel.endsWith(".webp") ? "image/webp" : rel.endsWith(".gif") ? "image/gif" : "application/octet-stream";
        return route.fulfill({ body: Buffer.from(currentSite.files.get(rel)), contentType: t });
      }
      if (kind === "preview") return route.fulfill({ contentType: "text/html", body: "<!doctype html><style>body{margin:0}iframe{border:0;display:block;width:100vw;height:100vh}</style><iframe sandbox></iframe>" });
      return route.abort();
    });
    const canvasPage = await context.newPage();
    await canvasPage.goto(`${origin}/editor/`);
    await canvasPage.waitForFunction(() => Boolean(window.proof));
    const exported = await context.newPage();
    const preview = await context.newPage();
    for (const p of projects) {
      const site = await generateStaticSite({ name: p.name, lang: "en", project: p.project, images: p.assets });
      assert(site.ok, p.id);
      currentSite = site.site;
      const snap = await canvasPage.evaluate(async ({ data, assets }) => {
        window.proof.loadProject(data);
        await new Promise((r) => setTimeout(r, 60));
        window.proof.loadAssets(assets);
        return JSON.stringify(window.proof.snapshot().project.data);
      }, { data: p.project.data, assets: p.assets.map((a) => ({ ...a, data: Array.from(a.data) })) });
      // Importer candidates must be editor-canonical (byte-identical round trip). Hand-written
      // existing fixtures are normalised by the editor on first load, as they always were.
      if (p.kind !== "existing") assert.equal(snap, JSON.stringify(p.project.data), `${p.id}: editor round trip is not byte-identical`);
      for (const width of WIDTHS) {
        for (const pg of [exported, preview, canvasPage]) await pg.setViewportSize({ width, height: HEIGHT });
        await exported.goto(`${origin}/export/index.html`);
        await preview.goto(`${origin}/preview/`);
        await preview.locator("iframe").evaluate((f, html) => { f.srcdoc = html; }, previewDocument(site.site));
        await preview.frames()[1].waitForLoadState();
        await canvasPage.evaluate(({ width, height }) => {
          const c = window.proof.editor.Canvas;
          c.setZoom(100);
          const f = c.getFrameEl();
          f.style.setProperty("transition", "none", "important");
          f.style.setProperty("width", `${width}px`, "important");
          f.style.setProperty("height", `${height}px`, "important");
        }, { width, height: HEIGHT });
        await canvasPage.waitForFunction((w) => window.proof.editor.Canvas.getFrameEl().contentWindow.innerWidth === w, width, { timeout: 3000 });
        const ex = await exported.evaluate(metrics, false);
        const pv = await preview.frames()[1].evaluate(metrics, false);
        const cv = await canvasPage.evaluate(metrics, true);
        // Pre-Option-A canvas, reproduced for comparison only.
        await canvasPage.evaluate(() => {
          const d = window.proof.editor.Canvas.getDocument();
          const s = d.createElement("style");
          s.id = "pre-option-a";
          s.textContent = "* { box-sizing: border-box !important; }";
          d.body.append(s);
        });
        const before = await canvasPage.evaluate(metrics, true);
        await canvasPage.evaluate(() => window.proof.editor.Canvas.getDocument().getElementById("pre-option-a")?.remove());
        for (const v of [ex, pv, cv]) assert.equal(v.vw, width);
        results.push({
          project: p.id, kind: p.kind, scale, width,
          canvasBoxSizing: cv.boxSizing,
          canvasVsExport: compare(cv, ex), previewVsExport: compare(pv, ex), beforeOptionAVsExport: compare(before, ex),
          imagesCanvasVsExport: compare(cv, ex, true),
          overflow: { export: ex.overflow, canvas: cv.overflow, exportIds: ex.overflowIds, canvasIds: cv.overflowIds },
          placeholders: { canvas: cv.placeholders, export: 0, omittedFromExport: cv.placeholders },
        });
      }
    }
    await context.close();
  }
} finally {
  await browser.close();
}
assert.equal(external.length, 0, `external requests: ${external.join(", ")}`);
await writeFile(resolve(outDir, "renderer-parity.json"), JSON.stringify(results, null, 2));
const worst = (k) => Math.max(...results.map((r) => Math.max(r[k].maxDx, r[k].maxDw)));
const summary = {
  projects: projects.map((p) => `${p.id} (${p.kind})`), measurements: results.length, tolerancePx: TOLERANCE,
  worstCanvasVsExportPx: worst("canvasVsExport"), worstPreviewVsExportPx: worst("previewVsExport"), worstBeforeOptionAPx: worst("beforeOptionAVsExport"),
  overParity: results.filter((r) => Math.max(r.canvasVsExport.maxDx, r.canvasVsExport.maxDw) > TOLERANCE).map((r) => `${r.project}@${r.width}x${r.scale}:${r.canvasVsExport.worst}`).slice(0, 20),
  exportOverflow: [...new Set(results.filter((r) => r.overflow.export).map((r) => `${r.project}@${r.width}`))],
  canvasOverflow: [...new Set(results.filter((r) => r.overflow.canvas).map((r) => `${r.project}@${r.width}`))],
  placeholdersOmitted: Object.fromEntries(projects.map((p) => [p.id, results.find((r) => r.project === p.id)?.placeholders.omittedFromExport ?? 0])),
};
summary.worstImageCanvasVsExportPx = Math.max(...results.map((r) => Math.max(r.imagesCanvasVsExport.maxDx, r.imagesCanvasVsExport.maxDw)));
await writeFile(resolve(outDir, "renderer-parity-summary.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
// Gate: Option A must give layout parity everywhere, and the preview must equal the export.
assert(summary.worstCanvasVsExportPx <= TOLERANCE, `canvas/export layout differs by ${summary.worstCanvasVsExportPx} px: ${summary.overParity.join(", ")}`);
assert(summary.worstPreviewVsExportPx <= TOLERANCE, "generated preview differs from export");
