/**
 * IMP-0L, end to end: importer candidates through the EXISTING editable-backup restore
 * workflow (Import project → `put_asset` + `create_site`), with the real UI, real
 * development launchers, real conductors and a synthetic publishing TEST network on a
 * project-owned loopback bootstrap. Nothing is mocked and no production route is added:
 * candidates are produced in Node by the detached importer (inspectFiles → convertDocument
 * → buildBackup) and handed to the product as ordinary `.openweb` files.
 *
 * Candidates:
 * - always: two synthetic sources (one with a validated local image used twice, one whose
 *   second image is missing and must stay an identifiable placeholder);
 * - optionally: private real-fixture candidates from OPENWEB_IMPORT_PRIVATE=<dir> holding a
 *   manifest.json of `{ "name", "backup" }` (a verified native candidate backup) or
 *   `{ "name", "archive", "document" }` (a source archive converted here). Private inputs,
 *   generated backups and screenshots stay under .dev/ and are never committed.
 *
 * Fault injection uses Playwright routing on the launcher's typed endpoints and SIGKILL of
 * our OWN launcher or conductor child processes only.
 *
 * Also runs inside `unshare --user --map-root-user --net` (OPENWEB_EXPECT_OFFLINE=1).
 */
import { createHash, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect as tcpConnect, createServer } from "node:net";
import path from "node:path";
import type { Browser, BrowserContext, Download, Page, Route } from "@playwright/test";
import { writeZip } from "../../../shared/zip.ts";
import { startBootstrap, stopManaged, waitForTcp, type ManagedProcess } from "../../../scripts/lib/dev-runtime.ts";
import { inspectFiles } from "../../src/importing/inspect.ts";
import { convertDocument } from "../../src/importing/convert.ts";
import { buildBackup, readBackup } from "../../src/portable/backup.ts";
import { generateStaticSite } from "../../src/export/static-site.ts";
import { canvas, expect, test } from "./fixtures";
import { isAlive, LauncherProcess, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(600_000);

const OFFLINE = process.env["OPENWEB_EXPECT_OFFLINE"] === "1";
const PRIVATE = process.env["OPENWEB_IMPORT_PRIVATE"];
const OUT = path.join(ROOT, ".dev/t", `imp0l-${Date.now().toString(36)}`);
mkdirSync(OUT, { recursive: true });
const evidence: Record<string, unknown> = { started: new Date().toISOString(), offline: OFFLINE, privateFixtures: PRIVATE !== undefined };
const record = (key: string, value: unknown): void => {
  evidence[key] = value;
  writeFileSync(path.join(OUT, "evidence.json"), JSON.stringify(evidence, null, 2));
};

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const p = typeof a === "object" && a !== null ? a.port : 0;
      s.close(() => resolve(p));
    });
  });
const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
const canonical = (v: unknown): string => JSON.stringify(v);

// ---- candidates ---------------------------------------------------------------------------

interface Candidate {
  id: string;
  name: string;
  file: string;
  backupSha256: string;
  projectData: unknown;
  assetDigests: string[];
  imageSlots: number;
  placeholders: number;
  firstHeading: string | null;
  staticDigest: string;
  diagnosticCodes: string[];
}

/** Walk native project data: image slots, slots with a stored image, and the first heading's text. */
function survey(data: unknown): { slots: number; withAsset: number; heading: string | null } {
  let slots = 0;
  let withAsset = 0;
  let heading: string | null = null;
  const text = (n: unknown): string =>
    n !== null && typeof n === "object"
      ? (n as { type?: string; content?: string }).type === "textnode"
        ? ((n as { content?: string }).content ?? "")
        : (((n as { components?: unknown[] }).components ?? []) as unknown[]).map(text).join("")
      : "";
  const visit = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(visit);
    if (n === null || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (o["type"] === "ow-image") {
      slots++;
      if (typeof (o["attributes"] as Record<string, unknown> | undefined)?.["data-asset"] === "string") withAsset++;
    }
    if (o["type"] === "ow-heading" && heading === null) heading = text(o).replace(/\s+/g, " ").trim();
    for (const v of Object.values(o)) visit(v);
  };
  visit(data);
  return { slots, withAsset, heading };
}

async function candidateFromBackup(id: string, name: string, bytes: Uint8Array, diagnosticCodes: string[]): Promise<Candidate> {
  const rb = await readBackup(bytes);
  if (!rb.ok) throw new Error(`${id}: the candidate backup is not a valid native backup (${rb.issue})`);
  const s = survey(rb.content.project.data);
  const site = await generateStaticSite({ name: rb.content.name, lang: "en", project: rb.content.project, images: rb.content.assets });
  if (!site.ok) throw new Error(`${id}: static generation failed (${site.issue})`);
  const file = path.join(OUT, `${id}.openweb`);
  writeFileSync(file, bytes);
  return {
    id,
    name,
    file,
    backupSha256: sha(bytes),
    projectData: rb.content.project.data,
    assetDigests: rb.content.assets.map((a) => a.sha256).sort(),
    imageSlots: s.slots,
    placeholders: s.slots - s.withAsset,
    firstHeading: s.heading,
    staticDigest: site.site.manifestDigest,
    diagnosticCodes,
  };
}

async function candidateFromSource(id: string, name: string, archive: { path: string; bytes: Uint8Array }, document: string): Promise<Candidate> {
  const inspection = await inspectFiles([archive]);
  const c = convertDocument(inspection, document);
  if (!c.ok) throw new Error(`${id}: conversion refused: ${[...new Set(c.diagnostics.map((d) => d.code))].join(", ")}`);
  const b = await buildBackup({ name, project: c.project, assets: c.assets });
  if (!b.ok) throw new Error(`${id}: backup refused (${b.issue})`);
  const codes = [...new Set([...inspection.diagnostics.filter((d) => d.document === document), ...c.diagnostics].map((d) => d.code))].sort();
  return candidateFromBackup(id, name, b.backup.bytes, codes);
}

async function syntheticCandidates(): Promise<Candidate[]> {
  const dir = path.join(ROOT, "ui/tests/fixtures");
  const html = readFileSync(path.join(dir, "importing/site.html"), "utf8");
  const css = readFileSync(path.join(dir, "importing/site.css"));
  const png = readFileSync(path.join(dir, "images/landscape.png"));
  const zip = (h: string) => ({ path: "synthetic.zip", bytes: writeZip([{ path: "index.html", data: new TextEncoder().encode(h) }, { path: "styles/site.css", data: css }, { path: "media/local.png", data: png }]) });
  const missing = html.replace(/<img src="media\/local\.png" alt="The same landscape">/, '<img src="media/missing.png" alt="A photograph that was not supplied">');
  if (missing === html) throw new Error("synthetic fixture changed: cannot derive the missing-image variant");
  return [
    await candidateFromSource("synthetic-complete", "Imported Field Notes", zip(html), "index.html"),
    await candidateFromSource("synthetic-missing-image", "Imported Field Notes, one photo missing", zip(missing), "index.html"),
  ];
}

async function privateCandidates(): Promise<Candidate[]> {
  if (PRIVATE === undefined) return [];
  const manifest = JSON.parse(readFileSync(path.join(PRIVATE, "manifest.json"), "utf8")) as { name: string; backup?: string; archive?: string; document?: string }[];
  const out: Candidate[] = [];
  for (const [i, m] of manifest.entries()) {
    const id = `private-${i + 1}`;
    if (m.backup !== undefined) out.push(await candidateFromBackup(id, m.name, new Uint8Array(readFileSync(path.join(PRIVATE, m.backup))), []));
    else if (m.archive !== undefined && m.document !== undefined)
      out.push(await candidateFromSource(id, m.name, { path: path.basename(m.archive), bytes: new Uint8Array(readFileSync(path.join(PRIVATE, m.archive))) }, m.document));
    else throw new Error(`${id}: manifest entry needs "backup" or "archive" + "document"`);
  }
  return out;
}

// ---- installations ------------------------------------------------------------------------

const SEED = `openweb-publishing-test-${randomBytes(16).toString("hex")}`; // the launcher accepts synthetic seeds only
let bootstrap: ManagedProcess;
let netArgs: string[] = [];
let A: LauncherProcess;
let B: LauncherProcess;
let portA = 0;
let stateA = "";
let portB = 0;
let ctxA: BrowserContext;
let ctxB: BrowserContext;
let pageA: Page;
let pageB: Page;
let candidates: Candidate[] = [];
const imported = new Map<string, { exportedBackup?: string; release?: { release: string; site: string; publisher: string; digest: string } }>();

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
    p.on("pageerror", (e) => violations.push(`page error ${e.name}`));
    p.on("dialog", (d) => (violations.push(`dialog ${d.type()}`), void d.dismiss()));
  });
  return ctx;
}
test.afterEach(() => {
  expect(violations, "no external request, CSP violation, page error or JS dialog").toEqual([]);
});

test.beforeAll(async ({ browser }) => {
  candidates = [...(await syntheticCandidates()), ...(await privateCandidates())];
  record(
    "candidates",
    candidates.map(({ projectData: _p, file: _f, ...c }) => c),
  );
  const bp = await freePort();
  bootstrap = startBootstrap(OUT, bp, await freePort());
  await waitForTcp(bp, 20_000);
  netArgs = ["--publishing-network", SEED, "--bootstrap-url", `http://127.0.0.1:${bp}`];
  portA = await freePort();
  stateA = LauncherProcess.newStateDir();
  A = await LauncherProcess.start(stateA, portA, netArgs);
  portB = await freePort();
  B = await LauncherProcess.start(LauncherProcess.newStateDir(), portB, netArgs);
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

// ---- helpers ------------------------------------------------------------------------------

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
async function openSite(page: Page, name: string): Promise<void> {
  await goWebsites(page);
  await card(page, name).getByTestId("site-open").click();
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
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
async function exportAs(page: Page, kind: "project" | "website", button: "export-confirm" | "export-last-saved" = "export-confirm"): Promise<{ dl: Download; file: string; digest: string }> {
  await page.getByTestId("open-export").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByTestId(`export-kind-${kind}`).check();
  const [dl] = await Promise.all([page.waitForEvent("download"), dialog.getByTestId(button).click()]);
  await expect(dialog.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  const file = path.join(OUT, `${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  const digest = kind === "website" ? ((await dialog.getByTestId("export-digest").textContent())?.trim() ?? "") : "";
  await dialog.getByTestId("export-close").click();
  return { dl, file, digest };
}
/** The saved project and image digests of the open website, read back through an exported editable backup. */
async function savedState(page: Page): Promise<{ data: unknown; digests: string[] }> {
  const { file } = await exportAs(page, "project");
  const rb = await readBackup(new Uint8Array(readFileSync(file)));
  if (!rb.ok) throw new Error(rb.issue);
  return { data: rb.content.project.data, digests: rb.content.assets.map((a) => a.sha256).sort() };
}
/** Open the import dialog with a file and wait for the review stage. */
async function reviewImport(page: Page, file: string): Promise<ReturnType<Page["getByRole"]>> {
  await goWebsites(page);
  await page.getByTestId("import-open").click();
  const dialog = page.getByRole("dialog", { name: "Import project" });
  await dialog.getByTestId("import-file").setInputFiles(file);
  await expect(dialog.getByTestId("import-review")).toBeVisible({ timeout: 30_000 });
  return dialog;
}
async function importAs(page: Page, file: string, name: string): Promise<void> {
  const dialog = await reviewImport(page, file);
  await dialog.getByTestId("import-name").fill(name);
  await dialog.getByTestId("import-confirm").click();
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 120_000 });
}
/** Every stored image in the canvas really decodes (natural widths). */
async function decodedWidths(page: Page): Promise<number[]> {
  return canvas(page)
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
}
async function expectImages(page: Page, c: Candidate): Promise<void> {
  await expect(canvas(page).locator('[data-ow="image"]')).toHaveCount(c.imageSlots);
  await expect(canvas(page).locator('[data-ow="image"]:not([data-asset])')).toHaveCount(c.placeholders);
  await expect.poll(async () => (await decodedWidths(page)).every((w) => w > 0), { timeout: 20_000 }).toBe(true);
}

const PARA = "Paragraph edited after import";
const LINK = "https://example.org/imported-destination";
const LANDSCAPE = path.join(ROOT, "ui/tests/fixtures/images/landscape.png");
const LANDSCAPE_SHA = sha(readFileSync(LANDSCAPE));
/**
 * The first element matching `selector` that is really hit by a click at a point inside it (not
 * covered by a sibling container), optionally with text. Imported pages can contain empty or
 * overlapped components, so "the first one" is not always clickable as a person would click it.
 */
async function clickable(page: Page, selector: string, needText: boolean): Promise<{ el: ReturnType<ReturnType<typeof canvas>["locator"]>; position: { x: number; y: number } } | null> {
  const found = await canvas(page).locator(selector).evaluateAll((els, needText) => {
    for (const [i, e] of els.entries()) {
      if (needText && !(e.textContent ?? "").trim()) continue;
      e.scrollIntoView({ block: "center" });
      const r = e.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      for (const [fx, fy] of [[0.5, 0.5], [0.1, 0.5], [0.5, 0.2], [0.9, 0.8]] as const) {
        const x = r.left + r.width * fx, y = r.top + r.height * fy;
        const hit = e.ownerDocument.elementFromPoint(x, y);
        if (hit !== null && (hit === e || e.contains(hit))) return { i, x: x - r.left, y: y - r.top };
      }
    }
    return null;
  }, needText);
  return found === null ? null : { el: canvas(page).locator(selector).nth(found.i), position: { x: found.x, y: found.y } };
}

/** Edit individual native components of an imported page through the real properties panel. */
async function editComponents(page: Page, c: Candidate): Promise<{ paragraph: boolean; fontSize: boolean; link: boolean; filledPlaceholder: boolean; placeholdersAfter: number }> {
  const target = await clickable(page, '[data-ow="paragraph"]', true);
  if (target === null) throw new Error(`${c.id}: no clickable paragraph`);
  const para = target.el;
  await para.click({ position: target.position });
  await expect(page.getByTestId("selected-label")).toHaveText("Paragraph");
  await page.getByTestId("text-input").fill(PARA);
  await page.getByTestId("text-input").press("Tab");
  await expect(para).toHaveText(PARA);
  await page.getByTestId("style-font-size").fill("21px");
  await page.getByTestId("style-font-size").press("Enter");
  await expect(para).toHaveCSS("font-size", "21px");
  let link = false;
  const b = await clickable(page, '[data-ow="button"]', true);
  if (b !== null) {
    const button = b.el;
    await button.click({ position: b.position });
    await expect(page.getByTestId("selected-label")).toHaveText("Button");
    await page.getByTestId("href-input").fill(LINK);
    await page.getByTestId("href-apply").click();
    await expect(button).toHaveAttribute("href", LINK);
    link = true;
  }
  let filledPlaceholder = false;
  const ph = c.placeholders > 0 ? await clickable(page, '[data-ow="image"]:not([data-asset])', false) : null;
  if (ph !== null) {
    await ph.el.click({ position: ph.position });
    await expect(page.getByTestId("selected-label")).toHaveText("Image");
    await page.getByTestId("image-file").setInputFiles(LANDSCAPE);
    await expect(page.getByTestId("status-message")).toHaveText(/^Image added \(/, { timeout: 60_000 });
    await page.getByLabel("Image description").fill("Replacement photograph chosen after import");
    await page.getByLabel("Image description").press("Tab");
    await expect(canvas(page).locator('[data-ow="image"]:not([data-asset])')).toHaveCount(c.placeholders - 1);
    filledPlaceholder = true;
  }
  return { paragraph: true, fontSize: true, link, filledPlaceholder, placeholdersAfter: c.placeholders - (filledPlaceholder ? 1 : 0) };
}

/** A Node-side authenticated session on a launcher (another "window"), for API-level checks. */
async function nodeSession(L: LauncherProcess): Promise<(p: string, body: unknown) => Promise<{ status: number; body: { ok: boolean; value?: unknown; error?: { code: string } } }>> {
  const secret = new URL(await L.newLaunchUrl()).hash.slice("#launch=".length);
  const r = await fetch(`${L.origin}/api/session`, { method: "POST", headers: { "Content-Type": "application/json", Origin: L.origin }, body: JSON.stringify({ launchSecret: secret }) });
  const token = ((await r.json()) as { value: { sessionToken: string } }).value.sessionToken;
  return async (p, body) => {
    const res = await fetch(`${L.origin}${p}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: L.origin, Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as { ok: boolean; value?: unknown; error?: { code: string } } };
  };
}
type Site = { site: string; siteId: string; name: string; revisionCount: number; latestRevision: string | null };
async function sites(L: LauncherProcess): Promise<Site[]> {
  const api = await nodeSession(L);
  const r = await api("/api/sites/list", {});
  if (!r.body.ok) throw new Error(`sites/list ${r.body.error?.code}`);
  return r.body.value as Site[];
}
const count = async (L: LauncherProcess, name: string): Promise<number> => (await sites(L)).filter((s) => s.name === name).length;

// ---- 0. network conditions ----------------------------------------------------------------

test("the run's network conditions are what they claim to be", async () => {
  test.skip(!OFFLINE, "offline proof runs only inside the network namespace");
  const tcp = await new Promise<string>((resolve) => {
    const s = tcpConnect({ host: "1.1.1.1", port: 443, timeout: 3000 });
    s.on("connect", () => (s.destroy(), resolve("CONNECTED")));
    s.on("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? "ERROR"));
    s.on("timeout", () => (s.destroy(), resolve("TIMEOUT")));
  });
  expect(tcp).not.toBe("CONNECTED");
  await expect(lookup("example.com")).rejects.toBeTruthy();
});

// ---- 1. live private persistence ----------------------------------------------------------

test("each candidate becomes a new PRIVATE website with editable native components and identifiable placeholders", async () => {
  pageA = await ctxA.newPage();
  await connectPage(pageA, A);
  const live: Record<string, unknown> = {};
  for (const c of candidates) {
    await importAs(pageA, c.file, c.name);
    await expectImages(pageA, c);
    // The imported project is already in the editor's exact serialisation: nothing to save.
    await expect(pageA.getByTestId("changes-status"), `${c.id}: a fresh import has no unsaved changes`).toHaveText("All changes saved");
    // Canonical project data and image digests exactly as the candidate (read back from Holochain).
    const s = await savedState(pageA);
    expect(canonical(s.data), `${c.id}: saved project equals the candidate`).toBe(canonical(c.projectData));
    expect(s.digests, `${c.id}: stored images`).toEqual(c.assetDigests);
    await goWebsites(pageA);
    await expect(card(pageA, c.name)).toContainText("1 saved version");
    await card(pageA, c.name).getByTestId("site-open").click();
    // Native components remain editable: heading text, then a style property on it.
    await setHeading(pageA, `${c.name} · edited`);
    await canvas(pageA).locator('[data-ow="heading"]').first().click();
    await expect(pageA.getByTestId("changes-status")).toHaveText("Unsaved changes");
    await save(pageA);
    live[c.id] = { placeholders: c.placeholders, storedImages: c.assetDigests.length, imageSlots: c.imageSlots };
  }
  // Private: one website record per candidate on this agent only; no public identity, no release.
  // (A Node-side session ends the page's session: the launcher allows one at a time.)
  const api = await nodeSession(A);
  const all = (await api("/api/sites/list", {})).body.value as Site[];
  for (const c of candidates) {
    const mine = all.filter((x) => x.name === c.name);
    expect(mine).toHaveLength(1);
    expect(mine[0]!.revisionCount).toBe(2);
    const st = await api("/api/publish/state", { site: mine[0]!.site });
    expect(st.body.ok, `publish/state ${st.body.error?.code}`).toBe(true);
    expect((st.body.value as { publicSite: string | null }).publicSite).toBeNull();
    expect((st.body.value as { releases: unknown[] }).releases).toHaveLength(0);
    (live[c.id] as Record<string, unknown>)["publicSite"] = null;
  }
  record("live-import", live);
  await connectPage(pageA, A);
});

test("reopening preserves canonical data; a second revision exists; a full launcher + conductor restart keeps everything", async ({ browser }) => {
  const before: Record<string, { data: string; digests: string[] }> = {};
  for (const c of candidates) {
    await openSite(pageA, c.name);
    await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveText(`${c.name} · edited`);
    const s = await savedState(pageA);
    before[c.id] = { data: canonical(s.data), digests: s.digests };
    expect(s.digests).toEqual(c.assetDigests);
    await goWebsites(pageA);
    await expect(card(pageA, c.name)).toContainText("2 saved versions");
  }
  await pageA.close();
  await A.stop();
  for (const p of A.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  A = await LauncherProcess.start(stateA, portA, netArgs);
  await ctxA.close();
  ctxA = await guarded(browser);
  pageA = await ctxA.newPage();
  await connectPage(pageA, A);
  for (const c of candidates) {
    await openSite(pageA, c.name);
    await expectImages(pageA, c);
    const s = await savedState(pageA);
    expect(canonical(s.data), `${c.id}: identical after restart`).toBe(before[c.id]!.data);
    expect(s.digests).toEqual(before[c.id]!.digests);
  }
  record("restart", { launcherAndConductorRestarted: true, websitesPreserved: candidates.length });
});

test("restoring the imported revision returns the exact candidate project and image references", async () => {
  const out: Record<string, unknown> = {};
  for (const c of candidates) {
    await openSite(pageA, c.name);
    await pageA.getByTestId("open-history").click();
    const dialog = pageA.getByRole("dialog", { name: "Revision history" });
    await expect(dialog.getByTestId("history-item")).toHaveCount(2);
    const oldest = dialog.getByTestId("history-item").last();
    await oldest.getByTestId("history-restore").click();
    await dialog.getByTestId("restore-confirm").click();
    await expect(pageA.getByTestId("status-message")).toContainText("Restored. It was saved as the newest version", { timeout: 60_000 });
    if (c.firstHeading !== null) await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveText(c.firstHeading);
    await expectImages(pageA, c);
    const s = await savedState(pageA);
    expect(canonical(s.data), `${c.id}: restored = candidate`).toBe(canonical(c.projectData));
    expect(s.digests).toEqual(c.assetDigests);
    // Deterministic static output of the restored revision = Node generation from the candidate.
    const w = await exportAs(pageA, "website", "export-confirm");
    expect(w.digest, `${c.id}: static manifest digest`).toBe(c.staticDigest);
    const again = await exportAs(pageA, "website", "export-confirm");
    expect(again.digest).toBe(w.digest);
    expect(sha(readFileSync(again.file))).toBe(sha(readFileSync(w.file)));
    imported.set(c.id, { ...imported.get(c.id), exportedBackup: (await exportAs(pageA, "project")).file });
    await goWebsites(pageA);
    await expect(card(pageA, c.name)).toContainText("3 saved versions");
    out[c.id] = { revisions: 3, staticDigest: w.digest, restoredEqualsCandidate: true };
  }
  record("restore", out);
});

test("a second isolated installation imports the exported backup and owns its copy independently", async () => {
  pageB = await ctxB.newPage();
  await connectPage(pageB, B);
  await goWebsites(pageB);
  await expect(pageB.getByTestId("site-card")).toHaveCount(0); // A's private websites are not on B
  const out: Record<string, unknown> = {};
  const edits: Record<string, { paragraph: boolean; fontSize: boolean; link: boolean; filledPlaceholder: boolean; placeholdersAfter: number }> = {};
  for (const c of candidates) {
    const file = imported.get(c.id)!.exportedBackup!;
    await importAs(pageB, file, c.name);
    await expectImages(pageB, c);
    const s = await savedState(pageB);
    expect(canonical(s.data)).toBe(canonical(c.projectData));
    await setHeading(pageB, `${c.name} · edited by B`);
    edits[c.id] = await editComponents(pageB, c);
    await save(pageB);
    // The edits are in the saved project read back from Holochain.
    const after = await savedState(pageB);
    const json = canonical(after.data);
    for (const v of [`${c.name} · edited by B`, PARA, "21px", ...(edits[c.id]!.link ? [LINK] : [])]) expect(json, `${c.id}: saved edit ${v}`).toContain(v);
    if (edits[c.id]!.filledPlaceholder) expect(after.digests).toContain(LANDSCAPE_SHA);
  }
  record("editing", edits);
  const apiA = await nodeSession(A);
  const apiB = await nodeSession(B);
  const listA = (await apiA("/api/sites/list", {})).body.value as Site[];
  const listB = (await apiB("/api/sites/list", {})).body.value as Site[];
  for (const c of candidates) {
    const a = listA.find((x) => x.name === c.name)!;
    const b = listB.find((x) => x.name === c.name)!;
    expect(b.site).not.toBe(a.site);
    expect(b.siteId).not.toBe(a.siteId); // the import is a NEW website, not a claim on A's record
    expect(b.revisionCount).toBe(2);
    expect(a.revisionCount).toBe(3); // nothing B did changed A
    const pa = (await apiA("/api/publish/state", { site: a.site })).body.value as { publisher: string };
    const pb = (await apiB("/api/publish/state", { site: b.site })).body.value as { publisher: string };
    expect(pb.publisher).not.toBe(pa.publisher); // different agents
    // B cannot read or write A's website record through its own launcher.
    const foreignLoad = await apiB("/api/revisions/load", { site: a.site, revision: null });
    expect(foreignLoad.body.ok).toBe(false);
    out[c.id] = { aSite: a.site.slice(0, 12), bSite: b.site.slice(0, 12), publishersDiffer: true, foreignLoad: foreignLoad.body.error?.code };
  }
  record("ownership", out);
  await connectPage(pageA, A);
  await connectPage(pageB, B);
});

// ---- 2. signed release of an imported website ---------------------------------------------

test("a synthetic signed release of every imported website is retrieved and verified by an independent peer", async () => {
  const releases: Record<string, unknown> = {};
  for (const c of candidates) {
  await openSite(pageA, c.name);
  await pageA.getByTestId("publish").click();
  const d = pageA.getByRole("dialog", { name: "Publish a release" });
  await expect(d.getByTestId("publish-dialog")).toHaveAttribute("data-phase", "select", { timeout: 60_000 });
  await d.getByTestId("publish-review").click();
  await expect(d.getByTestId("publish-review-step")).toBeVisible({ timeout: 60_000 });
  await expect(d.getByTestId("review-network")).toContainText("Synthetic test network");
  await d.getByTestId("publish-understand").check();
  await d.getByTestId("publish-confirm").click();
  await expect(d.getByTestId("publish-done")).toBeVisible({ timeout: 60_000 });
  const r = {
    release: (await d.getByTestId("done-release").textContent())?.trim() ?? "",
    site: (await d.getByTestId("done-public-site").textContent())?.trim() ?? "",
    publisher: (await d.getByTestId("done-publisher").textContent())?.trim() ?? "",
    digest: (await d.getByTestId("done-digest").textContent())?.trim() ?? "",
  };
  await d.getByTestId("publish-close").click();
  expect(r.digest).toBe(c.staticDigest); // released = the restored imported revision, deterministically
  const zip = await exportAs(pageA, "website", "export-confirm");
  expect(zip.digest).toBe(r.digest);

  // Independent peer B retrieves the release over the synthetic network and verifies the files.
  await goWebsites(pageB);
  const v = pageB.getByRole("dialog", { name: "Verify website files" });
  const deadline = Date.now() + 120_000;
  let conclusion = "";
  for (;;) {
    if (!(await v.isVisible())) await pageB.getByTestId("verify-open").click();
    await v.getByTestId("verify-release").fill(r.release);
    await v.getByTestId("verify-site").fill(r.site);
    await v.getByTestId("verify-publisher").fill(r.publisher);
    await v.getByTestId("verify-file").setInputFiles(zip.file);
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
  for (const id of ["files-match-manifest", "manifest-matches-release", "valid-holochain-release", "expected-website", "expected-publisher"])
    await expect(v.getByTestId(`verify-prop-${id}`)).toHaveAttribute("data-status", "verified");
  const [dl] = await Promise.all([pageB.waitForEvent("download"), v.getByTestId("verify-download-evidence").click()]);
  const ev = readFileSync(await dl.path(), "utf8");
  for (const privateText of [c.name, "edited by B", "site_id"]) expect(ev).not.toContain(privateText);
  await pageB.keyboard.press("Escape");
  imported.set(c.id, { ...imported.get(c.id), release: r });
  releases[c.id] = { digest: r.digest, conclusion, releaseShort: r.release.slice(0, 12), placeholdersOmittedFromRelease: c.placeholders };
  }
  record("release", releases);
});

// ---- 3. interruption recovery and idempotency ---------------------------------------------

/** A site with unsaved edits open in a second window during every fault below. */
let bystander: Page;
const BYSTANDER = "Bystander website";
const UNSAVED = "Unsaved bystander edit";

test("setup: an existing website with unsaved edits stays open in another window", async () => {
  await importAs(pageA, candidates[0]!.file, BYSTANDER);
  bystander = await ctxA.newPage();
  await connectPage(bystander, A);
  await openSite(bystander, BYSTANDER);
  await setHeading(bystander, UNSAVED);
  await expect(bystander.getByTestId("changes-status")).toHaveText("Unsaved changes");
  await connectPage(pageA, A); // takes the single session; the bystander keeps its unsaved edits
});

/**
 * Start an import whose request on `routePath` is disturbed by `handler`, and check the dialog's
 * HONEST outcome: "not-added" only when certain (images stage, or refused before any write);
 * "unknown" when the reply may have been lost after a commit (then it must not claim either way).
 */
async function failingImport(name: string, routePath: string, handler: (route: Route, n: number) => Promise<void>, outcome: "not-added" | "unknown", file = candidates[0]!.file): Promise<{ dialog: ReturnType<Page["getByRole"]>; calls: () => number }> {
  let n = 0;
  await pageA.route(`**${routePath}`, async (route) => {
    n++;
    await handler(route, n);
  });
  const dialog = await reviewImport(pageA, file);
  await dialog.getByTestId("import-name").fill(name);
  await dialog.getByTestId("import-confirm").click();
  await expect(dialog.getByTestId("import-failed")).toBeVisible({ timeout: 120_000 });
  await expect(dialog.getByTestId("import-failed")).toHaveAttribute("data-outcome", outcome);
  if (outcome === "not-added") await expect(dialog.getByTestId("import-failed")).toContainText("No website was added.");
  else {
    await expect(dialog.getByTestId("import-failed")).toContainText("We could not confirm whether the website was added.");
    await expect(dialog.getByTestId("import-failed")).not.toContainText("No website was added.");
  }
  return { dialog, calls: () => n };
}
async function retrySucceeds(dialog: ReturnType<Page["getByRole"]>, routePath: string): Promise<void> {
  await pageA.unroute(`**${routePath}`);
  await expect(dialog.getByTestId("import-confirm")).toHaveText("Try again");
  await dialog.getByTestId("import-confirm").click();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 120_000 });
}

test("failure while storing an image: nothing is added; Try again adds exactly one website", async () => {
  const name = "Fault: asset storage";
  const f = await failingImport(name, "/api/assets/put", (route) => route.abort("connectionreset"), "not-added");
  await retrySucceeds(f.dialog, "/api/assets/put");
  expect(await count(A, name)).toBe(1);
  await connectPage(pageA, A);
  record("fault-asset", { failedCalls: f.calls(), websitesAfterRetry: 1 });
});

test("creation request lost before reaching Holochain: outcome reported as unknown (honestly); retry adds one", async () => {
  const name = "Fault: creation not sent";
  // The browser cannot tell a request lost on the way from a reply lost on the way back.
  const f = await failingImport(name, "/api/sites/create", (route) => route.abort("connectionreset"), "unknown");
  await retrySucceeds(f.dialog, "/api/sites/create");
  expect(await count(A, name)).toBe(1);
  await connectPage(pageA, A);
  record("fault-create", { createCallsBeforeRetry: f.calls(), websitesAfterRetry: 1 });
});

test("response lost AFTER the website was committed: the UI says it could not confirm; 'Check my websites' finds and opens the ONE website", async () => {
  const name = "Fault: response lost";
  const committed: unknown[] = [];
  const f = await failingImport(name, "/api/sites/create", async (route) => {
    const res = await route.fetch(); // reaches the launcher and the conductor: committed
    committed.push(await res.json());
    await route.abort("connectionreset"); // the reply never arrives
  }, "unknown");
  expect(committed).toHaveLength(1);
  expect((committed[0] as { ok: boolean }).ok).toBe(true);
  await pageA.unroute("**/api/sites/create");
  // Reconcile against this attempt's site id: found, so it opens; nothing is created again.
  await f.dialog.getByTestId("import-check").click();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  await expect(pageA.getByTestId("changes-status")).toHaveText("All changes saved");
  const s = (await sites(A)).filter((x) => x.name === name);
  expect(s).toHaveLength(1);
  expect(s[0]!.revisionCount).toBe(1);
  await connectPage(pageA, A);
  record("fault-response-lost", { committed: true, uiOutcome: "unknown", resolvedBy: "check-my-websites", websites: 1 });
});

test("repeated confirmation (double activation) creates exactly one website", async () => {
  const name = "Fault: double confirm";
  let creates = 0;
  await pageA.route("**/api/sites/create", async (route) => {
    creates++;
    await route.fallback();
  });
  const dialog = await reviewImport(pageA, candidates[0]!.file);
  await dialog.getByTestId("import-name").fill(name);
  await dialog.getByTestId("import-confirm").dblclick();
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 120_000 });
  await pageA.unroute("**/api/sites/create");
  expect(await count(A, name)).toBe(1);
  await connectPage(pageA, A);
  record("fault-double-confirm", { createRequests: creates, websites: 1 });
});

test("an abandoned import leaves unreferenced private images (documented), and no website", async () => {
  const name = "Fault: abandoned";
  const stored: { sha256: string; asset: string; deduplicated: boolean }[] = [];
  await pageA.route("**/api/assets/put", async (route) => {
    const res = await route.fetch();
    const j = (await res.json()) as { ok: boolean; value?: { sha256: string; asset: string; deduplicated: boolean } };
    if (j.ok && j.value) stored.push(j.value);
    await route.fulfill({ response: res, json: j });
  });
  await pageA.route("**/api/sites/create", (route) => route.abort("connectionreset"));
  const dialog = await reviewImport(pageA, candidates[1]!.file); // the missing-image candidate: one stored image
  await dialog.getByTestId("import-name").fill(name);
  await dialog.getByTestId("import-confirm").click();
  await expect(dialog.getByTestId("import-failed")).toBeVisible({ timeout: 120_000 });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await pageA.unroute("**/api/assets/put");
  await pageA.unroute("**/api/sites/create");
  expect(await count(A, name)).toBe(0);
  const api = await nodeSession(A);
  const still = [];
  for (const a of stored) still.push((await api("/api/assets/get", { asset: a.asset })).body.ok);
  // The image entries stay in the private source chain. They are deduplicated by digest
  // (here the same bytes are also referenced by earlier imports), never published, and
  // have no listing or removal path in the current product.
  record("abandoned", { storedImageEntries: stored.length, deduplicated: stored.map((a) => a.deduplicated), stillReadable: still, websites: 0 });
  expect(still.every(Boolean), "the abandoned import's images remain stored privately").toBe(true);
  expect(stored.length).toBe(candidates[1]!.assetDigests.length);
  await connectPage(pageA, A);
});

test("conductor killed while storing images: honest failure; after restart a fresh import adds exactly one website", async () => {
  const name = "Fault: conductor crash";
  const before = await sites(A);
  await connectPage(pageA, A);
  const f = await failingImport(name, "/api/assets/put", async (route, n) => {
    if (n === 1) {
      const conductor = A.pids().find((p) => p.marker.endsWith("conductor-config.yaml"));
      expect(conductor).toBeDefined();
      process.kill(conductor!.pid, "SIGKILL");
      await A.waitFor(/conductor process exited unexpectedly/, 30_000).catch(() => undefined);
    }
    await route.fallback();
  }, "not-added");
  await pageA.unroute("**/api/assets/put");
  void f;
  await A.stop();
  for (const p of A.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  A = await LauncherProcess.start(stateA, portA, netArgs);
  // The import dialog's attempt belonged to the stopped session: a fresh page imports again.
  await connectPage(pageA, A);
  await importAs(pageA, candidates[0]!.file, name);
  const after = await sites(A);
  expect(after.filter((x) => x.name === name)).toHaveLength(1);
  for (const s of before) expect(after.find((x) => x.site === s.site)?.revisionCount).toBe(s.revisionCount);
  await connectPage(pageA, A);
  record("fault-conductor", { websites: 1, existingUnchanged: before.length });
});

test("launcher killed after the website was committed: the same dialog reconnects in place, finds the ONE website and opens it", async () => {
  const name = "Fault: launcher crash";
  let committed = false;
  await pageA.route("**/api/sites/create", async (route) => {
    const res = await route.fetch();
    committed = ((await res.json()) as { ok: boolean }).ok;
    A.child.kill("SIGKILL"); // crash: the response is lost with the launcher
    await route.abort("connectionreset");
  });
  const dialog = await reviewImport(pageA, candidates[0]!.file);
  await dialog.getByTestId("import-name").fill(name);
  await dialog.getByTestId("import-confirm").click();
  await expect(dialog.getByTestId("import-failed")).toBeVisible({ timeout: 120_000 });
  await pageA.unroute("**/api/sites/create");
  expect(committed).toBe(true);
  await expect(dialog.getByTestId("import-failed")).toHaveAttribute("data-outcome", "unknown");
  for (const p of A.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  A = await LauncherProcess.start(stateA, portA, netArgs);
  // Same window, same attempt: retrying is refused for the ended session and the dialog offers to
  // reconnect in place (the outcome stays "could not confirm", never "not added").
  await dialog.getByTestId("import-confirm").click();
  await expect(dialog.getByTestId("import-failed")).toHaveAttribute("data-outcome", "disconnected", { timeout: 60_000 });
  await expect(dialog.getByTestId("import-failed")).toContainText("We could not confirm whether the website was added.");
  await dialog.getByTestId("import-reconnect").click();
  await pageA.getByTestId("reconnect-link").fill(await A.newLaunchUrl());
  await pageA.getByTestId("reconnect-confirm").click();
  // After reconnecting, the attempt's site id is checked first: found, so the website opens.
  await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 60_000 });
  expect(await count(A, name)).toBe(1);
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await expect(card(pageA, name)).toHaveCount(1);
  await expect(card(pageA, name)).toContainText("1 saved version");
  record("fault-launcher", { committedBeforeCrash: committed, websitesAfterRestart: 1, resolvedBy: "reconnect-in-place-then-check", newAttemptNeeded: false });
});

test("existing websites and the other window's unsaved edits survive every fault; the bystander still saves", async () => {
  // The bystander's launcher session ended with the restarts above: its edits are still in
  // the canvas, and it reconnects in place (no reload) before saving.
  await expect(canvas(bystander).locator('[data-ow="heading"]').first()).toHaveText(UNSAVED);
  await expect(bystander.getByTestId("changes-status")).toHaveText("Unsaved changes");
  // Save is disabled while disconnected; the connection notice offers Reconnect (edits kept).
  await expect(bystander.getByText("Your changes are kept in this window.")).toBeVisible({ timeout: 60_000 });
  const reconnect = bystander.getByRole("button", { name: "Reconnect" }).first();
  await expect(reconnect).toBeVisible();
  await reconnect.click();
  await bystander.getByTestId("reconnect-link").fill(await A.newLaunchUrl());
  await bystander.getByTestId("reconnect-confirm").click();
  await expect(bystander.getByRole("dialog", { name: "Reconnect to your local Holochain" })).toBeHidden();
  await save(bystander);
  const all = await sites(A);
  expect(all.filter((x) => x.name === BYSTANDER)).toHaveLength(1);
  expect(all.find((x) => x.name === BYSTANDER)?.revisionCount).toBe(2);
  for (const c of candidates) expect(all.filter((x) => x.name === c.name)).toHaveLength(1);
  const names = all.map((x) => x.name);
  expect(new Set(names).size, "no duplicate websites").toBe(names.length);
  record("final-sites", all.map((x) => ({ name: x.name, revisions: x.revisionCount })));
  await bystander.close();
});

test("real candidates: a lost creation response and a double confirmation stay idempotent", async () => {
  const real = candidates.filter((c) => c.id.startsWith("private-"));
  test.skip(real.length === 0, "private real-fixture candidates not supplied (OPENWEB_IMPORT_PRIVATE)");
  await connectPage(pageA, A); // the bystander's reconnect (previous test) took the single session
  const out: Record<string, unknown> = {};
  for (const c of real) {
    const lost = `${c.name} · fault: response lost`;
    const f = await failingImport(lost, "/api/sites/create", async (route) => {
      await route.fetch(); // committed by the conductor
      await route.abort("connectionreset"); // the reply is lost
    }, "unknown", c.file);
    await retrySucceeds(f.dialog, "/api/sites/create");
    await expectImages(pageA, c);
    await expect(pageA.getByTestId("changes-status")).toHaveText("All changes saved");
    const twice = `${c.name} · fault: double confirm`;
    const dialog = await reviewImport(pageA, c.file);
    await dialog.getByTestId("import-name").fill(twice);
    await dialog.getByTestId("import-confirm").dblclick();
    await expect(pageA.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain", { timeout: 120_000 });
    const list = await sites(A);
    expect(list.filter((x) => x.name === lost)).toHaveLength(1);
    expect(list.filter((x) => x.name === twice)).toHaveLength(1);
    await connectPage(pageA, A);
    out[c.id] = { responseLostWebsites: 1, doubleConfirmWebsites: 1 };
  }
  record("real-faults", out);
});
