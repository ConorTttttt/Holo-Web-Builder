/**
 * Features that do not exist yet report UNSUPPORTED, and the UI uses
 * `AVAILABILITY` to disable and label them honestly. Nothing here pretends to
 * publish. (Saving and images became real in Milestone 3, export and import in Milestone 4: see
 * holochain.ts. They need a connection to the local Holochain.)
 */
import { appError, err, type Result } from "../../../shared/app-errors";
import type { ReleaseRepository } from "./types";

export interface FeatureAvailability {
  available: boolean;
  /** Plain-language reason shown next to the disabled control. */
  reason: string;
}

export const AVAILABILITY = {
  publish: { available: false, reason: "Connect to your local Holochain to publish. Releases are made from saved versions; exporting never publishes anything." },
  deleteWebsite: { available: false, reason: "Websites cannot be removed yet. Saved history stays in your local Holochain; removing a website from this list would not erase it." },
} as const satisfies Record<string, FeatureAvailability>;

/** Shown when saving or image upload is attempted without a Holochain connection. */
export const NEEDS_CONNECTION = "Connect to your local Holochain to save. Your changes stay in this window until then.";
export const IMAGES_NEED_CONNECTION = "Connect to your local Holochain to add images. Images are stored privately there.";

const unsupported = <T>(): Promise<Result<T>> => Promise.resolve(err(appError("UNSUPPORTED")));

export const unavailableReleaseRepository: ReleaseRepository = {
  listReleases: () => unsupported(),
  commitRelease: () => unsupported(),
};
