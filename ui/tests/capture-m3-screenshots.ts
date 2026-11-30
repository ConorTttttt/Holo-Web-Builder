/**
 * Milestone 3 screenshots of the REAL running application: real development
 * launcher, real conductor, system Chrome with its sandbox enabled.
 * Usage (inside nix develop, after building): node ui/tests/capture-m3-screenshots.ts
 */
import { chromium, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { LauncherProcess, ROOT } from "./e2e/launcher-process.ts";

const OUT = path.join(ROOT, "docs", "milestone-reports", "m3-screenshots");
const IMAGES = path.join(ROOT, "ui/tests/fixtures/images");
mkdirSync(OUT, { recursive: true });

const port = await new Promise<number>((resolve) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => {
    const a = s.address();
    s.close(() => resolve(typeof a === "object" && a !== null ? a.port : 0));
  });
});
const stateDir = LauncherProcess.newStateDir();
let L = await LauncherProcess.start(stateDir, port);
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true, headless: true });

const shot = async (page: Page, name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(`saved ${name}.png`);
};

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const frame = page.frameLocator(".ow-canvas iframe.gjs-frame");
  const status = page.getByTestId("status-message");

  await page.goto(L.firstLaunchUrl());
  await page.getByText("Local Holochain connected").waitFor();
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByTestId("saved-websites-empty").waitFor();
  await shot(page, "01-dashboard-no-saved-websites");

  await page.getByRole("button", { name: "Create website" }).click();
  await page.getByLabel("Website name").fill("Corner Bakery");
  await shot(page, "02-create-dialog-saved-on-save");
  await page.getByTestId("create-confirm").click();
  await frame.locator('[data-ow="heading"]').first().click();
  await page.getByTestId("text-input").fill("Fresh bread every morning");
  await page.getByTestId("text-input").press("Tab");
  await shot(page, "03-editor-new-website-not-saved-yet");

  await frame.locator('[data-ow="image"]').first().click();
  await page.getByTestId("image-file").setInputFiles(path.join(IMAGES, "landscape.png"));
  await status.filter({ hasText: /^Image added/ }).waitFor();
  await page.getByLabel("Image description").fill("Our shop front at sunrise");
  await page.getByLabel("Image description").press("Tab");
  await shot(page, "04-editor-image-added");

  await page.keyboard.press("Control+s");
  await status.filter({ hasText: "Saved to your local Holochain" }).waitFor({ timeout: 60_000 });
  await shot(page, "05-editor-saved-to-local-holochain");

  await frame.locator('[data-ow="heading"]').first().click();
  await page.getByTestId("text-input").fill("Fresh bread and coffee");
  await page.getByTestId("text-input").press("Tab");
  await page.getByTestId("changes-status").filter({ hasText: "Unsaved changes" }).waitFor();
  await page.getByRole("button", { name: "Back to your websites" }).click();
  await shot(page, "06-leave-with-unsaved-changes");
  await page.getByTestId("leave-save").click();
  await page.getByTestId("site-card").waitFor();
  await shot(page, "07-dashboard-saved-websites");

  await page.getByTestId("site-open").click();
  await page.getByTestId("changes-status").filter({ hasText: "All changes saved" }).waitFor();
  await page.getByTestId("open-history").click();
  const history = page.getByRole("dialog", { name: "Revision history" });
  await history.getByTestId("history-item").nth(1).waitFor();
  await history.getByTestId("history-item").last().getByRole("button", { name: /Inspect/ }).click();
  await history.getByTestId("history-outline").waitFor();
  await history.getByTestId("history-item").last().getByTestId("history-restore").click();
  await shot(page, "08-history-inspect-and-restore");
  await history.getByTestId("restore-confirm").click();
  await status.filter({ hasText: "Restored." }).waitFor({ timeout: 60_000 });
  await page.getByTestId("open-history").click();
  await history.getByTestId("history-item").nth(2).waitFor();
  await shot(page, "09-history-after-restore");
  await history.getByRole("button", { name: "Close" }).last().click();

  await frame.locator('[data-ow="image"]').first().click();
  await page.getByTestId("image-file").setInputFiles(path.join(IMAGES, "vector.svg"));
  await status.filter({ hasText: "Image not added" }).waitFor();
  await shot(page, "10-svg-image-refused");

  // A second window saves first: this window's save is detected as stale.
  const other = await context.newPage();
  await other.goto(await L.newLaunchUrl());
  await other.getByText("Local Holochain connected").waitFor();
  await other.getByRole("button", { name: "Get started" }).click();
  await other.getByTestId("site-open").click();
  const otherFrame = other.frameLocator(".ow-canvas iframe.gjs-frame");
  await otherFrame.locator('[data-ow="heading"]').first().click();
  await other.getByTestId("text-input").fill("Edited in another window");
  await other.getByTestId("text-input").press("Tab");
  await other.getByTestId("save-holochain").click();
  await other.getByTestId("status-message").filter({ hasText: "Saved to your local Holochain" }).waitFor({ timeout: 60_000 });
  await other.close();
  await frame.locator('[data-ow="heading"]').first().click();
  await page.getByTestId("text-input").fill("Edited in this window");
  await page.getByTestId("text-input").press("Tab");
  await page.getByTestId("save-holochain").click();
  await page.getByTestId("save-problem").getByRole("button", { name: "Reconnect" }).click();
  await page.getByTestId("reconnect-link").fill(await L.newLaunchUrl());
  await shot(page, "11-reconnect-keeps-edits");
  await page.getByTestId("reconnect-confirm").click();
  await page.getByRole("dialog", { name: "Reconnect to your local Holochain" }).waitFor({ state: "hidden" });
  await page.getByTestId("save-holochain").click();
  await page.locator('[data-testid="save-problem"][data-kind="stale"]').waitFor({ timeout: 60_000 });
  await shot(page, "12-stale-save-detected");
  await page.getByTestId("stale-keep-mine").click();
  await status.filter({ hasText: "Saved to your local Holochain" }).waitFor({ timeout: 60_000 });

  // The conductor stops: the save fails honestly and the edits stay.
  await frame.locator('[data-ow="heading"]').first().click();
  await page.getByTestId("text-input").fill("Written while Holochain was down");
  await page.getByTestId("text-input").press("Tab");
  const conductor = L.pids().find((p) => p.marker.endsWith("conductor-config.yaml"));
  if (conductor !== undefined) process.kill(conductor.pid, "SIGKILL");
  await L.waitFor(/conductor process exited unexpectedly/, 30_000);
  await page.getByTestId("save-holochain").click();
  await page.getByTestId("save-problem").waitFor({ timeout: 60_000 });
  await shot(page, "13-conductor-unavailable-edits-kept");
  await L.stop();
  L = await LauncherProcess.start(stateDir, port);

  const fresh = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await fresh.goto(L.firstLaunchUrl());
  await fresh.getByText("Local Holochain connected").waitFor();
  await fresh.getByRole("button", { name: "Get started" }).click();
  await fresh.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
  await fresh.getByTestId("persistence-info").waitFor();
  await shot(fresh, "14-settings-private-persistence");
} finally {
  await browser.close();
  await L.stop();
}
