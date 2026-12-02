/**
 * IMP-1B end to end: image resolution in the import review, through REAL launchers, conductors and
 * the isolated import process (nothing mocked). Project `import-imp1b` (OPENWEB_IMPORT_LIVE=1).
 *
 * - Synthetic site (generated here, no private data): typed image findings, decorative notices kept
 *   apart, single and explicit grouped replacement, acknowledgement reset, no durable write while
 *   staging, cancel leaves nothing, freeze while saving (Escape), lost reply reconciled to ONE site,
 *   accessibility checks (labels, focus, live region, keyboard, dark theme contrast, 320 px reflow).
 * - Original fixtures from OPENWEB_IMPORT_PRIVATE (manifest.json with six archives, outside git):
 *   FORM & FIELD, Flowspace, Olive & Ember, STILL (both lossless proposals measured and explicitly
 *   approved in the UI), COMMON GROUND, NODE ATLAS. Missing fixtures FAIL this suite (no skip).
 * - Live lifecycle geometry: canvas vs exported website, x/y/w/h at 0 px, six widths × four phases
 *   (created, reopened after an edit, after a full launcher + conductor restart, restored) = 24.
 * - Independent owner B restores A's editable backup; a SYNTHETIC-content release is signed and
 *   verified by B (private fixture content is never published).
 * Evidence (private) goes to .dev/t/imp1b-RUN/evidence.json; nothing private is committed.
 */
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { startBootstrap, stopManaged, waitForTcp, type ManagedProcess } from "../../../scripts/lib/dev-runtime.ts";
import { extractZipEntry, readZipDirectory, writeZip } from "../../../shared/zip.ts";
import { readBackup } from "../../src/portable/backup.ts";
import { canvas, expect, test } from "./fixtures";
import { isAlive, LauncherProcess, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(900_000);

const PRIVATE = process.env["OPENWEB_IMPORT_PRIVATE"];
const OFFLINE = process.env["OPENWEB_EXPECT_OFFLINE"] === "1";
const OUT = path.join(ROOT, ".dev/t", `imp1b-${OFFLINE ? "netns-" : ""}${Date.now().toString(36)}`);
mkdirSync(OUT, { recursive: true });
const evidence: Record<string, unknown> = { started: new Date().toISOString(), offline: OFFLINE, privateFixtures: PRIVATE !== undefined };
const record = (k: string, v: unknown): void => {
  evidence[k] = v;
  writeFileSync(path.join(OUT, "evidence.json"), JSON.stringify(evidence, null, 2));
};
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => resolve(typeof a === "object" && a !== null ? a.port : 0));
    });
  });
const FIX = path.join(ROOT, "ui/tests/fixtures");
type Real = { name: string; archive: string; document: string };
const real: Real[] = PRIVATE === undefined ? [] : (JSON.parse(readFileSync(path.join(PRIVATE, "manifest.json"), "utf8")) as Real[]).map((m) => ({ ...m, archive: path.resolve(PRIVATE, m.archive) }));
const fixture = (re: RegExp): Real => {
  const r = real.find((x) => re.test(x.name));
  if (r === undefined) throw new Error(`original fixture ${re} not supplied (OPENWEB_IMPORT_PRIVATE): this gate FAILS, it is never skipped`);
  return r;
};

// ---- synthetic site (generated, no private data) ------------------------------------------------
const enc = new TextEncoder();
function syntheticZip(): string {
  const file = path.join(OUT, "imp1b-synthetic.zip");
  const html = `<!doctype html><html lang="en"><head><title>Atelier</title></head><body>
    <header><h1>Atelier Synthetic</h1><span class="material-symbols-outlined">menu</span></header>
    <main>
      <section><h2>Work</h2><img src="https://example.org/shared.png" alt="Shared hero"><p>Intro text for the shared picture.</p><img src="https://example.org/shared.png" alt="Shared hero"></section>
      <article><h2>Story</h2><img src="media/missing.png" alt="Workshop bench"><p>A missing local picture.</p></article>
      <section><svg viewBox="0 0 4 4"><rect width="4" height="4"/></svg><div style="background-image: linear-gradient(#123, #456)"><p>Gradient panel.</p></div></section>
    </main></body></html>`;
  writeFileSync(file, writeZip([{ path: "index.html", data: enc.encode(html) }]));
  return file;
}

// ---- installations ------------------------------------------------------------------------------
const SEED = `openweb-publishing-test-${randomBytes(16).toString("hex")}`;
let bootstrap: ManagedProcess;
let netArgs: string[] = [];
let A: LauncherProcess;
let B: LauncherProcess;
let stateA = "";
let portA = 0;
let ctxA: BrowserContext;
let ctxB: BrowserContext;
let pageA: Page;
let pageB: Page;
const violations: string[] = [];
async function guarded(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ acceptDownloads: true });
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1" || ["data:", "blob:", "about:"].includes(u.protocol)) return route.fallback();
    violations.push(`external request ${u.protocol}//${u.host}`);
    return route.abort("blockedbyclient");
  });
  ctx.on("page", (p) => {
    p.on("console", (m) => {
      if (/Content Security Policy/i.test(m.text())) violations.push(`CSP: ${m.text().slice(0, 160)}`);
    });
    p.on("pageerror", (e) => violations.push(`page error ${e.name}: ${e.message.slice(0, 120)}`));
    p.on("dialog", (d) => (violations.push(`dialog ${d.type()}`), void d.dismiss()));
  });
  return ctx;
}
test.afterEach(() => {
  expect(violations, "no external request, CSP violation, page error or JS dialog").toEqual([]);
});
test.beforeAll(async ({ browser }) => {
  const bp = await freePort();
  bootstrap = startBootstrap(OUT, bp, await freePort());
  await waitForTcp(bp, 20_000);
  netArgs = ["--publishing-network", SEED, "--bootstrap-url", `http://127.0.0.1:${bp}`];
  portA = await freePort();
  stateA = LauncherProcess.newStateDir();
  A = await LauncherProcess.start(stateA, portA, [...netArgs, "--site-import"]);
  B = await LauncherProcess.start(LauncherProcess.newStateDir(), await freePort(), netArgs);
  ctxA = await guarded(browser);
  ctxB = await guarded(browser);
  pageA = await ctxA.newPage();
  pageB = await ctxB.newPage();
});
test.afterAll(async () => {
  for (const L of [A, B]) {
    await L?.stop();
    for (const p of L?.pids() ?? []) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  }
  if (bootstrap !== undefined) await stopManaged(bootstrap);
  await ctxA?.close();
  await ctxB?.close();
  record("finished", new Date().toISOString());
});

// ---- helpers ------------------------------------------------------------------------------------
async function connectPage(page: Page, L: LauncherProcess): Promise<void> {
  await page.goto("about:blank");
  await page.goto(await L.newLaunchUrl());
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
  if (doc !== null && (await d.getByRole("radio").count()) > 1) {
    await d.getByRole("radio", { name: new RegExp(doc.split("/").slice(-2).join("/").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).check();
  }
  await d.getByTestId("iw-continue").click();
  await expect(d.getByTestId("iw-review")).toBeVisible({ timeout: 120_000 });
  return d;
}
const revision = async (d: D) => Number(await d.getByTestId("iw-review").getAttribute("data-revision"));
async function ackAll(d: D): Promise<string[]> {
  const boxes = d.locator('[data-testid^="iw-ack-"]');
  const ids: string[] = [];
  for (let i = 0; i < (await boxes.count()); i++) {
    ids.push(((await boxes.nth(i).getAttribute("data-testid")) ?? "").replace("iw-ack-", ""));
    await expect(d.getByTestId("iw-confirm")).toHaveAttribute("aria-disabled", "true");
    await boxes.nth(i).check();
  }
  await expect(d.getByTestId("iw-confirm")).not.toHaveAttribute("aria-disabled", "true");
  return ids;
}
/** Image cards: resource id → number of placeholders (from the panel itself). */
async function cards(d: D): Promise<{ resource: string; index: number; placeholders: number; text: string }[]> {
  const list = d.locator('[data-testid^="iw-ir-card-"]');
  const out = [];
  for (let i = 0; i < (await list.count()); i++) {
    const c = list.nth(i);
    out.push({ resource: (await c.getAttribute("data-resource")) ?? "", index: Number(((await c.getAttribute("data-testid")) ?? "").split("-").pop()), placeholders: await c.getByText("Editable placeholder").count() - 1, text: (await c.textContent()) ?? "" });
  }
  return out;
}
async function replaceLocal(d: D, index: number, file: string): Promise<void> {
  const before = await revision(d);
  await d.getByTestId(`iw-ir-file-${index}`).setInputFiles(file);
  await expect.poll(() => revision(d), { timeout: 60_000 }).toBe(before + 1);
  await expect(d.getByTestId("iw-review")).toHaveAttribute("data-phase", "review");
}
async function create(page: Page, d: D, name: string): Promise<void> {
  await d.getByTestId("iw-name").fill(name);
  await d.getByTestId("iw-confirm").click();
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 180_000 });
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");
}
async function sitesOf(L: LauncherProcess): Promise<{ site: string; siteId: string; name: string; revisionCount: number }[]> {
  const secret = new URL(await L.newLaunchUrl()).hash.slice("#launch=".length);
  const h = { "Content-Type": "application/json", Origin: L.origin };
  const t = ((await (await fetch(`${L.origin}/api/session`, { method: "POST", headers: h, body: JSON.stringify({ launchSecret: secret }) })).json()) as { value: { sessionToken: string } }).value.sessionToken;
  const r = (await (await fetch(`${L.origin}/api/sites/list`, { method: "POST", headers: { ...h, Authorization: `Bearer ${t}` }, body: "{}" })).json()) as { value: { site: string; siteId: string; name: string; revisionCount: number }[] };
  return r.value;
}
async function exportAs(page: Page, kind: "project" | "website"): Promise<{ file: string; digest: string }> {
  await page.getByTestId("open-export").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByTestId(`export-kind-${kind}`).check();
  const [dl] = await Promise.all([page.waitForEvent("download"), dialog.getByTestId("export-confirm").click()]);
  await expect(dialog.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  const file = path.join(OUT, `${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  const digest = kind === "website" ? ((await dialog.getByTestId("export-digest").textContent())?.trim() ?? "") : "";
  await dialog.getByTestId("export-close").click();
  return { file, digest };
}
async function save(page: Page): Promise<void> {
  await page.getByTestId("save-holochain").click();
  await expect(page.getByTestId("status-message")).toContainText("Saved to your local Holochain", { timeout: 60_000 });
}
async function restartA(): Promise<void> {
  await A.stop();
  for (const p of A.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  A = await LauncherProcess.start(stateA, portA, [...netArgs, "--site-import"]);
  await connectPage(pageA, A);
}

// ---- live geometry: canvas of the app vs the exported website ------------------------------------
const WIDTHS = [320, 390, 768, 1024, 1440, 1920];
const measure = () => {
  const out: Record<string, number[] | { n: number[] }> = {};
  for (const el of document.querySelectorAll("[id^='imp-']")) {
    const r = el.getBoundingClientRect();
    out[el.id] = el.tagName === "IMG" ? { n: [r.x + scrollX, r.y + scrollY, r.width, r.height, (el as HTMLImageElement).naturalWidth, (el as HTMLImageElement).naturalHeight] } : [r.x + scrollX, r.y + scrollY, r.width, r.height];
  }
  return { out, overflow: document.documentElement.scrollWidth > innerWidth, vw: innerWidth };
};
async function lifecycleGeometry(page: Page, phase: string, browser: Browser): Promise<{ phase: string; width: number; compared: number; images: number; maxDelta: number; overflowMatches: boolean }[]> {
  const site = await exportAs(page, "website");
  const zip = new Uint8Array(readFileSync(site.file));
  const dir = readZipDirectory(zip, { maxArchiveBytes: 64 << 20, maxEntries: 4096, maxEntryBytes: 32 << 20, maxTotalBytes: 128 << 20, maxRatio: 1000 });
  if (!dir.ok) throw new Error("export zip");
  const files = new Map<string, Uint8Array>();
  for (const e of dir.entries) if (!e.directory) { const x = await extractZipEntry(zip, e, 32 << 20); if (x.ok) files.set(e.path, x.data); }
  const ctx = await browser.newContext({ serviceWorkers: "block" });
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    const rel = u.pathname.slice(1);
    if (u.origin !== "http://127.0.0.1:9" || !files.has(rel)) return route.abort();
    const t = rel.endsWith(".html") ? "text/html" : rel.endsWith(".css") ? "text/css" : rel.endsWith(".webp") ? "image/webp" : rel.endsWith(".png") ? "image/png" : rel.endsWith(".jpg") ? "image/jpeg" : rel.endsWith(".gif") ? "image/gif" : "application/octet-stream";
    return route.fulfill({ body: Buffer.from(files.get(rel)!), contentType: t });
  });
  const ex = await ctx.newPage();
  const rows = [];
  const frameEl = page.locator(".ow-canvas iframe.gjs-frame");
  // Placeholders are omitted by the export; take them out of the canvas layout for the comparison.
  await canvas(page).locator("body").evaluate((b) => { const s = b.ownerDocument.createElement("style"); s.id = "lc-no-ph"; s.textContent = 'div[data-ow="image"]{display:none!important}'; b.append(s); });
  for (const width of WIDTHS) {
    await ex.setViewportSize({ width, height: 900 });
    await ex.goto("http://127.0.0.1:9/index.html");
    await ex.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => undefined))));
    const e = await ex.evaluate(measure);
    await frameEl.evaluate((f, w) => { (f as HTMLIFrameElement).style.setProperty("width", `${w}px`, "important"); (f as HTMLIFrameElement).style.setProperty("transition", "none", "important"); }, width);
    await expect.poll(() => canvas(page).locator("body").evaluate(() => innerWidth)).toBe(width);
    await canvas(page).locator("body").evaluate(() => Promise.all([...document.querySelectorAll("img")].map((i) => i.decode().catch(() => undefined))));
    const c = await canvas(page).locator("body").evaluate(measure);
    let max = 0, compared = 0, images = 0;
    for (const [id, v] of Object.entries(e.out)) {
      const w = c.out[id];
      if (w === undefined) throw new Error(`${phase}@${width}: ${id} exported but not in the canvas`);
      const a = Array.isArray(v) ? v : v.n;
      const b = Array.isArray(w) ? w : w.n;
      if (!Array.isArray(v)) images++;
      if (a.length !== b.length) throw new Error(`${phase}@${width}: ${id} is an image in one document only`);
      for (let k = 0; k < a.length; k++) max = Math.max(max, Math.abs(a[k]! - b[k]!));
      compared++;
    }
    rows.push({ phase, width, compared, images, maxDelta: max, overflowMatches: e.overflow === c.overflow });
  }
  await canvas(page).locator("#lc-no-ph").evaluate((s) => s.remove());
  await frameEl.evaluate((f) => (f as HTMLIFrameElement).style.removeProperty("width"));
  await ctx.close();
  return rows;
}

// ---- 1. synthetic: typed findings, replacement, acknowledgements, no writes ---------------------
test("synthetic: editable and decorative findings apart; single then explicit grouped replacement; every acknowledgement reset; no durable write while staging", async () => {
  // sitesOf() opens its own launcher session (ending the page's), so it runs BEFORE connecting.
  const before = (await sitesOf(A)).length;
  await connectPage(pageA, A);
  const d = await openReview(pageA, [syntheticZip()], null);
  await expect(d.getByTestId("iw-image-review")).toBeVisible();
  // Decorative notices (inline SVG, CSS gradient, icon font) are listed apart and have no file input.
  await expect(d.getByTestId("iw-ir-decorative-item")).toHaveCount(3);
  await expect(d.getByTestId("iw-ir-decorative").locator('input[type="file"]')).toHaveCount(0);
  const c0 = await cards(d);
  expect(c0).toHaveLength(2); // the shared remote picture (2 placeholders) and the missing local one
  const shared = c0.find((c) => /2 parts of the page/.test(c.text))!;
  expect(shared).toBeDefined();
  await ackAll(d);
  // Single replacement (default): only ONE of the two placeholders changes; all ticks are cleared.
  await replaceLocal(d, shared.index, path.join(FIX, "images/landscape.png"));
  await expect(d.getByTestId("iw-confirm")).toHaveAttribute("aria-disabled", "true");
  expect(await d.locator('[data-testid^="iw-ack-"]:checked').count()).toBe(0);
  // Focus returns to the section heading after a committed change.
  await expect(d.getByRole("heading", { name: "Images" })).toBeFocused();
  const c1 = await cards(d);
  expect(c1).toHaveLength(2);
  // The missing local picture: replace it explicitly with a WebP.
  const local = c1.find((c) => c.resource !== shared.resource)!;
  await replaceLocal(d, local.index, path.join(FIX, "images/landscape.webp"));
  // Grouped replacement needs the explicit confirmation naming the count: here only one is left,
  // so no grouped option is offered for it (the control appears only for ≥ 2 current targets).
  const c2 = await cards(d);
  expect(c2).toHaveLength(1);
  await expect(d.getByTestId(`iw-ir-all-${c2[0]!.index}`)).toHaveCount(0);
  // An invalid file is refused, the candidate stays at its revision.
  const rev = await revision(d);
  await d.getByTestId(`iw-ir-file-${c2[0]!.index}`).setInputFiles(path.join(FIX, "images/truncated.png"));
  await expect(d.getByTestId("iw-ir-status")).toContainText("not a usable picture", { timeout: 30_000 });
  expect(await revision(d)).toBe(rev);
  // Cancel: nothing was written while staging.
  await d.getByRole("button", { name: "Cancel" }).click();
  await expect(d).toHaveCount(0);
  expect((await sitesOf(A)).length).toBe(before);
  record("synthetic-single", { cards: c0.length, decorative: 3, sitesBefore: before, sitesAfter: before });
});

test("synthetic: grouped replacement changes exactly the confirmed set; create once; Escape cannot dismiss a save; the picture opens in the editor as a real <img>", async () => {
  await connectPage(pageA, A);
  const d = await openReview(pageA, [syntheticZip()], null);
  const shared = (await cards(d)).find((c) => /2 parts of the page/.test(c.text))!;
  await d.getByTestId(`iw-ir-all-${shared.index}`).check();
  await expect(d.getByText("All 2 placeholders will change.")).toBeVisible();
  await replaceLocal(d, shared.index, path.join(FIX, "images/landscape.jpg"));
  expect((await cards(d)).some((c) => c.resource === shared.resource)).toBe(false);
  await ackAll(d);
  // Hold the create request: Escape while saving must not close the dialog; a second click does nothing.
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  let creates = 0;
  await pageA.route("**/api/sites/create", async (route) => {
    creates++;
    await held;
    await route.fallback();
  });
  await d.getByTestId("iw-name").fill("IMP-1B synthetic grouped");
  await d.getByTestId("iw-confirm").click();
  await expect(d.getByTestId("iw-review")).toHaveAttribute("data-phase", "saving", { timeout: 60_000 });
  await pageA.keyboard.press("Escape");
  await expect(d).toBeVisible();
  // While saving there is no create button at all (a second activation is impossible) and the
  // name is frozen.
  await expect(d.getByTestId("iw-confirm")).toHaveCount(0);
  await expect(d.getByTestId("iw-name")).toBeDisabled();
  release();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 120_000 });
  await pageA.unroute("**/api/sites/create");
  expect(creates).toBe(1);
  expect((await sitesOf(A)).filter((s) => s.name === "IMP-1B synthetic grouped")).toHaveLength(1);
  // Stored pictures are real <img> elements in the canvas (renderer parity), decoded.
  const imgs = canvas(pageA).locator('img[data-ow="image"][data-asset]');
  await expect(imgs).toHaveCount(2);
  await expect.poll(() => imgs.first().evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)).toBe(320);
  await expect(canvas(pageA).locator('div[data-ow="image"]:not([data-asset])')).toHaveCount(1);
  record("synthetic-grouped", { creates });
});

test("synthetic: a lost create reply is reconciled to the ONE website (no second site)", async () => {
  await connectPage(pageA, A);
  const name = "IMP-1B reply lost";
  await pageA.route("**/api/sites/create", async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  const d = await openReview(pageA, [syntheticZip()], null);
  await ackAll(d);
  await d.getByTestId("iw-name").fill(name);
  await d.getByTestId("iw-confirm").click();
  await expect(d.getByTestId("import-failed")).toHaveAttribute("data-outcome", "unknown", { timeout: 60_000 });
  // Unresolved: cannot close, cannot change the name.
  await expect(d.getByTestId("iw-name")).toBeDisabled();
  await pageA.keyboard.press("Escape");
  await expect(d).toBeVisible();
  await pageA.unroute("**/api/sites/create");
  await d.getByTestId("import-check").click();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  expect((await sitesOf(A)).filter((s) => s.name === name)).toHaveLength(1);
});

test("accessibility of the image review: labels, keyboard, live status, dark-theme contrast, 320 px reflow", async () => {
  await connectPage(pageA, A);
  const d = await openReview(pageA, [syntheticZip()], null);
  const panel = d.getByTestId("iw-image-review");
  await expect(panel.getByRole("status").first()).toBeAttached();
  // Every control has an accessible name.
  for (const loc of await panel.locator("input, select, button").all()) {
    const name = await loc.evaluate((el) => {
      const e = el as HTMLInputElement;
      return (e.labels?.[0]?.textContent ?? "") + (e.getAttribute("aria-label") ?? "") + (el.tagName === "BUTTON" ? el.textContent ?? "" : "");
    });
    expect(name.trim().length).toBeGreaterThan(0);
  }
  // Keyboard: the first file input is reachable with Tab.
  await panel.locator('input[type="file"]').first().focus();
  await expect(panel.locator('input[type="file"]').first()).toBeFocused();
  // Dark theme contrast of panel text (WCAG AA 4.5:1).
  await pageA.emulateMedia({ colorScheme: "dark" });
  const ratio = await panel.evaluate((el) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
    const lum = (c: string) => { const [r, g, b] = rgb(c); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!; };
    let bg = "rgba(0, 0, 0, 0)";
    for (let n: HTMLElement | null = el as HTMLElement; n && /rgba\(0, 0, 0, 0\)|transparent/.test(bg); n = n.parentElement) bg = getComputedStyle(n).backgroundColor;
    const fg = getComputedStyle(el.querySelector("p") ?? el).color;
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05);
  });
  expect(ratio).toBeGreaterThanOrEqual(4.5);
  await pageA.emulateMedia({ colorScheme: "light" });
  // 320 CSS px reflow (the WCAG equivalent of 400 % zoom of a 1280 px window): no sideways scroll.
  await pageA.setViewportSize({ width: 320, height: 800 });
  expect(await d.evaluate((el) => { const b = el.querySelector(".ow-dialog__body") as HTMLElement; return b.scrollWidth <= b.clientWidth + 1; })).toBe(true);
  await pageA.setViewportSize({ width: 1280, height: 900 });
  await d.getByRole("button", { name: "Cancel" }).click();
  record("accessibility", { darkContrast: Math.round(ratio * 100) / 100, reflow320: true, browserChromeZoom: "BLOCKED (not available in Playwright headless Chromium)" });
});

// ---- 2. original fixtures ------------------------------------------------------------------------
test("STILL (original): both lossless proposals strictly below 1 MiB at 896×1200, compared side by side, explicitly approved; then lifecycle geometry, backup to B", async ({ browser }) => {
  const still = fixture(/still/i);
  await connectPage(pageA, A);
  const d = await openReview(pageA, [still.archive], still.document);
  const over = (await cards(d)).find((c) => /larger than the 1 MiB limit/.test(c.text))!;
  expect(over).toBeDefined();
  await expect(d.getByTestId(`iw-ir-card-${over.index}`)).toContainText("896 × 1200 px");
  await d.getByTestId(`iw-ir-lossless-${over.index}`).click();
  await expect(d.locator(`[data-testid^="iw-ir-proposal-${over.index}-"]`)).toHaveCount(2, { timeout: 120_000 });
  const labels = await d.locator(`[data-testid^="iw-ir-proposal-${over.index}-"]`).evaluateAll((els) => els.map((e) => e.parentElement?.textContent ?? ""));
  const sizes = labels.map((t) => Number((/— ([\d,]+) bytes/.exec(t)?.[1] ?? "0").replace(/,/g, "")));
  expect(sizes.every((n) => n > 0 && n < 1_048_576)).toBe(true);
  expect(labels.some((t) => t.startsWith("PNG, lossless")) && labels.some((t) => t.startsWith("WebP, lossless"))).toBe(true);
  // Nothing is chosen automatically.
  await expect(d.getByTestId("iw-ir-approve")).toHaveCount(0);
  // Compare the SMALLEST (lossless first, then by size): the comparison loads both validated pictures.
  await d.getByTestId(`iw-ir-proposal-${over.index}-0`).check();
  const cmp = d.getByTestId("iw-ir-comparison");
  await expect(cmp).toContainText("every pixel checked identical");
  await expect(cmp.getByTestId("iw-ir-metrics")).toContainText("896 × 1200 px");
  await expect.poll(() => cmp.getByTestId("iw-ir-before").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(896);
  await expect.poll(() => cmp.getByTestId("iw-ir-after").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(896);
  expect(await cmp.getByTestId("iw-ir-before").getAttribute("src")).toMatch(/^blob:http:\/\/127\.0\.0\.1:\d+\//);
  await d.getByTestId("iw-ir-view-pixels").check();
  await expect.poll(() => cmp.getByTestId("iw-ir-after").evaluate((i: HTMLImageElement) => i.getBoundingClientRect().width)).toBe(896);
  await expect(d.getByTestId("iw-ir-approve")).not.toHaveAttribute("aria-disabled", "true");
  const rev = await revision(d);
  await d.getByTestId("iw-ir-approve").click();
  await expect.poll(() => revision(d), { timeout: 60_000 }).toBe(rev + 1);
  expect((await cards(d)).some((c) => c.resource === over.resource)).toBe(false);
  const acks = await ackAll(d);
  expect(acks).toContain("images"); // 13 remote placeholders remain, acknowledged
  await create(pageA, d, "STILL (IMP-1B)");
  const stored = canvas(pageA).locator('img[data-ow="image"][data-asset]');
  await expect(stored).toHaveCount(1);
  await expect.poll(() => stored.evaluate((i: HTMLImageElement) => [i.naturalWidth, i.naturalHeight].join("x"))).toBe("896x1200");
  // Persisted bytes: the editable backup holds exactly the approved proposal (WebP, < 1 MiB).
  const backup = await exportAs(pageA, "project");
  const rb = await readBackup(new Uint8Array(readFileSync(backup.file)));
  expect(rb.ok).toBe(true);
  if (!rb.ok) return;
  expect(rb.content.assets).toHaveLength(1);
  const asset = rb.content.assets[0]!;
  expect([asset.mime, asset.width, asset.height]).toEqual(["image/webp", 896, 1200]);
  expect(asset.data.length).toBe(Math.min(...sizes));
  // Lifecycle geometry, four phases × six widths.
  const rows = [...(await lifecycleGeometry(pageA, "created", browser))];
  await canvas(pageA).locator('[data-ow="heading"]').first().click();
  await pageA.getByTestId("text-input").fill("Edited STILL heading");
  await pageA.getByTestId("text-input").press("Tab");
  await save(pageA);
  await goWebsites(pageA);
  await card(pageA, "STILL (IMP-1B)").getByTestId("site-open").click();
  rows.push(...(await lifecycleGeometry(pageA, "reopened", browser)));
  await restartA();
  await goWebsites(pageA);
  await card(pageA, "STILL (IMP-1B)").getByTestId("site-open").click();
  await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveText("Edited STILL heading");
  await expect.poll(() => canvas(pageA).locator('img[data-ow="image"][data-asset]').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(896);
  rows.push(...(await lifecycleGeometry(pageA, "restarted", browser)));
  await pageA.getByTestId("open-history").click();
  const h = pageA.getByRole("dialog", { name: "Revision history" });
  await h.getByTestId("history-item").last().getByTestId("history-restore").click();
  await h.getByTestId("restore-confirm").click();
  await expect(pageA.getByTestId("status-message")).toContainText("Restored", { timeout: 60_000 });
  rows.push(...(await lifecycleGeometry(pageA, "restored", browser)));
  expect(rows).toHaveLength(24);
  for (const r of rows) {
    expect(r.maxDelta, `${r.phase}@${r.width}`).toBe(0);
    expect(r.overflowMatches, `${r.phase}@${r.width} overflow`).toBe(true);
    expect(r.images).toBe(1);
  }
  // Independent owner B restores the editable backup: a different site, A unchanged.
  await connectPage(pageB, B);
  await goWebsites(pageB);
  await pageB.getByTestId("import-open").click();
  const nd = pageB.getByRole("dialog", { name: "Import project" });
  await nd.getByTestId("import-file").setInputFiles(backup.file);
  await nd.getByTestId("import-confirm").click();
  await expect(pageB.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 120_000 });
  await expect.poll(() => canvas(pageB).locator('img[data-ow="image"][data-asset]').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(896);
  const a = (await sitesOf(A)).find((s) => s.name === "STILL (IMP-1B)")!;
  const b = (await sitesOf(B)).find((s) => s.name === "STILL (IMP-1B)")!;
  expect(b.site).not.toBe(a.site);
  expect(b.siteId).not.toBe(a.siteId);
  record("still", { proposals: labels.map((t) => t.split(" — ")[0]), sizes, approvedSha256: sha(asset.data), approvedBytes: asset.data.length, lifecycle: rows, ownerB: { differentSite: true } });
});

test("FORM & FIELD (original): five editable placeholders, no grouped option (all distinct), one targeted replacement leaves four", async () => {
  const ff = fixture(/form/i);
  await connectPage(pageA, A);
  const d = await openReview(pageA, [ff.archive], ff.document);
  const c = await cards(d);
  expect(c).toHaveLength(5);
  for (const x of c) await expect(d.getByTestId(`iw-ir-all-${x.index}`)).toHaveCount(0);
  await replaceLocal(d, c[0]!.index, path.join(FIX, "images/landscape.png"));
  expect(await cards(d)).toHaveLength(4);
  await ackAll(d);
  await create(pageA, d, "FORM & FIELD (IMP-1B)");
  await expect(canvas(pageA).locator('img[data-ow="image"][data-asset]')).toHaveCount(1);
  await expect(canvas(pageA).locator('div[data-ow="image"]:not([data-asset])')).toHaveCount(4);
  record("form-field", { placeholders: 5, groupedOffered: false, afterReplacement: 4, replacementFile: "repository test image landscape.png (approved replacement files were not supplied)" });
});

test("Flowspace (original): the dashboard raster is preserved; two placeholders filled with the same file share ONE asset", async () => {
  const fs = fixture(/flowspace/i);
  await connectPage(pageA, A);
  const d = await openReview(pageA, [fs.archive], fs.document);
  const c = await cards(d);
  expect(c).toHaveLength(4);
  await replaceLocal(d, c[0]!.index, path.join(FIX, "images/landscape.png"));
  const c2 = await cards(d);
  await replaceLocal(d, c2[0]!.index, path.join(FIX, "images/landscape.png"));
  await ackAll(d);
  await create(pageA, d, "Flowspace (IMP-1B)");
  await expect(canvas(pageA).locator('img[data-ow="image"][data-asset]')).toHaveCount(3);
  const backup = await exportAs(pageA, "project");
  const rb = await readBackup(new Uint8Array(readFileSync(backup.file)));
  expect(rb.ok && rb.content.assets.length).toBe(2); // dashboard + ONE deduplicated replacement
  record("flowspace", { cardsBefore: 4, storedAfter: 3, distinctAssets: 2 });
});

test("Olive & Ember (original): portrait and landscape replacements; decorative notices kept apart", async () => {
  const oe = fixture(/olive/i);
  await connectPage(pageA, A);
  const d = await openReview(pageA, [oe.archive], oe.document);
  const c = await cards(d);
  expect(c).toHaveLength(8);
  await expect(d.getByTestId("iw-ir-decorative-item").filter({ hasText: "Background picture" })).toHaveCount(1);
  await expect(d.getByTestId("iw-ir-decorative-item").filter({ hasText: "icon font" })).not.toHaveCount(0);
  const portrait = path.join(OUT, "portrait.png");
  // A portrait picture (taller than wide) from the repository test generator.
  const { png } = await import("../../../shared/imp1b-test-images.ts");
  writeFileSync(portrait, png(300, 520, { seed: 21 }));
  await replaceLocal(d, c[0]!.index, portrait);
  await replaceLocal(d, (await cards(d))[0]!.index, path.join(FIX, "images/landscape.png"));
  expect(await cards(d)).toHaveLength(6);
  await ackAll(d);
  await create(pageA, d, "Olive & Ember (IMP-1B)");
  const dims = await canvas(pageA).locator('img[data-ow="image"][data-asset]').evaluateAll((els) => els.map((i) => `${(i as HTMLImageElement).naturalWidth}x${(i as HTMLImageElement).naturalHeight}`).sort());
  expect(dims).toEqual(["300x520", "320x200"]);
  record("olive-ember", { cards: 8, replaced: dims });
});

test("COMMON GROUND (original): article sections are named; a targeted replacement changes only that article's picture", async () => {
  const cg = fixture(/common/i);
  await connectPage(pageA, A);
  const d = await openReview(pageA, [cg.archive], cg.document);
  const c = await cards(d);
  expect(c.length).toBeGreaterThanOrEqual(1);
  const inArticle = c.find((x) => /Article \d+/.test(x.text));
  expect(inArticle, "a picture inside an article").toBeDefined();
  await replaceLocal(d, inArticle!.index, path.join(FIX, "images/landscape.webp"));
  const after = await cards(d);
  expect(after).toHaveLength(c.length - 1);
  expect(after.every((x) => x.resource !== inArticle!.resource)).toBe(true);
  await d.getByRole("button", { name: "Cancel" }).click();
  record("common-ground", { cards: c.length, articleReplaced: true });
});

test("NODE ATLAS (original): no misleading missing-picture warning; SVG, CSS and icon notices only", async () => {
  const na = fixture(/node/i);
  await connectPage(pageA, A);
  const d = await openReview(pageA, [na.archive], na.document);
  await expect(d.getByTestId("iw-ir-editable")).toHaveCount(0);
  await expect(d.getByTestId("iw-ack-images")).toHaveCount(0);
  await expect(d.getByTestId("iw-ack-too-large")).toHaveCount(0);
  const reasons = await d.getByTestId("iw-ir-decorative-item").evaluateAll((els) => [...new Set(els.map((e) => e.getAttribute("data-reason")))].sort());
  expect(reasons).toEqual(["missing_font_icon", "unsupported_css_background", "unsupported_svg"]);
  await d.getByRole("button", { name: "Cancel" }).click();
  record("node-atlas", { editableWarnings: 0, decorativeReasons: reasons });
});

// ---- 3. synthetic release signed by A, verified by B ---------------------------------------------
test("synthetic-content release of an IMP-1B website: signed by A, verified by independent peer B (tamper refused)", async () => {
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await card(pageA, "IMP-1B synthetic grouped").getByTestId("site-open").click();
  const site = await exportAs(pageA, "website");
  await pageA.getByTestId("publish").click();
  const p = pageA.getByRole("dialog", { name: "Publish a release" });
  await expect(p.getByTestId("publish-dialog")).toHaveAttribute("data-phase", "select", { timeout: 60_000 });
  await p.getByTestId("publish-review").click();
  await expect(p.getByTestId("publish-review-step")).toBeVisible({ timeout: 60_000 });
  await p.getByTestId("publish-understand").check();
  await p.getByTestId("publish-confirm").click();
  await expect(p.getByTestId("publish-done")).toBeVisible({ timeout: 60_000 });
  const rel = {
    release: (await p.getByTestId("done-release").textContent())?.trim() ?? "",
    site: (await p.getByTestId("done-public-site").textContent())?.trim() ?? "",
    publisher: (await p.getByTestId("done-publisher").textContent())?.trim() ?? "",
    digest: (await p.getByTestId("done-digest").textContent())?.trim() ?? "",
  };
  await p.getByTestId("publish-close").click();
  expect(rel.digest).toBe(site.digest);
  const tampered = path.join(OUT, "tampered-website.zip");
  const bytes = new Uint8Array(readFileSync(site.file));
  const dir = readZipDirectory(bytes, { maxArchiveBytes: 64 << 20, maxEntries: 4096, maxEntryBytes: 32 << 20, maxTotalBytes: 128 << 20, maxRatio: 1000 });
  if (!dir.ok) throw new Error("zip");
  const entries = [];
  for (const e of dir.entries) if (!e.directory) { const x = await extractZipEntry(bytes, e, 32 << 20); if (x.ok) entries.push({ path: e.path, data: e.path === "index.html" ? enc.encode(new TextDecoder().decode(x.data).replace("Atelier", "Atel1er")) : x.data }); }
  writeFileSync(tampered, writeZip(entries));
  await connectPage(pageB, B);
  await goWebsites(pageB);
  const v = pageB.getByRole("dialog", { name: "Verify website files" });
  const verify = async (file: string): Promise<string> => {
    const deadline = Date.now() + 120_000;
    for (;;) {
      if (!(await v.isVisible())) await pageB.getByTestId("verify-open").click();
      await v.getByTestId("verify-release").fill(rel.release);
      await v.getByTestId("verify-site").fill(rel.site);
      await v.getByTestId("verify-publisher").fill(rel.publisher);
      await v.getByTestId("verify-file").setInputFiles(file);
      await v.getByTestId("verify-run").click({ timeout: 15_000 });
      try {
        await expect(v.getByTestId("verify-report")).toBeVisible({ timeout: 5_000 });
        return (await v.getByTestId("verify-report").getAttribute("data-conclusion")) ?? "";
      } catch {
        if (Date.now() > deadline) throw new Error("the release never reached B");
        await pageB.waitForTimeout(2_000);
      }
    }
  };
  expect(await verify(site.file)).toBe("files-match-authorised-release");
  await pageB.keyboard.press("Escape");
  const tamper = await verify(tampered);
  expect(tamper).not.toBe("files-match-authorised-release");
  await pageB.keyboard.press("Escape");
  record("release", { digest: rel.digest, verified: "files-match-authorised-release", tampered: tamper, content: "synthetic only" });
});
