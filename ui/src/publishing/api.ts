/**
 * Publishing and verification calls from the browser (Milestone 5). Every call goes
 * through the launcher's typed, authenticated endpoints; the browser never sees cell ids,
 * keys or capability secrets, and cannot choose what is signed: a release is committed
 * only from a launcher-issued confirmation bound to the exact saved revision and files.
 */
import type { Result } from "../../../shared/app-errors";
import {
  API_PATHS,
  type PreparedPublicationDto,
  type PublicationStateDto,
  type PublishingStatus,
  type PublishResultDto,
} from "../../../shared/launcher-api";
import { parseEvidence, type ReleaseEvidence } from "../../../shared/release-verify";
import { appError, err } from "../../../shared/app-errors";
import { persistenceCall } from "../launcher/client";
import type { ProjectId, RevisionId } from "../domain/types";

export const publishingStatus = (): Promise<Result<PublishingStatus>> => persistenceCall<PublishingStatus>(API_PATHS.publishStatus, {});

export const publicationState = (site: ProjectId): Promise<Result<PublicationStateDto>> => persistenceCall<PublicationStateDto>(API_PATHS.publishState, { site });

export const preparePublication = (site: ProjectId, revision: RevisionId, lang: string): Promise<Result<PreparedPublicationDto>> =>
  persistenceCall<PreparedPublicationDto>(API_PATHS.publishPrepare, { site, revision, lang });

export const confirmPublication = (confirmation: string, opId: string): Promise<Result<PublishResultDto>> =>
  persistenceCall<PublishResultDto>(API_PATHS.publishConfirm, { confirmation, opId });

/** Evidence from this installation's view of the publishing network, parsed strictly. */
export async function releaseEvidence(release: string): Promise<Result<ReleaseEvidence>> {
  const r = await persistenceCall<unknown>(API_PATHS.verifyEvidence, { release });
  if (!r.ok) return r;
  const p = parseEvidence(r.value);
  return p.ok ? { ok: true, value: p.evidence } : err(appError("INTERNAL", { operation: "verify.evidence" }));
}

/** Shortened public identifier for display (the full value is always available to copy). */
export const short = (s: string): string => `${s.slice(0, 9)}…${s.slice(-6)}`;
