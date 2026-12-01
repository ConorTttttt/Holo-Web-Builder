import type { Page } from "@playwright/test";
import { canvas, expect, openTemporaryEditor, test } from "./fixtures";

const owCount = async (page: Page, kind: string): Promise<number> => canvas(page).locator(`[data-ow="${kind}"]`).count();

async function projectJson(page: Page): Promise<Record<string, unknown>> {
  await page.getByTestId("open-json").click();
  await expect(page.getByTestId("json-text")).not.toHaveValue("");
  const text = await page.getByTestId("json-text").inputValue();
  await page.getByRole("dialog", { name: "Project JSON" }).getByRole("button", { name: "Close" }).click();
  return JSON.parse(text) as Record<string, unknown>;
}

test.describe("visual editor", () => {
  test("adds approved components by click and by keyboard", async ({ page }) => {
    await openTemporaryEditor(page, "blank");
    await page.getByTestId("add-section").click();
    await expect(page.getByTestId("status-message")).toHaveText("Section added to the page.");
    // Section is selected: a heading added from the keyboard goes inside it.
    await page.getByTestId("add-heading").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("status-message")).toHaveText("Heading added to Section.");
    for (const t of ["paragraph", "button", "image", "columns", "spacer", "divider", "container"]) {
      await page.getByTestId(`add-${t}`).click();
    }
    for (const t of ["section", "heading", "paragraph", "button", "image", "columns", "spacer", "divider", "container"]) {
      expect(await owCount(page, t), t).toBeGreaterThanOrEqual(1);
    }
    expect(await owCount(page, "column")).toBe(2);
    await page.getByRole("tab", { name: "Layers" }).click();
    expect(await page.getByTestId("layer-row").count()).toBeGreaterThanOrEqual(11);
  });

  test("drag and drop from the component list onto the canvas", async ({ page }) => {
    await openTemporaryEditor(page, "blank");
    const frame = page.locator(".ow-canvas iframe.gjs-frame");
    const drag = async (testId: string, tx: number, ty: number): Promise<void> => {
      const src = await page.getByTestId(testId).boundingBox();
      const dst = await frame.boundingBox();
      if (src === null || dst === null) throw new Error("no geometry");
      await page.mouse.move(src.x + src.width / 2, src.y + src.height / 2);
      await page.mouse.down();
      await page.mouse.move(src.x + src.width / 2 + 20, src.y + src.height / 2, { steps: 4 });
      await page.mouse.move(dst.x + tx, dst.y + ty, { steps: 12 });
      // Hover briefly like a person would: GrapesJS's sorter is rate-limited and
      // only places the drop after it has processed a dragover at rest.
      for (let i = 1; i <= 6; i++) {
        await page.mouse.move(dst.x + tx + i, dst.y + ty + i);
        await page.waitForTimeout(40);
      }
      await page.mouse.up();
    };
    await drag("add-paragraph", 200, 40);
    await expect(canvas(page).locator('[data-ow="paragraph"]')).toHaveCount(1);
    await drag("add-heading", 200, 4);
    await expect(canvas(page).locator('[data-ow="heading"]')).toHaveCount(1);
  });

  test("selects, edits text in place and in the panel", async ({ page }) => {
    await openTemporaryEditor(page);
    const heading = canvas(page).locator('[data-ow="heading"]').first();
    await heading.click();
    await expect(page.getByTestId("selected-label")).toHaveText("Heading");
    // Panel editing (keyboard-accessible alternative).
    await page.getByTestId("text-input").fill("Hello from the panel");
    await page.getByTestId("text-input").press("Tab");
    await expect(heading).toHaveText("Hello from the panel");
    // In-place editing in the canvas.
    const para = canvas(page).locator('[data-ow="paragraph"]').first();
    await para.click();
    await para.dblclick();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Typed directly on the page");
    await heading.click();
    await expect(para).toHaveText("Typed directly on the page");
    const json = JSON.stringify(await projectJson(page));
    expect(json).toContain("Typed directly on the page");
    expect(json).toContain("Hello from the panel");
  });

  test("deletes, then undo and redo restore and remove again", async ({ page }) => {
    await openTemporaryEditor(page);
    const before = await owCount(page, "divider");
    await canvas(page).locator('[data-ow="divider"]').click();
    await page.getByRole("button", { name: "Delete (Delete key)" }).click();
    await expect(page.getByTestId("status-message")).toHaveText("Divider deleted. Use Undo to restore it.");
    expect(await owCount(page, "divider")).toBe(before - 1);
    await page.getByTestId("undo").click();
    await expect(canvas(page).locator('[data-ow="divider"]')).toHaveCount(before);
    await page.getByTestId("redo").click();
    await expect(canvas(page).locator('[data-ow="divider"]')).toHaveCount(before - 1);
    // Keyboard: Delete key on a canvas selection, Ctrl+Z to undo.
    await canvas(page).locator('[data-ow="spacer"]').click();
    await page.keyboard.press("Delete");
    await expect(canvas(page).locator('[data-ow="spacer"]')).toHaveCount(0);
    await page.keyboard.press("Control+z");
    await expect(canvas(page).locator('[data-ow="spacer"]')).toHaveCount(1);
  });

  test("styles typography, colour, alignment and spacing; refuses unsafe values", async ({ page }) => {
    await openTemporaryEditor(page);
    const heading = canvas(page).locator('[data-ow="heading"]').first();
    await heading.click();
    await page.getByTestId("style-font-size").fill("48px");
    await page.getByTestId("style-font-size").press("Enter");
    await expect(heading).toHaveCSS("font-size", "48px");
    await page.getByTestId("color-color").fill("#aa3300");
    await expect(heading).toHaveCSS("color", "rgb(170, 51, 0)");
    await page.getByRole("group", { name: "Alignment" }).getByRole("button", { name: "Center" }).click();
    await expect(heading).toHaveCSS("text-align", "center");
    await page.getByTestId("style-padding-top").fill("24px");
    await page.getByTestId("style-padding-top").press("Enter");
    await expect(heading).toHaveCSS("padding-top", "24px");
    // Unsafe value: refused with an explanation, not applied.
    await page.getByTestId("style-font-size").fill("url(https://tracker.example/p.gif)");
    await page.getByTestId("style-font-size").press("Enter");
    await expect(page.getByText("Not allowed. Use a number with px, rem, em or %.")).toBeVisible();
    await expect(heading).toHaveCSS("font-size", "48px");
    // Undo reverts the last style change.
    await page.getByTestId("undo").click();
    await expect(heading).toHaveCSS("padding-top", "0px");
  });

  test("edits button link destinations; refuses unsafe schemes", async ({ page }) => {
    await openTemporaryEditor(page);
    const button = canvas(page).locator('[data-ow="button"]').first();
    await button.click();
    for (const bad of ["javascript:alert(1)", "data:text/html,hi", "//evil.example"]) {
      await page.getByTestId("href-input").fill(bad);
      await page.getByTestId("href-apply").click();
      await expect(page.getByText("This address is not allowed.")).toBeVisible();
    }
    await expect(button).toHaveAttribute("href", "#contact");
    await page.getByTestId("href-input").fill("https://example.org/garden");
    await page.getByTestId("href-apply").click();
    await expect(button).toHaveAttribute("href", "https://example.org/garden");
    await expect(page.getByTestId("status-message")).toHaveText("Link destination updated.");
  });

  test("reorders with buttons and Alt+Arrow keys", async ({ page }) => {
    await openTemporaryEditor(page);
    const order = async (): Promise<string[]> => canvas(page).locator("[data-ow]").evaluateAll((els) => els.filter((e) => e.parentElement?.closest("[data-ow]") == null).map((e) => e.getAttribute("data-ow") ?? ""));
    expect(await order()).toEqual(["section", "columns", "divider", "spacer", "container"]);
    await canvas(page).locator('[data-ow="divider"]').click();
    await page.getByRole("button", { name: "Move up (Alt+Up)" }).click();
    expect(await order()).toEqual(["section", "divider", "columns", "spacer", "container"]);
    await canvas(page).locator('[data-ow="divider"]').click();
    await page.keyboard.press("Alt+ArrowDown");
    await expect.poll(order).toEqual(["section", "columns", "divider", "spacer", "container"]);
  });

  test("changes the number of columns", async ({ page }) => {
    await openTemporaryEditor(page);
    await canvas(page).locator('[data-ow="columns"]').click({ position: { x: 5, y: 5 } });
    await page.getByRole("tab", { name: "Layers" }).click();
    await page.getByRole("button", { name: /^Columns, item/ }).click();
    await page.getByLabel("Number of columns").selectOption("3");
    await expect(canvas(page).locator('[data-ow="column"]')).toHaveCount(3);
  });

  test("switches desktop, tablet and mobile preview widths with an honest note", async ({ page }) => {
    await openTemporaryEditor(page);
    const frame = page.locator(".ow-canvas iframe.gjs-frame");
    await page.getByTestId("device-tablet").click();
    await expect(page.getByTestId("device-tablet")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => Math.round((await frame.boundingBox())?.width ?? 0)).toBe(768);
    // M4: the note changed (responsive layouts now exist and are tested; see portability.spec.ts).
    await expect(page.getByTestId("preview-note")).toContainText("Use Preview to see the generated website");
    await page.getByTestId("device-mobile").click();
    await expect.poll(async () => Math.round((await frame.boundingBox())?.width ?? 0)).toBe(375);
    // The canvas uses the same responsive base styles as the export: columns stack at 375 px.
    const stacked = await canvas(page)
      .locator('[data-ow="columns"]')
      .first()
      .evaluate((el) => {
        const [a, b] = [...el.children].map((c) => c.getBoundingClientRect());
        return (b?.top ?? 0) >= (a?.bottom ?? 0) - 1;
      });
    expect(stacked).toBe(true);
    await page.getByTestId("device-desktop").click();
    await expect.poll(async () => Math.round((await frame.boundingBox())?.width ?? 0)).toBeGreaterThan(800);
    await expect(page.getByTestId("preview-note")).toHaveCount(0);
  });

  test("project JSON round trip: export, edit, validate, apply", async ({ page }) => {
    await openTemporaryEditor(page);
    await page.getByTestId("open-json").click();
    const box = page.getByTestId("json-text");
    await expect(box).not.toHaveValue("");
    const original = await box.inputValue();
    const parsed = JSON.parse(original) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["assets", "dataSources", "pages", "styles", "symbols"]);
    await box.fill(original.replace("Welcome to my website", "Edited as JSON"));
    await page.getByTestId("json-validate").click();
    await expect(page.getByTestId("json-outcome")).toContainText("This project JSON is valid");
    await page.getByTestId("json-apply").click();
    await expect(page.getByTestId("json-outcome")).toContainText("Applied.");
    await page.getByRole("dialog", { name: "Project JSON" }).getByRole("button", { name: "Close" }).click();
    await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText("Edited as JSON");
    // Re-export equals what was applied (lossless round trip).
    const again = await projectJson(page);
    expect(again).toEqual(JSON.parse(original.replace("Welcome to my website", "Edited as JSON")));
  });

  test("keyboard-only: add, edit, style and remove without a mouse", async ({ page }) => {
    await openTemporaryEditor(page, "blank");
    await page.getByTestId("add-section").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab"); // → Add Container
    await page.keyboard.press("Tab"); // → Add Heading
    await expect(page.getByTestId("add-heading")).toBeFocused();
    await page.keyboard.press("Space");
    await expect(page.getByTestId("selected-label")).toHaveText("Heading");
    await page.getByTestId("text-input").focus();
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Keyboard heading");
    await page.keyboard.press("Tab");
    await expect(canvas(page).locator('[data-ow="heading"]')).toHaveText("Keyboard heading");
    await page.getByTestId("style-font-size").focus();
    await page.keyboard.type("36px");
    await page.keyboard.press("Enter");
    await expect(canvas(page).locator('[data-ow="heading"]')).toHaveCSS("font-size", "36px");
    // Layers: select the section by keyboard, then delete it via the inspector.
    await page.getByRole("tab", { name: "Layers" }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: /^Section, item 1 of 1/ }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("selected-label")).toHaveText("Section");
    await page.getByRole("button", { name: "Delete (Delete key)" }).focus();
    await page.keyboard.press("Enter");
    await expect(canvas(page).locator("[data-ow]")).toHaveCount(0);
    await page.getByTestId("undo").focus();
    await page.keyboard.press("Enter");
    await expect(canvas(page).locator('[data-ow="heading"]')).toHaveText("Keyboard heading");
  });
});
