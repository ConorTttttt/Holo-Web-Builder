/**
 * Milestone 4 screenshots of the REAL running application: real development
 * launcher, real conductor, system Chrome with its sandbox enabled.
 * Usage (inside nix develop, after building): node ui/tests/capture-m4-screenshots.ts
 */
import { chromium, type Page } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { LauncherProcess, ROOT } from "./e2e/launcher-process.ts";

const OUT = path.join(ROOT, "docs", "milestone-reports", "m4-screenshots");
const IMAGES = path.join(ROOT, "ui/tests/fixtures/images");
const FIX = path.join(ROOT, "ui/tests/fixtures/archives");
const DL = path.join(ROOT, ".dev/t", `shots-${Date.now().toString(36)}`);
mkdirSync(OUT, { recursive: true });
mkdirSync(DL, { recursive: true });

const port = await new Promise<number>((resolve) => {
  const s = createServer();
  s.listen(0, "127.0.0.1", () => {
    const a = s.address();
    s.close(() => resolve(typeof a === "object" && a !== null ? a.port : 0));
  });
});
const L = await LauncherProcess.start(LauncherProcess.newStateDir(), port);
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true, headless: true });

const shot = async (page: Page, name: string): Promise<void> => {
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  console.log(`saved ${name}.png`);
};

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  await context.route("**/*", (r) => (new URL(r.request().url()).hostname === "127.0.0.1" || /^(data|blob|about):/.test(r.request().url()) ? r.continue() : r.abort()));
  const page = await context.newPage();
  const frame = page.frameLocator(".ow-canvas iframe.gjs-frame");
  const status = page.getByTestId("status-message");

  await page.goto(L.firstLaunchUrl());
  await page.getByText("Local Holochain connected").waitFor();
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByTestId("saved-websites-empty").waitFor();
  await shot(page, "01-dashboard-import-action");

  await page.getByRole("button", { name: "Create website" }).click();
  await page.getByLabel("Website name").fill("Corner Bakery");
  await page.getByTestId("create-confirm").click();
  await frame.locator('[data-ow="heading"]').first().click();
  await page.getByTestId("text-input").fill("Fresh bread every morning");
  await page.getByTestId("text-input").press("Tab");
  await frame.locator('[data-ow="image"]').first().click();
  await page.getByTestId("image-file").setInputFiles(path.join(IMAGES, "landscape.png"));
  await status.filter({ hasText: /^Image added/ }).waitFor();
  await page.getByLabel("Image description").fill("Our shop front at sunrise");
  await page.getByLabel("Image description").press("Tab");
  await page.getByTestId("save-holochain").click();
  await status.filter({ hasText: /Saved to your local Holochain/ }).waitFor();

  await page.getByTestId("open-export").click();
  await shot(page, "02-export-choose-format");
  await page.getByTestId("export-kind-website").check();
  await shot(page, "03-export-website-files-language");
  const [d1] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-confirm").click()]);
  const websiteZip = path.join(DL, d1.suggestedFilename());
  await d1.saveAs(websiteZip);
  await page.getByTestId("export-done").waitFor();
  await page.getByRole("dialog", { name: "Export" }).getByText("Content fingerprint").click();
  await shot(page, "04-export-done-website-files");
  await page.getByTestId("export-close").click();

  await frame.locator('[data-ow="heading"]').first().click();
  await page.getByTestId("text-input").fill("Fresh bread, every single morning");
  await page.getByTestId("text-input").press("Tab");
  await page.getByTestId("open-export").click();
  await page.getByTestId("export-unsaved").waitFor();
  await page.getByTestId("export-kind-project").check();
  await shot(page, "05-export-unsaved-changes-choice");
  const [d2] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-save-then").click()]);
  const backup = path.join(DL, d2.suggestedFilename());
  await d2.saveAs(backup);
  await page.getByTestId("export-done").waitFor();
  await shot(page, "06-export-done-editable-project");
  await page.getByTestId("export-close").click();
  await shot(page, "07-editor-status-exported-not-published");

  await page.getByTestId("open-preview").click();
  const preview = page.frameLocator('[data-testid="preview-frame"]');
  await preview.locator("h1").waitFor();
  await shot(page, "08-preview-desktop");
  await page.getByTestId("preview-width-tablet").click();
  await shot(page, "09-preview-tablet");
  await page.getByTestId("preview-width-mobile").click();
  await shot(page, "10-preview-mobile");
  await page.getByTestId("preview-close").click();

  await page.getByTestId("publish").focus();
  await page.keyboard.press("Enter");
  await shot(page, "11-publish-unavailable");

  await page.getByRole("button", { name: "Back to your websites" }).click();
  await page.getByTestId("import-open").click();
  await page.getByTestId("import-file").setInputFiles(backup);
  await page.getByTestId("import-review").waitFor();
  await shot(page, "12-import-review-name-clash");
  await page.getByTestId("import-confirm").click();
  await page.getByTestId("storage-badge").filter({ hasText: "Saved in your local Holochain" }).waitFor();
  await frame.locator('[data-ow="image"][data-asset]').first().waitFor();
  await shot(page, "13-imported-website-open");

  await page.getByRole("button", { name: "Back to your websites" }).click();
  await page.getByTestId("site-card").nth(1).waitFor();
  await shot(page, "14-dashboard-two-websites");
  await page.getByTestId("import-open").click();
  await page.getByTestId("import-file").setInputFiles(path.join(FIX, "malicious", "path-traversal.openweb"));
  await page.getByTestId("import-rejected").waitFor();
  await shot(page, "15-import-hostile-archive-refused");
  await page.getByTestId("import-choose-another").click();
  await page.getByTestId("import-file").setInputFiles(websiteZip);
  await page.getByTestId("import-rejected").waitFor();
  await shot(page, "16-import-website-files-explained");
  await context.close();
} catch (e) {
  for (const p of browser.contexts().flatMap((c) => c.pages())) await p.screenshot({ path: path.join(DL, "failure.png") }).catch(() => undefined);
  console.log(`FAILED; see ${path.join(DL, "failure.png")}`);
  throw e;
} finally {
  await browser.close();
  await L.stop();
}
