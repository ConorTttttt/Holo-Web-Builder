/**
 * Milestone 4, end to end: export, import, preview and the standalone website,
 * with the real UI, real development launchers and real Holochain conductors.
 * Nothing is mocked.
 *
 * Two separate installations (separate state directories, keystores and
 * agents): A creates, styles and saves a website with images and exports it;
 * B imports it, edits and saves it, and keeps it across a full restart. The
 * website files are then served by a throwaway loopback HTTP server with BOTH
 * launchers and conductors stopped, and loaded in a fresh browser.
 *
 * The same file runs inside `unshare --user --map-root-user --net` (only a
 * loopback interface) for the offline evidence.
 */
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { connect as tcpConnect, createServer } from "node:net";
import path from "node:path";
import type { BrowserContext, Download, Page } from "@playwright/test";
import { extractZipEntry, readZipDirectory } from "../../../shared/zip.ts";
import { readBackup } from "../../src/portable/backup.ts";
import { generateStaticSite } from "../../src/export/static-site.ts";
import { canvas, expect, test } from "./fixtures";
import { isAlive, LauncherProcess, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

const IMAGES = path.join(ROOT, "ui/tests/fixtures/images");
const HOSTILE = path.join(ROOT, "ui/tests/fixtures/archives/malicious");
const OFFLINE = process.env["OPENWEB_EXPECT_OFFLINE"] === "1";
const OUT = path.join(ROOT, ".dev/t", `m4-${Date.now().toString(36)}`);
mkdirSync(OUT, { recursive: true });

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const p = typeof a === "object" && a !== null ? a.port : 0;
      s.close(() => resolve(p));
    });
  });

let A: LauncherProcess;
let B: LauncherProcess | undefined;
let portB = 0;
let pageA: Page;
let ctxA: BrowserContext;
const files: { backup?: string; website?: string; websiteDir?: string; digest?: string } = {};

/** Same protections as the shared fixture, for the contexts this suite creates itself. */
const violations: string[] = [];
async function guarded(browser: import("@playwright/test").Browser, opts: Parameters<import("@playwright/test").Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  const ctx = await browser.newContext(opts);
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1" || ["data:", "blob:", "about:"].includes(u.protocol)) return route.continue();
    violations.push(`external request ${u.protocol}//${u.host}`);
    return route.abort("blockedbyclient");
  });
  ctx.on("page", (p) => {
    p.on("console", (m) => {
      if (/Content Security Policy/i.test(m.text())) violations.push(`CSP: ${m.text().slice(0, 160)}`);
    });
    p.on("pageerror", (e) => violations.push(`page error ${e.name}`));
    p.on("dialog", (d) => (violations.push(`dialog ${d.type()}`), void d.dismiss()));
  });
  return ctx;
}
test.afterEach(() => {
  expect(violations, "no external request, CSP violation, page error or JS dialog").toEqual([]);
});

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  A = await LauncherProcess.start(LauncherProcess.newStateDir(), await freePort());
  ctxA = await guarded(browser, { acceptDownloads: true });
});
test.afterAll(async () => {
  for (const L of [A, B]) {
    await L?.stop();
    for (const p of L?.pids() ?? []) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  }
  await ctxA?.close();
});

async function connectPage(page: Page, L: LauncherProcess): Promise<void> {
  await page.goto(await L.newLaunchUrl());
  await expect(page.getByTestId("connection-status")).toHaveText("Local Holochain connected", { timeout: 30_000 });
}
async function goWebsites(page: Page): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Websites" });
  const back = page.getByRole("button", { name: "Back to your websites" });
  if (await back.isVisible()) await back.click();
  else if (await nav.isVisible()) await nav.click();
  else await page.getByRole("button", { name: "Get started" }).click();
  await expect(page.getByRole("heading", { name: "Your websites" })).toBeVisible();
}
async function save(page: Page): Promise<void> {
  await page.getByTestId("save-holochain").click();
  await expect(page.getByTestId("status-message")).toContainText("Saved to your local Holochain", { timeout: 60_000 });
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");
}
async function setHeading(page: Page, text: string): Promise<void> {
  await canvas(page).locator('[data-ow="heading"]').first().click();
  await expect(page.getByTestId("selected-label")).toHaveText("Heading");
  await page.getByTestId("text-input").fill(text);
  await page.getByTestId("text-input").press("Tab");
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText(text);
}
async function setImage(page: Page, index: number, file: string, description: string): Promise<void> {
  await canvas(page).locator('[data-ow="image"]').nth(index).click();
  await expect(page.getByTestId("selected-label")).toHaveText("Image");
  await page.getByTestId("image-file").setInputFiles(path.join(IMAGES, file));
  await expect(page.getByTestId("status-message")).toHaveText(/^Image added \(/, { timeout: 60_000 });
  const label = page.getByLabel("Image description");
  await label.fill(description);
  await label.press("Tab");
}
async function exportAs(page: Page, kind: "project" | "website", button: "export-confirm" | "export-last-saved" | "export-save-then" = "export-confirm"): Promise<{ dl: Download; file: string }> {
  await page.getByTestId("open-export").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByTestId(`export-kind-${kind}`).check();
  const [dl] = await Promise.all([page.waitForEvent("download"), dialog.getByTestId(button).click()]);
  await expect(dialog.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  const file = path.join(OUT, `${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  return { dl, file };
}
async function unzipTo(zip: string, dir: string): Promise<Map<string, Uint8Array>> {
  const bytes = new Uint8Array(readFileSync(zip));
  const d = readZipDirectory(bytes, { maxArchiveBytes: 6 << 20, maxEntries: 300, maxEntryBytes: 2 << 20, maxTotalBytes: 6 << 20, maxRatio: 1100 });
  if (!d.ok) throw new Error(d.issue);
  const out = new Map<string, Uint8Array>();
  for (const e of d.entries) {
    const x = await extractZipEntry(bytes, e, 2 << 20);
    if (!x.ok) throw new Error(x.issue);
    out.set(e.path, x.data);
    mkdirSync(path.dirname(path.join(dir, e.path)), { recursive: true });
    writeFileSync(path.join(dir, e.path), x.data);
  }
  return out;
}
const savedVersions = async (page: Page, name: string): Promise<string> => {
  await goWebsites(page);
  const card = page.getByTestId("site-card").filter({ has: page.getByRole("heading", { name, exact: true }) });
  return (await card.getByTestId("site-card-saved").textContent()) ?? "";
};

test("the run's network conditions are what they claim to be", async () => {
  test.skip(!OFFLINE, "offline proof runs only inside the network namespace");
  const tcp = await new Promise<string>((resolve) => {
    const s = tcpConnect({ host: "1.1.1.1", port: 443, timeout: 3000 });
    s.on("connect", () => (s.destroy(), resolve("CONNECTED")));
    s.on("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? "ERROR"));
    s.on("timeout", () => (s.destroy(), resolve("TIMEOUT")));
  });
  expect(tcp).toBe("ENETUNREACH");
  await expect(lookup("example.org")).rejects.toThrow();
  console.log(`offline check: external TCP -> ${tcp}; DNS lookup failed`);
});

test("create, style and save a website with two images; export it as an editable project", async () => {
  pageA = await ctxA.newPage();
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await pageA.getByRole("button", { name: "Create website" }).click();
  const dialog = pageA.getByRole("dialog", { name: "Create a website" });
  await dialog.getByLabel("Website name").fill("Portable Bakery");
  await dialog.getByTestId("create-confirm").click();
  await setHeading(pageA, "Fresh bread, portable");
  await pageA.getByTestId("style-font-size").fill("48px");
  await pageA.getByTestId("style-font-size").press("Enter");
  await pageA.getByTestId("color-color").fill("#aa3300");
  await setImage(pageA, 0, "landscape.png", "A landscape test picture");
  await pageA.getByTestId("add-image").click();
  await setImage(pageA, 1, "landscape.jpg", "A second picture");
  await save(pageA);
  expect(await savedVersions(pageA, "Portable Bakery")).toContain("1 saved version");
  await pageA.getByTestId("site-open").first().click();
  await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveText("Fresh bread, portable");

  const { file } = await exportAs(pageA, "project");
  files.backup = file;
  expect(path.basename(file)).toMatch(/portable-bakery\.openweb$/);
  await expect(pageA.getByTestId("export-status")).toContainText("Exported as an editable project");
  await expect(pageA.getByTestId("export-status")).toContainText("not published");
  await pageA.getByTestId("export-close").click();

  const bytes = new Uint8Array(readFileSync(file));
  const r = await readBackup(bytes);
  expect(r.ok).toBe(true);
  if (!r.ok) return;
  expect(r.content.name).toBe("Portable Bakery");
  expect(r.content.assets.map((a) => a.mime).sort()).toEqual(["image/jpeg", "image/png"]);
  for (const f of ["landscape.png", "landscape.jpg"]) expect(r.content.assets.map((a) => a.sha256)).toContain(createHash("sha256").update(readFileSync(path.join(IMAGES, f))).digest("hex"));
  // No credentials, keys, hashes, ids, salts or local paths inside.
  const text = Buffer.from(bytes).toString("latin1");
  for (const bad of [/uhC[AEk]k/, /salt/i, /secret/i, /token/i, /launch/i, /\/mnt\//, /\/home\//, /\.dev\//]) expect(text).not.toMatch(bad);
  // Exporting wrote nothing to Holochain.
  expect(await savedVersions(pageA, "Portable Bakery")).toContain("1 saved version");
});

test("unsaved changes: export the last saved version or save first, never silently", async () => {
  await pageA.getByTestId("site-open").first().click();
  await setHeading(pageA, "Unsaved heading text");
  await expect(pageA.getByTestId("changes-status")).toHaveText("Unsaved changes");
  await pageA.getByTestId("open-export").click();
  const dialog = pageA.getByRole("dialog", { name: "Export" });
  await expect(dialog.getByTestId("export-unsaved")).toContainText("You have changes that are not saved");
  await expect(dialog.getByTestId("export-confirm")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();

  const last = await exportAs(pageA, "project", "export-last-saved");
  const r1 = await readBackup(new Uint8Array(readFileSync(last.file)));
  expect(r1.ok && JSON.stringify(r1.content.project.data)).toContain("Fresh bread, portable");
  expect(r1.ok && JSON.stringify(r1.content.project.data)).not.toContain("Unsaved heading text");
  await pageA.getByTestId("export-close").click();
  // Still unsaved: nothing was saved silently.
  await expect(pageA.getByTestId("changes-status")).toHaveText("Unsaved changes");

  const then = await exportAs(pageA, "project", "export-save-then");
  const r2 = await readBackup(new Uint8Array(readFileSync(then.file)));
  expect(r2.ok && JSON.stringify(r2.content.project.data)).toContain("Unsaved heading text");
  await pageA.getByTestId("export-close").click();
  await expect(pageA.getByTestId("changes-status")).toHaveText("All changes saved");
  expect(await savedVersions(pageA, "Portable Bakery")).toContain("2 saved versions");
  // Back to the first text for the rest of the suite (a third saved version).
  await pageA.getByTestId("site-open").first().click();
  await setHeading(pageA, "Fresh bread, portable");
  await save(pageA);
});

test("export website files: deterministic files and fingerprint across repeated exports", async () => {
  const one = await exportAs(pageA, "website");
  const digest1 = await pageA.getByTestId("export-digest").textContent();
  await pageA.getByTestId("export-close").click();
  const two = await exportAs(pageA, "website");
  const digest2 = await pageA.getByTestId("export-digest").textContent();
  await pageA.getByTestId("export-close").click();
  await expect(pageA.getByTestId("export-status")).toContainText("Exported as website files");
  expect(digest1).toMatch(/^[0-9a-f]{64}$/);
  expect(digest2).toBe(digest1);
  expect(readFileSync(one.file).equals(readFileSync(two.file)), "byte-identical ZIP").toBe(true);
  const dir = path.join(OUT, "site");
  const contents = await unzipTo(one.file, dir);
  expect([...contents.keys()].filter((p) => !p.startsWith("assets/"))).toEqual(["index.html", "openweb-manifest.json", "styles.css"]);
  expect(createHash("sha256").update(contents.get("openweb-manifest.json")!).digest("hex")).toBe(digest1);
  const html = Buffer.from(contents.get("index.html")!).toString("utf8");
  expect(html).toContain("<title>Portable Bakery</title>");
  expect(html).not.toMatch(/<script|data-ow|gjs-|contenteditable|uhC/i);
  expect(html).toMatch(/<img class="ow-image"[^>]* src="assets\/[0-9a-f]{64}\.png" alt="A landscape test picture"/);
  files.website = one.file;
  files.websiteDir = dir;
  files.digest = digest1 ?? "";
});

test("preview shows the generated website, isolated, at desktop, tablet and mobile widths", async () => {
  await pageA.getByTestId("open-preview").click();
  const dialog = pageA.getByRole("dialog", { name: "Preview website" });
  const frameEl = dialog.getByTestId("preview-frame");
  await expect(frameEl).toHaveAttribute("sandbox", "");
  const frame = pageA.frameLocator('[data-testid="preview-frame"]');
  await expect(frame.locator("h1")).toHaveText("Fresh bread, portable");
  await expect(frame.locator("h1")).toHaveCSS("font-size", "48px");
  await expect(frame.locator("h1")).toHaveCSS("color", "rgb(170, 51, 0)");
  expect(await frame.locator("img").first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBeGreaterThan(0);
  // Isolation: no access to the application, its storage or its session.
  const iso = await frame.locator("body").evaluate(() => {
    const r: Record<string, string> = {};
    try {
      r["parent"] = String(window.parent.document.title);
    } catch {
      r["parent"] = "blocked";
    }
    try {
      r["storage"] = String(window.localStorage.length);
    } catch {
      r["storage"] = "blocked";
    }
    try {
      r["cookie"] = document.cookie;
    } catch {
      r["cookie"] = "blocked";
    }
    r["origin"] = window.origin;
    r["scripts"] = String(document.scripts.length);
    return r;
  });
  expect(iso).toEqual({ parent: "blocked", storage: "blocked", cookie: "blocked", origin: "null", scripts: "0" });
  // Responsive: measured on the rendered website at each width.
  const layout = async (): Promise<{ stacked: boolean; frameWidth: number }> =>
    frame.locator(".ow-columns").first().evaluate((el) => {
      const [a, b] = [...el.children].map((c) => c.getBoundingClientRect());
      return { stacked: (b?.top ?? 0) >= (a?.bottom ?? 0) - 1, frameWidth: document.documentElement.clientWidth };
    });
  for (const [id, width, stacked] of [["desktop", 1280, false], ["tablet", 768, false], ["mobile", 375, true]] as const) {
    await dialog.getByTestId(`preview-width-${id}`).click();
    await expect.poll(async () => (await layout()).frameWidth).toBeLessThanOrEqual(width);
    const l = await layout();
    expect(l.stacked, `${id}: columns ${stacked ? "stack" : "side by side"}`).toBe(stacked);
    await pageA.screenshot({ path: path.join(OUT, `preview-${id}.png`) });
  }
  // Keyboard: Escape closes the preview.
  await pageA.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

// M5 (intentional change): Publish is now available for saved websites. Exporting still
// publishes nothing: the publish review shows no release, and cancelling creates none.
test("exporting is not publishing: the publish review shows no release, and cancelling creates none", async () => {
  await expect(pageA.getByTestId("export-status")).toContainText("not published");
  const publish = pageA.getByTestId("publish");
  await expect(publish).not.toHaveAttribute("aria-disabled", "true");
  await publish.focus();
  await pageA.keyboard.press("Enter");
  const dialog = pageA.getByRole("dialog", { name: "Publish a release" });
  await expect(dialog.getByTestId("release-history-empty")).toBeVisible({ timeout: 30_000 });
  await pageA.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(pageA.getByTestId("release-status")).toHaveCount(0);
});

test("keyboard only: open the export dialog, choose website files, export", async () => {
  await pageA.getByTestId("open-export").focus();
  await pageA.keyboard.press("Enter");
  const dialog = pageA.getByRole("dialog", { name: "Export" });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("export-kind-project").focus();
  await pageA.keyboard.press("ArrowRight");
  await expect(dialog.getByTestId("export-kind-website")).toBeChecked();
  await dialog.getByTestId("export-confirm").focus();
  const [dl] = await Promise.all([pageA.waitForEvent("download"), pageA.keyboard.press("Enter")]);
  expect(dl.suggestedFilename()).toBe("portable-bakery-website.zip");
  await expect(dialog.getByTestId("export-done")).toBeVisible();
  await expect(dialog.getByTestId("export-digest")).toHaveText(files.digest ?? "");
  await pageA.keyboard.press("Escape");
});

test("import into the same installation: a new website, the original untouched", async () => {
  await goWebsites(pageA);
  await expect(pageA.getByTestId("site-card")).toHaveCount(1);
  await pageA.getByTestId("import-open").click();
  const dialog = pageA.getByRole("dialog", { name: "Import project" });
  await dialog.getByTestId("import-file").setInputFiles(files.backup!);
  await expect(dialog.getByTestId("import-review")).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByTestId("import-name")).toHaveValue("Portable Bakery (imported)");
  await dialog.getByTestId("import-confirm").click();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveText("Fresh bread, portable");
  await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveCSS("font-size", "48px");
  await expect(canvas(pageA).locator('[data-ow="image"][data-asset]')).toHaveCount(2);
  await goWebsites(pageA);
  await expect(pageA.getByTestId("site-card")).toHaveCount(2);
  expect(await savedVersions(pageA, "Portable Bakery")).toContain("3 saved versions");
  expect(await savedVersions(pageA, "Portable Bakery (imported)")).toContain("1 saved version");
});

test("malformed and hostile archives are refused in the UI and nothing is added", async () => {
  const expected = JSON.parse(readFileSync(path.join(HOSTILE, "expected.json"), "utf8")) as Record<string, string>;
  const sample = ["path-traversal.openweb", "symlink-entry.openweb", "deflate-bomb-lying-size.openweb", "checksum-mismatch.openweb", "polyglot-png-html.openweb", "project-script-component.openweb", "project-javascript-url.openweb", "manifest-prototype-pollution.openweb", "not-a-zip-png.openweb", "nested-zip-as-image.openweb"];
  await goWebsites(pageA);
  for (const f of sample) {
    expect(expected[f], f).toBeDefined();
    await pageA.getByTestId("import-open").click();
    const dialog = pageA.getByRole("dialog", { name: "Import project" });
    await dialog.getByTestId("import-file").setInputFiles(path.join(HOSTILE, f));
    await expect(dialog.getByTestId("import-rejected"), f).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByTestId("import-rejected")).toContainText("Nothing was saved");
    await dialog.getByRole("button", { name: "Close" }).click();
  }
  await expect(pageA.getByTestId("site-card")).toHaveCount(2);
});

test("a second installation (another agent) imports, edits and saves the website, and keeps it across a full restart", async ({ browser }) => {
  // Each agent's short key, from a real signed call.
  const agentShort = async (page: Page): Promise<string> => {
    await goWebsites(page);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
    await page.getByRole("button", { name: "Test Holochain connection" }).click();
    return (await page.getByTestId("ping-result").locator(".ow-mono").first().textContent()) ?? "";
  };
  const a = await agentShort(pageA);
  portB = await freePort();
  B = await LauncherProcess.start(LauncherProcess.newStateDir(), portB);
  expect(B.stateDir).not.toBe(A.stateDir);
  const ctxB = await guarded(browser);
  const pageB = await ctxB.newPage();
  await connectPage(pageB, B);
  const b = await agentShort(pageB);
  expect(a).not.toBe("");
  expect(b).not.toBe(a);

  await goWebsites(pageB);
  await expect(pageB.getByTestId("saved-websites-empty")).toBeVisible();
  await pageB.getByTestId("import-open").click();
  const dialog = pageB.getByRole("dialog", { name: "Import project" });
  await dialog.getByTestId("import-file").setInputFiles(files.backup!);
  await expect(dialog.getByTestId("import-name")).toHaveValue("Portable Bakery");
  await dialog.getByTestId("import-confirm").click();
  await expect(pageB.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  // Determinism across installations: B's export of the imported revision equals
  // the website generated independently (in Node) from the same backup file.
  await exportAs(pageB, "website");
  const digestB = await pageB.getByTestId("export-digest").textContent();
  await pageB.getByTestId("export-close").click();
  const rb = await readBackup(new Uint8Array(readFileSync(files.backup!)));
  if (!rb.ok) throw new Error(rb.issue);
  const ref = await generateStaticSite({ name: rb.content.name, lang: "en", project: rb.content.project, images: rb.content.assets });
  expect(ref.ok && ref.site.manifestDigest).toBe(digestB);
  await setHeading(pageB, "Edited by agent B");
  await save(pageB);
  await exportAs(pageB, "website");
  const beforeRestart = await pageB.getByTestId("export-digest").textContent();
  await pageB.getByTestId("export-close").click();
  expect(await savedVersions(pageB, "Portable Bakery")).toContain("2 saved versions");
  await ctxB.close();

  // Full restart of B: launcher and conductor.
  await B.stop();
  for (const p of B.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  B = await LauncherProcess.start(path.relative(ROOT, B.stateDir), portB);
  const ctxB2 = await guarded(browser);
  const pageB2 = await ctxB2.newPage();
  await connectPage(pageB2, B);
  expect(await savedVersions(pageB2, "Portable Bakery")).toContain("2 saved versions");
  await pageB2.getByTestId("site-open").first().click();
  await expect(canvas(pageB2).locator('[data-ow="heading"]').first()).toHaveText("Edited by agent B");
  // Determinism across a full launcher + conductor restart.
  await exportAs(pageB2, "website");
  await expect(pageB2.getByTestId("export-digest")).toHaveText(beforeRestart ?? "");
  await pageB2.getByTestId("export-close").click();
  const widths = await canvas(pageB2)
    .locator('[data-ow="image"][data-asset]')
    .evaluateAll(async (els) =>
      Promise.all(
        els.map(async (n) => {
          // IMP-1B: a stored picture is a real canvas <img> with a same-origin blob: URL.
          const src = n.tagName === "IMG" ? n.getAttribute("src") ?? "" : ""; // cross-frame: no instanceof
          if (!/^blob:http:\/\/127\.0\.0\.1:\d+\//.test(src)) return 0;
          const img = new Image();
          img.src = src;
          await img.decode();
          return img.naturalWidth;
        }),
      ),
    );
  expect(widths).toEqual([320, 320]);
  await ctxB2.close();
  // A's own website is unchanged by anything B did.
  expect(await savedVersions(pageA, "Portable Bakery")).toContain("3 saved versions");
});

test("standalone: the website files work with both launchers and conductors stopped", async ({ browser }) => {
  for (const L of [A, B]) {
    await L?.stop();
    for (const p of L?.pids() ?? []) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
    for (const p of L?.pids() ?? []) expect(isAlive(p.pid), `${p.marker} stopped`).toBe(false);
  }
  await ctxA.close();
  const dir = files.websiteDir!;
  const requests: string[] = [];
  const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".json": "application/json" };
  const listing = new Set<string>();
  const walk = (d: string): void => {
    for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(path.join(d, f.name)) : listing.add("/" + path.relative(dir, path.join(d, f.name)));
  };
  walk(dir);
  // A throwaway static server: only the exported files, nothing else.
  const server: Server = createHttpServer((req, res) => {
    const p = new URL(req.url ?? "/", "http://x").pathname;
    const file = p === "/" ? "/index.html" : p;
    requests.push(file);
    if (!listing.has(file)) return void res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": types[path.extname(file)] ?? "application/octet-stream" }).end(readFileSync(path.join(dir, file)));
  });
  const port = await new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
  try {
    const ctx = await browser.newContext();
    const external: string[] = [];
    await ctx.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === "127.0.0.1" && u.port === String(port)) return route.continue();
      external.push(u.href);
      return route.abort();
    });
    for (const [w, stacked] of [[1280, false], [768, false], [375, true]] as const) {
      const page = await ctx.newPage();
      await page.setViewportSize({ width: w, height: 900 });
      await page.goto(`http://127.0.0.1:${port}/`);
      await expect(page).toHaveTitle("Portable Bakery");
      await expect(page.locator("h1")).toHaveText("Fresh bread, portable");
      await expect(page.locator("h1")).toHaveCSS("font-size", "48px");
      await expect(page.locator(".ow-section").first()).toHaveCSS("padding-left", w <= 640 ? "16px" : "24px");
      const imgs = await page.locator("img").evaluateAll((els) => els.map((i) => (i as HTMLImageElement).naturalWidth));
      expect(imgs).toEqual([320, 320]);
      const s = await page.locator(".ow-columns").first().evaluate((el) => {
        const [a, b] = [...el.children].map((c) => c.getBoundingClientRect());
        return (b?.top ?? 0) >= (a?.bottom ?? 0) - 1;
      });
      expect(s, `${w}px`).toBe(stacked);
      // No horizontal overflow at any width.
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.screenshot({ path: path.join(OUT, `standalone-${w}.png`), fullPage: true });
      // In-page link: navigates within the page, no request.
      const before = requests.length;
      await page.locator('a[href="#contact"]').click();
      await expect(page).toHaveURL(/#contact$/);
      expect(requests.length).toBe(before);
      await page.close();
    }
    expect(external, "no external requests").toEqual([]);
    expect([...new Set(requests)].every((r) => listing.has(r))).toBe(true);
    await ctx.close();
  } finally {
    server.close();
  }
  console.log(`standalone: served ${listing.size} files; requests ${[...new Set(requests)].join(", ")}`);
});
