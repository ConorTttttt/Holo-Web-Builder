import { createEditor } from "../src/editor/createEditor";
import { validateProject } from "../src/project/validate";
import { AssetRegistry } from "../src/editor/assets";
import { bindCanvasImages, refreshCanvasImages } from "../src/editor/components";
import type { AssetRef } from "../src/domain/types";
import type { ImportAsset } from "../src/importing/model";

export const editor = createEditor(document.querySelector<HTMLElement>("#canvas")!);
export const registry = new AssetRegistry();
// The PRODUCTION canvas image binding (IMP-1B): stored pictures become real <img> elements.
bindCanvasImages(editor, (sha) => registry.display(sha));
registry.onChange(() => refreshCanvasImages(editor));
export { prepareImage } from "../src/editor/assets";
export const snapshot = () => validateProject(editor.getProjectData());
export function loadProject(project: Record<string, unknown>) {
  const result = validateProject(project);
  if (!result.ok) throw new Error("Research browser only accepts validated projects.");
  editor.loadProjectData(structuredClone(result.project.data) as never);
}
export function loadAssets(assets: (Omit<ImportAsset, "data"> & { data: number[] })[]) {
  registry.dispose();
  for (const asset of assets) {
    const ref = { sha256: asset.sha256 } as AssetRef;
    registry.add(ref, Uint8Array.from(asset.data), asset.mime, asset.width, asset.height);
  }
  refreshCanvasImages(editor);
}
/** Resolves once every stored picture in the canvas has decoded (stable layout for measuring). */
export async function imagesDecoded(): Promise<number> {
  const doc = editor.Canvas.getDocument();
  if (!doc) return 0;
  const imgs = [...doc.querySelectorAll<HTMLImageElement>('img[data-ow="image"]')];
  await Promise.all(imgs.map((i) => i.decode().catch(() => undefined)));
  return imgs.filter((i) => i.complete && i.naturalWidth > 0).length;
}
