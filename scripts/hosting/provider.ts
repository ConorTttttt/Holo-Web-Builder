/**
 * Milestone 6: the hosting provider boundary (ADR 0018).
 *
 * Deliberately small. A provider takes an untrusted website package plus release evidence
 * from the HOST's own publishing peer, and the host operator's expectation; it verifies,
 * stores, activates, reports and rolls back. It knows nothing about the editor, GrapesJS,
 * the authoring conductor, payments, marketplaces or storage networks.
 *
 * Implemented: `local-static` (immutable release directories + Caddy, on this machine or in
 * the OCI image). NOT implemented, because no supported deployment interface exists or was
 * accessible (docs/research/holo-static-hosting.md, docs/hosting/holo-managed-integration.md):
 * Holo Hosting, My HoloPort. They appear in the catalogue with their real status only.
 */
import type { ReleaseEvidence, VerificationContext } from "../../shared/release-verify.ts";
import { verifyHostedWebsite, type HostedReport } from "./hosted-verify.ts";
import { authoriseDeployment, inspectPackage, type DeployExpectation, type DeployRefusal, type PackageIssue } from "./package.ts";
import { ReleaseStore, StoreError, type DeploymentRecord } from "./release-store.ts";

export type ProviderAvailability = "available-development-preview" | "available" | "not-available" | "unverified";

export interface ProviderInfo {
  id: "export-files" | "self-hosted" | "holo-hosting" | "my-holoport";
  name: string;
  availability: ProviderAvailability;
  /** One factual sentence; shown in the UI. */
  summary: string;
}

/** What OpenWeb Studio can truthfully offer (M6). Changing a status needs evidence. */
export const PROVIDER_CATALOGUE: readonly ProviderInfo[] = [
  { id: "export-files", name: "Export website files", availability: "available", summary: "Download the website files of a saved version or a release, for any static web server." },
  { id: "self-hosted", name: "Self-hosted server", availability: "available-development-preview", summary: "Development preview, command line only: a host verifies a release with its own publishing peer, then serves it with Caddy." },
  { id: "holo-hosting", name: "Holo Hosting", availability: "not-available", summary: "Not available: Holo offers no self-service deployment interface for static websites that OpenWeb Studio could use." },
  { id: "my-holoport", name: "My HoloPort", availability: "unverified", summary: "Not verified: a HoloPort runs the same Edge Node container, but no HoloPort hardware has been tested." },
];

export interface ProviderCapabilities {
  provider: "local-static";
  verifiesBeforeDeploy: true;
  immutableReleases: true;
  atomicActivation: true;
  rollback: true;
  /** Browser-level consistency during activation is NOT guaranteed (deployment-protocol.md §6). */
  crossRequestConsistency: false;
  serves: "http-static";
}

export type PrepareResult =
  | { ok: true; prepared: PreparedDeployment }
  | { ok: false; refusal: DeployRefusal; issues: PackageIssue[] };

export interface PreparedDeployment {
  label: string;
  files: Map<string, Uint8Array>;
  record: Omit<DeploymentRecord, "format" | "label" | "files" | "bytes">;
}

export interface DeploymentStatus {
  label: string;
  active: DeploymentRecord | null;
  retained: { record: DeploymentRecord; active: boolean }[];
  endpoint: string | null;
}

export interface HostingProvider {
  capabilities(): ProviderCapabilities;
  prepare(label: string, packageBytes: Uint8Array, evidence: ReleaseEvidence, expected: DeployExpectation, opts?: { allowHistorical?: boolean }): Promise<PrepareResult>;
  deploy(p: PreparedDeployment): Promise<{ stored: "new" | "existing"; activated: boolean; previous: string | null }>;
  status(label: string): DeploymentStatus;
  endpoint(label: string): string | null;
  rollback(label: string, digestOrRelease: string): Promise<{ previous: string | null; active: string }>;
  verifyServed(label: string, evidence: ReleaseEvidence, context: VerificationContext): Promise<HostedReport>;
}

/** Verified static hosting on storage this process controls, served by Caddy. */
export class LocalStaticProvider implements HostingProvider {
  readonly store: ReleaseStore;
  /** label -> origin where this host serves it (e.g. http://127.0.0.1:41234). */
  private readonly endpoints: Readonly<Record<string, string>>;
  private readonly fetchImpl: typeof fetch;
  constructor(store: ReleaseStore, endpoints: Readonly<Record<string, string>>, fetchImpl: typeof fetch = fetch) {
    this.store = store;
    this.endpoints = endpoints;
    this.fetchImpl = fetchImpl;
  }

  capabilities(): ProviderCapabilities {
    return { provider: "local-static", verifiesBeforeDeploy: true, immutableReleases: true, atomicActivation: true, rollback: true, crossRequestConsistency: false, serves: "http-static" };
  }

  async prepare(label: string, packageBytes: Uint8Array, evidence: ReleaseEvidence, expected: DeployExpectation, opts: { allowHistorical?: boolean } = {}): Promise<PrepareResult> {
    this.store.siteDir(label); // validates the label
    const pkg = await inspectPackage(packageBytes);
    const auth = authoriseDeployment(pkg, evidence, expected, opts);
    if (!auth.ok) return { ok: false, refusal: auth.refusal, issues: auth.issues };
    return {
      ok: true,
      prepared: {
        label,
        files: pkg.files,
        record: {
          manifestDigest: pkg.manifestDigest as string,
          release: expected.release,
          site: expected.site,
          publisher: expected.publisher,
          publishingDna: expected.publishingDna,
          verifiedAt: Date.now(),
          evidenceObservedAt: evidence.observedAt,
          historicalAtVerification: auth.historical,
        },
      },
    };
  }

  deploy(p: PreparedDeployment) {
    return this.store.deploy(p.label, p.files, p.record);
  }

  status(label: string): DeploymentStatus {
    const retained = this.store.releases(label);
    return { label, active: retained.find((r) => r.active)?.record ?? null, retained, endpoint: this.endpoint(label) };
  }

  endpoint(label: string): string | null {
    return this.endpoints[label] ?? null;
  }

  async rollback(label: string, digestOrRelease: string): Promise<{ previous: string | null; active: string }> {
    const match = this.store.releases(label).find((r) => r.record.manifestDigest === digestOrRelease || r.record.release === digestOrRelease);
    if (match === undefined) throw new StoreError("NOT_FOUND", "no verified deployment of that release is stored on this host");
    const r = await this.store.rollback(label, match.record.manifestDigest);
    return { previous: r.previous, active: match.record.manifestDigest };
  }

  verifyServed(label: string, evidence: ReleaseEvidence, context: VerificationContext): Promise<HostedReport> {
    const origin = this.endpoint(label);
    return verifyHostedWebsite({ origin: origin ?? "", allowedOrigins: origin === null ? [] : [origin], evidence, context, fetchImpl: this.fetchImpl });
  }
}
