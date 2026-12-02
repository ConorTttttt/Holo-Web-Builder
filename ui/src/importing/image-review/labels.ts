/**
 * IMP-1B review UI: plain-language labels and small pure helpers (unit tested). Labels are only
 * ever rendered as React text; nothing here builds markup, CSS, URLs or paths.
 */
import type { ImageReason, UnresolvedImage } from "../../../../shared/unresolved-images";
import type { Proposal } from "../../../../shared/optimise-protocol";

export const REASON_TEXT: Record<ImageReason, string> = {
  missing_local_image: "The picture file was not among the files you chose",
  unresolved_remote_image: "The picture is on another website and was not downloaded",
  oversized_image: "The picture is larger than the 1 MiB limit for website images",
  unsupported_format: "The picture's file type is not supported",
  invalid_image: "The picture is damaged or missing",
  unsupported_responsive_image: "Only one size of a responsive picture can be kept",
  unsupported_css_background: "Background picture or gradient (decoration)",
  unsupported_svg: "Vector graphic (SVG)",
  missing_font_icon: "Icon from an icon font",
};
export const STATE_TEXT = { placeholder: "Editable placeholder", fallback_present: "A valid picture is kept", omitted: "Left out", mixed: "Mixed" } as const;

export const dimensionText = (d: { width: number; height: number } | null): string => (d === null ? "Not known" : `${d.width} × ${d.height} px`);
export function ratioText(r: number | null): string {
  if (r === null || !Number.isFinite(r) || r <= 0) return "Not known";
  return `${Number(r.toPrecision(4))} : 1`;
}
export const bytesText = (n: number): string => `${n.toLocaleString("en-GB")} bytes`;
export const formatText = (f: "png" | "webp"): string => f.toUpperCase();

/** Lossless at original size first (smallest first), then modified (resized and/or lossy). */
export function orderProposals<T extends { report: Proposal }>(items: readonly T[]): T[] {
  const modified = (p: Proposal) => Number(p.mode === "webp-lossy" || p.resized);
  return [...items].sort((a, b) => modified(a.report) - modified(b.report) || a.report.proposed.bytes - b.report.proposed.bytes);
}
export function proposalTitle(p: Proposal): string {
  const kind = p.mode === "png-lossless" ? "PNG" : "WebP";
  if (p.mode === "webp-lossy" && p.resized) return `${kind}, lossy and resized`;
  if (p.mode === "webp-lossy") return `${kind}, lossy (quality reduced)`;
  if (p.resized) return `${kind}, resized`;
  return p.pixelEqualityVerified ? `${kind}, lossless — every pixel checked identical` : `${kind}, lossless`;
}
export const placeholderRefs = (r: UnresolvedImage) => r.componentRefs.filter((c) => c.state === "placeholder" && c.componentId !== null);
