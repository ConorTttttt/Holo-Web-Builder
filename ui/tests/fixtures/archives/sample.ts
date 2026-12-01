/**
 * The synthetic sample website used by the M4 archive and export tests and
 * fixtures: two sections, styled heading, inline bold text, two images (PNG and
 * JPEG), a button to an in-page anchor, an external link, columns, a spacer and
 * a divider. Synthetic data only.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { sha256Hex, type BackupAsset } from "../../../src/portable/backup.ts";
import { validateProject, type ValidatedProject } from "../../../src/project/validate.ts";

const IMAGES = path.resolve(import.meta.dirname, "../images");
export const readImage = (f: string): Uint8Array => new Uint8Array(readFileSync(path.join(IMAGES, f)));

const t = (content: string): Record<string, unknown> => ({ type: "textnode", content });

export function sampleProjectData(png: string, jpg: string): Record<string, unknown> {
  return {
    assets: [],
    styles: [
      { selectors: ["#hero-title"], style: { color: "#0f5f63", "font-size": "40px" } },
      { selectors: ["#hero"], style: { "background-color": "#f4f1ea", "padding-top": "64px" } },
      { selectors: ["#cta"], style: { "border-radius": "999px" } },
    ],
    pages: [
      {
        frames: [
          {
            component: {
              type: "wrapper",
              components: [
                {
                  type: "ow-section",
                  attributes: { "data-ow": "section", id: "hero" },
                  components: [
                    { type: "ow-heading", tagName: "h1", attributes: { "data-ow": "heading", id: "hero-title" }, components: [t("Synthetic Bakery & Café")] },
                    { type: "ow-paragraph", attributes: { "data-ow": "paragraph" }, components: [t("Fresh bread "), { tagName: "b", components: [t("every")] }, t(" morning. <No scripts here>")] },
                    { type: "ow-image", attributes: { "data-ow": "image", role: "img", "aria-label": "A plain landscape test picture", "data-asset": png } },
                    { type: "ow-button", attributes: { "data-ow": "button", href: "#contact", id: "cta" }, components: [t("Find us")] },
                  ],
                },
                { type: "ow-spacer", attributes: { "data-ow": "spacer" } },
                {
                  type: "ow-section",
                  attributes: { "data-ow": "section", id: "contact" },
                  components: [
                    { type: "ow-heading", tagName: "h2", attributes: { "data-ow": "heading" }, components: [t("Visit")] },
                    {
                      type: "ow-columns",
                      attributes: { "data-ow": "columns", id: "cols" },
                      components: [
                        { type: "ow-column", attributes: { "data-ow": "column", id: "col-a" }, components: [{ type: "ow-paragraph", attributes: { "data-ow": "paragraph" }, components: [t("Open daily 7–15.")] }] },
                        { type: "ow-column", attributes: { "data-ow": "column", id: "col-b" }, components: [{ type: "ow-image", attributes: { "data-ow": "image", role: "img", "aria-label": "Image placeholder", "data-asset": jpg } }] },
                      ],
                    },
                    { type: "ow-divider", attributes: { "data-ow": "divider" } },
                    { type: "ow-button", attributes: { "data-ow": "button", href: "https://example.org/menu" }, components: [t("Menu (external link)")] },
                    { type: "ow-image", attributes: { "data-ow": "image", role: "img", "aria-label": "Not chosen yet" } },
                  ],
                },
              ],
            },
          },
        ],
        type: "main",
      },
    ],
    symbols: [],
    dataSources: [],
  };
}

export interface Sample {
  name: string;
  project: ValidatedProject;
  assets: BackupAsset[];
}

export async function sample(): Promise<Sample> {
  const pngData = readImage("landscape.png");
  const jpgData = readImage("landscape.jpg");
  const png = await sha256Hex(pngData);
  const jpg = await sha256Hex(jpgData);
  const v = validateProject(sampleProjectData(png, jpg));
  if (!v.ok) throw new Error("sample project invalid: " + JSON.stringify(v.issues));
  return {
    name: "Synthetic Bakery",
    project: v.project,
    assets: [
      { sha256: png, mime: "image/png", data: pngData, width: 0, height: 0 },
      { sha256: jpg, mime: "image/jpeg", data: jpgData, width: 0, height: 0 },
    ],
  };
}
