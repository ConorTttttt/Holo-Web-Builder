/**
 * The WebsiteExporter (approved architecture, T06) backed by the static
 * generator. Loads the referenced images through the AssetRepository (verified
 * bytes), then generates the files. Pure computation otherwise: nothing is
 * written to Holochain and nothing is sent anywhere.
 */
import { appError, err, ok } from "../../../shared/app-errors";
import type { BackupAsset } from "../portable/backup";
import type { Sha256Hex, WebsiteExporter } from "../domain/types";
import { generateStaticSite } from "./static-site";

export const staticWebsiteExporter: WebsiteExporter = {
  async exportStatic(input, repo) {
    const images: BackupAsset[] = [];
    for (const ref of input.assets) {
      const a = await repo.get(ref);
      if (!a.ok) return a;
      images.push({ sha256: ref.sha256, mime: a.value.mime, data: a.value.data, width: a.value.width, height: a.value.height });
    }
    const r = await generateStaticSite({ name: input.name, lang: input.lang, project: input.project, images });
    if (!r.ok) return err(appError(r.issue === "TOO_LARGE" ? "OVERSIZED" : "VALIDATION_FAILED", { operation: "project.export_json" }));
    const s = r.site;
    return ok({
      result: {
        files: s.listed.map((f) => ({ path: f.path, sha256: f.sha256 as Sha256Hex, bytes: f.bytes })),
        manifestDigest: s.manifestDigest as Sha256Hex,
        totalBytes: s.totalBytes,
        omittedPlaceholders: s.omittedPlaceholders,
        imagesWithoutDescription: s.imagesWithoutDescription,
      },
      contents: s.files,
    });
  },
};
