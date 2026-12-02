/**
 * Milestone 3, end to end: the real UI, the real development launcher and a
 * real Holochain conductor. Nothing is mocked. Runs serially in one isolated
 * state directory under .dev/t/ on a fixed loopback port (so a restarted
 * launcher keeps the same origin and an open page can reconnect in place).
 *
 * The same file runs inside `unshare --user --map-root-user --net` (only a
 * loopback interface exists) for the offline evidence; there the first test
 * proves that external networking is really unavailable.
 */
import { connect as tcpConnect } from "node:net";
import { lookup } from "node:dns/promises";
import path from "node:path";
import { createServer } from "node:net";
import type { Page } from "@playwright/test";
import { canvas, expect, test } from "./fixtures";
import { isAlive, LauncherProcess, rawRequest, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

const IMAGES = path.join(ROOT, "ui/tests/fixtures/images");
const OFFLINE = process.env["OPENWEB_EXPECT_OFFLINE"] === "1";
const stateDir = LauncherProcess.newStateDir();
let L: LauncherProcess;
let port = 0;

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const p = typeof a === "object" && a !== null ? a.port : 0;
      s.close(() => resolve(p));
    });
  });

test.beforeAll(async () => {
  test.setTimeout(240_000);
  port = await freePort();
  L = await LauncherProcess.start(stateDir, port);
});
test.afterAll(async () => {
  await L?.stop();
  for (const p of L?.pids() ?? []) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
});

async function connectPage(page: Page, url?: string): Promise<void> {
  await page.goto(url ?? (await L.newLaunchUrl()));
  await expect(page.getByTestId("connection-status")).toHaveText("Local Holochain connected", { timeout: 30_000 });
}

/** In-app navigation (a page load would end the in-memory session, by design). */
async function goWebsites(page: Page): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Websites" });
  const back = page.getByRole("button", { name: "Back to your websites" });
  if (await back.isVisible()) await back.click();
  else if (await nav.isVisible()) await nav.click();
  else await page.getByRole("button", { name: "Get started" }).click();
  await expect(page.getByRole("heading", { name: "Your websites" })).toBeVisible();
}

async function createWebsite(page: Page, name: string, template: "example" | "blank" = "example"): Promise<void> {
  await goWebsites(page);
  await page.getByRole("button", { name: "Create website" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a website" });
  await expect(dialog.getByText("Saved when you choose Save.")).toBeVisible();
  await dialog.getByLabel("Website name").fill(name);
  await dialog.getByLabel(template === "blank" ? "Blank page" : /Example layout/).check();
  await dialog.getByTestId("create-confirm").click();
  await expect(page.getByTestId("storage-badge")).toHaveText("Temporary · not saved");
  await expect(canvas(page).locator("body")).toBeVisible();
}

/** Select the first heading and replace its text through the properties panel. */
async function setHeading(page: Page, text: string): Promise<void> {
  await canvas(page).locator('[data-ow="heading"]').first().click();
  await expect(page.getByTestId("selected-label")).toHaveText("Heading");
  await page.getByTestId("text-input").fill(text);
  await page.getByTestId("text-input").press("Tab");
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText(text);
}

async function save(page: Page): Promise<void> {
  await page.getByTestId("save-holochain").click();
  await expect(page.getByTestId("status-message")).toContainText("Saved to your local Holochain", { timeout: 60_000 });
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");
}

/** Add an image element and upload a fixture into it; returns the status text. */
async function addImage(page: Page, file: string): Promise<string> {
  await page.getByTestId("add-image").click();
  await canvas(page).locator('[data-ow="image"]').last().click();
  await expect(page.getByTestId("selected-label")).toHaveText("Image");
  await page.getByTestId("image-file").setInputFiles(path.join(IMAGES, file));
  await expect(page.getByTestId("status-message")).toHaveText(/^(Image added \(|Image not added)/, { timeout: 60_000 });
  return (await page.getByTestId("status-message").textContent()) ?? "";
}

/** The image is a real canvas <img> (IMP-1B) drawn from a same-origin blob: URL and really decodes to its size. */
async function imageRendered(page: Page, index: number): Promise<{ src: string; width: number }> {
  const el = canvas(page).locator('[data-ow="image"][data-asset]').nth(index);
  return el.evaluate(async (node) => {
    const src = node.tagName === "IMG" ? node.getAttribute("src") ?? "" : ""; // cross-frame: no instanceof
    if (!/^blob:http:\/\/127\.0\.0\.1:\d+\//.test(src)) return { src, width: 0 };
    await (node as HTMLImageElement).decode();
    return { src, width: (node as HTMLImageElement).naturalWidth };
  });
}

async function backToDashboard(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Back to your websites" }).click();
  await expect(page.getByRole("heading", { name: "Your websites" })).toBeVisible();
}

test("the run's network conditions are what they claim to be", async () => {
  test.skip(!OFFLINE, "host run: external networking is not removed (the namespace run proves offline operation)");
  // Only loopback exists: an external TCP connection and DNS resolution must both fail.
  const tcp = await new Promise<string>((resolve) => {
    const s = tcpConnect({ host: "1.1.1.1", port: 443 });
    s.setTimeout(3000, () => (s.destroy(), resolve("timeout")));
    s.on("connect", () => (s.destroy(), resolve("connected")));
    s.on("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? "error"));
  });
  expect(tcp).not.toBe("connected");
  await expect(lookup("example.com")).rejects.toThrow();
  console.log(`offline check: external TCP → ${tcp}; DNS lookup failed`);
});

test("create, edit, insert an image, save, close, reopen: content and image intact", async ({ page }) => {
  await connectPage(page, L.firstLaunchUrl());
  await goWebsites(page);
  await expect(page.getByTestId("saved-websites-empty")).toBeVisible();

  await createWebsite(page, "Corner Bakery");
  await setHeading(page, "Fresh bread every morning");
  const msg = await addImage(page, "landscape.png");
  expect(msg).toContain("Image added (320 × 200)");
  await canvas(page).locator('[data-ow="image"]').last().click();
  await page.getByLabel("Image description").fill("Our shop front");
  await page.getByLabel("Image description").press("Tab");
  expect((await imageRendered(page, 0)).width).toBe(320);

  // Keyboard shortcut saves; the first save turns the workspace into a saved website.
  await page.keyboard.press("Control+s");
  await expect(page.getByTestId("status-message")).toContainText("Saved to your local Holochain", { timeout: 60_000 });
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain");
  await expect(page).toHaveURL(/\/sites\/uhCkk[A-Za-z0-9_-]{48}$/);
  await expect(page.getByTestId("persistence-status")).toContainText("Storage: private, in your local Holochain");

  // Project JSON carries only the digest, never image bytes or URLs.
  await page.getByTestId("open-json").click();
  await expect(page.getByTestId("json-text")).not.toHaveValue("");
  const json = await page.getByTestId("json-text").inputValue();
  await page.getByRole("dialog", { name: "Project JSON" }).getByRole("button", { name: "Close" }).click();
  expect(json).toMatch(/"data-asset": ?"[0-9a-f]{64}"/);
  expect(json).not.toMatch(/base64|blob:|data:image|https?:\/\//);

  await backToDashboard(page);
  const card = page.getByTestId("site-card").filter({ hasText: "Corner Bakery" });
  await expect(card).toContainText("1 saved version");
  await expect(card).toContainText("Last saved");
  await expect(page.getByTestId("workspace-card")).toHaveCount(0);

  await card.getByTestId("site-open").click();
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText("Fresh bread every morning");
  await expect(canvas(page).locator('[data-ow="image"][data-asset]')).toHaveAttribute("aria-label", "Our shop front");
  await expect.poll(async () => (await imageRendered(page, 0)).width, { timeout: 15_000 }).toBe(320);
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");

  // Nothing was kept in browser storage: Holochain is the only persistent store.
  const storage = await page.evaluate(async () => ({ local: localStorage.length, session: sessionStorage.length, idb: (await indexedDB.databases()).length }));
  expect(storage).toEqual({ local: 0, session: 0, idb: 0 });
});

test("unsaved changes are detected; leaving asks first; saving the same content creates nothing", async ({ page }) => {
  await connectPage(page);
  await goWebsites(page);
  await page.getByTestId("site-card").filter({ hasText: "Corner Bakery" }).getByTestId("site-open").click();
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");

  await page.getByTestId("save-holochain").click();
  await expect(page.getByTestId("status-message")).toHaveText("No changes to save. Everything is already saved in your local Holochain.");

  await setHeading(page, "Fresh bread and coffee");
  await expect(page.getByTestId("changes-status")).toHaveText("Unsaved changes");
  await page.getByRole("button", { name: "Back to your websites" }).click();
  const leave = page.getByRole("dialog", { name: "Leave without saving?" });
  await expect(leave).toBeVisible();
  await leave.getByRole("button", { name: "Stay" }).click();
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText("Fresh bread and coffee");

  // Undo back to the saved state: no longer dirty.
  await page.getByTestId("undo").click();
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");
  await page.getByTestId("redo").click();
  await expect(page.getByTestId("changes-status")).toHaveText("Unsaved changes");

  await page.getByRole("button", { name: "Back to your websites" }).click();
  await leave.getByTestId("leave-save").click();
  await expect(page.getByRole("heading", { name: "Your websites" })).toBeVisible();
  await expect(page.getByTestId("site-card").filter({ hasText: "Corner Bakery" })).toContainText("2 saved versions");
});

test("revision history: inspect, restore an earlier version, history preserved", async ({ page }) => {
  await connectPage(page);
  await goWebsites(page);
  await page.getByTestId("site-card").filter({ hasText: "Corner Bakery" }).getByTestId("site-open").click();
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText("Fresh bread and coffee");

  await page.getByTestId("open-history").click();
  const dialog = page.getByRole("dialog", { name: "Revision history" });
  await expect(dialog.getByTestId("history-item")).toHaveCount(2);
  const oldest = dialog.getByTestId("history-item").last();
  await oldest.getByRole("button", { name: /Inspect/ }).click();
  await expect(oldest.getByTestId("history-outline")).toContainText("Fresh bread every morning");
  await expect(oldest.getByTestId("history-outline")).toContainText("1 image");
  await oldest.getByTestId("history-restore").click();
  await dialog.getByTestId("restore-confirm").click();
  await expect(page.getByTestId("status-message")).toContainText("Restored. It was saved as the newest version", { timeout: 60_000 });
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText("Fresh bread every morning");
  await expect.poll(async () => (await imageRendered(page, 0)).width, { timeout: 15_000 }).toBe(320);
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");

  await page.getByTestId("open-history").click();
  await expect(dialog.getByTestId("history-item")).toHaveCount(3);
  await expect(dialog.getByTestId("history-item").first()).toContainText("restored from the version of");
  await expect(dialog.getByTestId("history-item").first()).toContainText("Current");
  await dialog.getByRole("button", { name: "Close" }).last().click();
});

test("identical images are deduplicated; unsafe and unsupported files are refused", async ({ page }) => {
  await connectPage(page);
  await createWebsite(page, "Gallery", "blank");
  expect(await addImage(page, "landscape.jpg")).toContain("Stored privately in your local Holochain");
  expect(await addImage(page, "landscape.jpg")).toContain("It was already stored, so no new copy was made.");
  expect(await addImage(page, "landscape.webp")).toContain("Image added (240 × 160)");
  expect(await addImage(page, "animated.gif")).toContain("Image added (64 × 48)");
  for (const [file, why] of [
    ["vector.svg", "This file is not a supported image."],
    ["html-named.png", "This file is not a supported image."],
    ["polyglot-png-html.png", "This file is not a supported image."],
    ["truncated.png", "This file is not a supported image."],
    ["huge-dimensions.png", "This file is not a supported image."],
    ["oversized-noise.png", "This is larger than the allowed size."],
  ] as const) {
    // A different message first, so each rejection below is observed afresh.
    await page.getByTestId("add-spacer").click();
    await expect(page.getByTestId("status-message")).toContainText("Spacer added");
    await canvas(page).locator('[data-ow="image"]').first().click();
    await page.getByTestId("image-file").setInputFiles(path.join(IMAGES, file));
    await expect(page.getByTestId("status-message"), file).toContainText(`Image not added. ${why}`, { timeout: 30_000 });
  }
  await save(page);
  for (let i = 0; i < 4; i++) await expect.poll(async () => (await imageRendered(page, i)).width, { timeout: 15_000 }).toBeGreaterThan(0);
});

test("the launcher API refuses malicious projects, forged references and unknown functions", async ({ page }) => {
  // Use the API directly, as a hostile local page holding a valid session would.
  const secret = new URL(await L.newLaunchUrl()).hash.slice("#launch=".length);
  const h = { "Content-Type": "application/json", Origin: L.origin };
  const s = await rawRequest(port, "POST", "/api/session", h, JSON.stringify({ launchSecret: secret }));
  const token = (JSON.parse(s.body) as { value: { sessionToken: string } }).value.sessionToken;
  const auth = { ...h, Authorization: `Bearer ${token}` };
  const api = async (p: string, body: unknown) => {
    const r = await rawRequest(port, "POST", p, auth, JSON.stringify(body));
    return { status: r.status, body: JSON.parse(r.body) as { ok: boolean; value?: unknown; error?: { code: string; message: string } } };
  };
  const sites = (await api("/api/sites/list", {})).body.value as { site: string; latestRevision: string; name: string }[];
  const site = sites.find((x) => x.name === "Corner Bakery");
  expect(site).toBeDefined();
  const loaded = (await api("/api/revisions/load", { site: site!.site, revision: null })).body.value as { project: unknown; assets: { sha256: string; asset: string }[] };

  const { readFileSync, readdirSync } = await import("node:fs");
  const mal = path.join(ROOT, "ui/tests/fixtures/projects/malicious");
  for (const f of readdirSync(mal).filter((x) => x !== "expected.json")) {
    const r = await api("/api/revisions/save", { site: site!.site, expectedParent: site!.latestRevision, name: "x", project: JSON.parse(readFileSync(path.join(mal, f), "utf8")), assets: [], opId: "AAAAAAAAAAAAAAAAAAAAAA" });
    expect(r.status, f).not.toBe(200);
    expect(["VALIDATION_FAILED", "OVERSIZED", "INVALID_INPUT"], f).toContain(r.body.error?.code);
  }
  // A reference to an image that is not the one stored there.
  const forged = await api("/api/revisions/save", { site: site!.site, expectedParent: site!.latestRevision, name: "x", project: loaded.project, assets: loaded.assets.map((a) => ({ ...a, sha256: "0".repeat(64) })), opId: "BBBBBBBBBBBBBBBBBBBBBB" });
  expect(forged.body.error?.code).toBe("VALIDATION_FAILED");
  // No generic zome-call endpoint, no extra fields smuggled through.
  expect((await api("/api/zome/call", { fn: "save_revision" })).status).toBe(404);
  expect((await api("/api/holochain/call", {})).status).toBe(404);
  expect((await api("/api/sites/list", { fn_name: "init" })).body.error?.code).toBe("INVALID_INPUT");
  // An oversized body is refused before parsing.
  const huge = await rawRequest(port, "POST", "/api/revisions/save", auth, JSON.stringify({ pad: "x".repeat(400 * 1024) }));
  expect(huge.status).toBe(413);
  // Errors are typed catalogue entries: no raw conductor text or secrets.
  const stale = await api("/api/revisions/save", { site: site!.site, expectedParent: null, name: "x", project: loaded.project, assets: loaded.assets, opId: "CCCCCCCCCCCCCCCCCCCCCC" });
  expect(stale.status).toBe(409);
  expect(stale.body.error?.code).toBe("STALE_REVISION");
  expect(JSON.stringify(stale.body)).not.toMatch(/Guest|ribosome|wasm|HeadMoved|uhCAk|expected parent/i);
  void page;
});

test("concurrent saves through the API: exactly one wins, the other is told it is stale", async () => {
  const secret = new URL(await L.newLaunchUrl()).hash.slice("#launch=".length);
  const h = { "Content-Type": "application/json", Origin: L.origin };
  const s = await rawRequest(port, "POST", "/api/session", h, JSON.stringify({ launchSecret: secret }));
  const auth = { ...h, Authorization: `Bearer ${(JSON.parse(s.body) as { value: { sessionToken: string } }).value.sessionToken}` };
  const post = (p: string, b: unknown) => rawRequest(port, "POST", p, auth, JSON.stringify(b)).then((r) => ({ status: r.status, body: JSON.parse(r.body) as { value?: never; error?: { code: string } } }));
  const sites = (await post("/api/sites/list", {})).body.value as unknown as { site: string; latestRevision: string; name: string }[];
  const site = sites.find((x) => x.name === "Corner Bakery")!;
  const loaded = (await post("/api/revisions/load", { site: site.site, revision: null })).body.value as unknown as { project: unknown; assets: unknown[] };
  /** The same project with its first text node changed (a valid, different revision). */
  const variant = (text: string): unknown => {
    const p = structuredClone(loaded.project);
    const visit = (o: unknown): boolean => {
      if (typeof o !== "object" || o === null) return false;
      const r = o as Record<string, unknown>;
      if (r["type"] === "textnode" && typeof r["content"] === "string") {
        r["content"] = text;
        return true;
      }
      return Object.values(r).some((v) => (Array.isArray(v) ? v.some(visit) : visit(v)));
    };
    visit(p);
    return p;
  };
  const results = await Promise.all(
    ["Window A", "Window B", "Window C", "Window D"].map((t, i) => post("/api/revisions/save", { site: site.site, expectedParent: site.latestRevision, name: "Corner Bakery", project: variant(t), assets: loaded.assets, opId: `concurrent${i}`.padEnd(22, "x") })),
  );
  const codes = results.map((r) => (r.status === 200 ? "OK" : r.body.error?.code));
  console.log(`concurrent API saves: ${codes.join(", ")}`);
  expect(codes.filter((c) => c === "OK")).toHaveLength(1);
  for (const c of codes.filter((x) => x !== "OK")) expect(["STALE_REVISION", "CONFLICT"]).toContain(c);
});

test("two editor windows: the second save is detected as stale and nothing is overwritten silently", async ({ context }) => {
  const a = await context.newPage();
  await connectPage(a);
  await goWebsites(a);
  await a.getByTestId("site-card").filter({ hasText: "Corner Bakery" }).getByTestId("site-open").click();
  await expect(a.getByTestId("changes-status")).toHaveText("All changes saved");

  // Window B takes over the (single) session, opens the same website and saves.
  const b = await context.newPage();
  await connectPage(b);
  await goWebsites(b);
  await b.getByTestId("site-card").filter({ hasText: "Corner Bakery" }).getByTestId("site-open").click();
  await setHeading(b, "Edited in window B");
  await save(b);
  await b.close();

  // Window A edits and saves: its session ended, so it reconnects in place (edits kept)…
  await setHeading(a, "Edited in window A");
  await a.getByTestId("save-holochain").click();
  await expect(a.getByTestId("save-problem")).toBeVisible();
  await expect(canvas(a).locator('[data-ow="heading"]').first()).toHaveText("Edited in window A");
  await a.getByTestId("save-problem").getByRole("button", { name: "Reconnect" }).click();
  await a.getByTestId("reconnect-link").fill(await L.newLaunchUrl());
  await a.getByTestId("reconnect-confirm").click();
  // …and its save is refused as stale, with explicit choices.
  await a.getByTestId("save-holochain").click();
  await expect(a.getByTestId("save-problem")).toHaveAttribute("data-kind", "stale", { timeout: 60_000 });
  await expect(canvas(a).locator('[data-ow="heading"]').first()).toHaveText("Edited in window A");
  await a.getByTestId("stale-keep-mine").click();
  await expect(a.getByTestId("status-message")).toContainText("Saved to your local Holochain", { timeout: 60_000 });

  // Both versions exist in the history: B's was not overwritten.
  await a.getByTestId("open-history").click();
  const items = a.getByRole("dialog", { name: "Revision history" }).getByTestId("history-item");
  await expect(items.first()).toBeVisible();
  const n = await items.count();
  const outlines: string[] = [];
  for (const i of [0, 1]) {
    await items.nth(i).getByRole("button", { name: /Inspect/ }).click();
    outlines.push((await items.nth(i).getByTestId("history-outline").textContent()) ?? "");
  }
  expect(outlines[0]).toContain("Edited in window A");
  expect(outlines[1]).toContain("Edited in window B");
  expect(n).toBeGreaterThanOrEqual(5);
  await a.close();
});

test("conductor unavailable: the save fails honestly, edits are kept, and recovery saves them", async ({ page }) => {
  await connectPage(page);
  await goWebsites(page);
  await page.getByTestId("site-card").filter({ hasText: "Corner Bakery" }).getByTestId("site-open").click();
  await setHeading(page, "Written while Holochain was down");

  // Stop the conductor abruptly (our own child process, verified by its marker).
  const conductor = L.pids().find((p) => p.marker.endsWith("conductor-config.yaml"));
  expect(conductor).toBeDefined();
  process.kill(conductor!.pid, "SIGKILL");
  await L.waitFor(/conductor process exited unexpectedly/, 30_000).catch(() => undefined);

  await page.getByTestId("save-holochain").click();
  const problem = page.getByTestId("save-problem");
  await expect(problem).toBeVisible({ timeout: 60_000 });
  await expect(problem).toContainText("The local Holochain service is not running.");
  await expect(problem).toContainText("Your changes are still here.");
  await expect(page.getByTestId("changes-status")).toHaveText("Unsaved changes");
  await expect(page.getByTestId("storage-badge")).toHaveText("Saved in your local Holochain"); // the earlier save, honestly
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText("Written while Holochain was down");

  // Full launcher + conductor restart on the same data and origin; reconnect in place.
  await L.stop();
  L = await LauncherProcess.start(stateDir, port);
  // The window's session belonged to the stopped launcher: the app offers to
  // reconnect (Save itself is aria-disabled while disconnected). Edits are kept.
  const reconnect = page.getByTestId("save-problem").getByRole("button", { name: "Reconnect" });
  await expect(reconnect).toBeVisible({ timeout: 60_000 });
  await reconnect.click();
  await page.getByTestId("reconnect-link").fill(await L.newLaunchUrl());
  await page.getByTestId("reconnect-confirm").click();
  await expect(page.getByRole("dialog", { name: "Reconnect to your local Holochain" })).toBeHidden();
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText("Written while Holochain was down");
  await page.getByTestId("save-holochain").click();
  await expect(page.getByTestId("status-message")).toContainText("Saved to your local Holochain", { timeout: 60_000 });
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");
});

test("full restart: a fresh browser and a restarted launcher and conductor recover the website and its images", async ({ browser }) => {
  await L.stop();
  L = await LauncherProcess.start(stateDir, port);
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await connectPage(page);
  await goWebsites(page);
  const card = page.getByTestId("site-card").filter({ hasText: "Corner Bakery" });
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("site-card").filter({ hasText: "Gallery" })).toContainText("1 saved version");
  await card.getByTestId("site-open").click();
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText("Written while Holochain was down");
  await goWebsites(page);
  await page.getByTestId("site-card").filter({ hasText: "Gallery" }).getByTestId("site-open").click();
  await expect(canvas(page).locator('[data-ow="image"][data-asset]')).toHaveCount(4);
  for (let i = 0; i < 4; i++) await expect.poll(async () => (await imageRendered(page, i)).width, { timeout: 15_000 }).toBeGreaterThan(0);
  await ctx.close();
});
