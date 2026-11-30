import { canvas, expect, openTemporaryEditor, test } from "./fixtures";

test.describe("application shell", () => {
  test("starts on the welcome screen with the introduction", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Build something that's yours.");
    await expect(page.getByText("Create websites that you own, control and can publish anywhere.")).toBeVisible();
    await expect(page).toHaveTitle(/OpenWeb Studio/);
  });

  test("shows a clear error state when the local Holochain service is unavailable", async ({ page }) => {
    // vite preview has no launcher API: the app must say so, not pretend.
    await page.goto("/");
    await expect(page.getByTestId("connection-status")).toHaveText("Local Holochain unavailable");
    await page.getByRole("button", { name: "Get started" }).click();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(page.getByText("OpenWeb Studio cannot reach its local launcher.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Test Holochain connection" })).toBeDisabled();
  });

  test("dashboard navigation and honest empty state for saved websites", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Get started" }).click();
    await expect(page.getByRole("heading", { name: "Your websites" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Websites" })).toHaveAttribute("aria-current", "page");
    // M3: saved websites come from Holochain; without a connection nothing is listed (never fabricated).
    await expect(page.getByTestId("saved-websites-unavailable")).toContainText("Not connected to your local Holochain.");
    await expect(page.getByTestId("site-card")).toHaveCount(0);
    await expect(page.getByTestId("no-temporary-workspaces")).toBeVisible();
    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.goBack();
    await expect(page.getByRole("heading", { name: "Your websites" })).toBeVisible();
  });

  test("creating a website opens a clearly labelled temporary workspace", async ({ page }) => {
    await page.goto("/websites");
    await page.getByRole("button", { name: "Create website" }).click();
    const dialog = page.getByRole("dialog", { name: "Create a website" });
    await expect(dialog.getByText("Not connected to your local Holochain.")).toBeVisible();
    await dialog.getByLabel("Website name").fill("Garden club");
    await dialog.getByTestId("create-confirm").click();
    await expect(page).toHaveURL(/\/editor\/tmp-[0-9a-f]{8}$/);
    await expect(page.getByTestId("storage-badge")).toHaveText("Temporary · not saved");
    await expect(page.getByTestId("persistence-status")).toHaveText("Storage: not saved yet (only in this window)");
    await expect(canvas(page).getByText("Welcome to my website")).toBeVisible();
    // Back on the dashboard, it is listed as temporary, never as saved.
    await page.getByRole("button", { name: "Back to your websites" }).click();
    const card = page.getByTestId("workspace-card");
    await expect(card).toContainText("Garden club");
    await expect(card).toContainText("Temporary");
    await expect(page.getByTestId("saved-websites-unavailable")).toBeVisible();
    await expect(page.getByTestId("site-card")).toHaveCount(0);
  });

  test("no screen ever claims the project was saved to Holochain", async ({ page }) => {
    await openTemporaryEditor(page);
    await page.getByTestId("add-heading").click();
    // aria-disabled (not disabled) keeps it focusable so keyboard users can learn why.
    await page.getByTestId("save-holochain").focus();
    await page.keyboard.press("Enter");
    // M3: saving exists, but without a Holochain connection it cannot happen, and the app says so.
    await expect(page.getByTestId("status-message")).toHaveText("Connect to your local Holochain to save. Your changes stay in this window until then.");
    await expect(page.getByTestId("save-holochain")).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByText(/saved (to|in) your local Holochain/i)).toHaveCount(0);
    await expect(page.getByTestId("storage-badge")).toHaveText("Temporary · not saved");
    await expect(page.getByTestId("changes-status")).toHaveText(/Unsaved changes/);
  });

  test("reloading loses a temporary workspace and says so plainly", async ({ page }) => {
    await openTemporaryEditor(page);
    const url = page.url();
    page.on("dialog", (d) => void d.accept());
    await page.goto(url);
    await expect(page.getByRole("heading", { name: "This temporary workspace no longer exists" })).toBeVisible();
  });
});
