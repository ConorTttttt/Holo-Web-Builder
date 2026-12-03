/**
 * IMP-1B final owner acceptance (project `import-imp1b-acceptance`, OPENWEB_IMPORT_LIVE=1 and a
 * private virtual X display from scripts/run-headed.sh). Real launchers and conductors, nothing
 * mocked. Never runs on the owner's desktop: it refuses unless DISPLAY is the wrapper's Xvfb.
 *
 * 1. ACTUAL browser zoom 75/100/125/150/200 % in a HEADED Chrome (sandbox on). Zoom is the
 *    browser's own page zoom (the profile's default zoom level, the same HostZoomMap that Ctrl +/-
 *    changes; checked: CSS viewport = window ÷ zoom and devicePixelRatio = zoom at device scale 1).
 *    It is neither a device scale factor nor the editor's zoom. At each level: canvas vs exported
 *    website geometry (desktop/tablet/mobile canvas widths, 0 px), stored picture natural size,
 *    selection overlay outside the flow, replacement control reachable, a real replacement,
 *    import dialog reflow, and the page's own horizontal overflow (recorded).
 * 2. Visual and accessibility review of the import dialog: keyboard order and focus containment,
 *    focus return, status announcements, comparison controls by keyboard, shared replacement
 *    confirmation, persistence locking, text contrast and focus visibility (light; the app has no
 *    dark theme, so a dark OS preference is checked to render the same accessible theme).
 * 3. Interruption: reload during staging, reload after the create request reached the launcher,
 *    launcher killed after commit; exactly one website per attempt, exact persisted content, no
 *    mutation of a frozen candidate.
 * Private evidence: .dev/t/imp1b-accept-RUN/; synthetic screenshots: docs/importing/imp-1b-screenshots.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { startBootstrap, stopManaged, waitForTcp, type ManagedProcess } from "../../../scripts/lib/dev-runtime.ts";
import { extractZipEntry, readZipDirectory, writeZip } from "../../../shared/zip.ts";
import { readBackup } from "../../src/portable/backup.ts";
import { canvas, expect, test } from "./fixtures";
import { isAlive, LauncherProcess, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(900_000);

const PRIVATE = process.env["OPENWEB_IMPORT_PRIVATE"];
const OUT = path.join(ROOT, ".dev/t", `imp1b-accept-${Date.now().toString(36)}`);
mkdirSync(OUT, { recursive: true });
// Synthetic screenshots go to the docs only when capturing (OPENWEB_CAPTURE=1), never during a
// verification run (which must leave the committed tree untouched).
const SHOTS = process.env["OPENWEB_CAPTURE"] === "1" ? path.join(ROOT, "docs/importing/imp-1b-screenshots") : OUT;
mkdirSync(SHOTS, { recursive: true });
const evidence: Record<string, unknown> = { started: new Date().toISOString(), display: process.env["DISPLAY"] };
const record = (k: string, v: unknown): void => {
  evidence[k] = v;
  writeFileSync(path.join(OUT, "evidence.json"), JSON.stringify(evidence, null, 2));
};
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const freePort = (): Promise<number> => new Promise((resolve) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const a = s.address(); s.close(() => resolve(typeof a === "object" && a !== null ? a.port : 0)); }); });
const FIX = path.join(ROOT, "ui/tests/fixtures");
const enc = new TextEncoder();
const still = (() => {
  if (PRIVATE === undefined) throw new Error("OPENWEB_IMPORT_PRIVATE is required (STILL original): this gate never skips");
  const m = (JSON.parse(readFileSync(path.join(PRIVATE, "manifest.json"), "utf8")) as { name: string; archive: string; document: string }[]).find((x) => /still/i.test(x.name));
  if (!m) throw new Error("STILL is not in the private manifest");
  return { archive: path.resolve(PRIVATE, m.archive), document: m.document };
})();
function syntheticZip(): string {
  const file = path.join(OUT, "imp1b-synthetic.zip");
  const html = `<!doctype html><html lang="en"><head><title>Atelier</title></head><body>
    <header><h1>Atelier Synthetic</h1><span class="material-symbols-outlined">menu</span></header>
    <main><section><h2>Work</h2><img src="https://example.org/shared.png" alt="Shared hero"><p>Intro text for the shared picture.</p><img src="https://example.org/shared.png" alt="Shared hero"></section>
      <article><h2>Story</h2><img src="media/missing.png" alt="Workshop bench"><p>A missing local picture.</p></article>
      <section><svg viewBox="0 0 4 4"><rect width="4" height="4"/></svg><div style="background-image: linear-gradient(#123, #456)"><p>Gradient panel.</p></div></section></main></body></html>`;
  writeFileSync(file, writeZip([{ path: "index.html", data: enc.encode(html) }]));
  return file;
}

// ---- installation, browsers -------------------------------------------------------------------
const SEED = `openweb-publishing-test-${randomBytes(16).toString("hex")}`;
let bootstrap: ManagedProcess;
let netArgs: string[] = [];
let A: LauncherProcess;
let stateA = "";
let portA = 0;
const violations: string[] = [];
const profiles: string[] = [];
function guard(ctx: BrowserContext): void {
  void ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1" || ["data:", "blob:", "about:"].includes(u.protocol)) return route.fallback();
    violations.push(`external request ${u.protocol}//${u.host}`);
    return route.abort("blockedbyclient");
  });
  ctx.on("page", (p) => {
    p.on("console", (m) => { if (/Content Security Policy/i.test(m.text())) violations.push(`CSP: ${m.text().slice(0, 160)}`); });
    p.on("pageerror", (e) => violations.push(`page error ${e.name}: ${e.message.slice(0, 120)}`));
    p.on("dialog", (d) => (violations.push(`dialog ${d.type()}`), void d.dismiss()));
  });
}
/** A HEADED Chrome on the private display with the browser's own page zoom set to `zoom`. */
async function zoomedBrowser(zoom: number, colorScheme: "light" | "dark" = "light"): Promise<{ ctx: BrowserContext; page: Page; actual: { innerWidth: number; dpr: number } }> {
  const dir = mkdtempSync(path.join(OUT, "profile-"));
  profiles.push(dir);
  mkdirSync(path.join(dir, "Default"));
  writeFileSync(path.join(dir, "Default/Preferences"), JSON.stringify({ partition: { default_zoom_level: { x: Math.log(zoom) / Math.log(1.2) } } }));
  const ctx = await chromium.launchPersistentContext(dir, {
    headless: false, executablePath: process.env["OPENWEB_CHROMIUM"] ?? "/opt/google/chrome/chrome", chromiumSandbox: true, viewport: null, acceptDownloads: true, colorScheme,
    args: ["--ozone-platform=x11", "--window-size=1600,1000", "--window-position=0,0"],
  });
  guard(ctx);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(`${A.origin}/`);
  const actual = await page.evaluate(() => ({ innerWidth, dpr: devicePixelRatio }));
  // Actual browser zoom (not device scale): the CSS viewport shrinks by the zoom factor.
  expect(actual.dpr).toBeCloseTo(zoom, 2);
  expect(Math.abs(actual.innerWidth - 1600 / zoom)).toBeLessThanOrEqual(2);
  return { ctx, page, actual };
}
test.beforeAll(async () => {
  const d = process.env["DISPLAY"] ?? "";
  if (process.env["WAYLAND_DISPLAY"] !== undefined || d === "" || d !== process.env["OPENWEB_XVFB_DISPLAY"]) throw new Error("refusing to open headed browsers outside the private Xvfb display (use scripts/run-headed.sh)");
  const bp = await freePort();
  bootstrap = startBootstrap(OUT, bp, await freePort());
  await waitForTcp(bp, 20_000);
  netArgs = ["--publishing-network", SEED, "--bootstrap-url", `http://127.0.0.1:${bp}`];
  portA = await freePort();
  stateA = LauncherProcess.newStateDir();
  A = await LauncherProcess.start(stateA, portA, [...netArgs, "--site-import"]);
});
test.afterEach(() => {
  expect(violations, "no external request, CSP violation, page error or JS dialog").toEqual([]);
});
test.afterAll(async () => {
  await A?.stop();
  for (const p of A?.pids() ?? []) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  if (bootstrap !== undefined) await stopManaged(bootstrap);
  for (const d of profiles) rmSync(d, { recursive: true, force: true });
  record("finished", new Date().toISOString());
});

// ---- helpers ------------------------------------------------------------------------------------
async function connectPage(page: Page): Promise<void> {
  await page.goto("about:blank");
  await page.goto(await A.newLaunchUrl());
  await expect(page.getByTestId("connection-status")).toHaveText("Local Holochain connected", { timeout: 60_000 });
}
async function goWebsites(page: Page): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Websites" });
  const back = page.getByRole("button", { name: "Back to your websites" });
  if (await back.isVisible()) await back.click();
  else if (await nav.isVisible()) await nav.click();
  else await page.getByRole("button", { name: "Get started" }).click();
  await expect(page.getByRole("heading", { name: "Your websites" })).toBeVisible();
}
const card = (page: Page, name: string) => page.getByTestId("site-card").filter({ has: page.getByRole("heading", { name, exact: true }) });
const dialogOf = (page: Page) => page.getByRole("dialog", { name: "Import website" });
type D = ReturnType<typeof dialogOf>;
async function openReview(page: Page, files: string[], doc: string | null): Promise<D> {
  await goWebsites(page);
  await page.getByTestId("import-website-open").click();
  const d = dialogOf(page);
  await d.getByTestId("iw-files").setInputFiles(files);
  await expect(d.getByTestId("iw-choose")).toBeVisible({ timeout: 60_000 });
  if (doc !== null && (await d.getByRole("radio").count()) > 1) await d.getByRole("radio", { name: new RegExp(doc.split("/").slice(-2).join("/").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).check();
  await d.getByTestId("iw-continue").click();
  await expect(d.getByTestId("iw-review")).toBeVisible({ timeout: 120_000 });
  return d;
}
const revision = async (d: D) => Number(await d.getByTestId("iw-review").getAttribute("data-revision"));
async function ackAll(d: D): Promise<void> {
  const boxes = d.locator('[data-testid^="iw-ack-"]');
  for (let i = 0; i < (await boxes.count()); i++) await boxes.nth(i).check();
  await expect(d.getByTestId("iw-confirm")).not.toHaveAttribute("aria-disabled", "true");
}
async function cardIndex(d: D, re: RegExp): Promise<number> {
  const list = d.locator('[data-testid^="iw-ir-card-"]');
  for (let i = 0; i < (await list.count()); i++) if (re.test((await list.nth(i).textContent()) ?? "")) return Number(((await list.nth(i).getAttribute("data-testid")) ?? "").split("-").pop());
  throw new Error(`no image card matching ${re}`);
}
async function sitesOf(): Promise<{ siteId: string; name: string }[]> {
  const secret = new URL(await A.newLaunchUrl()).hash.slice("#launch=".length);
  const h = { "Content-Type": "application/json", Origin: A.origin };
  const t = ((await (await fetch(`${A.origin}/api/session`, { method: "POST", headers: h, body: JSON.stringify({ launchSecret: secret }) })).json()) as { value: { sessionToken: string } }).value.sessionToken;
  return ((await (await fetch(`${A.origin}/api/sites/list`, { method: "POST", headers: { ...h, Authorization: `Bearer ${t}` }, body: "{}" })).json()) as { value: { siteId: string; name: string }[] }).value;
}
async function exportFiles(page: Page, kind: "project" | "website"): Promise<string> {
  await page.getByTestId("open-export").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByTestId(`export-kind-${kind}`).check();
  const [dl] = await Promise.all([page.waitForEvent("download"), dialog.getByTestId("export-confirm").click()]);
  await expect(dialog.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  const file = path.join(OUT, `${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  await dialog.getByTestId("export-close").click();
  return file;
}
const measure = () => {
  const out: Record<string, number[]> = {};
  for (const el of document.querySelectorAll("[id^='imp-']")) {
    const r = el.getBoundingClientRect();
    out[el.id] = [r.x + scrollX, r.y + scrollY, r.width, r.height, ...(el.tagName === "IMG" ? [(el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight] : [])];
  }
  return { out, overflow: document.documentElement.scrollWidth > innerWidth, vw: innerWidth, cw: document.documentElement.clientWidth, sh: document.documentElement.scrollHeight, ih: innerHeight };
};
/** Canvas (as the app shows it, per editor device) vs the exported website in an iframe of the same CSS width, in the SAME zoomed browser. */
async function geometryAtZoom(ctx: BrowserContext, page: Page, website: string, label: string): Promise<{ device: string; width: number; compared: number; images: number; maxDelta: number; overflowMatches: boolean }[]> {
  const zip = new Uint8Array(readFileSync(website));
  const dir = readZipDirectory(zip, { maxArchiveBytes: 64 << 20, maxEntries: 4096, maxEntryBytes: 32 << 20, maxTotalBytes: 128 << 20, maxRatio: 1000 });
  if (!dir.ok) throw new Error("export zip");
  const files = new Map<string, Uint8Array>();
  for (const e of dir.entries) if (!e.directory) { const x = await extractZipEntry(zip, e, 32 << 20); if (x.ok) files.set(e.path, x.data); }
  const host = `http://127.0.0.1:${portA}`; // same origin as the app; served by route, never by the launcher
  const ex = await ctx.newPage();
  await ex.route(`${host}/__imp1b_export/**`, (route) => {
    const rel = new URL(route.request().url()).pathname.replace("/__imp1b_export/", "");
    if (rel === "frame.html") return route.fulfill({ contentType: "text/html", body: `<!doctype html><style>body{margin:0}iframe{border:0;display:block}</style><iframe id=f src="index.html"></iframe>` });
    const data = files.get(rel);
    if (data === undefined) return route.abort();
    const t = rel.endsWith(".html") ? "text/html" : rel.endsWith(".css") ? "text/css" : rel.endsWith(".webp") ? "image/webp" : rel.endsWith(".png") ? "image/png" : rel.endsWith(".jpg") ? "image/jpeg" : "application/octet-stream";
    return route.fulfill({ body: Buffer.from(data), contentType: t });
  });
  await ex.goto(`${host}/__imp1b_export/frame.html`);
  const rows = [];
  await canvas(page).locator("body").evaluate((b) => { const s = b.ownerDocument.createElement("style"); s.id = "acc-no-ph"; s.textContent = 'div[data-ow="image"]{display:none!important}'; b.append(s); });
  for (const device of ["desktop", "tablet", "mobile"]) {
    await page.getByTestId(`device-${device}`).click();
    await page.waitForTimeout(400);
    // The canvas frame's EXACT laid-out width (fractional under browser zoom: innerWidth rounds it).
    let exact = 0;
    await expect.poll(async () => { const w = await page.locator(".ow-canvas iframe.gjs-frame").evaluate((f) => f.getBoundingClientRect().width); const same = w === exact; exact = w; return same; }, { intervals: [300, 300, 500, 1000] }).toBe(true);
    const width = await canvas(page).locator("body").evaluate(() => innerWidth);
    await ex.locator("#f").evaluate((f, w) => { (f as HTMLIFrameElement).style.width = `${w}px`; (f as HTMLIFrameElement).style.height = "1000px"; }, exact);
    const frame = ex.frameLocator("#f");
    await expect.poll(() => ex.locator("#f").evaluate((f) => f.getBoundingClientRect().width)).toBe(exact);
    await expect.poll(() => frame.locator("body").evaluate(() => innerWidth)).toBe(width);
    await frame.locator("body").evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => undefined))));
    await canvas(page).locator("body").evaluate(() => Promise.all([...document.querySelectorAll("img")].map((i) => i.decode().catch(() => undefined))));
    const e = await frame.locator("body").evaluate(measure);
    const c = await canvas(page).locator("body").evaluate(measure);
    let max = 0, compared = 0, images = 0;
    let worst: { id: string; canvas: number[]; export: number[] } | null = null;
    for (const [id, a] of Object.entries(e.out)) {
      const b = c.out[id];
      if (b === undefined || b.length !== a.length) throw new Error(`${label}/${device}: ${id} differs in kind or is missing in the canvas`);
      if (a.length === 6) images++;
      for (let k = 0; k < a.length; k++) {
        const dd = Math.abs(a[k]! - b[k]!);
        if (dd > max) { max = dd; worst = { id, canvas: b, export: a }; }
      }
      compared++;
    }
    rows.push({ device, width, exactWidth: exact, compared, images, maxDelta: max, overflowMatches: e.overflow === c.overflow, worst, docs: { canvas: { vw: c.vw, cw: c.cw, sh: c.sh, ih: c.ih }, export: { vw: e.vw, cw: e.cw, sh: e.sh, ih: e.ih } } });
  }
  await canvas(page).locator("#acc-no-ph").evaluate((s) => s.remove());
  await page.getByTestId("device-desktop").click();
  await ex.close();
  return rows;
}

// ---- 0. prepare (100 %, test-owned) -------------------------------------------------------------
test("prepare: STILL with the approved lossless WebP, and a synthetic site with a shared replaced picture", async () => {
  const { ctx, page } = await zoomedBrowser(1);
  await connectPage(page);
  let d = await openReview(page, [still.archive], still.document);
  const i = await cardIndex(d, /larger than the 1 MiB limit/);
  await d.getByTestId(`iw-ir-lossless-${i}`).click();
  await expect(d.locator(`[data-testid^="iw-ir-proposal-${i}-"]`)).toHaveCount(2, { timeout: 120_000 });
  await d.getByTestId(`iw-ir-proposal-${i}-0`).check();
  await expect.poll(() => d.getByTestId("iw-ir-after").evaluate((x: HTMLImageElement) => x.naturalWidth)).toBe(896);
  await d.getByTestId("iw-ir-approve").click();
  await expect.poll(() => revision(d), { timeout: 60_000 }).toBe(1);
  await ackAll(d);
  await d.getByTestId("iw-name").fill("STILL acceptance");
  await d.getByTestId("iw-confirm").click();
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 180_000 });
  d = await openReview(page, [syntheticZip()], null);
  const s = await cardIndex(d, /2 parts of the page/);
  await d.getByTestId(`iw-ir-all-${s}`).check();
  await d.getByTestId(`iw-ir-file-${s}`).setInputFiles(path.join(FIX, "images/landscape.png"));
  await expect.poll(() => revision(d), { timeout: 60_000 }).toBe(1);
  await ackAll(d);
  await d.getByTestId("iw-name").fill("Synthetic acceptance");
  await d.getByTestId("iw-confirm").click();
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 180_000 });
  await ctx.close();
});

// ---- 1. actual browser zoom -----------------------------------------------------------------------
for (const zoom of [0.75, 1, 1.25, 1.5, 2]) {
  test(`actual browser zoom ${zoom * 100} %: geometry 0 px per editor device, selection, replacement control and a real replacement, import dialog reflow`, async () => {
    const { ctx, page, actual } = await zoomedBrowser(zoom);
    await connectPage(page);
    // Import dialog at this zoom (synthetic): no sideways scrolling, controls reachable.
    await goWebsites(page);
    const overflowOf = () => page.evaluate(() => { const wide = [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest("dialog")).slice(0, 5).map((e) => `${e.tagName}.${(e as HTMLElement).className}`.slice(0, 60)); return { px: document.documentElement.scrollWidth - innerWidth, wide }; });
    const dashboardOverflow = await overflowOf();
    const d = await openReview(page, [syntheticZip()], null);
    const dashboardOverflowWithDialog = await overflowOf();
    expect(dashboardOverflow.px, `dashboard sideways overflow at ${zoom * 100} %: ${dashboardOverflow.wide.join(", ")}`).toBeLessThanOrEqual(0);
    const s = await cardIndex(d, /2 parts of the page/);
    await expect(d.getByTestId(`iw-ir-all-${s}`)).toBeVisible();
    const dialogOverflow = await d.evaluate((el) => { const b = el.querySelector(".ow-dialog__body") as HTMLElement; return b.scrollWidth - b.clientWidth; });
    expect(dialogOverflow).toBeLessThanOrEqual(1);
    // The dialog itself fits the zoomed window (no part of it is off-screen sideways).
    const dialogBox = await d.evaluate((el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, innerWidth }; });
    expect(dialogBox.left).toBeGreaterThanOrEqual(0);
    expect(dialogBox.right).toBeLessThanOrEqual(dialogBox.innerWidth);
    // Playwright's page.screenshot crops a zoomed native window to its CSS size; capture the real
    // rendered window through the DevTools protocol instead (synthetic content only).
    if (zoom === 1 || zoom === 2) {
      const cdp = await ctx.newCDPSession(page);
      const shot = (await cdp.send("Page.captureScreenshot", { format: "png" })) as { data: string };
      writeFileSync(path.join(SHOTS, `zoom-${zoom * 100}-import-review.png`), Buffer.from(shot.data, "base64"));
      await cdp.detach();
    }
    await d.getByRole("button", { name: "Cancel" }).click();
    await goWebsites(page);
    await card(page, "STILL acceptance").getByTestId("site-open").click();
    const img = canvas(page).locator('img[data-ow="image"][data-asset]');
    await expect.poll(() => img.evaluate((x: HTMLImageElement) => x.naturalWidth)).toBe(896);
    const appOverflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(appOverflow, "editor has no sideways overflow").toBeLessThanOrEqual(0);
    const geometry = await geometryAtZoom(ctx, page, await exportFiles(page, "website"), `still@${zoom}`);
    record(`zoom-${zoom * 100}-geometry`, geometry);
    for (const g of geometry) {
      expect(g.maxDelta, `${zoom}/${g.device}`).toBe(0);
      expect(g.overflowMatches).toBe(true);
      expect(g.images).toBe(1);
    }
    // Selection: the overlay sits outside the page flow (the picture does not move or resize).
    // Wait until the canvas is back at its desktop width and stable, then use DOCUMENT coordinates
    // (selecting scrolls the canvas to the element, which changes viewport coordinates only).
    const docRect = () => img.evaluate((x) => { const w = x.ownerDocument.defaultView!; w.scrollTo(0, 0); const r = x.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, w.innerWidth, w.scrollY]; });
    let last = "";
    await expect.poll(async () => { const now = JSON.stringify(await docRect()); const same = now === last; last = now; return same; }, { intervals: [300, 300, 300, 500, 1000] }).toBe(true);
    const before = await docRect();
    await img.click();
    await expect(page.getByTestId("selected-label")).toHaveText("Image");
    expect(await docRect()).toEqual(before);
    expect(await img.evaluate((x) => x.classList.contains("gjs-selected"))).toBe(true);
    // Replacement control: reachable and within the window at this zoom, and it works (not saved).
    const control = page.getByTestId("image-file");
    await control.scrollIntoViewIfNeeded();
    const box = await control.boundingBox();
    expect(box !== null && box.x >= 0 && box.x + box.width <= actual.innerWidth + 1).toBe(true);
    await control.setInputFiles(path.join(FIX, "images/landscape.webp")); // 240 × 160
    await expect(page.getByTestId("status-message")).toContainText("Image added", { timeout: 60_000 });
    await expect.poll(() => img.evaluate((x: HTMLImageElement) => `${x.naturalWidth}x${x.naturalHeight}`)).toBe("240x160");
    await page.screenshot({ path: path.join(OUT, `zoom-${zoom * 100}-editor.png`) });
    record(`zoom-${zoom * 100}`, { actual, geometry, appHorizontalOverflowPx: appOverflow, dialogOverflowPx: dialogOverflow, dialogBox, dashboardOverflow, dashboardOverflowWithDialog, selectionStable: true, replacementWorked: true });
    await ctx.close();
  });
}

// ---- 2. visual and accessibility review ----------------------------------------------------------
const contrastCheck = () => {
  const lin = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
  const lum = (c: number[]) => 0.2126 * lin(c[0]!) + 0.7152 * lin(c[1]!) + 0.0722 * lin(c[2]!);
  const bgOf = (el: Element | null): number[] => {
    for (let n = el as HTMLElement | null; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c[3] ?? 1) >= 0.99) return c; }
    return [255, 255, 255];
  };
  const fails: string[] = [];
  let checked = 0;
  const dialog = document.querySelector("dialog[open]")!;
  const walker = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t; t = walker.nextNode()) {
    const el = t.parentElement!;
    if (!(t.textContent ?? "").trim() || el.closest("[hidden],[aria-hidden='true']") || el.getClientRects().length === 0) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden" || Number(cs.opacity) === 0) continue;
    const fg = parse(cs.color), bg = bgOf(el);
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    const ratio = (a! + 0.05) / (b! + 0.05);
    const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
    checked++;
    if (ratio < (large ? 3 : 4.5)) fails.push(`${el.tagName}.${el.className}:${ratio.toFixed(2)}:${(t.textContent ?? "").trim().slice(0, 30)}`);
  }
  return { checked, fails, background: getComputedStyle(dialog).backgroundColor };
};
test("accessibility and visual review of the import dialog: keyboard, focus, announcements, comparison, shared confirmation, locking, contrast", async () => {
  const { ctx, page } = await zoomedBrowser(1);
  await connectPage(page);
  // Synthetic review: keyboard order stays inside the modal dialog and reaches every control.
  const d = await openReview(page, [syntheticZip()], null);
  await page.screenshot({ path: path.join(SHOTS, "a11y-review-light.png") });
  const names: string[] = [];
  let escaped = false;
  for (let k = 0; k < 80; k++) {
    await page.keyboard.press("Tab");
    const f = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a) return null;
      const e = a as HTMLInputElement;
      const name = (e.labels?.[0]?.textContent ?? "") + (a.getAttribute("aria-label") ?? "") + (a.tagName === "BUTTON" ? a.textContent ?? "" : "");
      const cs = getComputedStyle(a);
      // BODY = focus is in the browser's own toolbar (a native modal cycles through it); any OTHER
      // element outside the dialog would be a real escape into the inert page.
      if (a === document.body || a === document.documentElement) return { inside: false, browserUi: true, name: "(browser toolbar)", tag: "BODY", visibleFocus: true };
      return { inside: Boolean(a.closest("dialog[open]")), browserUi: false, name: name.trim().slice(0, 60), tag: a.tagName, visibleFocus: cs.outlineStyle !== "none" || cs.boxShadow !== "none" };
    });
    if (f === null || (!f.inside && !f.browserUi)) escaped = true;
    if (f) names.push(`${f.tag}:${f.name}:${f.visibleFocus ? "focus-visible" : "NO-FOCUS-STYLE"}`);
  }
  record("a11y-tab-order", names);
  expect(escaped, "keyboard focus never reaches a page control behind the modal dialog").toBe(false);
  for (const want of [/Choose a picture from this computer/, /Use the new picture for all 2/, /Some images are missing|Check what will be different|Images/, /Name of the new website/]) expect(names.some((n) => want.test(n)), `keyboard reaches ${want}`).toBe(true);
  expect(names.filter((n) => n.endsWith("NO-FOCUS-STYLE")), "every focused control shows a focus indicator").toEqual([]);
  // Shared confirmation by keyboard, and the announcement after a change.
  const s = await cardIndex(d, /2 parts of the page/);
  await d.getByTestId(`iw-ir-all-${s}`).focus();
  await page.keyboard.press("Space");
  await expect(d.getByText("All 2 placeholders will change.")).toBeVisible();
  const status = d.getByTestId("iw-ir-status");
  const announcedBefore = (await status.textContent()) ?? "";
  await expect(status).toHaveAttribute("aria-live", "polite");
  await d.getByTestId(`iw-ir-file-${s}`).setInputFiles(path.join(FIX, "images/landscape.png"));
  await expect.poll(() => revision(d), { timeout: 60_000 }).toBe(1);
  await expect(d.getByRole("heading", { name: "Images" })).toBeFocused();
  const announcedAfter = (await status.textContent()) ?? "";
  expect(announcedAfter).not.toBe(announcedBefore);
  const light = await page.evaluate(contrastCheck);
  expect(light.fails, "text contrast (WCAG AA)").toEqual([]);
  await page.screenshot({ path: path.join(SHOTS, "a11y-shared-replaced-light.png") });
  // Persistence locking: while the create request is held, Escape and edits are refused.
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/api/sites/create", async (route) => { await held; await route.fallback(); });
  await ackAll(d);
  await d.getByTestId("iw-name").fill("A11y locking");
  await d.getByTestId("iw-confirm").focus();
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("iw-review")).toHaveAttribute("data-phase", "saving", { timeout: 60_000 });
  await expect(d.getByTestId("iw-saving")).toHaveAttribute("role", "status");
  await page.keyboard.press("Escape");
  await expect(d).toBeVisible();
  await expect(d.getByTestId("iw-name")).toBeDisabled();
  await expect(d.locator('[data-testid^="iw-ir-file-"]')).toHaveCount(await d.locator('[data-testid^="iw-ir-file-"]:disabled').count());
  await page.screenshot({ path: path.join(SHOTS, "a11y-saving-locked.png") });
  release();
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 120_000 });
  await page.unroute("**/api/sites/create");
  // Comparison controls by keyboard (STILL original; private screenshot only).
  const ds = await openReview(page, [still.archive], still.document);
  const i = await cardIndex(ds, /larger than the 1 MiB limit/);
  await ds.getByTestId(`iw-ir-lossless-${i}`).focus();
  await page.keyboard.press("Enter");
  await expect(ds.locator(`[data-testid^="iw-ir-proposal-${i}-"]`)).toHaveCount(2, { timeout: 120_000 });
  await ds.getByTestId(`iw-ir-proposal-${i}-0`).focus();
  await page.keyboard.press("Space");
  await expect(ds.getByTestId("iw-ir-comparison")).toBeVisible();
  await ds.getByTestId("iw-ir-view-fit").focus();
  await page.keyboard.press("ArrowDown");
  await expect(ds.getByTestId("iw-ir-view-pixels")).toBeChecked();
  await expect.poll(() => ds.getByTestId("iw-ir-after").evaluate((x: HTMLImageElement) => Math.round(x.getBoundingClientRect().width))).toBe(896);
  await expect(ds.getByRole("region", { name: "Proposed picture (scrollable)" })).toBeVisible();
  await expect(ds.getByTestId("iw-ir-approve")).not.toHaveAttribute("aria-disabled", "true");
  const cmp = await page.evaluate(contrastCheck);
  expect(cmp.fails).toEqual([]);
  await page.screenshot({ path: path.join(OUT, "a11y-comparison-still.png") });
  await ds.getByRole("button", { name: "Cancel" }).click();
  await ctx.close();
  // Dark OS preference: the app defines one (light) theme; it must render the same accessible colours.
  const dark = await zoomedBrowser(1, "dark");
  await connectPage(dark.page);
  const dd = await openReview(dark.page, [syntheticZip()], null);
  const darkResult = await dark.page.evaluate(contrastCheck);
  expect(darkResult.fails).toEqual([]);
  expect(darkResult.background).toBe(light.background);
  await dark.page.screenshot({ path: path.join(SHOTS, "a11y-review-dark-preference.png") });
  await dd.getByRole("button", { name: "Cancel" }).click();
  await dark.ctx.close();
  record("a11y", { tabStops: names.length, names, contrastChecked: light.checked + cmp.checked + darkResult.checked, contrastFailures: 0, darkTheme: "not defined by the app; dark OS preference renders the same light theme", announcedBefore, announcedAfter });
});

// ---- 3. interruption and reload --------------------------------------------------------------------
test("reload during staging: nothing is written; reload after the create reached the launcher: exactly ONE website with the exact frozen content", async () => {
  const { ctx, page } = await zoomedBrowser(1);
  const before = (await sitesOf()).length;
  await connectPage(page);
  let d = await openReview(page, [syntheticZip()], null);
  let s = await cardIndex(d, /2 parts of the page/);
  await d.getByTestId(`iw-ir-file-${s}`).setInputFiles(path.join(FIX, "images/landscape.png"));
  await expect.poll(() => revision(d), { timeout: 60_000 }).toBe(1);
  await page.reload();
  expect((await sitesOf()).length).toBe(before); // a reloaded staged review writes nothing
  await connectPage(page);
  // The create request reaches the launcher, then the page is reloaded before the reply.
  d = await openReview(page, [syntheticZip()], null);
  s = await cardIndex(d, /2 parts of the page/);
  await d.getByTestId(`iw-ir-all-${s}`).check();
  await d.getByTestId(`iw-ir-file-${s}`).setInputFiles(path.join(FIX, "images/landscape.jpg"));
  await expect.poll(() => revision(d), { timeout: 60_000 }).toBe(1);
  await ackAll(d);
  await d.getByTestId("iw-name").fill("Reloaded mid-create");
  let reached = false;
  await page.route("**/api/sites/create", async (route) => { await route.fetch(); reached = true; await new Promise(() => undefined); });
  await d.getByTestId("iw-confirm").click();
  await expect.poll(() => reached, { timeout: 60_000 }).toBe(true);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  const after = (await sitesOf()).filter((x) => x.name === "Reloaded mid-create");
  expect(after).toHaveLength(1);
  // Exact persisted content: the frozen candidate's picture on both shared placeholders, one asset.
  await connectPage(page);
  await goWebsites(page);
  await card(page, "Reloaded mid-create").getByTestId("site-open").click();
  const rb = await readBackup(new Uint8Array(readFileSync(await exportFiles(page, "project"))));
  expect(rb.ok).toBe(true);
  if (!rb.ok) return;
  const jpg = new Uint8Array(readFileSync(path.join(FIX, "images/landscape.jpg")));
  expect(rb.content.assets.map((a) => a.sha256)).toEqual([sha(jpg)]);
  expect((JSON.stringify(rb.content.project.data).match(new RegExp(sha(jpg), "g")) ?? []).length).toBe(2);
  record("reload", { stagingReloadWrites: 0, midCreateReload: { websites: 1, assets: 1, references: 2 } });
  await ctx.close();
});
test("launcher killed after the commit: 'could not confirm', restart, reconnect in place, Check finds the ONE website; the frozen review cannot be changed meanwhile", async () => {
  const { ctx, page } = await zoomedBrowser(1);
  await connectPage(page);
  const d = await openReview(page, [syntheticZip()], null);
  await ackAll(d);
  await d.getByTestId("iw-name").fill("Launcher killed after commit");
  await page.route("**/api/sites/create", async (route) => {
    await route.fetch();
    await A.stop("SIGKILL");
    await route.abort("connectionreset");
  });
  await d.getByTestId("iw-confirm").click();
  await expect(d.getByTestId("import-failed")).toBeVisible({ timeout: 60_000 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // Frozen: no edits, no name change, no close while the outcome is unknown.
  await expect(d.getByTestId("iw-name")).toBeDisabled();
  for (const f of await d.locator('[data-testid^="iw-ir-file-"]').all()) await expect(f).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(d).toBeVisible();
  for (const p of A.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  A = await LauncherProcess.start(stateA, portA, [...netArgs, "--site-import"]);
  const outcome = await d.getByTestId("import-failed").getAttribute("data-outcome");
  expect(outcome).toBe("unknown");
  // The restarted launcher ended this window's session: Check reports it and offers Reconnect.
  await d.getByTestId("import-check").click();
  await expect(d.getByTestId("import-failed")).toHaveAttribute("data-outcome", "disconnected", { timeout: 60_000 });
  await d.getByTestId("import-reconnect").click();
  await page.getByTestId("reconnect-link").fill(await A.newLaunchUrl());
  await page.getByTestId("reconnect-confirm").click();
  // Reconnected in place: the unknown outcome is checked first and the ONE website opens.
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  const n = (await sitesOf()).filter((x) => x.name === "Launcher killed after commit").length;
  expect(n).toBe(1);
  record("launcher-killed", { outcomeShown: outcome, websites: n });
  await ctx.close();
});
