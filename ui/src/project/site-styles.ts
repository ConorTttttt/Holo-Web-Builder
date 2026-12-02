/**
 * Base appearance of the website's components: ONE definition used by both the
 * editor canvas (selectors on `[data-ow="…"]`) and the static exporter
 * (selectors on `.ow-…` classes), so the exported website looks like the canvas
 * (Milestone 4). Values are fixed literals, never project data.
 *
 * Responsive behaviour (Milestone 4): below 640 px wide, columns stack and
 * section padding shrinks; images never exceed their container.
 */

/** Component kinds as they appear in selectors ("section" for ow-section …). */
export type SiteKind = "section" | "container" | "heading" | "paragraph" | "image" | "button" | "columns" | "column" | "spacer" | "divider";

export const RESPONSIVE_BREAKPOINT_PX = 640;

type Rule = readonly [kind: SiteKind | "body", declarations: string];

/** Shared rules, in output order. */
const BASE: readonly Rule[] = [
  ["section", "display: block; padding: 48px 24px; min-height: 80px;"],
  ["container", "max-width: 960px; margin: 0 auto; padding: 16px; min-height: 48px;"],
  ["heading", "margin: 0 0 16px; line-height: 1.2;"],
  ["paragraph", "margin: 0 0 16px;"],
  ["button", "display: inline-block; padding: 10px 20px; border-radius: 6px; background: #0f5f63; color: #ffffff; text-decoration: none; font-weight: 600; margin: 0 0 16px;"],
  ["columns", "display: flex; gap: 24px; min-height: 48px;"],
  ["column", "flex: 1 1 0; min-width: 0; min-height: 48px;"],
  ["spacer", "height: 32px;"],
  ["divider", "border: 0; border-top: 1px solid #d0d7de; margin: 24px 0;"],
];

const RESPONSIVE: readonly Rule[] = [
  ["columns", "flex-direction: column;"],
  ["column", "flex: 0 0 auto;"],
  ["section", "padding: 32px 16px;"],
];

/**
 * Stored-picture appearance (IMP-1B): the v1 export's `.ow-image` rule and the canvas's real
 * <img> share these declarations, so a stored raster lays out identically in both.
 */
export const IMAGE_DECLARATIONS = "display: block; max-width: 100%; height: auto; object-fit: contain; margin: 0 0 16px;";

const BODY = 'html, body { background: #ffffff; }\nbody { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2328; line-height: 1.5; margin: 0; min-height: 100%; }';

/** Build the shared stylesheet for a selector convention. `extra` rules go before the media query. */
export function siteBaseCss(selector: (kind: SiteKind) => string, extra: readonly string[] = []): string {
  const lines = [BODY, ...BASE.map(([k, d]) => `${selector(k as SiteKind)} { ${d} }`), ...extra];
  lines.push(`@media (max-width: ${RESPONSIVE_BREAKPOINT_PX}px) {`);
  for (const [k, d] of RESPONSIVE) lines.push(`  ${selector(k as SiteKind)} { ${d} }`);
  lines.push("}");
  return lines.join("\n") + "\n";
}
