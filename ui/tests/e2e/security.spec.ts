import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { canvas, expect, openTemporaryEditor, test } from "./fixtures";

const MAL = path.resolve(import.meta.dirname, "../fixtures/projects/malicious");
const fixtures = readdirSync(MAL).filter((f) => f.endsWith(".json") && f !== "expected.json");

test.describe("malicious project content", () => {
  test("every malicious fixture is rejected before loading and the page is unchanged", async ({ page, guard }) => {
    test.setTimeout(180_000);
    await openTemporaryEditor(page);
    const heading = canvas(page).locator('[data-ow="heading"]').first();
    await expect(heading).toHaveText("Welcome to my website");
    await page.getByTestId("open-json").click();
    for (const f of fixtures) {
      await page.getByTestId("json-text").fill(readFileSync(path.join(MAL, f), "utf8"));
      await page.getByTestId("json-apply").click();
      await expect(page.getByTestId("json-outcome"), f).toContainText("Not applied");
      await expect(page.getByTestId("json-issues").locator("li").first(), f).toBeVisible();
    }
    await page.getByRole("dialog", { name: "Project JSON" }).getByRole("button", { name: "Close" }).click();
    await expect(heading).toHaveText("Welcome to my website");
    expect(await page.evaluate(() => (window as unknown as { __pwned?: unknown }).__pwned)).toBeUndefined();
    expect(await page.evaluate(() => ({} as Record<string, unknown>)["polluted"])).toBeUndefined();
    expect(guard.external).toEqual([]);
  });

  test("oversized and deeply nested projects are rejected with plain explanations", async ({ page }) => {
    await openTemporaryEditor(page);
    await page.getByTestId("open-json").click();
    await page.getByTestId("json-text").fill(`{"pages":[],"x":"${"a".repeat(270_000)}"}`);
    await page.getByTestId("json-apply").click();
    await expect(page.getByTestId("json-issues")).toContainText("larger than the 256 KiB limit");
    await page.getByTestId("json-text").fill("[".repeat(5000) + "]".repeat(5000));
    await page.getByTestId("json-apply").click();
    await expect(page.getByTestId("json-outcome")).toContainText("Not applied");
  });

  test("text that looks like code is displayed as text and never runs", async ({ page }) => {
    await openTemporaryEditor(page);
    const p = canvas(page).locator('[data-ow="paragraph"]').first();
    await p.click();
    const evil = '<img src=x onerror="window.top.__pwned=1"><script>window.top.__pwned=2</script>';
    await page.getByTestId("text-input").fill(evil);
    await page.getByTestId("text-input").press("Tab");
    await expect(p).toHaveText(evil);
    await expect(p.locator("img, script")).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: unknown }).__pwned)).toBeUndefined();
  });

  test("pasting HTML while editing text inserts plain text only", async ({ page }) => {
    await openTemporaryEditor(page);
    const p = canvas(page).locator('[data-ow="paragraph"]').first();
    await p.click();
    await p.dblclick();
    await page.keyboard.press("Control+A");
    await p.evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/html", '<img src="https://tracker.example/p.gif" onerror="window.top.__pwned=3"><b>bold</b>');
      dt.setData("text/plain", "pasted plain text");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await canvas(page).locator('[data-ow="heading"]').first().click();
    await expect(p).toHaveText("pasted plain text");
    await expect(p.locator("img")).toHaveCount(0);
  });

  test("content dragged in from outside the app is refused", async ({ page }) => {
    await openTemporaryEditor(page, "blank");
    const added = await page.evaluate(async () => {
      const iframe = document.querySelector<HTMLIFrameElement>(".ow-canvas iframe.gjs-frame")!;
      const win = iframe.contentWindow as unknown as typeof window;
      const target = iframe.contentDocument!.querySelector<HTMLElement>('[data-gjs-type="wrapper"]')!;
      const dt = new DataTransfer();
      dt.setData("text/html", '<img src="https://tracker.example/p.gif"><a href="javascript:alert(1)">x</a>');
      dt.setData("text/json", JSON.stringify({ type: "ow-paragraph", attributes: { onclick: "alert(1)" } }));
      const fire = (t: string): boolean => target.dispatchEvent(new win.DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 100, clientY: 40 }));
      fire("dragenter");
      for (let i = 0; i < 6; i++) {
        fire("dragover");
        await new Promise((r) => setTimeout(r, 40));
      }
      fire("drop");
      await new Promise((r) => setTimeout(r, 200));
      return iframe.contentDocument!.querySelectorAll("[data-gjs-type='wrapper'] *").length;
    });
    expect(added).toBe(0);
  });

  test("defence in depth: CSP blocks scripts, handlers and remote resources even if markup bypassed validation", async ({ page, guard }) => {
    guard.expectCsp = true;
    await openTemporaryEditor(page);
    // Simulate a validator bypass by writing hostile DOM straight into the canvas.
    await page.evaluate(async () => {
      const doc = document.querySelector<HTMLIFrameElement>(".ow-canvas iframe.gjs-frame")!.contentDocument!;
      const div = doc.createElement("div");
      div.innerHTML = '<img src="https://tracker.example/pixel.gif"><img src="x" onerror="window.top.__pwned=\'handler\'"><div style="background-image:url(https://tracker.example/bg.png);width:10px;height:10px"></div>';
      doc.body.appendChild(div);
      const s = doc.createElement("script");
      s.textContent = "window.top.__pwned = 'inline-script'";
      doc.body.appendChild(s);
      const link = doc.createElement("link");
      link.rel = "stylesheet";
      link.href = "https://evil.example/x.css";
      doc.head.appendChild(link);
      await new Promise((r) => setTimeout(r, 500));
    });
    expect(await page.evaluate(() => (window as unknown as { __pwned?: unknown }).__pwned)).toBeUndefined();
    // Blocked by CSP before any network request: the route guard saw nothing leave.
    expect(guard.external).toEqual([]);
    expect(guard.csp.some((m) => /script-src/.test(m)), "inline script/handler blocked").toBe(true);
    expect(guard.csp.some((m) => /img-src/.test(m)), "remote image blocked").toBe(true);
    expect(guard.csp.some((m) => /style-src|stylesheet/.test(m)), "remote stylesheet blocked").toBe(true);
  });

  test("the editor never stores anything in browser storage", async ({ page }) => {
    await openTemporaryEditor(page);
    await page.getByTestId("add-heading").click();
    const storage = await page.evaluate(() => ({ local: localStorage.length, session: sessionStorage.length, cookie: document.cookie }));
    expect(storage).toEqual({ local: 0, session: 0, cookie: "" });
  });
});
