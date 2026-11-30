/**
 * Transport-free helpers for saved content: comparison keys, operation ids and
 * digests. Safe to use in tests and in any repository implementation.
 */
import { serializeProject, type ValidatedProject } from "../project/validate";
import type { AssetRef, OperationId, Sha256Hex } from "./types";

/** 128 random bits, base64url (22 characters): one save attempt's idempotency key. */
export function newOperationId(): OperationId {
  const b = crypto.getRandomValues(new Uint8Array(16));
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "") as OperationId;
}

export async function sha256Hex(data: Uint8Array): Promise<Sha256Hex> {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("") as Sha256Hex;
}

/** Canonical comparison key for "has anything changed since the last save?". */
export function contentKey(name: string, project: ValidatedProject | null, assets: readonly AssetRef[]): string {
  const p = project === null ? "" : serializeProject(project);
  return JSON.stringify([name, p, [...assets].map((a) => a.sha256).sort()]);
}
