/**
 * Features that do not exist yet report UNSUPPORTED, and the UI uses
 * `AVAILABILITY` to disable and label them honestly. Nothing here pretends to
 * export or publish. (Saving and images became real in Milestone 3: see
 * holochain.ts. They need a connection to the local Holochain.)
 */
import { appError, err, type Result } from "../../../shared/app-errors";
import type { ReleaseRepository, WebsiteExporter } from "./types";

export interface FeatureAvailability {
  available: boolean;
  /** Plain-language reason shown next to the disabled control. */
  reason: string;
}

export const AVAILABILITY = {
  exportWebsite: { available: false, reason: "Exporting a static website arrives in Milestone 4." },
  exportBackup: { available: false, reason: "Exporting an editable backup arrives in Milestone 4." },
  publish: { available: false, reason: "Publishing a release arrives in Milestone 5." },
  deleteWebsite: { available: false, reason: "Websites cannot be removed yet. Saved history stays in your local Holochain; removing a website from this list would not erase it." },
} as const satisfies Record<string, FeatureAvailability>;

/** Shown when saving or image upload is attempted without a Holochain connection. */
export const NEEDS_CONNECTION = "Connect to your local Holochain to save. Your changes stay in this window until then.";
export const IMAGES_NEED_CONNECTION = "Connect to your local Holochain to add images. Images are stored privately there.";

const unsupported = <T>(): Promise<Result<T>> => Promise.resolve(err(appError("UNSUPPORTED")));

export const unavailableExporter: WebsiteExporter = {
  exportStatic: () => unsupported(),
};

export const unavailableReleaseRepository: ReleaseRepository = {
  listReleases: () => unsupported(),
  commitRelease: () => unsupported(),
};
