/** Detached browser proof using synthetic input, the product factory and generated outputs. */
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { writeZip } from "../../shared/zip.ts";
import { inspectFiles } from "../src/importing/inspect.ts";
import { convertDocument } from "../src/importing/convert.ts";
import { buildBackup, readBackup } from "../src/portable/backup.ts";
import { generateStaticSite, previewDocument } from "../src/export/static-site.ts";

const artifacts = process.argv[2];
if (!artifacts) throw new Error("Provide an output directory for the synthetic evidence.");
await mkdir(artifacts, { recursive: true });
const root = import.meta.dirname;
const read = async (path) => new Uint8Array(await readFile(resolve(root, path)));
const fixture = {
  "index.html": await read("fixtures/importing/site.html"),
  "styles/site.css": await read("fixtures/importing/site.css"),
  "media/local.png": await read("fixtures/images/landscape.png"),
};
const inspection = await inspectFiles([{ path: "synthetic.zip", bytes: writeZip(
  Object.entries(fixture).map(([path, data]) => ({ path, data })),
) }]);
const candidate = convertDocument(inspection, "index.html");
assert(candidate.ok);
const name = "Field Notes";
const buildStatic = async (project, images = candidate.assets) => {
  const result = await generateStaticSite({ name, lang: "en", project, images });
  assert(result.ok);
  return result.site;
};
const backup = await buildBackup({ name, project: candidate.project, assets: candidate.assets });
assert(backup.ok);
const reopened = await readBackup(backup.backup.bytes);
assert(reopened.ok);
assert.deepEqual(reopened.content.project.data, candidate.project.data);
await writeFile(resolve(artifacts, "synthetic.openweb"), backup.backup.bytes);
const site = await buildStatic(reopened.content.project);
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
    if (kind === "reference" && Object.hasOwn(fixture, relative)) {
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
  const reference = await context.newPage();
  const exported = await context.newPage();
  const preview = await context.newPage();
  const metrics = (fromCanvas) => {
    const document = fromCanvas ? window.proof.editor.Canvas.getDocument() : window.document;
    const heading = document.querySelector("h1");
    const style = document.defaultView.getComputedStyle(heading);
    const bounds = heading.getBoundingClientRect();
    const link = document.querySelector("a[href]");
    const linkStyle = document.defaultView.getComputedStyle(link);
    return { linkBackground: linkStyle.backgroundColor, viewport: document.defaultView.innerWidth, title: heading.textContent, color: style.color, fontSize: style.fontSize,
      x: Math.round(bounds.x), width: Math.round(bounds.width), overflows: document.documentElement.scrollWidth > document.defaultView.innerWidth };
  };
  for (const width of [320, 390, 768, 1024, 1440, 1920]) {
    for (const page of [reference, exported, preview, canvasPage]) await page.setViewportSize({ width, height: 820 });
    await reference.goto(origin + "/reference/index.html");
    await exported.goto(origin + "/export/index.html");
    await preview.goto(origin + "/preview/");
    await preview.locator("iframe").evaluate((frame, html) => { frame.srcdoc = html; }, previewDocument(site));
    const previewFrame = preview.frames()[1];
    await previewFrame.locator("h1").waitFor();
    const ref = await reference.evaluate(metrics, false);
    const output = await exported.evaluate(metrics, false);
    const candidateView = await previewFrame.evaluate(metrics, false);
    const canvas = await canvasPage.evaluate(metrics, true);
    assert.deepEqual(output, candidateView);
    for (const observed of [ref, output, canvas]) {
      assert.equal(observed.title, "Field Notes");
      assert.equal(observed.color, "rgb(36, 53, 42)");
      assert.equal(observed.fontSize, "34px");
      assert.equal(observed.linkBackground, "rgba(0, 0, 0, 0)");
      assert.equal(observed.overflows, false, JSON.stringify({ width, ref, output, canvas }));
    }
    measures.push({ width, syntheticSource: ref, export: output, preview: candidateView, canvas });
    if (width === 390 || width === 1440) {
      for (const [label, page] of [["source", reference], ["export", exported], ["preview", preview], ["canvas", canvasPage]]) {
        await page.screenshot({ path: resolve(artifacts, `${label}-${width}.png`) });
      }
    }
  }
  const modified = await canvasPage.evaluate(({ secondAsset }) => {
    const { editor, snapshot } = window.proof;
    const root = editor.getWrapper();
    root.findType("ow-heading")[0].components().at(0).set("content", "Field notes revised");
    root.findType("ow-paragraph")[0].components().at(0).set("content", "Edited observations ");
    root.findType("ow-heading")[0].addStyle({ color: "#224466", "font-size": "38px" });
    root.findType("ow-section")[0].addStyle({ "padding-top": "28px" });
    root.findType("ow-button")[0].addAttributes({ href: "https://example.invalid/guide" });
    root.findType("ow-image")[0].addAttributes({ "data-asset": secondAsset, "aria-label": "A replacement image" });
    const last = root.components().at(1);
    last.move(root, { at: 0 });
    if (root.components().at(0) !== last) throw new Error("Section reorder was not applied.");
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
  for (const value of ["Field notes revised", "Edited observations", "#224466", "38px", "28px", "example.invalid/guide", "A replacement image"]) assert(json.includes(value));
  const nextBackup = await buildBackup({ name, project: modified.project, assets: candidate.assets });
  assert(nextBackup.ok);
  const next = await readBackup(nextBackup.backup.bytes);
  assert(next.ok);
  assert.deepEqual(await load(next.content.project.data), modified.project.data);
  assert.equal(unexpected.length, 0, unexpected.join(", "));
  await writeFile(resolve(artifacts, "edited.openweb"), nextBackup.backup.bytes);
  await writeFile(resolve(artifacts, "browser-metrics.json"), JSON.stringify({
    browser: browser.version(), routedRequests: traffic.length, externalRequests: unexpected.length, measures,
  }, null, 2));
  console.log(`Browser proof passed at ${measures.length} widths with zero external requests.`);
} finally {
  await browser.close();
}
