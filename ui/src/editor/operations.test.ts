// @vitest-environment jsdom
import type { Component } from "grapesjs";
import { describe, expect, it } from "vitest";
import { validateProject } from "../project/validate";
import { createEditor } from "./createEditor";
import { deleteSelected, getPlainText, insertBlock, moveSelected, setColumnCount, setPlainText, typeOf } from "./operations";

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
const types = (ed: ReturnType<typeof createEditor>): string[] => ed.getWrapper()?.components().map((c: Component) => typeOf(c)) ?? [];

describe("keyboard-accessible editing operations", () => {
  it("insert places blocks after the selection, or inside a selected container", () => {
    const ed = createEditor(undefined);
    expect(insertBlock(ed, "ow-section").ok).toBe(true);
    // Section selected → heading goes inside it.
    expect(insertBlock(ed, "ow-heading").ok).toBe(true);
    expect(typeOf(ed.getSelected()?.parent())).toBe("ow-section");
    // Heading selected → a section cannot go inside a section, so it goes after the first one at page level.
    expect(insertBlock(ed, "ow-section").ok).toBe(true);
    expect(types(ed)).toEqual(["ow-section", "ow-section"]);
    expect(validateProject(ed.getProjectData()).ok).toBe(true);
    ed.destroy();
  });

  it("move up/down reorders siblings and can be undone", async () => {
    const ed = createEditor(undefined);
    insertBlock(ed, "ow-heading");
    insertBlock(ed, "ow-paragraph");
    insertBlock(ed, "ow-divider");
    expect(types(ed)).toEqual(["ow-heading", "ow-paragraph", "ow-divider"]);
    expect(moveSelected(ed, -1).ok).toBe(true);
    expect(types(ed)).toEqual(["ow-heading", "ow-divider", "ow-paragraph"]);
    expect(moveSelected(ed, -1).ok).toBe(true);
    expect(types(ed)).toEqual(["ow-divider", "ow-heading", "ow-paragraph"]);
    expect(moveSelected(ed, -1).ok).toBe(false);
    await tick();
    expect(moveSelected(ed, 1).ok).toBe(true);
    expect(types(ed)).toEqual(["ow-heading", "ow-divider", "ow-paragraph"]);
    await tick();
    ed.UndoManager.undo();
    expect(types(ed)).toEqual(["ow-divider", "ow-heading", "ow-paragraph"]);
    ed.destroy();
  });

  it("delete removes the selection; columns keep at least two columns", async () => {
    const ed = createEditor(undefined);
    insertBlock(ed, "ow-columns");
    const cols = ed.getSelected();
    ed.select(cols?.components().at(0));
    expect(deleteSelected(ed).ok).toBe(false);
    ed.select(cols);
    expect(setColumnCount(cols!, 4).ok).toBe(true);
    expect(cols?.components().length).toBe(4);
    setColumnCount(cols!, 1);
    expect(cols?.components().length).toBe(2);
    await tick();
    expect(deleteSelected(ed).ok).toBe(true);
    expect(types(ed)).toEqual([]);
    await tick();
    ed.UndoManager.undo();
    expect(types(ed)).toEqual(["ow-columns"]);
    ed.destroy();
  });

  it("plain-text editing never parses HTML", () => {
    const ed = createEditor(undefined);
    insertBlock(ed, "ow-paragraph");
    const p = ed.getSelected()!;
    setPlainText(p, '<img src=x onerror="alert(1)">Hello');
    expect(getPlainText(p)).toBe('<img src=x onerror="alert(1)">Hello');
    expect(ed.getHtml()).not.toContain("<img");
    expect(validateProject(ed.getProjectData()).ok).toBe(true);
    ed.destroy();
  });
});
