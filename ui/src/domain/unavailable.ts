/**
 * Milestone 2 adapters: every persistence, export and release operation
 * reports UNSUPPORTED. The UI uses `availability` to disable and label actions
 * honestly. Nothing here pretends to save, export or publish.
 */
import { appError, err, type Result } from "../../../shared/app-errors";
import type { AssetRepository, ProjectRepository, ReleaseRepository, WebsiteExporter } from "./types";

export interface FeatureAvailability {
  available: boolean;
  /** Plain-language reason shown next to the disabled control. */
  reason: string;
}

export const AVAILABILITY = {
  saveToHolochain: { available: false, reason: "Saving websites to your local Holochain arrives in Milestone 3." },
  exportWebsite: { available: false, reason: "Exporting a static website arrives in Milestone 4." },
  exportBackup: { available: false, reason: "Exporting an editable backup arrives in Milestone 4." },
  publish: { available: false, reason: "Publishing a release arrives in Milestone 5." },
  images: { available: false, reason: "Adding your own images arrives with saving (Milestone 3)." },
} as const satisfies Record<string, FeatureAvailability>;

const unsupported = <T>(): Promise<Result<T>> => Promise.resolve(err(appError("UNSUPPORTED")));

export const unavailableProjectRepository: ProjectRepository = {
  storage: "holochain-private",
  list: () => unsupported(),
  create: () => unsupported(),
  loadLatest: () => unsupported(),
  saveRevision: () => unsupported(),
};

export const unavailableAssetRepository: AssetRepository = {
  put: () => unsupported(),
  get: () => unsupported(),
  has: () => unsupported(),
};

export const unavailableExporter: WebsiteExporter = {
  exportStatic: () => unsupported(),
};

export const unavailableReleaseRepository: ReleaseRepository = {
  listReleases: () => unsupported(),
  commitRelease: () => unsupported(),
};
