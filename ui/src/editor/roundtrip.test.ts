// @vitest-environment jsdom
/**
 * GrapesJS 0.23.9 project JSON round trip, headless, with the real component
 * types and security configuration used by the app.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { blockDefinition } from "./components";
import { createEditor } from "./createEditor";
import { parseProjectJson, validateProject } from "../project/validate";
import { BLOCK_TYPES } from "../project/schema";

const validText = readFileSync(path.resolve(import.meta.dirname, "../../tests/fixtures/projects/valid-basic.json"), "utf8");

describe("GrapesJS project JSON round trip", () => {
  it("validated JSON → loadProjectData → getProjectData → validate is lossless (inline bold survives guards)", async () => {
    const v = parseProjectJson(validText);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const editor = createEditor(undefined);
    editor.loadProjectData(structuredClone(v.project.data) as never);
    await new Promise((r) => setTimeout(r, 0)); // let runtime guards run
    const out = editor.getProjectData();
    const again = validateProject(out);
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.project.data).toEqual(v.project.data);
    // Second cycle is stable (idempotent).
    editor.loadProjectData(structuredClone(again.project.data) as never);
    expect(validateProject(editor.getProjectData()).ok && (validateProject(editor.getProjectData()) as { project: { data: unknown } }).project.data).toEqual(v.project.data);
    editor.destroy();
  });

  it("every palette component produces data the validator accepts", () => {
    const editor = createEditor(undefined);
    const wrapper = editor.getWrapper();
    expect(wrapper).toBeDefined();
    for (const t of BLOCK_TYPES) wrapper?.append(blockDefinition(t));
    const sec = wrapper?.components().at(0);
    sec?.append(blockDefinition("ow-heading"));
    const r = validateProject(editor.getProjectData());
    if (!r.ok) console.log(r.issues);
    expect(r.ok).toBe(true);
    editor.destroy();
  });

  it("styles set through the component API stay within the allowlist", () => {
    const editor = createEditor(undefined);
    const h = editor.getWrapper()?.append(blockDefinition("ow-heading"))[0];
    h?.addStyle({ color: "#112233", "font-size": "24px", "text-align": "center" });
    const r = validateProject(editor.getProjectData());
    expect(r.ok).toBe(true);
    if (r.ok) expect(JSON.stringify(r.project.data.styles)).toContain("#112233");
    editor.destroy();
  });

  it("text that looks like HTML is escaped in generated HTML", () => {
    const editor = createEditor(undefined);
    editor.getWrapper()?.append({ type: "ow-paragraph", components: [{ type: "textnode", content: "<img src=x onerror=alert(1)>" }] });
    const html = editor.getHtml();
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img");
    editor.destroy();
  });

  it("runtime guard removes components outside the allowlist", async () => {
    let blocked = 0;
    const editor = createEditor(undefined, () => blocked++);
    editor.getWrapper()?.append({ type: "script", content: "alert(1)" });
    editor.getWrapper()?.append({ tagName: "iframe", attributes: { src: "https://evil.example/" } });
    await new Promise((r) => setTimeout(r, 0));
    expect(blocked).toBeGreaterThanOrEqual(2);
    expect(editor.getHtml()).not.toMatch(/script|iframe/);
    editor.destroy();
  });

  it("runtime guard strips non-allowlisted attributes on add and on later updates", async () => {
    let blocked = 0;
    const editor = createEditor(undefined, () => blocked++);
    const [p] = editor.getWrapper()?.append({ type: "ow-paragraph", attributes: { onclick: "alert(1)", style: "background:url(https://tracker.example/p.gif)" }, components: [{ type: "textnode", content: "x" }] }) ?? [];
    await new Promise((r) => setTimeout(r, 0));
    expect(p?.getAttributes()).not.toHaveProperty("onclick");
    expect(p?.getAttributes()).not.toHaveProperty("style");
    const [h] = editor.getWrapper()?.append({ type: "ow-heading", components: [{ type: "textnode", content: "y" }] }) ?? [];
    await new Promise((r) => setTimeout(r, 0));
    h?.addAttributes({ onmouseover: "alert(2)", href: "javascript:alert(3)", id: "keep-me" });
    expect(h?.getAttributes()).not.toHaveProperty("onmouseover");
    expect(h?.getAttributes()).not.toHaveProperty("href");
    expect(h?.getAttributes()["id"]).toBe("keep-me");
    expect(blocked).toBeGreaterThanOrEqual(2);
    expect(editor.getHtml()).not.toMatch(/onclick|onmouseover|javascript:|tracker/);
    expect(validateProject(editor.getProjectData()).ok).toBe(true);
    editor.destroy();
  });

  it("undo and redo restore component changes", () => {
    const editor = createEditor(undefined);
    const um = editor.UndoManager;
    editor.getWrapper()?.append(blockDefinition("ow-paragraph"));
    expect(editor.getWrapper()?.components().length).toBe(1);
    um.undo();
    expect(editor.getWrapper()?.components().length).toBe(0);
    um.redo();
    expect(editor.getWrapper()?.components().length).toBe(1);
    editor.destroy();
  });
});
