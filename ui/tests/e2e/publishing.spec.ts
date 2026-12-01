/**
 * Milestone 5, end to end: signed releases and independent verification with the real
 * UI, real development launchers and real Holochain conductors. Nothing is mocked.
 *
 * Two installations (separate state directories, keystores, agents and PRIVATE website
 * networks) share only an explicitly configured synthetic publishing TEST network on a
 * project-owned loopback bootstrap. A creates, saves and releases a website; B retrieves
 * the release from the network and verifies separately supplied website files. Also:
 * cancel, unsaved edits, later releases, history, two windows, simultaneous API
 * confirmations, an interrupted publication, disabled publishing, keyboard use.
 *
 * The same file runs inside `unshare --user --map-root-user --net` (loopback only) for the
 * offline evidence (OPENWEB_EXPECT_OFFLINE=1).
 */
import { randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect as tcpConnect, createServer } from "node:net";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { extractZipEntry, readZipDirectory, writeZip } from "../../../shared/zip.ts";
import { startBootstrap, stopManaged, waitForTcp, type ManagedProcess } from "../../../scripts/lib/dev-runtime.ts";
import { canvas, expect, test } from "./fixtures";
import { isAlive, LauncherProcess, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

const OFFLINE = process.env["OPENWEB_EXPECT_OFFLINE"] === "1";
const CAPTURE = process.env["OPENWEB_CAPTURE"] === "1";
const SHOTS = path.join(ROOT, "docs/milestone-reports/m5-screenshots");
/** Representative synthetic release records and verification fixtures (OPENWEB_CAPTURE=1). */
const FIXTURES = path.join(ROOT, "ui/tests/fixtures/verification");
const OUT = path.join(ROOT, ".dev/t", `m5-${Date.now().toString(36)}`);
mkdirSync(OUT, { recursive: true });
if (CAPTURE) mkdirSync(SHOTS, { recursive: true });
if (CAPTURE) mkdirSync(FIXTURES, { recursive: true });

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      const p = typeof a === "object" && a !== null ? a.port : 0;
      s.close(() => resolve(p));
    });
  });

const SEED = `openweb-publishing-test-${randomBytes(16).toString("hex")}`;
let bootstrap: ManagedProcess;
let netArgs: string[] = [];
let A: LauncherProcess;
let B: LauncherProcess;
let portA = 0;
let stateA = "";
let portB = 0;
let stateB = "";
let ctxA: BrowserContext;
let ctxB: BrowserContext;
let pageA: Page;
let pageB: Page;
const rel: { first?: string; site?: string; publisher?: string; digest?: string; zip?: string; second?: string } = {};

const violations: string[] = [];
async function guarded(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ acceptDownloads: true });
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (u.hostname === "127.0.0.1" || ["data:", "blob:", "about:"].includes(u.protocol)) return route.continue();
    violations.push(`external request ${u.protocol}//${u.host}`);
    return route.abort("blockedbyclient");
  });
  ctx.on("page", (p) => {
    p.on("pageerror", (e) => violations.push(`page error ${e.name}`));
    p.on("dialog", (d) => (violations.push(`dialog ${d.type()}`), void d.dismiss()));
  });
  return ctx;
}
test.afterEach(() => {
  expect(violations, "no external request, page error or JS dialog").toEqual([]);
});

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  const bp = await freePort();
  bootstrap = startBootstrap(OUT, bp, await freePort());
  await waitForTcp(bp, 20_000);
  netArgs = ["--publishing-network", SEED, "--bootstrap-url", `http://127.0.0.1:${bp}`];
  portA = await freePort();
  stateA = LauncherProcess.newStateDir();
  A = await LauncherProcess.start(stateA, portA, netArgs);
  portB = await freePort();
  stateB = LauncherProcess.newStateDir();
  B = await LauncherProcess.start(stateB, portB, netArgs);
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
});

async function connectPage(page: Page, L: LauncherProcess): Promise<void> {
  // A restarted launcher keeps its port: the new launch URL then differs only in its
  // #fragment, which would be a same-document navigation. Force a real page load.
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
async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  if (CAPTURE) copyFileSync(path.join(OUT, `${name}.png`), path.join(SHOTS, `${name}.png`));
}
const publishDialog = (page: Page) => page.getByRole("dialog", { name: "Publish a release" });

async function openPublish(page: Page): Promise<void> {
  await page.getByTestId("publish").click();
  await expect(publishDialog(page).getByTestId("publish-dialog")).toHaveAttribute("data-phase", "select", { timeout: 60_000 });
}
/** Review the selected saved version and record it, by KEYBOARD (accessibility). */
async function reviewAndRecordByKeyboard(page: Page): Promise<{ release: string; site: string; publisher: string; digest: string }> {
  const d = publishDialog(page);
  await d.getByTestId("publish-review").focus();
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("publish-review-step")).toBeVisible({ timeout: 60_000 });
  await expect(d.getByTestId("publish-confirm")).toHaveAttribute("aria-disabled", "true"); // no confirmation yet
  await d.getByTestId("publish-understand").focus();
  await page.keyboard.press("Space");
  await d.getByTestId("publish-confirm").focus();
  await page.keyboard.press("Enter");
  await expect(d.getByTestId("publish-done")).toBeVisible({ timeout: 60_000 });
  return {
    release: (await d.getByTestId("done-release").textContent())?.trim() ?? "",
    site: (await d.getByTestId("done-public-site").textContent())?.trim() ?? "",
    publisher: (await d.getByTestId("done-publisher").textContent())?.trim() ?? "",
    digest: (await d.getByTestId("done-digest").textContent())?.trim() ?? "",
  };
}

async function exportWebsiteZip(page: Page, button: "export-confirm" | "export-last-saved"): Promise<{ file: string; digest: string }> {
  await page.getByTestId("open-export").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByTestId("export-kind-website").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), dialog.getByTestId(button).click()]);
  await expect(dialog.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  const file = path.join(OUT, `${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  const digest = (await dialog.getByTestId("export-digest").textContent())?.trim() ?? "";
  await dialog.getByTestId("export-close").click();
  return { file, digest };
}

/** Verify on B's dashboard; retries while the release has not reached B yet. */
async function verifyOnB(page: Page, input: { release: string; site?: string; publisher?: string; file: string }, timeoutMs = 120_000): Promise<string> {
  const d = page.getByRole("dialog", { name: "Verify website files" });
  const fill = async (): Promise<void> => {
    if (!(await d.isVisible())) await page.getByTestId("verify-open").click();
    await d.getByTestId("verify-release").fill(input.release);
    await d.getByTestId("verify-site").fill(input.site ?? "");
    await d.getByTestId("verify-publisher").fill(input.publisher ?? "");
    await d.getByTestId("verify-file").setInputFiles(input.file);
  };
  await fill();
  const deadline = Date.now() + timeoutMs;
  for (let attempt = 1; ; attempt++) {
    await d.getByTestId("verify-run").click({ timeout: 15_000 });
    const report = d.getByTestId("verify-report");
    try {
      await expect(report).toBeVisible({ timeout: 5_000 });
      return (await report.getAttribute("data-conclusion")) ?? "";
    } catch {
      const open = await d.isVisible();
      const notice = open ? ((await d.locator(".ow-notice").allTextContents()).join(" | ").slice(0, 200)) : "";
      console.log(`verifyOnB attempt ${attempt}: dialog ${open ? "open" : "CLOSED"}; notice: ${notice}`);
      if (Date.now() > deadline) throw new Error("the release never reached B");
      await page.waitForTimeout(2_000);
      if (!open) await fill();
    }
  }
}

/** A Node-side session on a launcher (another "window"), for API-level checks. */
async function nodeSession(L: LauncherProcess): Promise<(p: string, body: unknown) => Promise<{ status: number; body: { ok: boolean; value?: Record<string, unknown>; error?: { code: string } } }>> {
  const secret = new URL(await L.newLaunchUrl()).hash.slice("#launch=".length);
  const r = await fetch(`${L.origin}/api/session`, { method: "POST", headers: { "Content-Type": "application/json", Origin: L.origin }, body: JSON.stringify({ launchSecret: secret }) });
  const token = ((await r.json()) as { value: { sessionToken: string } }).value.sessionToken;
  return async (p, body) => {
    const res = await fetch(`${L.origin}${p}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: L.origin, Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    return { status: res.status, body: (await res.json()) as { ok: boolean; value?: Record<string, unknown>; error?: { code: string } } };
  };
}
const opId = (): string => randomBytes(16).toString("base64url");

test("offline conditions (namespace runs only)", async () => {
  test.skip(!OFFLINE, "offline-only check");
  const tcp = await new Promise<string>((resolve) => {
    const s = tcpConnect({ host: "1.1.1.1", port: 443 });
    s.on("connect", () => (s.destroy(), resolve("CONNECTED")));
    s.on("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? "ERROR"));
  });
  expect(tcp).toBe("ENETUNREACH");
  await expect(lookup("example.org")).rejects.toThrow();
});

test("create and save; review a release; cancelling creates no public record", async () => {
  pageA = await ctxA.newPage();
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await pageA.getByRole("button", { name: "Create website" }).click();
  const create = pageA.getByRole("dialog", { name: "Create a website" });
  await create.getByLabel("Website name").fill("Release Bakery");
  await create.getByTestId("create-confirm").click();
  await setHeading(pageA, "Release one");
  await save(pageA);
  await openPublish(pageA);
  const d = publishDialog(pageA);
  await expect(d.getByTestId("release-history-empty")).toBeVisible();
  await expect(d.getByTestId("publish-version-0")).toBeChecked();
  await shot(pageA, "01-publish-select-version");
  await d.getByTestId("publish-review").click();
  await expect(d.getByTestId("publish-review-step")).toBeVisible({ timeout: 60_000 });
  await expect(d.getByTestId("review-digest")).toHaveText(/^[0-9a-f]{64}$/);
  await expect(d.getByTestId("review-public-site")).toContainText("A new public website identity will be created.");
  await expect(d.getByTestId("review-network")).toContainText("Synthetic test network");
  await expect(d).toContainText("Your website is not hosted yet");
  await expect(d).toContainText("may remain available even if you later remove the website files");
  await expect(d).toContainText("Separate networks do not make your identity unlinkable");
  await shot(pageA, "02-publish-review");
  await d.getByTestId("publish-cancel").click();
  await expect(d).toBeHidden();
  await openPublish(pageA);
  await expect(publishDialog(pageA).getByTestId("release-history-empty")).toBeVisible();
  await pageA.keyboard.press("Escape");
});

test("unsaved edits are not published or saved silently; keyboard confirmation records the saved version", async () => {
  await setHeading(pageA, "Unsaved draft text");
  await expect(pageA.getByTestId("changes-status")).not.toHaveText("All changes saved");
  await openPublish(pageA);
  await expect(publishDialog(pageA)).toContainText("Your unsaved changes are not included.");
  const r = await reviewAndRecordByKeyboard(pageA);
  Object.assign(rel, { first: r.release, site: r.site, publisher: r.publisher, digest: r.digest });
  const d = publishDialog(pageA);
  await expect(d).toContainText("Release recorded.");
  await expect(d).toContainText("Your website is not hosted yet.");
  await expect(d).toContainText("Publisher identity has not been independently verified.");
  await shot(pageA, "03-release-recorded");
  await d.getByTestId("publish-close").click();
  await expect(pageA.getByTestId("release-status")).toContainText("not hosted");
  // Still unsaved, never saved silently.
  await expect(pageA.getByTestId("changes-status")).not.toHaveText("All changes saved");
  await expect(canvas(pageA).locator('[data-ow="heading"]').first()).toHaveText("Unsaved draft text");
  // The released fingerprint = the export of the LAST SAVED version.
  const z = await exportWebsiteZip(pageA, "export-last-saved");
  expect(z.digest).toBe(rel.digest);
  rel.zip = z.file;
});

test("agent B retrieves the release over the network and verifies the separately supplied files", async () => {
  pageB = await ctxB.newPage();
  await connectPage(pageB, B);
  await goWebsites(pageB);
  await expect(pageB.getByTestId("site-card")).toHaveCount(0); // A's private websites are not on B
  const conclusion = await verifyOnB(pageB, { release: rel.first as string, site: rel.site as string, publisher: rel.publisher as string, file: rel.zip as string });
  expect(conclusion).toBe("files-match-authorised-release");
  const d = pageB.getByRole("dialog", { name: "Verify website files" });
  for (const id of ["files-match-manifest", "manifest-matches-release", "valid-holochain-release", "expected-website", "expected-publisher"]) {
    await expect(d.getByTestId(`verify-prop-${id}`)).toHaveAttribute("data-status", "verified");
  }
  for (const id of ["domain-control", "real-world-identity", "organisation-identity", "credential-status", "revocation-status", "website-safety"]) {
    await expect(d.getByTestId(`verify-prop-${id}`)).toHaveAttribute("data-status", "not-implemented");
  }
  await expect(d).toContainText("Website files match the authorised release.");
  await expect(d).toContainText("Publisher identity has not been independently verified.");
  for (const banned of ["Website secure", "Phishing protected", "Verified business"]) await expect(d).not.toContainText(banned);
  await shot(pageB, "04-verify-match");
  // The evidence B saw holds public release data only (no private ids, names or content).
  const [dl] = await Promise.all([pageB.waitForEvent("download"), d.getByTestId("verify-download-evidence").click()]);
  const evidence = readFileSync(await dl.path(), "utf8");
  for (const v of (evidence.match(/uhCkk[A-Za-z0-9_-]{48}/g) ?? [])) expect([rel.first, rel.site]).toContain(v);
  for (const privateText of ["Release Bakery", "Release one", "Unsaved draft", "site_id", "revision"]) expect(evidence).not.toContain(privateText);
  writeFileSync(path.join(OUT, "evidence-first.json"), evidence);
  if (CAPTURE) {
    writeFileSync(path.join(FIXTURES, "release-evidence.json"), evidence);
    copyFileSync(rel.zip as string, path.join(FIXTURES, "release-website.zip"));
  }
});

test("altered files, an unexpected publisher and a wrong website are refused", async () => {
  // Alter ONE file inside the website ZIP.
  const bytes = new Uint8Array(readFileSync(rel.zip as string));
  const dir = readZipDirectory(bytes, { maxArchiveBytes: 8 << 20, maxEntries: 300, maxEntryBytes: 4 << 20, maxTotalBytes: 8 << 20, maxRatio: 1100 });
  if (!dir.ok) throw new Error("zip");
  const entries: { path: string; data: Uint8Array }[] = [];
  for (const e of dir.entries) {
    const x = await extractZipEntry(bytes, e, 4 << 20);
    if (!x.ok) throw new Error("zip entry");
    entries.push({ path: e.path, data: e.path === "index.html" ? new TextEncoder().encode(new TextDecoder().decode(x.data).replace("Release one", "Release 0ne - log in here")) : x.data });
  }
  const altered = path.join(OUT, "altered-website.zip");
  writeFileSync(altered, writeZip(entries));
  if (CAPTURE) copyFileSync(altered, path.join(FIXTURES, "release-website-altered.zip"));
  expect(await verifyOnB(pageB, { release: rel.first as string, site: rel.site as string, publisher: rel.publisher as string, file: altered })).toBe("files-do-not-match");
  const d = pageB.getByRole("dialog", { name: "Verify website files" });
  await expect(d.getByTestId("verify-prop-files-match-manifest")).toHaveAttribute("data-status", "failed");
  await shot(pageB, "05-verify-altered");
  const stranger = "uhCAk" + "Q".repeat(48);
  expect(await verifyOnB(pageB, { release: rel.first as string, publisher: stranger, file: rel.zip as string })).toBe("release-not-authorised");
  await expect(d.getByTestId("verify-prop-expected-publisher")).toHaveAttribute("data-reason", "WRONG_PUBLISHER");
  const otherSite = "uhCkk" + "Q".repeat(48);
  expect(await verifyOnB(pageB, { release: rel.first as string, site: otherSite, file: rel.zip as string })).toBe("release-not-authorised");
  // Regression (M5 finding): choosing the same file again fires a bubbling "cancel" event
  // on the file input; it must not close the dialog.
  await d.getByTestId("verify-file").setInputFiles(rel.zip as string);
  await d.getByTestId("verify-file").setInputFiles(rel.zip as string);
  await expect(d).toBeVisible();
  // No expectation at all: a valid release from an unnamed publisher is not "authorised".
  expect(await verifyOnB(pageB, { release: rel.first as string, file: rel.zip as string })).toBe("files-match-release-unknown-publisher");
  await d.getByTestId("verify-close").click();
});

test("the owner sees that another peer received the release (signed validation receipt)", async () => {
  await openPublish(pageA);
  const item = publishDialog(pageA).getByTestId("release-item").first();
  await expect(item).toContainText("Received by", { timeout: 180_000 });
  await shot(pageA, "06-release-history-received");
  await pageA.keyboard.press("Escape");
});

test("a later release reuses the public website; the earlier release is reported as historical", async () => {
  await setHeading(pageA, "Release two");
  await save(pageA);
  await openPublish(pageA);
  const d = publishDialog(pageA);
  await d.getByTestId("publish-review").click();
  await expect(d.getByTestId("review-public-site")).toContainText("Existing public website");
  await expect(d.getByTestId("review-replaces")).toContainText("stays in the history");
  await d.getByTestId("publish-understand").check();
  await d.getByTestId("publish-confirm").click();
  await expect(d.getByTestId("publish-done")).toBeVisible({ timeout: 60_000 });
  rel.second = (await d.getByTestId("done-release").textContent())?.trim() ?? "";
  expect(await d.getByTestId("done-public-site").textContent()).toBe(rel.site);
  await d.getByTestId("publish-close").click();
  await openPublish(pageA);
  await expect(d.getByTestId("release-item")).toHaveCount(2);
  await expect(d.getByTestId("release-item").first()).toContainText("Latest release known to this computer");
  await pageA.keyboard.press("Escape");
  // B: the first release's files still verify, but B now reports them as an OLDER release.
  const deadline = Date.now() + 120_000;
  for (;;) {
    expect(await verifyOnB(pageB, { release: rel.first as string, site: rel.site as string, file: rel.zip as string })).toBe("files-match-authorised-release");
    const reason = await pageB.getByTestId("verify-prop-release-currency").getAttribute("data-reason");
    if (reason === "HISTORICAL") break;
    if (Date.now() > deadline) throw new Error(`B never saw the newer release (${reason})`);
    await pageB.waitForTimeout(3_000);
  }
  await expect(pageB.getByTestId("verify-report")).toContainText("A newer release of this website exists");
  await shot(pageB, "07-verify-historical");
  await pageB.getByTestId("verify-close").click();
});

test("two windows: a review made stale by another window is refused, then recovers", async () => {
  await openPublish(pageA);
  const d = publishDialog(pageA);
  await d.getByTestId("publish-review").click();
  await expect(d.getByTestId("publish-review-step")).toBeVisible({ timeout: 60_000 });
  // Window 2 takes over the (single) launcher session and records a release first.
  const w2 = await ctxA.newPage();
  await connectPage(w2, A);
  await goWebsites(w2);
  await w2.getByTestId("site-card").filter({ hasText: "Release Bakery" }).getByTestId("site-open").click();
  await openPublish(w2);
  await reviewAndRecordByKeyboard(w2);
  await w2.close();
  // Window 1: its session ended; reconnect in place, retry the same review -> stale.
  await d.getByTestId("publish-understand").check();
  await d.getByTestId("publish-confirm").click();
  await expect(d.getByTestId("publish-error")).toHaveAttribute("data-code", /SESSION_(EXPIRED|REQUIRED)/, { timeout: 30_000 });
  await d.getByTestId("publish-reconnect").click();
  await pageA.getByTestId("reconnect-link").fill(await A.newLaunchUrl());
  await pageA.getByTestId("reconnect-confirm").click();
  await d.getByTestId("publish-retry").click();
  await expect(d.getByTestId("publish-error")).toHaveAttribute("data-code", "STALE_RELEASE", { timeout: 60_000 });
  await shot(pageA, "08-publish-stale-review-again");
  await d.getByTestId("publish-review-again").click();
  await expect(d.getByTestId("publish-review-step")).toBeVisible({ timeout: 60_000 });
  await d.getByTestId("publish-understand").check();
  await d.getByTestId("publish-confirm").click();
  await expect(d.getByTestId("publish-done")).toBeVisible({ timeout: 60_000 });
  await d.getByTestId("publish-close").click();
  await openPublish(pageA);
  await expect(d.getByTestId("release-item")).toHaveCount(4);
  await pageA.keyboard.press("Escape");
});

test("a release recorded while the other peer is offline reaches it when it comes back", async () => {
  await B.stop(); // B (and its conductor) offline
  const api = await nodeSession(A);
  const site = ((await api("/api/sites/list", {})).body.value as unknown as { site: string; name: string; latestRevision: string }[]).find((s) => s.name === "Release Bakery");
  if (site === undefined) throw new Error("site");
  const p = await api("/api/publish/prepare", { site: site.site, revision: site.latestRevision, lang: "es" });
  const c = await api("/api/publish/confirm", { confirmation: p.body.value?.["confirmation"], opId: opId() });
  expect(c.body.ok).toBe(true); // committed locally while no other peer is reachable
  const release = c.body.value?.["release"] as string;
  const st = (await api("/api/publish/state", { site: site.site })).body.value as { releases: { release: string; peerReceipts: number | null }[] };
  expect(st.releases.find((r) => r.release === release)?.peerReceipts).toBe(0); // not yet received by anyone
  B = await LauncherProcess.start(stateB, portB, netArgs); // B comes back
  const apiB = await nodeSession(B);
  const t0 = Date.now();
  let found = false;
  while (Date.now() - t0 < 180_000 && !found) {
    found = (await apiB("/api/verify/evidence", { release })).body.ok;
    if (!found) await new Promise((r) => setTimeout(r, 2_000));
  }
  console.log(`B retrieved the release recorded while it was offline after ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  expect(found).toBe(true);
  await connectPage(pageB, B);
});

test("simultaneous confirmations of two reviews: exactly one release is recorded", async () => {
  const api = await nodeSession(A);
  const sites = await api("/api/sites/list", {});
  const site = (sites.body.value as unknown as { site: string; name: string; latestRevision: string }[]).find((s) => s.name === "Release Bakery");
  if (site === undefined) throw new Error("site");
  const before = await api("/api/publish/state", { site: site.site });
  const n0 = (before.body.value?.["releases"] as unknown[]).length;
  const p1 = await api("/api/publish/prepare", { site: site.site, revision: site.latestRevision, lang: "en" });
  const p2 = await api("/api/publish/prepare", { site: site.site, revision: site.latestRevision, lang: "fr" });
  const [c1, c2] = await Promise.all([
    api("/api/publish/confirm", { confirmation: p1.body.value?.["confirmation"], opId: opId() }),
    api("/api/publish/confirm", { confirmation: p2.body.value?.["confirmation"], opId: opId() }),
  ]);
  const codes = [c1, c2].map((c) => (c.body.ok ? "OK" : c.body.error?.code));
  console.log(`simultaneous confirmations: ${codes.join(", ")}`);
  expect(codes.filter((c) => c === "OK")).toHaveLength(1);
  for (const c of codes.filter((x) => x !== "OK")) expect(["STALE_RELEASE", "CONFLICT"]).toContain(c);
  const after = await api("/api/publish/state", { site: site.site });
  const list = after.body.value?.["releases"] as { release: string; previous: string | null }[];
  expect(list).toHaveLength(n0 + 1);
  for (let i = 1; i < list.length; i++) expect(list[i]?.previous).toBe(list[i - 1]?.release); // linear
  // Substituted fields are refused before anything happens.
  const forged = await api("/api/publish/confirm", { confirmation: p1.body.value?.["confirmation"], opId: opId(), manifestDigest: "0".repeat(64) });
  expect(forged.body.error?.code).toBe("INVALID_INPUT");
  const cell = await api("/api/publish/prepare", { site: site.site, revision: site.latestRevision, lang: "en", cellId: "x" });
  expect(cell.body.error?.code).toBe("INVALID_INPUT");
});

test("interrupted publication: the launcher is killed during a confirmation; after restart the history is consistent", async () => {
  const api = await nodeSession(A);
  const site = ((await api("/api/sites/list", {})).body.value as unknown as { site: string; name: string; latestRevision: string }[]).find((s) => s.name === "Release Bakery");
  if (site === undefined) throw new Error("site");
  const n0 = ((await api("/api/publish/state", { site: site.site })).body.value?.["releases"] as unknown[]).length;
  const p = await api("/api/publish/prepare", { site: site.site, revision: site.latestRevision, lang: "de" });
  const pending = api("/api/publish/confirm", { confirmation: p.body.value?.["confirmation"], opId: opId() }).catch(() => null);
  await new Promise((r) => setTimeout(r, 30));
  A.child.kill("SIGKILL"); // crash: the response (if any) is lost
  await pending;
  A = await LauncherProcess.start(stateA, portA, netArgs); // reaps the old conductor, reopens the same data
  const api2 = await nodeSession(A);
  const list = (await api2("/api/publish/state", { site: site.site })).body.value?.["releases"] as { release: string; previous: string | null }[];
  console.log(`after the crash: ${list.length - n0} release(s) recorded by the interrupted confirmation`);
  expect(list.length === n0 || list.length === n0 + 1).toBe(true); // committed atomically or not at all
  for (let i = 1; i < list.length; i++) expect(list[i]?.previous).toBe(list[i - 1]?.release);
  // The old confirmation died with the launcher: it is refused, never replayed blindly.
  const old = await api2("/api/publish/confirm", { confirmation: p.body.value?.["confirmation"], opId: opId() });
  expect(old.body.error?.code).toBe("CONFIRMATION_EXPIRED");
  // A fresh review continues from the true latest release.
  const again = await api2("/api/publish/prepare", { site: site.site, revision: site.latestRevision, lang: "en" });
  expect(again.body.value?.["previousRelease"]).toBe(list.at(-1)?.release);
  await connectPage(pageA, A);
});

test("publishing disabled: the editor still works; re-enabled: releases are intact", async () => {
  await A.stop();
  A = await LauncherProcess.start(stateA, portA, [...netArgs, "--publishing", "disabled"]);
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await pageA.getByTestId("site-card").filter({ hasText: "Release Bakery" }).getByTestId("site-open").click();
  await openPublishExpectUnavailable(pageA);
  await setHeading(pageA, "Edited while publishing is off");
  await save(pageA);
  await A.stop();
  A = await LauncherProcess.start(stateA, portA, netArgs);
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await pageA.getByTestId("site-card").filter({ hasText: "Release Bakery" }).getByTestId("site-open").click();
  await openPublish(pageA);
  expect(await publishDialog(pageA).getByTestId("release-item").count()).toBeGreaterThanOrEqual(5);
  await pageA.keyboard.press("Escape");
  expect(A.safeLog().join("\n")).not.toMatch(/uninstall/i);
});

async function openPublishExpectUnavailable(page: Page): Promise<void> {
  await page.getByTestId("publish").click();
  const d = publishDialog(page);
  await expect(d.getByTestId("publish-dialog")).toHaveAttribute("data-phase", "unavailable", { timeout: 60_000 });
  await expect(d).toContainText("Publishing is not available right now.");
  await expect(d).toContainText("Your websites are not affected");
  await shot(page, "09-publishing-disabled");
  await page.keyboard.press("Escape");
}
