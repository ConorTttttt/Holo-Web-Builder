/**
 * Milestone 6: what OpenWeb Studio can truthfully say about hosting options (ADR 0018).
 * Shared by the UI (publish dialog) and scripts/hosting/provider.ts. A status changes only
 * with evidence: docs/research/holo-hosting-integration.md, docs/hosting/*.
 * Erasable TypeScript only (imported by Node and the browser).
 */
export type ProviderAvailability = "available" | "available-development-preview" | "not-available" | "unverified";

export interface ProviderInfo {
  id: "export-files" | "self-hosted" | "holo-hosting" | "my-holoport";
  name: string;
  availability: ProviderAvailability;
  /** Short status label shown on the pill. */
  label: string;
  /** One or two factual sentences for people who are not developers. */
  summary: string;
}

export const PROVIDER_CATALOGUE: readonly ProviderInfo[] = [
  {
    id: "export-files",
    name: "Export website files",
    availability: "available",
    label: "Available",
    summary: "Download the files of this release and put them on any static web server. They need nothing else to work.",
  },
  {
    id: "self-hosted",
    name: "Self-hosted server",
    availability: "available-development-preview",
    label: "Development preview",
    summary: "Command line only, for developers: a host checks the files against this release with its own publishing peer, then serves them.",
  },
  {
    id: "holo-hosting",
    name: "Holo Hosting",
    availability: "not-available",
    label: "Not available",
    summary: "Holo does not currently offer a self-service way to host static websites that OpenWeb Studio could use.",
  },
  {
    id: "my-holoport",
    name: "My HoloPort",
    availability: "unverified",
    label: "Not verified",
    summary: "A HoloPort runs Holo's Edge Node. It could keep your releases available once Holo publishes a version for Holochain 0.7. Not tested on HoloPort hardware.",
  },
];
