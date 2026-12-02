/**
 * IMP-1A import review policy (pure). Turns the isolated inspection and conversion results and the
 * measured generated preview into: refusals (no website can be created), findings that need an
 * explicit acknowledgement before a private website is created, and plain information.
 *
 * Calibrated on the six-archive, 18-document corpus (docs/importing/imp-1a.md §Review policy):
 * text retention ranged 93.2–100 %, while one site kept 99.6 % of its text but only 2 of 25 links.
 * So text retention is ONE signal among several and never hides lost headings, links, navigation
 * or content groups. Acknowledging limitations creates a private website only; it is never
 * publication approval.
 */
import type { ConvertResponseHeader, InspectResponseHeader, WireDiagnostic } from "../../../shared/import-protocol";
import { partitionImageDiagnostics } from "../../../shared/unresolved-images";

/** Below this share of source words carried over, the conversion is refused as badly degraded. */
export const REFUSE_TEXT_RETENTION = 0.8;
/** Below this, the person must acknowledge that some text was not carried over. */
export const ACK_TEXT_RETENTION = 0.98;

export interface Finding {
  id: string;
  title: string;
  detail: string;
  count: number;
}
export interface ReviewOutcome {
  refusals: string[];
  acknowledge: Finding[];
  information: Finding[];
}
export interface PreviewMeasure {
  /** Horizontal overflow of the GENERATED website at these CSS widths. */
  overflowAt: number[];
}

const codes = (d: readonly WireDiagnostic[], ...c: string[]) => d.filter((x) => c.includes(x.code)).length;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function reviewImport(
  inspect: Pick<InspectResponseHeader, "tokenFiles" | "resources">,
  convert: Pick<ConvertResponseHeader, "state" | "review" | "diagnostics" | "unresolvedImages">,
  preview: PreviewMeasure | null,
): ReviewOutcome {
  const refusals: string[] = [];
  const acknowledge: Finding[] = [];
  const information: Finding[] = [];
  const d = convert.diagnostics;
  const r = convert.review;
  // IMP-1B: image findings come from the typed records, never from generic codes: editable
  // placeholders, other raster limitations and decorative notices are counted separately.
  const images = partitionImageDiagnostics(convert.unresolvedImages);
  const refs = (list: typeof images.editableMissing, state?: string) => list.reduce((n, x) => n + x.componentRefs.filter((c) => state === undefined || c.state === state).length, 0);
  if (convert.state !== "ready" || r === null) refusals.push("The selected page could not be converted into an editable website.");
  const rejected = d.filter((x) => x.disposition === "rejected");
  if (rejected.length > 0) refusals.push(`${plural(rejected.length, "problem")} in the files must be fixed first (for example a file that is too large or not valid).`);
  if (r !== null) {
    if (r.textOriginal > 0 && r.textRetention < REFUSE_TEXT_RETENTION)
      refusals.push(`Only ${r.textShared} of ${r.textOriginal} words of the page could be carried over. That is too little to be a useful editable copy.`);
    if (r.headingsOriginal > 0 && r.headingsNative === 0) refusals.push("None of the page's headings could be carried over.");
    if (r.textOriginal > 0 && r.textShared === 0) refusals.push("None of the page's text could be carried over.");
    if (r.textOriginal > 0 && r.textRetention < ACK_TEXT_RETENTION)
      acknowledge.push({ id: "text", title: "Some text was not carried over", detail: `${r.textShared} of ${r.textOriginal} words are in the editable page. Words inside unsupported elements (icons, controls, hidden menus) can be missing.`, count: r.textOriginal - r.textShared });
    if (r.groupsOmitted > 0) acknowledge.push({ id: "omitted", title: "Whole parts of the page are missing", detail: `${plural(r.groupsOmitted, "section")} had text in the original but none of it is in the editable page.`, count: r.groupsOmitted });
    if (r.headingsNative < r.headingsOriginal) acknowledge.push({ id: "headings", title: "Some headings were not carried over", detail: `${r.headingsNative} of ${r.headingsOriginal} headings are in the editable page.`, count: r.headingsOriginal - r.headingsNative });
    if (r.linksNative < r.linksOriginal) acknowledge.push({ id: "links", title: "Some links no longer work as links", detail: `${r.linksNative} of ${r.linksOriginal} links are working links. The others became plain text or lost the area they wrapped (for example a whole card). Check navigation before publishing.`, count: r.linksOriginal - r.linksNative });
    if (r.duplicateNavigation > 0) acknowledge.push({ id: "navigation", title: "Navigation appears twice", detail: "The original has a second menu (usually the mobile menu) that was hidden on some screens. In the editable page both are visible. Remove the one you do not want.", count: r.duplicateNavigation });
    if (r.placeholders > 0) acknowledge.push({ id: "images", title: "Some images are missing", detail: `${plural(r.placeholders, "image")} could not be included (not supplied, on another website, or too large). They are shown as editable placeholders and are left out of exported and published websites until you choose a picture. You can choose pictures for them below or later in the editor.`, count: r.placeholders });
  }
  const visibility = codes(d, "VISIBILITY_REVIEW");
  if (visibility > 0) acknowledge.push({ id: "visibility", title: "Hidden content may now be visible", detail: `${plural(visibility, "element")} could be hidden or shown differently in the original (menus, dialogs, collapsed panels, screen-size variants). In the editable page they are all shown.`, count: visibility });
  const linked = codes(d, "LINKED_CONTAINER");
  if (linked > 0) acknowledge.push({ id: "linked", title: "Linked cards lost their link", detail: `${plural(linked, "link")} wrapped a whole card or block. The content was kept; the link was not.`, count: linked });
  const unresolved = codes(d, "LINK_REVIEW");
  if (unresolved > 0) acknowledge.push({ id: "unresolved", title: "Some links point nowhere", detail: `${plural(unresolved, "link")} had an empty, relative or unsupported destination and became plain text. Add a destination in the editor.`, count: unresolved });
  const tooLarge = refs(images.editableMissing.filter((x) => x.reason === "oversized_image"), "placeholder");
  if (tooLarge > 0) acknowledge.push({ id: "too-large", title: "An image is too large", detail: `${plural(tooLarge, "image")} exceed the size, pixel or frame limits for website images (1 MiB). You can ask for a smaller copy below, choose another picture, or keep the placeholder. Nothing is resized or replaced automatically.`, count: tooLarge });
  const otherImages = refs(images.otherImageLimitations);
  if (otherImages > 0) acknowledge.push({ id: "image-other", title: "Some image versions were not kept", detail: `${plural(otherImages, "image reference")} (alternative sizes of responsive images, or pictures inside text) could not be carried over. Where a valid picture was found it is kept.`, count: otherImages });
  const decorative = images.decorative.filter((x) => x.reason !== "missing_font_icon");
  const decorativeRefs = refs(decorative);
  if (decorativeRefs > 0) acknowledge.push({ id: "decorative", title: "Decorative artwork is not included", detail: `${plural(decorativeRefs, "piece")} of decorative artwork (vector graphics, background pictures or gradients) cannot be shown in the editable page. These are not missing photos and have no placeholder.`, count: decorativeRefs });
  const interactions = codes(d, "INTERACTION_STATIC", "CONTROL_UNSUPPORTED", "HTML_SUBTREE_BLOCKED");
  if (interactions > 0) acknowledge.push({ id: "interactions", title: "Buttons, menus and forms do not work", detail: `${plural(interactions, "interactive element")} (menus, tabs, forms, dialogs, embedded content) became static content or were left out.`, count: interactions });
  const responsive = codes(d, "CSS_CONDITION", "UTILITY_SYNTAX_UNSUPPORTED", "UTILITY_CLASSES_UNRESOLVED", "CSS_SELECTOR_UNSUPPORTED", "CSS_VALUE_UNSUPPORTED", "BODY_STYLE_UNSUPPORTED");
  if (responsive > 0) acknowledge.push({ id: "styles", title: "Some styles and screen-size rules were not kept", detail: `${plural(responsive, "style rule")} (layouts for other screen sizes, hover effects, unusual values) are not supported. The page uses the standard OpenWeb layout instead. It will not look exactly like the original.`, count: responsive });
  const fonts = codes(d, "FONT_FALLBACK") + inspect.resources.fonts;
  if (fonts > 0) acknowledge.push({ id: "fonts", title: "Fonts are replaced", detail: "The original's web fonts are not included. Similar fonts installed on the visitor's device are used instead.", count: fonts });
  const icons = codes(d, "ICON_FALLBACK_REQUIRED") + inspect.resources.icons;
  if (icons > 0) acknowledge.push({ id: "icons", title: "Icons are missing", detail: "Icon fonts are not included, so icons are left out (their names are not shown as text).", count: icons });
  if (preview !== null && preview.overflowAt.length > 0)
    acknowledge.push({ id: "overflow", title: "The page is wider than some screens", detail: `At ${preview.overflowAt.map((w) => `${w} px`).join(" and ")} the generated website is wider than the screen, so visitors would scroll sideways. Fix widths in the editor before publishing.`, count: preview.overflowAt.length });
  const removed = codes(d, "SCRIPT_BLOCKED", "HANDLER_BLOCKED");
  if (removed > 0) information.push({ id: "removed", title: "Scripts were removed for safety", detail: `${plural(removed, "script or event handler", "scripts and event handlers")} in the original were not imported. Imported websites never run code.`, count: removed });
  for (const t of inspect.tokenFiles) information.push({ id: `tokens-${t.id}`, title: "Design system file found", detail: `${t.id} describes ${plural(t.tokens, "design value")}. It was read for this review only and is not applied to the website.`, count: t.tokens });
  if (inspect.resources.externalImages > 0) information.push({ id: "external", title: "Nothing was downloaded", detail: `${plural(inspect.resources.externalImages, "picture")} and other files on other websites were not fetched. Import never contacts other websites.`, count: inspect.resources.externalImages });
  return { refusals, acknowledge, information };
}
