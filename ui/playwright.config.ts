import { defineConfig } from "@playwright/test";

/**
 * Browser tests use the system Google Chrome (/opt/google/chrome), which has an
 * AppArmor profile permitting its user-namespace sandbox on this host, so tests
 * run WITH the Chromium sandbox enabled (Playwright's default would disable it).
 * No browser is downloaded.
 *
 * Projects:
 * - editor:   UI against `vite preview` (same CSP/security headers as the
 *             launcher; no launcher API, so Holochain shows as unavailable).
 * - launcher: real development launcher + real conductor (spawned by the spec).
 * - persistence: Milestone 3 save/reopen/restore/images/concurrency/restart,
 *                also run inside the network namespace (no external network).
 * - portability: Milestone 4 export/import/preview/standalone (also offline).
 * - publishing: Milestone 5 releases and verification with two agents (also offline).
 * - import-live: IMP-0L importer acceptance (opt-in, OPENWEB_IMPORT_LIVE=1).
 */
const PREVIEW_PORT = Number(process.env["OPENWEB_PREVIEW_PORT"] ?? 41731);

export default defineConfig({
  testDir: "tests/e2e",
  outputDir: "../.dev/playwright/results",
  reporter: [["list"], ["json", { outputFile: "../.dev/playwright/report.json" }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 2,
  use: {
    channel: "chrome",
    launchOptions: { chromiumSandbox: true },
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "editor", testMatch: /(app|editor|security)\.spec\.ts/, use: { baseURL: `http://127.0.0.1:${PREVIEW_PORT}` } },
    { name: "launcher", testMatch: /launcher\.spec\.ts/, workers: 1 } as never,
    // Milestone 3: private persistence through the real launcher and conductor.
    { name: "persistence", testMatch: /(persistence|transition)\.spec\.ts/, workers: 1, timeout: 240_000 } as never,
    // Milestone 4: export, import (two installations), preview, standalone website.
    { name: "portability", testMatch: /portability\.spec\.ts/, workers: 1, timeout: 300_000 } as never,
    // Milestone 5: signed releases, two agents on a synthetic test network, verification.
    { name: "publishing", testMatch: /publishing\.spec\.ts/, workers: 1, timeout: 300_000 } as never,
    // Milestone 6: the virtual hosting lab (Docker, Edge Node, static hosts). Opt-in, because
    // it needs Docker and the lab images: OPENWEB_HOSTING_LAB=1 (scripts/verify-m6.sh sets it).
    ...(process.env["OPENWEB_HOSTING_LAB"] === "1" ? [{ name: "hosting", testMatch: /hosting\.spec\.ts/, workers: 1, timeout: 600_000 } as never] : []),
    // IMP-0L: importer candidates through the existing restore, persistence, fault and release
    // workflows (two agents, synthetic test network). Opt-in: OPENWEB_IMPORT_LIVE=1. Private
    // real-fixture candidates are added with OPENWEB_IMPORT_PRIVATE=<dir> (never committed).
    ...(process.env["OPENWEB_IMPORT_LIVE"] === "1" ? [{ name: "import-live", testMatch: /import-live\.spec\.ts/, workers: 1, timeout: 900_000 } as never] : []),
    // IMP-1A Gate B: "Import website" from original files through the isolated import process
    // (needs npm run build:import-child; launcher A runs with --site-import). Opt-in as above.
    ...(process.env["OPENWEB_IMPORT_LIVE"] === "1" ? [{ name: "import-website", testMatch: /import-website\.spec\.ts/, workers: 1, timeout: 900_000 } as never] : []),
    // IMP-1B image resolution, original fixtures and live lifecycle geometry (opt-in like IMP-1A).
    ...(process.env["OPENWEB_IMPORT_LIVE"] === "1" ? [{ name: "import-imp1b", testMatch: /import-imp1b\.spec\.ts/, workers: 1, timeout: 900_000 } as never] : []),
    // IMP-1B final acceptance: HEADED Chrome on a private Xvfb display (scripts/run-headed.sh) for
    // actual browser zoom, plus accessibility and interruption checks. Never on the owner's desktop.
    ...(process.env["OPENWEB_IMPORT_LIVE"] === "1" && process.env["OPENWEB_XVFB_DISPLAY"] !== undefined ? [{ name: "import-imp1b-acceptance", testMatch: /import-imp1b-acceptance\.spec\.ts/, workers: 1, timeout: 900_000 } as never] : []),
  ],
  webServer: {
    command: `npx vite preview --port ${PREVIEW_PORT} --strictPort`,
    url: `http://127.0.0.1:${PREVIEW_PORT}/`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
