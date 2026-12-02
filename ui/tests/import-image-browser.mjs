/** Browser real-decode evidence through the existing native image validator. */
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";
import { sniffImage } from "../../shared/image-sniff.ts";

const local = process.argv[2];
if (!local) throw new Error("Provide the private folder produced by import-image-samples.py.");
const root = import.meta.dirname;
const samples = [
  ["flowspace.png", "image/png", "image/png"],
  ["still-original.png", "image/png", "OVERSIZED"],
  ["still-lossless.png", "image/png", "image/png"],
  ["still-lossless.webp", "image/webp", "image/webp"],
  ["flowspace.png", "image/jpeg", "image/png"],
  ["many-frames.gif", "image/gif", "UNSUPPORTED_MEDIA"],
  ...["landscape.png", "animated.gif", "truncated.png", "huge-dimensions.png", "html-named.png"].map((name) =>
    [name, "image/png", name === "landscape.png" ? "image/png" : name === "animated.gif" ? "image/gif" : "UNSUPPORTED_MEDIA", true]),
];
const chunks = await build({
  configFile: false, logLevel: "error", publicDir: false,
  build: { write: false, lib: { entry: resolve(root, "import-browser-entry.ts"), formats: ["es"] } },
});
const js = [chunks].flat().flatMap((output) => output.output).find((item) => item.type === "chunk")?.code;
assert(js);
const browser = await chromium.launch({ executablePath: process.env.OPENWEB_CHROMIUM || "/usr/bin/chromium", chromiumSandbox: true });
try {
  const page = await browser.newPage();
  const origin = "http://127.0.0.1:39176";
  const bytes = await Promise.all(samples.map(([name, , , fixture]) => readFile(resolve(fixture ? resolve(root, "fixtures/images") : local, name))));
  const unexpected = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) { unexpected.push(url.origin); await route.abort(); return; }
    if (url.pathname === "/") await route.fulfill({ contentType: "text/html", body: '<div id="canvas"></div><script type="module">window.proof=await import("./entry.js")</script>' });
    else if (url.pathname === "/entry.js") await route.fulfill({ contentType: "text/javascript", body: js });
    else if (/^\/sample\/\d+$/u.test(url.pathname) && bytes[Number(url.pathname.split("/").at(-1))]) {
      await route.fulfill({ body: bytes[Number(url.pathname.split("/").at(-1))] });
    } else await route.abort();
  });
  await page.goto(origin);
  await page.waitForFunction(() => Boolean(window.proof));
  const results = [];
  for (const [index, [name, declared, expected]] of samples.entries()) {
    const outcome = await page.evaluate(async ({ index, declared, name }) => {
      const raw = await (await fetch("/sample/" + index)).arrayBuffer();
      const blob = new Blob([raw], { type: declared });
      const start = performance.now();
      const result = await window.proof.prepareImage(blob);
      const elapsedMs = performance.now() - start;
      if (name === "still-original.png") {
        // Research only. The approved dimensions have been checked with the local Pillow study.
        const decodeStart = performance.now();
        const original = await createImageBitmap(blob);
        const comparison = { width: original.width, height: original.height, elapsedMs: performance.now() - decodeStart };
        original.close();
        return { outcome: result.error.code, elapsedMs, originalDecode: comparison };
      }
      return result.ok ? { outcome: result.value.mime, width: result.value.width, height: result.value.height, elapsedMs } :
        { outcome: result.error.code, elapsedMs };
    }, { index, declared, name });
    assert.equal(outcome.outcome, expected, name);
    results.push({ name, declared, ...outcome, nativeHeader: sniffImage(bytes[index]) });
  }
  assert.deepEqual(unexpected, []);
  await writeFile(resolve(local, "browser-decode.json"), JSON.stringify({ browser: browser.version(), results }, null, 2));
} finally { await browser.close(); }
