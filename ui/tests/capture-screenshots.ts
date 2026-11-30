/**
 * Capture milestone screenshots of the REAL running application: the real
 * development launcher and conductor, system Chrome with its sandbox enabled.
 * Usage (inside nix develop, after building): node ui/tests/capture-screenshots.ts
 */
import { chromium } from "@playwright/test";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { LauncherProcess, ROOT } from "./e2e/launcher-process.ts";

const OUT = path.join(ROOT, "docs", "milestone-reports", "m2-screenshots");
mkdirSync(OUT, { recursive: true });

const L = await LauncherProcess.start(LauncherProcess.newStateDir());
const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true, headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const shot = async (name: string): Promise<void> => {
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `${name}.png`) });
    console.log(`saved ${name}.png`);
  };
  const frame = page.frameLocator(".ow-canvas iframe.gjs-frame");

  await page.goto(L.firstLaunchUrl());
  await page.getByText("Local Holochain connected").waitFor();
  await shot("01-welcome");

  await page.getByRole("button", { name: "Get started" }).click();
  await shot("02-dashboard-empty");

  await page.getByRole("button", { name: "Create website" }).click();
  await page.getByLabel("Website name").fill("Community garden");
  await shot("03-create-website-dialog");
  await page.getByTestId("create-confirm").click();
  await frame.locator('[data-ow="heading"]').first().waitFor();
  await frame.locator('[data-ow="heading"]').first().click();
  await shot("04-editor-heading-selected");

  await page.getByTestId("style-font-size").fill("44px");
  await page.getByTestId("style-font-size").press("Enter");
  await page.getByTestId("color-color").fill("#0f5f63");
  await page.getByRole("tab", { name: "Layers" }).click();
  await shot("05-editor-styled-layers");

  await page.getByTestId("device-mobile").click();
  await page.getByRole("tab", { name: "Components" }).click();
  await frame.locator('[data-ow="button"]').first().click();
  await shot("06-editor-mobile-preview-button");

  await page.getByTestId("device-desktop").click();
  await page.getByTestId("open-json").click();
  await page.getByTestId("json-text").fill(readFileSync(path.join(ROOT, "ui/tests/fixtures/projects/malicious/javascript-url.json"), "utf8").replace('"pages"', '"onclick":"alert(1)","pages"'));
  await page.getByTestId("json-apply").click();
  await page.getByTestId("json-issues").waitFor();
  await shot("07-project-json-malicious-rejected");
  await page.getByRole("dialog", { name: "Project JSON" }).getByRole("button", { name: "Close" }).click();

  await page.getByRole("button", { name: "Back to your websites" }).click();
  await shot("08-dashboard-temporary-workspace");

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByRole("button", { name: "Test Holochain connection" }).click();
  await page.getByText("Holochain responded.").waitFor();
  await shot("09-settings-real-holochain-ping");
} finally {
  await browser.close();
  console.log(await L.stop());
}
