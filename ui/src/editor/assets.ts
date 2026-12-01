/**
 * Images in the editor (Milestone 3).
 *
 * - Project JSON holds only `data-asset="<sha256>"` on an ow-image. Bytes live
 *   in the AssetRepository (private Holochain entries).
 * - For display, verified bytes become same-origin `blob:` object URLs, and one
 *   <style> element in the canvas maps each digest to its URL. That style
 *   element is not part of the project and is never saved or exported.
 * - Nothing is fetched from the network: CSP `img-src 'self' data: blob:` and
 *   the validator (no URLs in images) keep external images out.
 */
import { appError, err, ok, type Result } from "../../../shared/app-errors";
import { DIGEST_HEX, IMAGE_LIMITS, sniffImage, type AllowedImageMime } from "../../../shared/image-sniff";
import { sha256Hex } from "../domain/content";
import type { AssetRef, Sha256Hex } from "../domain/types";

interface Registered {
  ref: AssetRef;
  url: string;
  width: number;
  height: number;
  /** Verified bytes (kept in memory only), used to generate the website preview. */
  data: Uint8Array;
  mime: AllowedImageMime;
}

export class AssetRegistry {
  private readonly items = new Map<string, Registered>();
  private readonly listeners = new Set<() => void>();

  add(ref: AssetRef, data: Uint8Array, mime: AllowedImageMime, width: number, height: number): void {
    if (!DIGEST_HEX.test(ref.sha256)) return;
    // Same digest = same bytes: keep the existing URL (the canvas may reference it).
    if (this.items.has(ref.sha256)) return;
    const url = URL.createObjectURL(new Blob([data as Uint8Array<ArrayBuffer>], { type: mime }));
    this.items.set(ref.sha256, { ref, url, width, height, data, mime });
    for (const l of this.listeners) l();
  }

  has(sha: string): boolean {
    return this.items.has(sha);
  }

  /** Locators for the given digests, or the digests that have none. */
  refsFor(shas: readonly string[]): { ok: true; refs: AssetRef[] } | { ok: false; missing: string[] } {
    const missing = shas.filter((s) => !this.items.has(s));
    if (missing.length > 0) return { ok: false, missing };
    return { ok: true, refs: shas.map((s) => this.items.get(s)!.ref) };
  }

  /** Bytes of a registered image (for the website preview), or undefined. */
  image(sha: string): { sha256: string; mime: AllowedImageMime; data: Uint8Array; width: number; height: number } | undefined {
    const a = this.items.get(sha);
    return a === undefined ? undefined : { sha256: sha, mime: a.mime, data: a.data, width: a.width, height: a.height };
  }

  onChange(l: () => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Canvas-only CSS. Digests are hex and URLs are blob: URLs we created. */
  css(): string {
    let out = "";
    for (const [sha, a] of this.items) {
      if (!DIGEST_HEX.test(sha) || !/^blob:http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]{36}$/.test(a.url)) continue;
      const sel = `[data-ow="image"][data-asset="${sha}"]`;
      out += `${sel}{background:url("${a.url}") center / contain no-repeat;aspect-ratio:${a.width} / ${a.height};min-height:0;width:100%;max-width:${a.width}px;color:transparent}${sel}::after{content:none}\n`;
    }
    return out;
  }

  dispose(): void {
    for (const a of this.items.values()) URL.revokeObjectURL(a.url);
    this.items.clear();
  }
}

export interface PreparedImage {
  data: Uint8Array;
  mime: AllowedImageMime;
  sha256: Sha256Hex;
  width: number;
  height: number;
}

/**
 * Check a chosen file before it is uploaded. The filename and the browser's
 * declared type are ignored: the type comes from the file signature. Resource
 * limits are checked from the header BEFORE the browser decodes anything, then
 * a real decode proves the image is usable.
 */
export async function prepareImage(file: Blob): Promise<Result<PreparedImage>> {
  const operation = "asset.put" as const;
  if (file.size === 0) return err(appError("UNSUPPORTED_MEDIA", { operation }));
  if (file.size > IMAGE_LIMITS.maxBytes) return err(appError("OVERSIZED", { operation }));
  const data = new Uint8Array(await file.arrayBuffer());
  const s = sniffImage(data);
  if (!s.ok) return err(appError(s.reason === "too-large" ? "OVERSIZED" : "UNSUPPORTED_MEDIA", { operation }));
  try {
    const bitmap = await createImageBitmap(new Blob([data as Uint8Array<ArrayBuffer>], { type: s.info.mime }));
    const decoded = bitmap.width === s.info.width && bitmap.height === s.info.height;
    bitmap.close();
    if (!decoded) return err(appError("UNSUPPORTED_MEDIA", { operation }));
  } catch {
    return err(appError("UNSUPPORTED_MEDIA", { operation }));
  }
  return ok({ data, mime: s.info.mime, sha256: await sha256Hex(data), width: s.info.width, height: s.info.height });
}
