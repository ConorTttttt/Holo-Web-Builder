// @vitest-environment jsdom
import { expect, it } from "vitest";
import { createEditor } from "../editor/createEditor";
import { blockDefinition } from "../editor/components";
import { validateProject, serializeProject } from "../project/validate";
import sample from "../workspace/example-project.json";

it("restores generated ID selectors and the preceding independent edit", async () => {
  const editor = createEditor(undefined);
  const settle = () => new Promise(resolve => setTimeout(resolve, 12));
  const snapshot = () => {
    const result = validateProject(editor.getProjectData());
    if (!result.ok) throw Error("Invalid project");
    return serializeProject(result.project);
  };
  try {
    editor.loadProjectData(structuredClone(sample));
    await settle();
    const history = editor.UndoManager;
    history.clear();
    const original = snapshot();
    editor.getWrapper()!.append(blockDefinition("ow-paragraph"));
    await settle();
    const before = snapshot();
    // getAttributes() synthesizes an ID when the ID selector is registered.
    // The CSS rule and the selector collection must travel together in history.
    history.add(editor.Selectors.getAll());
    const wrapper = editor.getWrapper()!;
    wrapper.findType("ow-heading")[0]!.addStyle({ color: "#432811", "font-size": "32px" });
    wrapper.findType("ow-paragraph")[0]!.addStyle({ color: "#332811" });
    const applied = snapshot();
    expect(applied).not.toEqual(before);
    await settle();
    for (let cycle = 0; cycle < 3; cycle++) {
      history.undo();
      expect(snapshot()).toEqual(before);
      history.redo();
      expect(snapshot()).toEqual(applied);
    }
    history.undo();
    history.undo();
    expect(snapshot()).toEqual(original);
  } finally {
    editor.destroy();
  }
});
