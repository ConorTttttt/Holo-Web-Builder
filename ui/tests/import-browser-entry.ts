import { createEditor } from "../src/editor/createEditor";
import { validateProject } from "../src/project/validate";
import { AssetRegistry } from "../src/editor/assets";
import type { AssetRef } from "../src/domain/types";
import type { ImportAsset } from "../src/importing/model";

export const editor = createEditor(document.querySelector<HTMLElement>("#canvas")!);
export const registry = new AssetRegistry();
export const snapshot = () => validateProject(editor.getProjectData());
export function loadProject(project: Record<string, unknown>) {
  const result = validateProject(project);
  if (!result.ok) throw new Error("Research browser only accepts validated projects.");
  editor.loadProjectData(structuredClone(result.project.data) as never);
}
export function loadAssets(assets: (Omit<ImportAsset, "data"> & { data: number[] })[]) {
  for (const asset of assets) {
    const ref = { sha256: asset.sha256 } as AssetRef;
    registry.add(ref, Uint8Array.from(asset.data), asset.mime, asset.width, asset.height);
  }
  const doc = editor.Canvas.getDocument();
  if (!doc) throw new Error("The native canvas is unavailable.");
  const style = doc.createElement("style");
  style.textContent = registry.css();
  doc.head.append(style);
}
