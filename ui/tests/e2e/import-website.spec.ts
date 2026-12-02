/**
 * IMP-1A Gate B, end to end: "Import website" from ORIGINAL files (loose HTML/CSS/images, website
 * ZIPs, Google Stitch exports) through the launcher's isolated import process, review, private
 * creation, native editing, restart, revision restore, backup to an independent owner, export,
 * signed release and fault recovery. Real launchers and conductors; nothing is mocked.
 *
 * - Launcher A runs with --site-import (it must report "SITE_IMPORT available": every isolation
 *   control passed its self-test). Launcher B runs WITHOUT it: no website import is offered there.
 * - Real fixtures come from OPENWEB_IMPORT_PRIVATE (manifest.json with "archive" entries, outside
 *   git). Without them the real-fixture tests are skipped and Gate B is NOT met.
 * - Screenshots of synthetic content go to docs/importing/imp-1a-screenshots (OPENWEB_CAPTURE=1);
 *   screenshots and evidence of private fixtures stay under .dev/.
 *
 * Opt-in: OPENWEB_IMPORT_LIVE=1. Needs `npm run build:import-child` first.
 */
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { startBootstrap, stopManaged, waitForTcp, type ManagedProcess } from "../../../scripts/lib/dev-runtime.ts";
import { readBackup } from "../../src/portable/backup.ts";
import { canvas, expect, test } from "./fixtures";
import { isAlive, LauncherProcess, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);

const PRIVATE = process.env["OPENWEB_IMPORT_PRIVATE"];
const CAPTURE = process.env["OPENWEB_CAPTURE"] === "1";
const OUT = path.join(ROOT, ".dev/t", `imp1a-${Date.now().toString(36)}`);
const SHOTS = path.join(ROOT, "docs/importing/imp-1a-screenshots");
mkdirSync(OUT, { recursive: true });
if (CAPTURE) mkdirSync(SHOTS, { recursive: true });
const evidence: Record<string, unknown> = { started: new Date().toISOString(), privateFixtures: PRIVATE !== undefined };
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

// ---- fixtures ---------------------------------------------------------------------------------
const FIX = path.join(ROOT, "ui/tests/fixtures");
/** Loose files as a person would pick them from one folder (flat names, so paths resolve). */
function looseFiles(): string[] {
  const dir = path.join(OUT, "loose");
  mkdirSync(dir, { recursive: true });
  const html = readFileSync(path.join(FIX, "importing/site.html"), "utf8").replace('href="styles/site.css"', 'href="site.css"').replaceAll('src="media/local.png"', 'src="local.png"');
  writeFileSync(path.join(dir, "index.html"), html);
  copyFileSync(path.join(FIX, "importing/site.css"), path.join(dir, "site.css"));
  copyFileSync(path.join(FIX, "images/landscape.png"), path.join(dir, "local.png"));
  return ["index.html", "site.css", "local.png"].map((f) => path.join(dir, f));
}
type Real = { name: string; archive: string; document: string };
const real: Real[] = PRIVATE === undefined ? [] : (JSON.parse(readFileSync(path.join(PRIVATE, "manifest.json"), "utf8")) as { name: string; archive?: string; document?: string }[])
  .filter((m) => m.archive !== undefined && m.document !== undefined).map((m) => ({ name: m.name, archive: path.resolve(PRIVATE, m.archive!), document: m.document! }));
const allArchives = PRIVATE === undefined ? [] : (() => {
  const dir = path.dirname(real[0]?.archive ?? path.join(PRIVATE, "x"));
  return readdirSync(dir).filter((f) => f.endsWith(".zip")).sort().map((f) => path.join(dir, f));
})();

// ---- installations ----------------------------------------------------------------------------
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

// ---- helpers ----------------------------------------------------------------------------------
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
async function shot(page: Page, name: string, synthetic: boolean): Promise<void> {
  const file = path.join(OUT, `${name}.png`);
  await page.screenshot({ path: file });
  if (CAPTURE && synthetic) copyFileSync(file, path.join(SHOTS, `${name}.png`));
}
/** Select files, wait for the isolated inspection, and return the dialog. */
async function selectFiles(page: Page, files: string[]): Promise<ReturnType<typeof dialogOf>> {
  await goWebsites(page);
  await page.getByTestId("import-website-open").click();
  const d = dialogOf(page);
  await d.getByTestId("iw-files").setInputFiles(files);
  return d;
}
async function chooseAndConvert(d: ReturnType<typeof dialogOf>, pick: string | null): Promise<void> {
  await expect(d.getByTestId("iw-choose")).toBeVisible({ timeout: 60_000 });
  if (pick !== null) {
    await expect(d.getByTestId("iw-continue")).toHaveAttribute("aria-disabled", "true"); // an explicit choice is required
    await d.getByRole("radio", { name: new RegExp(pick.split("/").slice(-2).join("/").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) }).check();
  }
  await d.getByTestId("iw-continue").click();
  await expect(d.getByTestId("iw-review")).toBeVisible({ timeout: 120_000 });
}
async function ackAll(d: ReturnType<typeof dialogOf>): Promise<string[]> {
  const boxes = d.locator('[data-testid^="iw-ack-"]');
  const ids: string[] = [];
  for (let i = 0; i < (await boxes.count()); i++) {
    const b = boxes.nth(i);
    ids.push(((await b.getAttribute("data-testid")) ?? "").replace("iw-ack-", ""));
    // Confirm is not allowed while any acknowledgement is missing.
    await expect(d.getByTestId("iw-confirm")).toHaveAttribute("aria-disabled", "true");
    await b.check();
  }
  await expect(d.getByTestId("iw-confirm")).not.toHaveAttribute("aria-disabled", "true");
  return ids;
}
async function create(page: Page, d: ReturnType<typeof dialogOf>, name: string): Promise<void> {
  await d.getByTestId("iw-name").fill(name);
  await d.getByTestId("iw-confirm").click();
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 120_000 });
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");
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
async function sitesOf(L: LauncherProcess): Promise<{ site: string; siteId: string; name: string; revisionCount: number }[]> {
  const secret = new URL(await L.newLaunchUrl()).hash.slice("#launch=".length);
  const h = { "Content-Type": "application/json", Origin: L.origin };
  const t = ((await (await fetch(`${L.origin}/api/session`, { method: "POST", headers: h, body: JSON.stringify({ launchSecret: secret }) })).json()) as { value: { sessionToken: string } }).value.sessionToken;
  const r = (await (await fetch(`${L.origin}/api/sites/list`, { method: "POST", headers: { ...h, Authorization: `Bearer ${t}` }, body: "{}" })).json()) as { value: { site: string; siteId: string; name: string; revisionCount: number }[] };
  return r.value;
}

// ---- 1. availability ---------------------------------------------------------------------------
test("A (--site-import, isolation self-test passed) offers Import website; B (switched off) does not", async () => {
  expect(A.lines.some((l) => l === "SITE_IMPORT available"), A.safeLog().filter((l) => l.startsWith("SITE_IMPORT")).join("; ")).toBe(true);
  expect(B.lines.some((l) => l === "SITE_IMPORT unavailable disabled")).toBe(true);
  pageA = await ctxA.newPage();
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await expect(pageA.getByTestId("import-website-open")).toBeVisible();
  await expect(pageA.getByTestId("import-open")).toBeVisible(); // native restore stays separate
  pageB = await ctxB.newPage();
  await connectPage(pageB, B);
  await goWebsites(pageB);
  await expect(pageB.getByTestId("import-open")).toBeVisible();
  await expect(pageB.getByTestId("import-website-open")).toHaveCount(0);
});

// ---- 2. loose files, refusals, cancellation ---------------------------------------------------
test("loose HTML, CSS and image files: one page, generated preview, acknowledgements, a private editable website", async () => {
  const d = await selectFiles(pageA, looseFiles());
  await shot(pageA, "01-checking-or-choose", true);
  await expect(d.getByTestId("iw-choose")).toBeVisible({ timeout: 60_000 });
  await expect(d.getByRole("radio")).toHaveCount(1);
  await expect(d.getByRole("radio").first()).toBeChecked(); // the only page
  await shot(pageA, "02-choose-page", true);
  await chooseAndConvert(d, null);
  await expect(d.getByTestId("iw-preview")).toBeVisible();
  await shot(pageA, "03-review", true);
  const acks = await ackAll(d);
  record("loose", { acknowledgements: acks });
  await create(pageA, d, "Loose files import");
  await expect(canvas(pageA).locator('[data-ow="image"][data-asset]')).toHaveCount(2);
  await setHeading(pageA, "Edited after a loose-file import");
  await save(pageA);
  await shot(pageA, "04-editor-after-import", true);
});

test("selections that cannot be imported are refused before anything is read or saved", async () => {
  const before = (await sitesOf(A)).length;
  await connectPage(pageA, A);
  for (const [file, text] of [[path.join(FIX, "archives/valid/synthetic-bakery.openweb"), "Use Import project instead"], [path.join(FIX, "images/vector.svg"), "is not a supported file"]] as const) {
    const d = await selectFiles(pageA, [file]);
    await expect(d.getByTestId("iw-rejected")).toContainText(text);
    await expect(d.getByTestId("iw-rejected")).toContainText("Nothing was saved");
    await d.getByRole("button", { name: "Close" }).click();
  }
  expect((await sitesOf(A)).length).toBe(before);
  await connectPage(pageA, A);
});

test("cancel during the isolated check: back to file choice, a late reply is ignored, nothing is saved, the next import works", async () => {
  const before = (await sitesOf(A)).length;
  await connectPage(pageA, A);
  // Hold the request in the browser so Cancel happens first; its eventual reply is stale.
  let release: () => void = () => undefined;
  const held = new Promise<void>((r) => (release = r));
  const replies: string[] = [];
  await pageA.route("**/api/import/run", async (route) => {
    await held;
    const res = await route.fetch();
    replies.push(((await res.json()) as { ok: boolean }).ok ? "reply" : "error");
    await route.fulfill({ response: res });
  });
  const d = await selectFiles(pageA, looseFiles());
  await expect(d.getByTestId("iw-inspecting")).toBeVisible();
  await d.getByTestId("iw-cancel").click();
  await expect(d.getByText("The check was cancelled. Nothing was saved.")).toBeVisible();
  release();
  await expect.poll(() => replies.length, { timeout: 30_000 }).toBe(1);
  await expect(d.getByTestId("iw-files")).toBeVisible(); // still at file choice: the stale reply changed nothing
  await pageA.unroute("**/api/import/run");
  await d.getByRole("button", { name: "Close" }).click();
  expect((await sitesOf(A)).length).toBe(before);
  await connectPage(pageA, A);
  record("cancel", { staleReplyIgnored: true });
});

// ---- 3. real Stitch exports (Gate B) ----------------------------------------------------------
test("FORM & FIELD from its original ZIP: explicit page choice, review, create, edit, restart, restore, backup, export, release", async ({ browser }) => {
  const ff = real.find((r) => /form/i.test(r.name));
  test.skip(ff === undefined, "FORM & FIELD archive not supplied (OPENWEB_IMPORT_PRIVATE)");
  const d = await selectFiles(pageA, [ff!.archive]);
  await expect(d.getByTestId("iw-choose")).toBeVisible({ timeout: 60_000 });
  // Desktop and tablet are byte-identical (grouped); mobile differs: two choices, none preselected.
  await expect(d.getByRole("radio")).toHaveCount(2);
  await expect(d.getByTestId("iw-choose")).toContainText("identical to");
  await expect(d.getByTestId("iw-inspect-info")).toContainText("Design system file found");
  await shot(pageA, "ff-01-choose", false);
  await chooseAndConvert(d, ff!.document);
  await expect(d.getByTestId("iw-refused")).toHaveCount(0);
  const acks = await ackAll(d);
  for (const id of ["navigation", "images", "links", "visibility", "overflow"]) expect(acks, `FORM & FIELD needs acknowledgement of ${id}`).toContain(id);
  await expect(d.getByTestId("iw-info")).toContainText("Scripts were removed for safety");
  await shot(pageA, "ff-02-review", false);
  await create(pageA, d, "FORM & FIELD (from ZIP)");
  await expect(canvas(pageA).locator('[data-ow="image"]:not([data-asset])')).toHaveCount(5);
  // The imported heading (read here, never hard-coded: fixture text is private).
  const importedHeading = (await canvas(pageA).locator('[data-ow="heading"]').first().textContent()) ?? "";
  expect(importedHeading.trim().length).toBeGreaterThan(0);
  // Native editing, then save (revision 2).
  await setHeading(pageA, "Edited FORM & FIELD heading");
  await save(pageA);
  await shot(pageA, "ff-03-editor", false);
  // Full launcher + conductor restart: the website, its revisions and the edit survive.
  await A.stop();
  for (const p of A.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  A = await LauncherProcess.start(stateA, portA, [...netArgs, "--site-import"]);
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await expect(card(pageA, "FORM & FIELD (from ZIP)")).toContainText("2 saved versions");
  await card(pageA, "FORM & FIELD (from ZIP)").getByTestId("site-open").click();
  await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveText("Edited FORM & FIELD heading");
  // Restore the imported revision.
  await pageA.getByTestId("open-history").click();
  const h = pageA.getByRole("dialog", { name: "Revision history" });
  await h.getByTestId("history-item").last().getByTestId("history-restore").click();
  await h.getByTestId("restore-confirm").click();
  await expect(pageA.getByTestId("status-message")).toContainText("Restored. It was saved as the newest version", { timeout: 60_000 });
  await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveText(importedHeading);
  // Editable backup → an independent owner (B) imports it with the native restore.
  const backup = await exportAs(pageA, "project");
  const rb = await readBackup(new Uint8Array(readFileSync(backup.file)));
  expect(rb.ok).toBe(true);
  await connectPage(pageB, B);
  await goWebsites(pageB);
  await pageB.getByTestId("import-open").click();
  const nd = pageB.getByRole("dialog", { name: "Import project" });
  await nd.getByTestId("import-file").setInputFiles(backup.file);
  await nd.getByTestId("import-confirm").click();
  await expect(pageB.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  const [a, b] = [(await sitesOf(A)).find((s) => s.name === "FORM & FIELD (from ZIP)")!, (await sitesOf(B)).find((s) => s.name === "FORM & FIELD (from ZIP)")!];
  expect(b.site).not.toBe(a.site);
  expect(b.siteId).not.toBe(a.siteId);
  // Export the website files and record a signed release; B verifies it over the network.
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await card(pageA, "FORM & FIELD (from ZIP)").getByTestId("site-open").click();
  const site = await exportAs(pageA, "website");
  await pageA.getByTestId("publish").click();
  const p = pageA.getByRole("dialog", { name: "Publish a release" });
  await expect(p.getByTestId("publish-dialog")).toHaveAttribute("data-phase", "select", { timeout: 60_000 });
  await p.getByTestId("publish-review").click();
  await expect(p.getByTestId("publish-review-step")).toBeVisible({ timeout: 60_000 });
  // Preflight before publication: missing pictures and mobile overflow are disclosed.
  await expect(p.getByTestId("publish-preflight")).toContainText("5 image placeholders have no picture");
  await expect(p.getByTestId("publish-preflight")).toContainText("390 px");
  await shot(pageA, "ff-04-publish-preflight", false);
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
  await connectPage(pageB, B);
  await goWebsites(pageB);
  const v = pageB.getByRole("dialog", { name: "Verify website files" });
  const deadline = Date.now() + 120_000;
  let conclusion = "";
  for (;;) {
    if (!(await v.isVisible())) await pageB.getByTestId("verify-open").click();
    await v.getByTestId("verify-release").fill(rel.release);
    await v.getByTestId("verify-site").fill(rel.site);
    await v.getByTestId("verify-publisher").fill(rel.publisher);
    await v.getByTestId("verify-file").setInputFiles(site.file);
    await v.getByTestId("verify-run").click({ timeout: 15_000 });
    try {
      await expect(v.getByTestId("verify-report")).toBeVisible({ timeout: 5_000 });
      conclusion = (await v.getByTestId("verify-report").getAttribute("data-conclusion")) ?? "";
      break;
    } catch {
      if (Date.now() > deadline) throw new Error("the release never reached B");
      await pageB.waitForTimeout(2_000);
    }
  }
  expect(conclusion).toBe("files-match-authorised-release");
  await pageB.keyboard.press("Escape");
  record("form-field", { acknowledgements: acks, aSite: a.site.slice(0, 12), bSite: b.site.slice(0, 12), releaseDigest: rel.digest, conclusion, backupSha256: sha(readFileSync(backup.file)) });
  void browser;
});

test("Flowspace from its original ZIP: the embedded image is stored, four placeholders stay editable", async () => {
  const fs = real.find((r) => /flowspace/i.test(r.name));
  test.skip(fs === undefined, "Flowspace archive not supplied (OPENWEB_IMPORT_PRIVATE)");
  await connectPage(pageA, A);
  const d = await selectFiles(pageA, [fs!.archive]);
  await chooseAndConvert(d, fs!.document);
  const acks = await ackAll(d);
  await shot(pageA, "fs-01-review", false);
  await create(pageA, d, "Flowspace (from ZIP)");
  await expect(canvas(pageA).locator('[data-ow="image"][data-asset]')).toHaveCount(1);
  await expect(canvas(pageA).locator('[data-ow="image"]:not([data-asset])')).toHaveCount(4);
  record("flowspace", { acknowledgements: acks });
});

// ---- 4. honest outcomes ------------------------------------------------------------------------
test("website created but the reply lost: 'could not confirm', then 'Check my websites' opens the ONE website", async () => {
  await connectPage(pageA, A);
  const name = "Import website: reply lost";
  await pageA.route("**/api/sites/create", async (route) => {
    await route.fetch();
    await route.abort("connectionreset");
  });
  const d = await selectFiles(pageA, looseFiles());
  await chooseAndConvert(d, null);
  await ackAll(d);
  await d.getByTestId("iw-name").fill(name);
  await d.getByTestId("iw-confirm").click();
  await expect(d.getByTestId("import-failed")).toHaveAttribute("data-outcome", "unknown", { timeout: 60_000 });
  await expect(d.getByTestId("import-failed")).not.toContainText("No website was added");
  await shot(pageA, "05-could-not-confirm", true);
  await pageA.unroute("**/api/sites/create");
  await d.getByTestId("import-check").click();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  expect((await sitesOf(A)).filter((s) => s.name === name)).toHaveLength(1);
});

test("session taken over by another window: reconnect in place keeps the review; the website is created once", async () => {
  await connectPage(pageA, A);
  const name = "Import website: session takeover";
  const d = await selectFiles(pageA, looseFiles());
  await chooseAndConvert(d, null);
  await ackAll(d);
  const other = await ctxA.newPage();
  await connectPage(other, A); // takes the single launcher session
  await other.close();
  await d.getByTestId("iw-name").fill(name);
  await d.getByTestId("iw-confirm").click();
  await expect(d.getByTestId("import-failed")).toHaveAttribute("data-outcome", "disconnected", { timeout: 60_000 });
  await d.getByTestId("import-reconnect").click();
  await pageA.getByTestId("reconnect-link").fill(await A.newLaunchUrl());
  await pageA.getByTestId("reconnect-confirm").click();
  await expect(d.getByTestId("iw-review")).toBeVisible(); // nothing was discarded
  await d.getByTestId("iw-confirm").click();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  expect((await sitesOf(A)).filter((s) => s.name === name)).toHaveLength(1);
});

// ---- 5. compatibility review of all six archives, existing projects ---------------------------
test("all six primary archives: inspection and conversion review in the UI (nothing created)", async () => {
  test.skip(allArchives.length < 6, "the six primary archives were not supplied (OPENWEB_IMPORT_PRIVATE)");
  const before = (await sitesOf(A)).length;
  await connectPage(pageA, A);
  const out: Record<string, unknown> = {};
  for (const zip of allArchives) {
    const d = await selectFiles(pageA, [zip]);
    await expect(d.getByTestId("iw-choose")).toBeVisible({ timeout: 60_000 });
    const radios = d.getByRole("radio");
    const n = await radios.count();
    // Choose the desktop page explicitly when there is a choice.
    const desktop = d.getByRole("radio", { name: /desktop/ }).first();
    if (n > 1) await desktop.check();
    await d.getByTestId("iw-continue").click();
    await expect(d.getByTestId("iw-review").or(d.getByTestId("iw-rejected"))).toBeVisible({ timeout: 120_000 });
    const refused = await d.getByTestId("iw-refused").count();
    const acks = await d.locator('[data-testid^="iw-ack-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.slice(7)));
    out[path.basename(zip).replace(/^stitch_|\.zip$/g, "")] = { pages: n, refused: refused > 0, acknowledgements: acks };
    await d.getByRole("button", { name: "Cancel" }).click();
  }
  record("six-archives", out);
  expect((await sitesOf(A)).length).toBe(before);
  await connectPage(pageA, A);
});

test("existing native project restore is unchanged: the committed editable backup imports and opens", async () => {
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await pageA.getByTestId("import-open").click();
  const nd = pageA.getByRole("dialog", { name: "Import project" });
  await nd.getByTestId("import-file").setInputFiles(path.join(FIX, "archives/valid/synthetic-bakery.openweb"));
  await expect(nd.getByTestId("import-review")).toBeVisible({ timeout: 30_000 });
  await nd.getByTestId("import-confirm").click();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
});
