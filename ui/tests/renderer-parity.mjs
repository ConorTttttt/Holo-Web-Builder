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
 *
 * IMP-1B (renderer parity for stored pictures): the canvas now draws stored rasters as real
 * <img> elements through the PRODUCTION binding (import-browser-entry.ts → bindCanvasImages).
 * Pictures are measured only after they decoded, in both documents. Every comparable element is
 * compared by x, y, width AND height with tolerance 0 CSS px (unrounded); stored images also by
 * natural size, aspect ratio, object-fit/position and the painted (contain) rectangle. Elements
 * that the v1 export deliberately omits (unresolved placeholders) and the geometry they shift are
 * logged as structural differences, never compared loosely. A second phase measures the IMP-1B
 * matrix (13 scenarios × 6 widths × 3 device scales, each also at editor zoom 75/100/125 %) and
 * writes renderer-parity-imp1b.json. Device scale and editor zoom are NOT browser-chrome zoom.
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
import { buildBackup, sha256Hex } from "../src/portable/backup.ts";
import { replaceDetached } from "../src/importing/staged-replace.ts";
import { mapImageDiagnostics } from "../src/importing/image-diagnostics.ts";
import { encodePng, rgbaPattern } from "../../shared/imp1b-test-images.ts";

const [outDir, manifestPath] = process.argv.slice(2);
if (!outDir) throw new Error("usage: renderer-parity.mjs <private-output-dir> [private-manifest.json]");
await mkdir(outDir, { recursive: true });
const root = import.meta.dirname;
const read = async (p) => new Uint8Array(await readFile(resolve(root, p)));
const WIDTHS = [320, 390, 768, 1024, 1440, 1920];
const SCALES = [1, 1.25, 2];
const HEIGHT = 820;
/** IMP-1B: comparable geometry must be identical (0 CSS px, unrounded). */
const TOLERANCE = 0;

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


// ---- IMP-1B scenario projects (native v1 projects; synthetic pictures, generated here) ----------
const pic = async (w, h, o = {}) => {
  const data = new Uint8Array(encodePng(w, h, rgbaPattern(w, h, o), { level: 9 }));
  return { sha256: await sha256Hex(data), mime: "image/png", data, width: w, height: h };
};
const P = {
  natural: await pic(640, 400), wide: await pic(1600, 500, { seed: 3 }), tall: await pic(500, 1100, { seed: 5 }),
  alpha: await pic(300, 300, { alpha: true, seed: 9 }), icon: await pic(24, 24, { seed: 11 }), cols: await pic(800, 600, { seed: 13 }), repl: await pic(720, 480, { seed: 17 }),
};
const comp = (type, id, extra = {}, components) => ({ type, attributes: { "data-ow": type.slice(3), ...extra, id }, ...(components ? { components } : {}) });
const text = (type, id, t) => ({ ...comp(type, id), components: [{ type: "textnode", content: t }] });
const image = (id, a, label = "Picture") => comp("ow-image", id, { role: "img", "aria-label": label, ...(a ? { "data-asset": a.sha256 } : {}) });
const nativeProject = (components, styles = []) => {
  const v = validateProject({ assets: [], styles, pages: [{ type: "main", id: "p", frames: [{ id: "f", component: { type: "wrapper", components, head: { type: "head" }, docEl: { tagName: "html" },
    stylable: ["background", "background-color", "background-image", "background-repeat", "background-attachment", "background-position", "background-size"] } }] }], symbols: [], dataSources: [] });
  assert(v.ok, JSON.stringify(v.ok ? null : v.issues));
  return v.project;
};
const around = (inner, n = "") => [text("ow-heading", `h${n}`, "Above the picture"), ...inner, text("ow-paragraph", `p${n}`, "Below the picture, with enough words to wrap on narrow screens.")];
const section = (inner, styles = []) => nativeProject([comp("ow-section", "s1", {}, around(inner))], styles);
const scenarios = [];
const scenario = (id, project, assets, provenance = "synthetic native project") => scenarios.push({ id, project, assets, provenance });
scenario("natural", section([image("img1", P.natural)]), [P.natural]);
scenario("authored-width", section([image("img1", P.natural)], [{ selectors: ["#img1"], style: { width: "50%" } }]), [P.natural]);
scenario("authored-height", section([image("img1", P.natural)], [{ selectors: ["#img1"], style: { height: "240px" } }]), [P.natural]);
scenario("landscape", section([image("img1", P.wide)]), [P.wide]);
scenario("portrait", section([image("img1", P.tall)]), [P.tall]);
scenario("transparent", section([image("img1", P.alpha)], [{ selectors: ["#s1"], style: { "background-color": "#203040" } }]), [P.alpha]);
scenario("small-icon", section([image("img1", P.icon)]), [P.icon]);
scenario("container", nativeProject([comp("ow-container", "c1", {}, around([image("img1", P.wide)]))]), [P.wide]);
scenario("columns", nativeProject([comp("ow-section", "s1", {}, [comp("ow-columns", "cols", {}, [
  comp("ow-column", "col1", {}, [image("img1", P.cols), text("ow-paragraph", "t1", "First column text.")]),
  comp("ow-column", "col2", {}, [text("ow-heading", "t2", "Second"), image("img2", P.natural)])])])]), [P.cols, P.natural]);
// The placeholder is the LAST top-level sibling, so everything before it is compared strictly.
scenario("missing-placeholder", nativeProject([comp("ow-section", "s1", {}, around([image("img1", P.natural)])), image("ph1", null, "Missing picture")]), [P.natural]);
// replacement / reopened / restored: the PRODUCTION import path. A synthetic site with a remote
// picture is converted by the real importer; the placeholder is filled with replaceDetached (the
// staged controller's commit), then the native backup is written and strictly re-read (reopen),
// and the earlier revision's backup bytes are re-read again (restore of a saved revision).
{
  const enc = new TextEncoder();
  const zip = writeZip([{ path: "index.html", data: enc.encode('<!doctype html><html lang="en"><body><section><h2>Studio</h2><img src="https://example.org/a.png" alt="Studio photo"><p>Caption text under the photo.</p></section></body></html>') }]);
  const ins = await inspectFiles([{ path: "r.zip", bytes: zip }]);
  const c = convertDocument(ins, "index.html");
  assert(c.ok);
  const records = await mapImageDiagnostics(c.imageEvidence, c.project.data, 1, sha256Hex);
  const target = records[0].componentRefs[0];
  const candidate = { revision: 0, content: { name: "r", project: c.project, assets: [] }, unresolved: records };
  const replaced = replaceDetached(candidate, { revision: 0, resourceId: records[0].resourceId, componentId: target.componentId }, P.repl);
  scenario("replacement", replaced.project, replaced.assets, "real importer + staged replaceDetached");
  const saved = await buildBackup({ name: "r", project: replaced.project, assets: replaced.assets });
  assert(saved.ok);
  const reopened = await readBackup(saved.backup.bytes);
  assert(reopened.ok);
  scenario("reopened", reopened.content.project, reopened.content.assets, "native backup written and strictly re-read (byte round trip)");
  const restored = await readBackup(new Uint8Array(saved.backup.bytes));
  assert(restored.ok);
  scenario("restored", restored.content.project, restored.content.assets, "earlier revision's saved bytes re-read (harness); live restore is in import-imp1b.spec.ts");
}
const EDITOR_ZOOMS = [75, 100, 125];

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
  let order = 0;
  for (const el of doc.querySelectorAll("[id]")) {
    if (el.closest("head")) continue;
    const r = el.getBoundingClientRect();
    const isImg = el.tagName === "IMG";
    const cs = win.getComputedStyle(el);
    out[el.id] = { x: r.x + win.scrollX, y: r.y + win.scrollY, w: r.width, h: r.height, order: order++,
      img: el.matches('img, [data-ow="image"]'), asset: isImg || el.hasAttribute("data-asset"), placeholder: !isImg && el.matches('[data-ow="image"]'),
      natural: isImg ? [el.naturalWidth, el.naturalHeight] : null, complete: isImg ? el.complete && el.naturalWidth > 0 : null,
      fit: isImg ? cs.objectFit : null, pos: isImg ? cs.objectPosition : null };
  }
  const parents = {};
  for (const el of doc.querySelectorAll("[id]")) {
    const chain = [];
    for (let p = el.parentElement; p; p = p.parentElement) if (p.id) chain.push(p.id);
    parents[el.id] = chain;
  }
  const over = [...doc.querySelectorAll("[id]")].filter((e) => e.getBoundingClientRect().right > win.innerWidth + 1).map((e) => e.id);
  return { vw: win.innerWidth, ids: out, parents, overflow: doc.documentElement.scrollWidth > win.innerWidth, overflowIds: over.slice(0, 12),
    placeholders: doc.querySelectorAll('[data-ow="image"]:not([data-asset])').length, boxSizing: win.getComputedStyle(doc.body).boxSizing };
};
/** Layout elements only, x and width (the historical IMP-0L/IMP-1A comparison, kept as is). */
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
  return { compared: n, maxDx: dx, maxDw: dw, worst };
}

/** The painted rectangle of an <img> for its object-fit (only the values v1 can produce). */
function painted(r) {
  if (!r.natural || r.fit !== "contain" || r.pos !== "50% 50%") return null;
  const [nw, nh] = r.natural;
  const s = Math.min(r.w / nw, r.h / nh);
  const pw = nw * s, ph = nh * s;
  return [r.x + (r.w - pw) / 2, r.y + (r.h - ph) / 2, pw, ph];
}
/**
 * IMP-1B strict comparison (canvas vs export): x, y, w, h of every element present in both, plus
 * image facts. Placeholders are absent from the export by design; an element after a placeholder
 * in document order may be shifted vertically, an element containing one may change height: those
 * comparisons are recorded as structural differences (with the reason), not compared loosely.
 */
/** Ids carried by the project data: the only elements with a stable identity in both documents. */
function projectIds(project) {
  const ids = new Set();
  const walk = (n) => {
    if (typeof n?.attributes?.id === "string") ids.add(n.attributes.id);
    for (const c of n?.components ?? []) walk(c);
  };
  for (const pg of project.data.pages) for (const f of pg.frames) walk(f.component);
  return ids;
}
function compareStrict(cvAll, exAll, ids) {
  const only = (m) => ({ ...m, ids: Object.fromEntries(Object.entries(m.ids).filter(([id]) => ids.has(id))) });
  const cv = only(cvAll), ex = only(exAll);
  // Placeholders are found among ALL canvas elements (a hand-written project's placeholder may
  // carry only an editor-generated id); comparisons use project ids only.
  const placeholders = Object.entries(cvAll.ids).filter(([, r]) => r.placeholder).map(([id, r]) => ({ id, order: r.order }));
  const firstPlaceholder = Math.min(Infinity, ...placeholders.map((p) => p.order));
  const structural = [];
  let maxDx = 0, maxDy = 0, maxDw = 0, maxDh = 0, assertions = 0, worst = null, worstD = 0;
  let aspect = true, crop = true, surrounding = true, natural = true, decoded = true, images = 0;
  for (const [id, r] of Object.entries(cv.ids)) {
    const o = ex.ids[id];
    if (r.placeholder) {
      if (o) structural.push({ id, kind: "placeholder-exported", explained: false });
      else structural.push({ id, kind: "placeholder-omitted-from-export", explained: true });
      continue;
    }
    if (!o) { structural.push({ id, kind: "missing-in-export", explained: false }); continue; }
    const afterPlaceholder = r.order > firstPlaceholder;
    const containsPlaceholder = placeholders.some((p) => p.order > r.order && isInside(cvAll, p.id, id));
    const dx = Math.abs(r.x - o.x), dw = Math.abs(r.w - o.w);
    const dy = Math.abs(r.y - o.y), dh = Math.abs(r.h - o.h);
    maxDx = Math.max(maxDx, dx); maxDw = Math.max(maxDw, dw); assertions += 2;
    if (afterPlaceholder) structural.push({ id, kind: "y-after-omitted-placeholder", dy, explained: true });
    else { maxDy = Math.max(maxDy, dy); assertions++; }
    if (containsPlaceholder) structural.push({ id, kind: "height-contains-omitted-placeholder", dh, explained: true });
    else { maxDh = Math.max(maxDh, dh); assertions++; }
    const d = Math.max(dx, dw, afterPlaceholder ? 0 : dy, containsPlaceholder ? 0 : dh);
    if (d > worstD) { worstD = d; worst = id; }
    if (!r.img && d > 0) surrounding = false;
    if (r.asset && r.natural) {
      images++;
      if (!o.natural || r.natural[0] !== o.natural[0] || r.natural[1] !== o.natural[1]) natural = false;
      if (!r.complete || !o.complete) decoded = false;
      if (r.w * o.h !== o.w * r.h) aspect = false;
      const pa = painted(r), pb = painted(o);
      if (!pa || !pb || r.fit !== o.fit || r.pos !== o.pos || (afterPlaceholder ? [0, 2, 3] : [0, 1, 2, 3]).some((k) => pa[k] !== pb[k])) crop = false;
      assertions += 4;
    }
  }
  for (const id of Object.keys(ex.ids)) if (!cv.ids[id]) structural.push({ id, kind: "missing-in-canvas", explained: false });
  return { maxDx, maxDy, maxDw, maxDh, assertions, worst, images, aspectRatioMatches: aspect, cropMatches: crop, naturalSizeMatches: natural, imagesDecoded: decoded,
    surroundingLayoutMatches: surrounding, overflowMatches: cv.overflow === ex.overflow, structural };
}
function isInside(m, inner, outer) {
  return m.parents?.[inner]?.includes(outer) ?? false;
}

const results = [];
const imp1b = [];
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
        await window.proof.imagesDecoded();
        return JSON.stringify(window.proof.snapshot().project.data);
      }, { data: p.project.data, assets: p.assets.map((a) => ({ ...a, data: Array.from(a.data) })) });
      // Importer candidates must be editor-canonical (byte-identical round trip). Hand-written
      // existing fixtures are normalised by the editor on first load, as they always were.
      if (p.kind !== "existing" && snap !== JSON.stringify(p.project.data)) {
        // Private evidence for diagnosis (stays in the private output directory).
        await writeFile(resolve(outDir, `${p.id}-roundtrip-editor.json`), snap);
        await writeFile(resolve(outDir, `${p.id}-roundtrip-import.json`), JSON.stringify(p.project.data));
      }
      if (p.kind !== "existing") assert.equal(snap, JSON.stringify(p.project.data), `${p.id}: editor round trip is not byte-identical`);
      for (const width of WIDTHS) {
        for (const pg of [exported, preview, canvasPage]) await pg.setViewportSize({ width, height: HEIGHT });
        await exported.goto(`${origin}/export/index.html`);
        await exported.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => undefined))));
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
        await canvasPage.evaluate(() => window.proof.imagesDecoded());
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
        // IMP-1B: the same canvas with unresolved placeholders taken out of layout (display:none),
        // i.e. exactly what the v1 export does by omitting them. Then NOTHING is exempted: every
        // comparable element is compared by x, y, w and h.
        await canvasPage.evaluate(() => {
          const d = window.proof.editor.Canvas.getDocument();
          const s = d.createElement("style");
          s.id = "parity-no-placeholders";
          s.textContent = 'div[data-ow="image"] { display: none !important; }';
          d.body.append(s);
        });
        const cvHidden = await canvasPage.evaluate(metrics, true);
        await canvasPage.evaluate(() => window.proof.editor.Canvas.getDocument().getElementById("parity-no-placeholders")?.remove());
        for (const v of [ex, pv, cv]) assert.equal(v.vw, width);
        results.push({
          project: p.id, kind: p.kind, scale, width,
          canvasBoxSizing: cv.boxSizing,
          canvasVsExport: compare(cv, ex), previewVsExport: compare(pv, ex), beforeOptionAVsExport: compare(before, ex),
          imagesCanvasVsExport: compare(cv, ex, true),
          strict: (({ structural, ...rest }) => ({ ...rest, structuralDifferences: structural.length, unexplained: structural.filter((d) => !d.explained) }))(compareStrict(cv, ex, projectIds(p.project))),
          strictWithoutPlaceholders: (({ structural, ...rest }) => ({ ...rest, structuralDifferences: structural.length, kinds: [...new Set(structural.map((d) => d.kind))] }))(compareStrict({ ...cvHidden, ids: Object.fromEntries(Object.entries(cvHidden.ids).filter(([, r]) => !r.placeholder)) }, ex, projectIds(p.project))),
          overflow: { export: ex.overflow, canvas: cv.overflow, exportIds: ex.overflowIds, canvasIds: cv.overflowIds },
          placeholders: { canvas: cv.placeholders, export: 0, omittedFromExport: cv.placeholders },
        });
      }
    }
    await context.close();
  }

  // ---- IMP-1B matrix --------------------------------------------------------------------------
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
        const t = rel.endsWith(".html") ? "text/html" : rel.endsWith(".css") ? "text/css" : rel.endsWith(".png") ? "image/png" : "application/octet-stream";
        return route.fulfill({ body: Buffer.from(currentSite.files.get(rel)), contentType: t });
      }
      return route.abort();
    });
    const canvasPage = await context.newPage();
    await canvasPage.goto(`${origin}/editor/`);
    await canvasPage.waitForFunction(() => Boolean(window.proof));
    const exported = await context.newPage();
    for (const sc of scenarios) {
      const site = await generateStaticSite({ name: sc.id, lang: "en", project: sc.project, images: sc.assets });
      assert(site.ok, sc.id);
      currentSite = site.site;
      const manifestBefore = site.site.manifestDigest;
      await canvasPage.evaluate(async ({ data, assets }) => {
        window.proof.loadProject(data);
        await new Promise((r) => setTimeout(r, 60));
        window.proof.loadAssets(assets);
        await window.proof.imagesDecoded();
      }, { data: sc.project.data, assets: sc.assets.map((a) => ({ ...a, data: Array.from(a.data) })) });
      for (const width of WIDTHS) {
        await exported.setViewportSize({ width, height: HEIGHT });
        await canvasPage.setViewportSize({ width: Math.max(width + 80, 400), height: HEIGHT + 80 });
        await exported.goto(`${origin}/export/index.html`);
        await exported.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => undefined))));
        const ex = await exported.evaluate(metrics, false);
        for (const zoom of EDITOR_ZOOMS) {
          await canvasPage.evaluate(({ width, height, zoom }) => {
            const c = window.proof.editor.Canvas;
            c.setZoom(zoom);
            const f = c.getFrameEl();
            f.style.setProperty("transition", "none", "important");
            f.style.setProperty("width", `${width}px`, "important");
            f.style.setProperty("height", `${height}px`, "important");
          }, { width, height: HEIGHT, zoom });
          await canvasPage.waitForFunction((w) => window.proof.editor.Canvas.getFrameEl().contentWindow.innerWidth === w, width, { timeout: 3000 });
          const decodedCount = await canvasPage.evaluate(() => window.proof.imagesDecoded());
          const cv = await canvasPage.evaluate(metrics, true);
          assert.equal(cv.vw, width);
          assert.equal(ex.vw, width);
          const r = compareStrict(cv, ex, projectIds(sc.project));
          const placeholdersCanvas = Object.entries(cv.ids).filter(([id, x]) => x.placeholder && projectIds(sc.project).has(id)).length;
          imp1b.push({
            case: sc.id, provenance: sc.provenance, width, scale, editorZoom: zoom, assertions: r.assertions, images: r.images, imagesDecodedInCanvas: decodedCount,
            maxDx: r.maxDx, maxDy: r.maxDy, maxDw: r.maxDw, maxDh: r.maxDh, worst: r.worst,
            cropMatches: r.cropMatches, aspectRatioMatches: r.aspectRatioMatches && r.naturalSizeMatches && r.imagesDecoded, surroundingLayoutMatches: r.surroundingLayoutMatches,
            overflow: { canvas: cv.overflow, export: ex.overflow, matches: r.overflowMatches },
            placeholderContractMatches: placeholdersCanvas === site.site.omittedPlaceholders && r.structural.every((d) => d.explained),
            structuralDifferences: r.structural,
          });
        }
      }
      // Rendering the canvas never changes the export bytes.
      const again = await generateStaticSite({ name: sc.id, lang: "en", project: sc.project, images: sc.assets });
      assert(again.ok && again.site.manifestDigest === manifestBefore, `${sc.id}: export changed during canvas rendering`);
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
summary.strict = {
  worstDx: Math.max(...results.map((r) => r.strict.maxDx)), worstDy: Math.max(...results.map((r) => r.strict.maxDy)),
  worstDw: Math.max(...results.map((r) => r.strict.maxDw)), worstDh: Math.max(...results.map((r) => r.strict.maxDh)),
  imagesCompared: results.reduce((n, r) => n + r.strict.images, 0), cropMatches: results.every((r) => r.strict.cropMatches),
  aspectMatches: results.every((r) => r.strict.aspectRatioMatches && r.strict.naturalSizeMatches && r.strict.imagesDecoded),
  structuralDifferences: results.reduce((n, r) => n + r.strict.structuralDifferences, 0), unexplained: results.flatMap((r) => r.strict.unexplained.map((d) => `${r.project}@${r.width}x${r.scale}:${d.kind}:${d.id}`)).slice(0, 20),
};
summary.strictWithoutPlaceholders = {
  worst: Math.max(...results.flatMap((r) => [r.strictWithoutPlaceholders.maxDx, r.strictWithoutPlaceholders.maxDy, r.strictWithoutPlaceholders.maxDw, r.strictWithoutPlaceholders.maxDh])),
  comparisons: results.reduce((n, r) => n + r.strictWithoutPlaceholders.assertions, 0),
  exempted: results.reduce((n, r) => n + r.strictWithoutPlaceholders.structuralDifferences, 0),
  cropMatches: results.every((r) => r.strictWithoutPlaceholders.cropMatches),
};
const imp1bOut = {
  schema: "openweb-renderer-parity-imp1b/1", tolerancePx: 0, widths: WIDTHS, scales: SCALES, editorZooms: EDITOR_ZOOMS,
  cases: scenarios.map((s) => ({ id: s.id, provenance: s.provenance })),
  browserChromeZoom: { status: "BLOCKED", reason: "Headless Chromium driven by Playwright exposes no browser-chrome (Ctrl +/-) zoom; device scale factor and editor zoom are measured instead and are not equivalent." },
  externalRequests: external.length,
  measurements: imp1b,
  structuralDifferences: imp1b.flatMap((m) => m.structuralDifferences.map((d) => ({ case: m.case, width: m.width, scale: m.scale, editorZoom: m.editorZoom, ...d }))).filter((d, i, a) => a.findIndex((x) => x.case === d.case && x.id === d.id && x.kind === d.kind) === i),
  unexplainedStructuralDifferences: imp1b.reduce((n, m) => n + m.structuralDifferences.filter((d) => !d.explained).length, 0),
  max: { dx: Math.max(...imp1b.map((m) => m.maxDx)), dy: Math.max(...imp1b.map((m) => m.maxDy)), dw: Math.max(...imp1b.map((m) => m.maxDw)), dh: Math.max(...imp1b.map((m) => m.maxDh)) },
  combinations: { scenarioWidthScale: new Set(imp1b.map((m) => `${m.case}/${m.width}/${m.scale}`)).size, withEditorZoom: imp1b.length },
};
summary.imp1b = { combinations: imp1bOut.combinations, max: imp1bOut.max, unexplained: imp1bOut.unexplainedStructuralDifferences, browserChromeZoom: imp1bOut.browserChromeZoom.status };
await writeFile(resolve(outDir, "renderer-parity-imp1b.json"), JSON.stringify(imp1bOut, null, 2));
await writeFile(resolve(outDir, "renderer-parity-summary.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
// Gate: Option A must give layout parity everywhere, and the preview must equal the export.
assert(summary.worstCanvasVsExportPx <= TOLERANCE, `canvas/export layout differs by ${summary.worstCanvasVsExportPx} px: ${summary.overParity.join(", ")}`);
assert(summary.worstPreviewVsExportPx <= TOLERANCE, "generated preview differs from export");
// IMP-1B gates: stored pictures and strict x/y/w/h at 0 px, no unexplained structural difference.
assert.equal(summary.worstImageCanvasVsExportPx, 0, "stored images differ between canvas and export");
for (const k of ["worstDx", "worstDy", "worstDw", "worstDh"]) assert.equal(summary.strict[k], 0, `strict ${k}`);
assert(summary.strict.cropMatches && summary.strict.aspectMatches, "image crop/aspect/natural size differs");
assert.equal(summary.strict.unexplained.length, 0, `unexplained structural differences: ${summary.strict.unexplained.join(", ")}`);
assert.equal(summary.strictWithoutPlaceholders.worst, 0, "geometry differs once placeholders are taken out of the canvas layout");
assert.equal(summary.strictWithoutPlaceholders.exempted, 0, "a comparison was exempted although placeholders were taken out");
assert(summary.strictWithoutPlaceholders.cropMatches);
assert.equal(imp1bOut.externalRequests, 0);
assert.equal(imp1bOut.combinations.scenarioWidthScale, 13 * WIDTHS.length * SCALES.length);
for (const m of imp1b) {
  for (const k of ["maxDx", "maxDy", "maxDw", "maxDh"]) assert.equal(m[k], 0, `${m.case}@${m.width}x${m.scale}z${m.editorZoom}: ${k}=${m[k]} (${m.worst})`);
  for (const k of ["cropMatches", "aspectRatioMatches", "surroundingLayoutMatches", "placeholderContractMatches"]) assert.equal(m[k], true, `${m.case}@${m.width}x${m.scale}z${m.editorZoom}: ${k}`);
  assert(m.overflow.matches, `${m.case}@${m.width}: overflow differs`);
  assert(m.assertions > 0);
}
assert.equal(imp1bOut.unexplainedStructuralDifferences, 0);
