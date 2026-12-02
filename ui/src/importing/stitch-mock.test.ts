import { expect, it, vi } from "vitest";
import { inspectFiles } from "./inspect.ts";
import { convertDocument } from "./convert.ts";

/** Public schema examples exercised without loading the SDK or using a transport. */
it("acquires only explicitly selected mock screen bytes before passing them to the generic engine", async () => {
  const project = { name: "projects/1", screenInstances: [
    { id: "canvas-1", sourceScreen: "projects/1/screens/a", width: 1440, height: 900 },
    { id: "canvas-2", sourceScreen: "projects/1/screens/b", width: 390, height: 820 },
  ] };
  const screens = [
    { name: "projects/1/screens/a", deviceType: "DESKTOP", title: "Desktop",
      width: "1440", height: "900", htmlCode: { downloadUrl: "https://artifact.invalid/a" } },
    { name: "projects/1/screens/b", deviceType: "MOBILE", title: "Mobile",
      width: "390", height: "820", htmlCode: { downloadUrl: "https://artifact.invalid/b" },
      screenshot: { downloadUrl: "https://artifact.invalid/reference" } },
  ];
  const systems = [{ name: "assets/theme", version: "1",
    designSystem: { displayName: "Sample", designTokens: 'colors: {ink: "#223344"}' } }];
  const listProjects = vi.fn(async () => [project]);
  const listScreens = vi.fn(async () => screens);
  const listDesignSystems = vi.fn(async () => systems);
  const transport = new Map([["https://artifact.invalid/b", new TextEncoder().encode("<main><h1>Mobile choice</h1></main>")]]);
  const download = vi.fn(async (locator: string) => transport.get(locator));
  const [source] = await listProjects();
  const available = await listScreens();
  const selected = available.find((screen) => screen.name === source?.screenInstances[1]?.sourceScreen);
  const [theme] = await listDesignSystems();
  expect(selected?.deviceType).toBe("MOBILE");
  const bytes = await download(selected!.htmlCode.downloadUrl);
  expect(bytes).toBeDefined();
  const inspection = await inspectFiles([
    { path: "selected_390px.html", bytes: bytes! },
    { path: "provided.yaml", bytes: new TextEncoder().encode(theme?.designSystem.designTokens) },
  ]);
  expect(inspection.documents[0]?.widthHint).toBe(390);
  expect(inspection.tokenFiles[0]?.resolved["colors.ink"]).toBe("#223344");
  const converted = convertDocument(inspection, "selected_390px.html");
  expect(converted.ok && JSON.stringify(converted.project.data)).toContain("Mobile choice");
  expect(download).toHaveBeenCalledExactlyOnceWith("https://artifact.invalid/b");
  expect(JSON.stringify(inspection)).not.toContain("artifact.invalid");
});
