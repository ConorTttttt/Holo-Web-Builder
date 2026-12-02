/** Detached browser proof using synthetic or explicitly selected local input, the product factory and generated outputs. */
import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { writeZip } from "../../shared/zip.ts";
import { checkInputSizes } from "../src/importing/isolated.ts";
import { inspectFiles } from "../src/importing/inspect.ts";
import { convertDocument } from "../src/importing/convert.ts";
import { buildBackup, readBackup } from "../src/portable/backup.ts";
import { generateStaticSite, previewDocument } from "../src/export/static-site.ts";

const [artifacts, archivePath, selected, providedName] = process.argv.slice(2);
if (!artifacts) throw new Error("Provide an output directory for the local evidence.");
await mkdir(artifacts, { recursive: true });
const root = import.meta.dirname;
const read = async (path) => new Uint8Array(await readFile(resolve(root, path)));
const fixture = {
  "index.html": await read("fixtures/importing/site.html"),
  "styles/site.css": await read("fixtures/importing/site.css"),
  "media/local.png": await read("fixtures/images/landscape.png"),
};
if (archivePath) assert(selected && checkInputSizes([{ path: basename(archivePath), size: (await stat(archivePath)).size }]));
const inspectedSource = archivePath ? { path: basename(archivePath), bytes: new Uint8Array(await readFile(archivePath)) } :
  { path: "synthetic.zip", bytes: writeZip(Object.entries(fixture).map(([path, data]) => ({ path, data }))) };
const inspection = await inspectFiles([inspectedSource]);
const candidate = convertDocument(inspection, selected ?? "index.html");
assert(candidate.ok, JSON.stringify(candidate.diagnostics));
const name = providedName ?? "Field Notes";
const buildStatic = async (project, images = candidate.assets) => {
  const result = await generateStaticSite({ name, lang: candidate.language || "en", project, images });
  assert(result.ok);
  return result.site;
};
const backup = await buildBackup({ name, project: candidate.project, assets: candidate.assets });
assert(backup.ok);
const reopened = await readBackup(backup.backup.bytes);
assert(reopened.ok);
assert.deepEqual(reopened.content.project.data, candidate.project.data);
await writeFile(resolve(artifacts, archivePath ? "candidate.openweb" : "synthetic.openweb"), backup.backup.bytes);
const site = await buildStatic(reopened.content.project);
assert.deepEqual(site, await buildStatic(reopened.content.project));
if (archivePath) {
  await writeFile(resolve(artifacts, "website.zip"), writeZip([...site.files].map(([path, data]) => ({ path, data }))));
  await writeFile(resolve(artifacts, "project.json"), JSON.stringify(reopened.content.project.data));
  await writeFile(resolve(artifacts, "review.json"), JSON.stringify({
    source: candidate.sourceDocument, stats: candidate.stats, assets: candidate.assets.length,
    backupBytes: backup.backup.bytes.length, staticBytes: site.totalBytes, manifestDigest: site.manifestDigest,
    diagnostics: [...inspection.diagnostics.filter((item) => item.document === selected), ...candidate.diagnostics],
  }, null, 2));
}
const chunks = await build({
  configFile: false, logLevel: "error", publicDir: false,
  build: { write: false, minify: false, lib: {
    entry: resolve(root, "import-browser-entry.ts"), formats: ["es"], fileName: "editor",
  } },
});
const editorJs = [chunks].flat().flatMap((output) => output.output).find((item) => item.type === "chunk")?.code;
assert(editorJs);
const editorCss = await readFile(resolve(root, "../../node_modules/grapesjs/dist/css/grapes.min.css"));
const origin = "http://127.0.0.1:39173";
const browser = await chromium.launch({ executablePath: process.env.OPENWEB_CHROMIUM || "/usr/bin/chromium", chromiumSandbox: true });
const traffic = [];
const unexpected = [];
const measures = [];
try {
  const context = await browser.newContext({ serviceWorkers: "block" });
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    traffic.push(url.origin);
    if (url.origin !== origin) {
      unexpected.push("external");
      await route.abort();
      return;
    }
    const [kind, ...path] = url.pathname.slice(1).split("/");
    const relative = path.join("/");
    if (kind === "editor") {
      if (relative === "entry.js") await route.fulfill({ body: editorJs, contentType: "text/javascript" });
      else if (relative === "grapes.css") await route.fulfill({ body: editorCss, contentType: "text/css" });
      else await route.fulfill({ contentType: "text/html", body: '<!doctype html><style>html,body,#canvas{height:100%;margin:0}</style><link rel="stylesheet" href="grapes.css"><div id="canvas"></div><script type="module">window.proof=await import("./entry.js");</script>' });
      return;
    }
    if (!archivePath && kind === "reference" && Object.hasOwn(fixture, relative)) {
      await route.fulfill({ body: Buffer.from(fixture[relative]), contentType: relative.endsWith(".css") ? "text/css" : relative.endsWith(".png") ? "image/png" : "text/html" });
      return;
    }
    if (kind === "export") {
      const file = site.files.get(relative);
      const media = relative.endsWith(".html") ? "text/html" : relative.endsWith(".css") ? "text/css" :
        relative.endsWith(".png") ? "image/png" : "application/octet-stream";
      if (file && media) {
        await route.fulfill({ body: Buffer.from(file), contentType: media });
        return;
      }
    }
    if (kind === "preview") {
      await route.fulfill({ body: "<!doctype html><style>body{margin:0}iframe{border:0;display:block;width:100vw;height:100vh}</style><iframe sandbox></iframe>", contentType: "text/html" });
      return;
    }
    if (url.pathname !== "/favicon.ico") unexpected.push(url.pathname);
    await route.abort();
  });
  const canvasPage = await context.newPage();
  await canvasPage.goto(origin + "/editor/");
  await canvasPage.waitForFunction(() => Boolean(window.proof));
  const load = async (data) => {
    const snapshot = await canvasPage.evaluate(async ({ data, assets }) => {
      const proof = window.proof;
      proof.loadProject(data);
      await new Promise((done) => setTimeout(done, 40));
      proof.loadAssets(assets);
      return proof.snapshot();
    }, { data, assets: candidate.assets.map((asset) => ({ ...asset, data: Array.from(asset.data) })) });
    assert(snapshot.ok);
    return snapshot.project.data;
  };
  assert.deepEqual(await load(reopened.content.project.data), reopened.content.project.data);
  const reference = archivePath ? null : await context.newPage();
  const exported = await context.newPage();
  const preview = await context.newPage();
  const metrics = (fromCanvas) => {
    const canvas = fromCanvas ? window.proof.editor.Canvas : null;
    const document = canvas ? canvas.getDocument() : window.document;
    const win = document.defaultView;
    const measure = (element) => {
      const style = win.getComputedStyle(element);
      const bounds = element.getBoundingClientRect();
      return {
        x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height,
        color: style.color, display: style.display, font: style.fontFamily, fontSize: style.fontSize, lineHeight: style.lineHeight,
        padding: style.padding, margin: style.margin, boxSizing: style.boxSizing, background: style.backgroundColor, objectFit: style.objectFit,
        backgroundSize: style.backgroundSize, aspectRatio: style.aspectRatio,
        ...(element instanceof win.HTMLImageElement ? { naturalWidth: element.naturalWidth, naturalHeight: element.naturalHeight } : {}),
      };
    };
    const heading = document.querySelector("h1");
    const ancestors = [];
    for (let element = heading; element; element = element.parentElement) {
      ancestors.push({ tag: element.tagName.toLowerCase(), id: element.id, ...measure(element) });
    }
    const overflowTargets = [...document.querySelectorAll("[id]")].filter((element) =>
      element.getBoundingClientRect().right > win.innerWidth + 1).slice(0, 8).map((element) => element.id);
    const frame = canvas?.getFrameEl();
    const frameRect = frame?.getBoundingClientRect();
    return {
      viewport: { width: win.innerWidth, height: win.innerHeight }, pixelRatio: win.devicePixelRatio,
      visualScale: win.visualViewport.scale, canvasZoom: canvas?.getZoom(),
      frame: frame && { width: frame.clientWidth, height: frame.clientHeight, renderedWidth: frameRect.width, renderedHeight: frameRect.height },
      fonts: [...document.fonts].map((font) => ({ family: font.family, status: font.status })),
      title: heading?.textContent, heading: heading && measure(heading),
      link: document.querySelector("a[href]") ? measure(document.querySelector("a[href]")) : null,
      sections: [...document.querySelectorAll("section")].map(measure),
      images: [...document.querySelectorAll("img, [data-ow=image]")].map(measure),
      placeholders: document.querySelectorAll("[data-ow=image]:not([data-asset])").length,
      ancestors, overflowTargets,
      overflows: document.documentElement.scrollWidth > win.innerWidth,
    };
  };
  for (const width of [320, 390, 768, 1024, 1440, 1920]) {
    const height = 820;
    for (const page of [reference, exported, preview, canvasPage].filter(Boolean)) await page.setViewportSize({ width, height });
    if (reference) await reference.goto(origin + "/reference/index.html");
    await exported.goto(origin + "/export/index.html");
    await preview.goto(origin + "/preview/");
    await preview.locator("iframe").evaluate((frame, html) => { frame.srcdoc = html; }, previewDocument(site));
    const previewFrame = preview.frames()[1];
    await previewFrame.locator("h1").first().waitFor();
    const automatic = await canvasPage.evaluate(metrics, true);
    await canvasPage.evaluate(({ width, height }) => {
      const canvas = window.proof.editor.Canvas;
      canvas.setZoom(100);
      const frame = canvas.getFrameEl();
      frame.style.setProperty("transition", "none", "important");
      frame.style.setProperty("width", width + "px", "important");
      frame.style.setProperty("height", height + "px", "important");
    }, { width, height });
    await canvasPage.waitForFunction(({ width, height }) => {
      const frame = window.proof.editor.Canvas.getFrameEl();
      return frame.contentWindow.innerWidth === width && frame.contentWindow.innerHeight === height;
    }, { width, height }, { timeout: 2500 });
    const ref = reference && await reference.evaluate(metrics, false);
    const output = await exported.evaluate(metrics, false);
    const candidateView = await previewFrame.evaluate(metrics, false);
    const canvas = await canvasPage.evaluate(metrics, true);
    for (const [kind, view] of [["canvas", canvas], ["export", output], ["preview", candidateView]]) {
      assert.deepEqual(view.viewport, { width, height }, JSON.stringify({ kind, viewport: view.viewport, frame: view.frame,
        zoom: view.canvasZoom, pixelRatio: view.pixelRatio, visualScale: view.visualScale }));
    }
    assert.deepEqual(output, candidateView);
    assert.equal(canvas.title, output.title);
    assert.equal(canvas.heading.color, output.heading.color);
    assert.equal(canvas.heading.fontSize, output.heading.fontSize);
    if (ref) {
      for (const observed of [ref, output, canvas]) {
        assert.equal(observed.title, "Field Notes");
        assert.equal(observed.heading.color, "rgb(36, 53, 42)");
        assert.equal(observed.heading.fontSize, "34px");
        assert.equal(observed.link.background, "rgba(0, 0, 0, 0)");
        assert.equal(observed.overflows, false);
      }
    }
    // A transient probe tests the canvas reset as a cause without changing exported bytes.
    const probe = await exported.addStyleTag({ content: "* { box-sizing: border-box; }" });
    const exportWithCanvasBoxSizing = await exported.evaluate(metrics, false);
    await probe.evaluate((element) => element.remove());
    // IMP-0L Option A probe: the CANVAS follows v1 export (content-box). Nothing persistent changes.
    await canvasPage.evaluate(() => {
      const doc = window.proof.editor.Canvas.getDocument();
      const style = doc.createElement("style");
      style.id = "imp0l-v1-box";
      // Emulates replacing the editor's protectedCss reset (which is injected after <head>).
      style.textContent = "*, *::before, *::after { box-sizing: content-box !important; }";
      doc.body.append(style);
    });
    const canvasWithExportBoxSizing = await canvasPage.evaluate(metrics, true);
    assert.equal(canvasWithExportBoxSizing.heading.boxSizing, "content-box", "Option A probe must take effect");
    await canvasPage.evaluate(() => window.proof.editor.Canvas.getDocument().getElementById("imp0l-v1-box")?.remove());
    // IMP-0L profile-2 candidate probe: export with the canvas reset AND the scoped emergency wrap.
    const probe2 = await exported.addStyleTag({ content: "*, *::before, *::after { box-sizing: border-box; } h1, h2, h3, h4, p, a { overflow-wrap: anywhere; }" });
    const exportProfile2 = await exported.evaluate(metrics, false);
    await probe2.evaluate((element) => element.remove());
    measures.push({ outer: { width, height }, syntheticSource: ref, export: output, preview: candidateView, canvas,
      beforeSizing: automatic.viewport, exportWithCanvasBoxSizing, canvasWithExportBoxSizing, exportProfile2 });
    if (width === 390 || width === 1440) {
      for (const [label, page] of [["source", reference], ["export", exported], ["preview", preview], ["canvas", canvasPage]]) {
        if (page) await page.screenshot({ path: resolve(artifacts, `${label}-${width}.png`) });
      }
    }
    await canvasPage.evaluate(() => {
      const frame = window.proof.editor.Canvas.getFrameEl();
      frame.style.removeProperty("width");
      frame.style.removeProperty("height");
    });
  }
  const modified = await canvasPage.evaluate(({ secondAsset }) => {
    const { editor, snapshot } = window.proof;
    const root = editor.getWrapper();
    root.findType("ow-heading")[0].components().at(0).set("content", "Field notes revised");
    root.findType("ow-paragraph")[0].components().at(0).set("content", "Edited observations ");
    root.findType("ow-heading")[0].addStyle({ color: "#224466", "font-size": "38px" });
    const section = [...root.findType("ow-section"), ...root.findType("ow-container")]
      .find((component) => (component.parent()?.components().indexOf(component) ?? -1) > 0 && component.components().length > 0);
    if (!section) throw new Error("No movable native section or section container.");
    section.addStyle({ "padding-top": "28px", "max-width": "730px" });
    root.findType("ow-button")[0].addAttributes({ href: "https://example.invalid/guide" });
    const image = root.findType("ow-image").at(-1);
    image.addAttributes({ "data-asset": secondAsset, "aria-label": "A replacement image" });
    const peers = section.parent().components();
    if (peers.length < 2) throw new Error("A movable section requires siblings.");
    section.move(section.parent(), { at: 0 });
    if (peers.at(0) !== section) throw new Error("Section reorder was not applied.");
    return snapshot();
  }, { secondAsset: await (async () => {
    const bytes = await read("fixtures/images/landscape.jpg");
    const source = await inspectFiles([{ path: "image.jpg", bytes }, {
      path: "index.html", bytes: new TextEncoder().encode('<img src="image.jpg" alt="Replacement">'),
    }]);
    const image = source.assets[0];
    assert(image);
    candidate.assets.push(image);
    return image.sha256;
  })() });
  assert(modified.ok);
  const json = JSON.stringify(modified.project.data);
  for (const value of ["Field notes revised", "Edited observations", "#224466", "38px", "28px", "730px", "example.invalid/guide", "A replacement image"]) assert(json.includes(value));
  const nextBackup = await buildBackup({ name, project: modified.project,
    assets: candidate.assets.filter((asset) => modified.assetRefs.includes(asset.sha256)) });
  assert(nextBackup.ok);
  const next = await readBackup(nextBackup.backup.bytes);
  assert(next.ok);
  assert.deepEqual(await load(next.content.project.data), modified.project.data);
  assert.equal(unexpected.length, 0, unexpected.join(", "));
  await writeFile(resolve(artifacts, "edited.openweb"), nextBackup.backup.bytes);
  // IMP-0L: compact parity summary (heading geometry deltas vs. canvas, overflow, placeholders).
  const d = (a, b) => a && b ? { dx: +(a.x - b.x).toFixed(2), dw: +(a.width - b.width).toFixed(2), dy: +(a.y - b.y).toFixed(2) } : null;
  const parity = measures.map((m) => ({
    width: m.outer.width,
    v1ExportVsCanvas: d(m.export.heading, m.canvas.heading),
    optionA_canvasContentBoxVsV1Export: d(m.export.heading, m.canvasWithExportBoxSizing.heading),
    profile2ExportVsCanvas: d(m.exportProfile2.heading, m.canvas.heading),
    overflow: { v1Export: m.export.overflows, canvas: m.canvas.overflows, optionACanvas: m.canvasWithExportBoxSizing.overflows, profile2Export: m.exportProfile2.overflows },
    placeholders: { canvas: m.canvas.placeholders, export: m.export.placeholders },
    sectionsWidthDelta: { v1: m.export.sections.map((s, i) => +(s.width - (m.canvas.sections[i]?.width ?? 0)).toFixed(1)), optionA: m.export.sections.map((s, i) => +(s.width - (m.canvasWithExportBoxSizing.sections[i]?.width ?? 0)).toFixed(1)), profile2: m.exportProfile2.sections.map((s, i) => +(s.width - (m.canvas.sections[i]?.width ?? 0)).toFixed(1)) },
  }));
  await writeFile(resolve(artifacts, "parity-summary.json"), JSON.stringify(parity, null, 2));
  console.log(JSON.stringify(parity.map((p) => ({ w: p.width, v1: p.v1ExportVsCanvas, A: p.optionA_canvasContentBoxVsV1Export, p2: p.profile2ExportVsCanvas, overflow: p.overflow }))));
  await writeFile(resolve(artifacts, "browser-metrics.json"), JSON.stringify({
    browser: browser.version(), routedRequests: traffic.length, externalRequests: unexpected.length, measures,
  }, null, 2));
  console.log(`Browser proof passed at ${measures.length} widths with zero external requests.`);
} finally {
  await browser.close();
}
