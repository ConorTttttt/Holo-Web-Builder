import assert from "node:assert/strict";
import path from "node:path";
import { chromium } from "playwright";

const origin = process.env.OPENWEB_STUDY_ORIGIN ?? "http://127.0.0.1:4176";
const appOrigin = process.env.OPENWEB_APP_ORIGIN ?? "http://127.0.0.1:4178";
const evidence = process.env.OPENWEB_STUDY_EVIDENCE ?? "/tmp";
const browser = await chromium.launch({
  executablePath: process.env.OPENWEB_CHROMIUM || undefined,
  args: ["--no-sandbox"],
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1050 } });
  await page.route("**/*", route => [origin, appOrigin].some(host => route.request().url().startsWith(host + "/")) ? route.continue() : route.abort());
  page.on("pageerror", error => console.error(error.message));
  await page.goto(appOrigin);
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("button", { name: "Create website" }).click();
  await page.getByTestId("create-confirm").click();
  await page.getByTestId("open-preview").waitFor({ timeout: 8000 });
  await page.getByTestId("open-preview").click();
  await page.getByTestId("preview-frame").waitFor();
  console.log("Production editor launch and generated preview passed");
  await page.goto(origin + "/de0.html");
  const liveHistory = await page.evaluate(async () => {
    // Mount the same factory and configuration as EditorLoaded, on a second live canvas.
    const { createEditor } = await import("/src/editor/createEditor.ts");
    const { blockDefinition } = await import("/src/editor/components.ts");
    const { validateProject, serializeProject } = await import("/src/project/validate.ts");
    const { default: sample } = await import("/src/workspace/example-project.json");
    const container = document.createElement("div");
    container.style.cssText = "position:fixed;inset:0;z-index:900;background:white";
    document.body.append(container);
    const editor = createEditor(container);
    const settle = () => new Promise(resolve => setTimeout(resolve, 40));
    const key = () => {
      const result = validateProject(editor.getProjectData());
      if (!result.ok) throw Error("Invalid canvas snapshot");
      return serializeProject(result.project);
    };
    try {
      const loaded = validateProject(sample);
      editor.loadProjectData(structuredClone(loaded.project.data));
      await settle();
      const manager = editor.UndoManager;
      manager.clear();
      const original = key();
      editor.getWrapper().append(blockDefinition("ow-paragraph"));
      await settle();
      const before = key();
      const heading = editor.getWrapper().findType("ow-heading")[0];
      const paragraph = editor.getWrapper().findType("ow-paragraph")[0];
      editor.select(heading);
      const selectors = editor.Selectors.getAll();
      const count = selectors.length;
      manager.add(selectors);
      const priorPointer = manager.getPointer();
      heading.addStyle({ color: "#442211", "font-size": "32px" });
      paragraph.addStyle({ color: "#355542", "line-height": "1.7" });
      await settle();
      const applied = key();
      for (let cycle = 0; cycle < 3; cycle++) {
        manager.undo();
        if (key() !== before || selectors.length !== count || manager.getPointer() !== priorPointer) throw Error("Undo drift");
        manager.redo();
        if (key() !== applied || editor.getSelected() !== heading) throw Error("Redo or selection drift");
      }
      const rendered = editor.Canvas.getDocument().querySelector("h1");
      const css = rendered && rendered.ownerDocument.defaultView.getComputedStyle(rendered);
      if (css?.fontSize !== "32px") throw Error("Rendered canvas did not update");
      manager.undo();
      manager.undo();
      if (key() !== original) throw Error("Earlier edit was lost");

      // A failed sequence can undo its partial changes, but native recording has
      // already replaced the previous redo branch and exposes the failed edit as redo.
      await settle();
      heading.addStyle({ color: "#123456" });
      await settle();
      manager.undo();
      if (key() !== original || !manager.hasRedo()) throw Error("Unexpected failure checkpoint");
      manager.redo();
      if (!key().includes("#123456")) throw Error("Expected partial edit to be redoable");
      return { exactCycles: 3, preservedEarlierEdit: true, selectionPreserved: true, partialEditCanBeRedone: true };
    } finally {
      editor.destroy();
      container.remove();
    }
  });
  console.log("Rendered GrapesJS", liveHistory);

  await page.goto(origin + "/de0.html");
  await page.waitForFunction(() => document.querySelector("iframe")?.srcdoc.includes("<h1"));
  const original = await page.locator("iframe").getAttribute("srcdoc");
  const read = () => page.locator("iframe").getAttribute("srcdoc");
  const apply = page.getByRole("button", { name: "Apply to copy" });
  const samples = [];
  for (const direction of ["Architectural", "Editorial"]) {
    await page.getByRole("button", { name: direction }).click();
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some(button => button.textContent === "Apply to copy" && !button.disabled));
    const candidate = await read();
    assert.notEqual(candidate, original);
    samples.push({ direction, candidate });
    await page.screenshot({ path: path.join(evidence, direction + "-desktop.png"), fullPage: true });
    await page.getByRole("button", { name: "Mobile", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 950 });
    await page.screenshot({ path: path.join(evidence, direction + "-mobile.png"), fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1050 });
    await page.getByRole("button", { name: "Desktop", exact: true }).click();
    await apply.click();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await page.waitForFunction(value => document.querySelector("iframe").srcdoc === value, original);
    await page.getByRole("button", { name: "Redo", exact: true }).click();
    await page.waitForFunction(value => document.querySelector("iframe").srcdoc === value, candidate);
    await page.getByRole("button", { name: "Undo", exact: true }).click();
  }
  await page.getByRole("button", { name: "Editorial", exact: true }).click();
  await page.getByLabel("Palette").selectOption("Ink");
  await page.getByLabel("Body font").selectOption("Serif");
  await page.getByLabel("Spacing").selectOption("Compact");
  await page.getByLabel("Container width").selectOption("Standard");
  await page.getByLabel("Button corners").selectOption("Rounded");
  await page.getByLabel("Type scale").selectOption("Expressive");
  await page.locator("summary").click();
  await page.getByLabel(/Reset font-size on heading/).check();
  await page.waitForFunction(() => document.querySelector("iframe").srcdoc.includes("font-size: 3rem"));
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.waitForFunction(value => document.querySelector("iframe").srcdoc === value, original);

  const probe = await browser.newPage();
  await probe.context().setOffline(true);
  const policy = ".ow-heading,.ow-paragraph,.ow-button{word-break:normal;overflow-wrap:anywhere}.ow-column{min-width:0}.ow-image{max-inline-size:100%;block-size:auto}";
  for (const { direction, candidate } of samples) {
    const failures = [];
    for (const width of [320, 375, 640, 641, 960, 1280]) {
      await probe.setViewportSize({ width, height: 850 });
      for (const sample of ["original", "German", "Arabic", "URL", "200% German", "missing image", "wide image", "tall image", "many paragraphs"]) {
        await probe.setContent(candidate);
        const widths = await probe.evaluate(async ({ sample, policy }) => {
          const root = document.documentElement;
          const heading = document.querySelector("h1");
          if (sample.includes("German")) {
            root.lang = "de";
            heading.textContent = "Nachbarschaftsgartenveranstaltungsprogramm";
          }
          if (sample.startsWith("200%")) root.style.fontSize = "200%";
          if (sample === "Arabic") {
            root.lang = "ar";
            root.dir = "rtl";
            heading.textContent = "الحديقة المشتركة وبرنامج أنشطة الحي خلال عطلة نهاية الأسبوع";
          }
          if (sample === "URL") document.querySelector("p").textContent = "https://example.invalid/" + "reference".repeat(12);
          if (sample === "many paragraphs") {
            const paragraph = document.querySelector("p");
            for (let n = 0; n < 35; n++) paragraph.after(paragraph.cloneNode(true));
          }
          if (sample.endsWith("image")) {
            const image = new Image();
            image.className = "ow-image";
            image.width = sample === "wide image" ? 4096 : 30;
            image.height = sample === "tall image" ? 4096 : 30;
            image.alt = "Synthetic image";
            if (sample !== "missing image") {
              const pixels = document.createElement("canvas");
              pixels.width = image.width;
              pixels.height = image.height;
              image.src = pixels.toDataURL();
              await image.decode();
            } else {
              image.src = "data:image/png;base64,";
            }
            document.querySelector(".ow-column").append(image);
          }
          const original = root.scrollWidth;
          const style = document.createElement("style");
          style.textContent = policy;
          document.head.append(style);
          return [original, root.scrollWidth];
        }, { sample, policy });
        if (widths[0] > width) failures.push([width, sample]);
        assert(widths[1] <= width, direction + ": " + width + " " + sample + " " + widths[1]);
      }
    }
    console.log(direction, "original overflow cases", failures, "proposed policy passed 54 geometry checks");
  }
} finally {
  await browser.close();
}
