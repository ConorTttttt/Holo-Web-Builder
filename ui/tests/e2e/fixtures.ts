/**
 * Shared Playwright fixtures. Every test automatically:
 * - aborts and records any request to a host other than 127.0.0.1;
 * - records CSP violations, page errors and unexpected JS dialogs;
 * and fails if any occurred (unless the test explicitly expects them).
 */
import { test as base, expect, type FrameLocator, type Page } from "@playwright/test";

export interface Guard {
  external: string[];
  csp: string[];
  pageErrors: string[];
  dialogs: string[];
  expectCsp: boolean;
}

export const test = base.extend<{ guard: Guard }>({
  guard: [
    async ({ page, context }, use) => {
      const g: Guard = { external: [], csp: [], pageErrors: [], dialogs: [], expectCsp: false };
      await context.route("**/*", (route) => {
        const u = new URL(route.request().url());
        if (u.hostname === "127.0.0.1" || ["data:", "blob:", "about:"].includes(u.protocol)) return route.continue();
        g.external.push(`${u.protocol}//${u.host}`);
        return route.abort("blockedbyclient");
      });
      page.on("console", (m) => {
        if (/Content Security Policy/i.test(m.text())) g.csp.push(m.text().slice(0, 200));
      });
      page.on("pageerror", (e) => g.pageErrors.push(e.name));
      page.on("dialog", (d) => {
        g.dialogs.push(d.type());
        void d.dismiss();
      });
      await use(g);
      expect(g.external, "no request may leave 127.0.0.1").toEqual([]);
      expect(g.dialogs, "no alert/confirm/prompt may be triggered").toEqual([]);
      expect(g.pageErrors, "no uncaught page errors").toEqual([]);
      if (!g.expectCsp) expect(g.csp, "no CSP violations during normal editing").toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export function canvas(page: Page): FrameLocator {
  return page.frameLocator(".ow-canvas iframe.gjs-frame");
}

/** Dashboard → Create website → editor, in a temporary workspace. */
export async function openTemporaryEditor(page: Page, template: "example" | "blank" = "example", name = "Test site"): Promise<void> {
  await page.goto("/websites");
  await page.getByRole("button", { name: "Create website" }).click();
  const dialog = page.getByRole("dialog", { name: "Create a website" });
  await dialog.getByLabel("Website name").fill(name);
  await dialog.getByLabel(template === "blank" ? "Blank page" : /Example layout/).check();
  await dialog.getByTestId("create-confirm").click();
  await expect(page.getByTestId("storage-badge")).toHaveText("Temporary · not saved");
  await expect(canvas(page).locator("body")).toBeVisible();
}

export async function statusMessage(page: Page): Promise<string> {
  return (await page.getByTestId("status-message").textContent()) ?? "";
}
