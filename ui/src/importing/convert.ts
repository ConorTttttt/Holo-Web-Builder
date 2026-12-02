import { ALLOWED_CHILDREN, INLINE_TAGS, LIMITS, type ContainerType, type OwType } from "../project/schema.ts";
import { checkLinkUrl, checkPlainText } from "../project/values.ts";
import { serializeProject, validateProject } from "../project/validate.ts";
import type { ValidatedProject } from "../project/validate.ts";
import { BACKUP_LIMITS } from "../portable/backup.ts";
import { resolveStyles, type BackgroundEvidence } from "./css.ts";
import type { SourceEvidence } from "./image-diagnostics.ts";
import { IMAGE_DIAGNOSTIC_LIMITS } from "../../../shared/unresolved-images.ts";
import { ImportLimit, report } from "./model.ts";
import type { Diagnostic, ImportAsset, Inspection, SourceElement, SourceNode } from "./model.ts";

type Text = { type: "textnode"; content: string } | { tagName: string; void?: true; components?: Text[] };
interface Component {
  type: OwType;
  tagName?: string;
  attributes: Record<string, string>;
  components?: Component[] | Text[];
}
export type Conversion =
  | { ok: false; diagnostics: Diagnostic[] }
  | { ok: true; project: ValidatedProject; assets: ImportAsset[]; diagnostics: Diagnostic[];
      stats: { components: number; styleRules: number; bytes: number }; language: string; sourceDocument: string;
      /** IMP-1B: image evidence bound to source elements; mapped to native components by the child. */
      imageEvidence: SourceEvidence[] };

const structural = new Set(["div", "section", "header", "nav", "main", "footer", "article", "aside", "figure", "ul", "ol", "dl",
  "li", "blockquote", "table", "thead", "tbody", "tfoot", "tr", "details", "dialog", "form", "fieldset", "picture"]);
const textTags = new Set(["p", "figcaption", "summary", "dt", "dd", "cite", "pre", "code", "caption", "td", "th", "label", "legend", "small"]);
const unavailable = new Set(["input", "select", "textarea", "audio", "video", "source", "track", "option", "noscript"]);
const iconClass = /^(?:material-(?:symbols|icons)(?:-[\w-]+)?)$/i;
const isIcon = (node: SourceElement) => node.classes.some((item) => iconClass.test(item));
const textValue = (s: string) => s.replace(/[\t\n\r\f ]+/g, " ");

/**
 * Serialise attributes in the order the native editor writes them (`data-ow` first, `id` last,
 * the rest in insertion order). The editor's saved/dirty key compares exact JSON, so a project
 * that differs only in key order opens as "Unsaved changes" and would gain a redundant revision.
 */
function editorKeyOrder(nodes: readonly (Component | Text)[]): void {
  for (const node of nodes) {
    if ("attributes" in node) {
      const { "data-ow": ow, id, ...rest } = node.attributes;
      node.attributes = { ...(ow === undefined ? {} : { "data-ow": ow }), ...rest, ...(id === undefined ? {} : { id }) };
    }
    if ("components" in node && node.components) editorKeyOrder(node.components as (Component | Text)[]);
    // The editor omits an empty child list; emitting `components: []` made a container whose
    // children were all left out (icons, vectors) open as "Unsaved changes" (IMP-1B finding on
    // Olive & Ember, STILL and NODE ATLAS; the same in IMP-1A).
    if ("components" in node && Array.isArray(node.components) && node.components.length === 0) delete node.components;
  }
}

export function convertDocument(inspection: Inspection, documentId: string): Conversion {
  const diagnostics: Diagnostic[] = [];
  const doc = inspection.documents.find((item) => item.id === documentId);
  const issue = (code: string, disposition: Diagnostic["disposition"], feature: string, reason: string, changes: Diagnostic["changes"],
    node?: SourceElement, replacement?: string) => report(diagnostics, documentId, code, disposition, feature, reason, changes, node?.offset, replacement);
  if (inspection.diagnostics.some((item) => item.disposition === "rejected")) {
    issue("BATCH_NOT_CONFIRMABLE", "rejected", "inspection", "Remove or repair rejected input and inspect the complete selection again.", "none");
    return { ok: false, diagnostics };
  }
  if (!doc) {
    issue("SOURCE_REQUIRED", "rejected", "source document", "Select one of the successfully inspected documents.", "none");
    return { ok: false, diagnostics };
  }
  try {
    const body = doc.root.children.find((node): node is SourceElement => node.kind === "element" && node.tag === "body");
    const backgrounds: BackgroundEvidence = { bound: new Map(), unbound: [] };
    const { styles, equalGrids, positioned, hidden } = resolveStyles(doc, diagnostics, backgrounds);
    // IMP-1B: bounded evidence for unresolved-image diagnostics. Over budget = refused conversion.
    const evidence: SourceEvidence[] = [];
    const observe = (e: SourceEvidence) => {
      if (evidence.length >= IMAGE_DIAGNOSTIC_LIMITS.totalRefs) throw new ImportLimit("image diagnostics");
      evidence.push(e);
    };
    const sectionOf = (node: SourceElement) => node.section ?? "Document";
    const altOf = (node: SourceElement) => node.attrs.alt ?? node.attrs["aria-label"];
    const ligature = (node: SourceElement): string => {
      let out = "";
      const walk = (n: SourceNode) => {
        if (out.length > 256) return;
        if (n.kind === "text") out += n.text;
        else n.children.forEach(walk);
      };
      walk(node);
      return out.replace(/\s+/g, " ").trim().slice(0, 256);
    };
    const iconObservation = (node: SourceElement) =>
      observe({ reason: "missing_font_icon", identity: { kind: "icon", document: doc.id, name: ligature(node) }, sourceNode: null, section: sectionOf(node), primary: false });
    /** Observations of one source <img>. `owner` = it became an ow-image (else omitted inline). */
    const imageObservations = (node: SourceElement, owner: boolean) => {
      const check = node.imageCheck;
      const base = { section: sectionOf(node), ...(altOf(node) === undefined ? {} : { alt: altOf(node) }) };
      if (check !== undefined && check.reason !== null) {
        observe({ ...base, reason: check.reason, identity: check.identity, sourceNode: owner ? node.id : null, primary: owner, dimensions: check.dimensions, ratio: node.authoredRatio ?? null });
      }
      if (node.responsive && check?.reason !== "unsupported_responsive_image") {
        observe({ ...base, reason: "unsupported_responsive_image", identity: { kind: "occurrence", document: doc.id, occurrence: `finding-${node.id.slice("source-".length)}` },
          sourceNode: owner ? node.id : null, primary: false, dimensions: check?.dimensions ?? null, ratio: node.authoredRatio ?? null });
      }
    };
    const anchors = new Map<string, string>();
    const sourceIds = new Map<string, number>();
    function countSourceIds(node: SourceElement) {
      const id = node.attrs.id;
      if (id) sourceIds.set(id, (sourceIds.get(id) ?? 0) + 1);
      for (const child of node.children) if (child.kind === "element") countSourceIds(child);
    }
    if (body) countSourceIds(body);
    const digests = new Set<string>();
    const links: { node: SourceElement; component: Component; href: string }[] = [];
    const rules: { selectors: string[]; style: Record<string, string> }[] = [];
    let textSequence = 0;
    const count = { value: 0 };
    function countNode() {
      if (++count.value > LIMITS.maxComponents) throw new ImportLimit("native component count");
    }

    function component(type: OwType, node: SourceElement, register = true): Component {
      countNode();
      const id = register ? `imp-${node.id}` : `imp-text-${++textSequence}`;
      if (register && node.attrs.id) {
        if ((sourceIds.get(node.attrs.id) ?? 0) > 1) {
          issue("DUPLICATE_ANCHOR", "decision", "anchor", "Several source elements have the same anchor. No ambiguous destination is assigned.", "interaction", node);
        } else anchors.set(node.attrs.id, id);
      }
      const style = styles.get(node.id);
      if (style && Object.keys(style).length) rules.push({ selectors: [`#${id}`], style });
      return { type, attributes: { id, "data-ow": type.slice(3) } };
    }

    function words(value: string, node: SourceElement): Text[] {
      const text = textValue(value);
      if (!text || !checkPlainText(text, LIMITS.maxTextLength)) {
        if (text) issue("TEXT_REJECTED", "rejected", "text", "A text run exceeds the native length or character grammar.", "content", node);
        return [];
      }
      countNode();
      return [{ type: "textnode", content: text }];
    }

    function visibility(node: SourceElement) {
      if (hidden.has(node.id) || node.attrs.hidden !== undefined || node.attrs["aria-hidden"] === "true" ||
        node.classes.includes("hidden") || node.tag === "dialog" || (node.tag === "details" && node.attrs.open === undefined)) {
        issue("VISIBILITY_REVIEW", "decision", "visibility",
          "This source uses hiding or disclosure semantics. Its projected content may be visible.", "content", node);
      }
    }

    /**
     * Adjacent text runs become ONE text node (within the native length limit). The editor canvas
     * draws each text node separately while the export writes one string, and text shaping across
     * node boundaries differed by up to 1/32 px (IMP-1B parity finding on Olive & Ember, NODE ATLAS).
     */
    function merged(items: Text[]): Text[] {
      const out: Text[] = [];
      for (const item of items) {
        const last = out.at(-1);
        if (last && "type" in last && "type" in item && checkPlainText(last.content + item.content, LIMITS.maxTextLength)) {
          out[out.length - 1] = { type: "textnode", content: last.content + item.content };
        } else out.push(item);
      }
      return out;
    }
    function flattened(nodes: SourceNode[], parent: SourceElement): Text[] {
      return merged(flattenedRuns(nodes, parent));
    }
    function flattenedRuns(nodes: SourceNode[], parent: SourceElement): Text[] {
      const out: Text[] = [];
      for (const node of nodes) {
        if (node.kind === "text") {
          out.push(...words(node.text, parent));
          continue;
        }
        visibility(node);
        if (isIcon(node)) {
          issue("ICON_FALLBACK_REQUIRED", "missing", "icon", "Icon-font ligature text is excluded.", "content", node, "Choose a native icon when available.");
          iconObservation(node);
        } else if (node.tag === "img") {
          issue("INLINE_IMAGE", "unsupported", "inline image", "A raster cannot be nested inside a native text component. Its description stays as text.", "content", node);
          imageObservations(node, false);
          if (node.attrs.alt) out.push(...words(node.attrs.alt, node));
        } else if (INLINE_TAGS.has(node.tag)) {
          countNode();
          // `void: true` is how the editor itself writes a line break (editor-canonical, IMP-1B).
          out.push(node.tag === "br" ? { tagName: "br", void: true } : { tagName: node.tag, components: flattened(node.children, node) });
        } else {
          if (node.tag === "a" && node.attrs.href) issue("LINK_REVIEW", "decision", "inline link",
            "The link text is retained. Inline destinations are outside native text formatting.", "interaction", node);
          issue("INLINE_FLATTENED", "approximate", "inline content", "Text is retained with its parent. Inline semantics, styling and links may change.", "content", node);
          out.push(...flattened(node.children, node));
        }
      }
      return out;
    }

    function children(nodes: SourceNode[], parent: SourceElement, parentType: ContainerType): Component[] {
      const out: Component[] = [];
      let pending: SourceNode[] = [];
      function flush() {
        if (pending.some((node) => node.kind === "element" || node.text.trim())) {
          const item = component("ow-paragraph", parent, false);
          item.components = flattened(pending, parent);
          if (item.components.length) out.push(item);
          else if (rules.at(-1)?.selectors[0] === `#${item.attributes.id}`) rules.pop();
        }
        pending = [];
      }
      for (const child of nodes) {
        if (child.kind === "text" || INLINE_TAGS.has(child.tag) || ["span", "mark", "sup", "sub", "abbr", "time"].includes(child.tag)) {
          pending.push(child);
          continue;
        }
        flush();
        const item = convert(child, parentType);
        if (item) out.push(item);
      }
      flush();
      return out;
    }

    function convert(node: SourceElement, parent: ContainerType): Component | undefined {
      const { tag } = node;
      if (isIcon(node)) {
        issue("ICON_FALLBACK_REQUIRED", "missing", "icon", "Icon-font ligature text is excluded.", "content", node, "Choose a native icon when available.");
        iconObservation(node);
        return undefined;
      }
      visibility(node);
      if (node.interaction && node.interaction !== "link" || node.attrs.hidden !== undefined || node.attrs["aria-hidden"] === "true" || node.classes.includes("hidden")) {
        issue("INTERACTION_STATIC", "unsupported", "interaction", "Source interaction and hidden-state semantics are excluded. Available body text is staged for review.",
          "interaction", node, "Review which content should be visible or use a trusted native component when available.");
      }
      if (Object.keys(node.attrs).some((key) => key.startsWith("aria-") && !(tag === "img" && key === "aria-label")) ||
        node.attrs.role || node.attrs.dir || node.attrs.lang) {
        issue("SEMANTIC_ATTRIBUTES", "unsupported", "accessibility attributes", "Some source accessibility or language attributes have no native field.", "content", node);
      }
      if (unavailable.has(tag)) {
        issue("CONTROL_UNSUPPORTED", "unsupported", "control or media", "This element has no active native equivalent.", "interaction", node);
        if (!node.children.length) return undefined;
      }
      if (tag === "img") {
        // A vector-only reference never becomes an editable raster placeholder (IMP-1B).
        if (node.imageCheck?.reason === "unsupported_svg") {
          issue("VECTOR_IMAGE_OMITTED", "unsupported", "vector image", "SVG artwork has no native v1 representation. It is listed as a decorative notice, not as a missing picture.", "content", node);
          imageObservations(node, false);
          return undefined;
        }
        const item = component("ow-image", node);
        imageObservations(node, true);
        item.attributes.role = "img";
        const description = textValue(node.attrs.alt ?? node.attrs["aria-label"] ?? "");
        if (description && checkPlainText(description, 300)) item.attributes["aria-label"] = description;
        else if (description) issue("IMAGE_ALT_UNSUPPORTED", "decision", "image description", "The source description is outside the native text grammar.", "content", node);
        if (node.attrs.src) {
          item.attributes["data-asset"] = node.attrs.src;
          digests.add(node.attrs.src);
          if (digests.size > BACKUP_LIMITS.maxAssets) throw new ImportLimit("native revision asset count");
        } else {
          issue("IMAGE_PLACEHOLDER", "decision", "image", "An editable placeholder has no image bytes for static export.", "style", node, "Supply a validated local image.");
        }
        return item;
      }
      if (tag === "hr") return component("ow-divider", node);
      if (tag === "a" || tag === "button") {
        if (node.children.some((child) => child.kind === "element" && (structural.has(child.tag) || child.tag === "img" || /^h[1-6]$/.test(child.tag)))) {
          issue("LINKED_CONTAINER", "unsupported", "linked container", "Child components stay editable. A link cannot wrap them in native v1.", "interaction", node);
          const container = component("ow-container", node);
          container.components = children(node.children, node, "ow-container");
          return container;
        }
        const item = component(tag === "a" && node.attrs.href ? "ow-button" : "ow-paragraph", node);
        if (item.type === "ow-button") links.push({ node, component: item, href: node.attrs.href! });
        item.components = flattened(node.children, node);
        return item;
      }
      if (/^h[1-6]$/.test(tag) || textTags.has(tag)) {
        const heading = /^h[1-6]$/.test(tag);
        const item = component(heading ? "ow-heading" : "ow-paragraph", node);
        if (heading && tag !== "h2") item.tagName = /^h[1-4]$/.test(tag) ? tag : "h4";
        if ((heading && (item.tagName ?? "h2") !== tag) || (!heading && tag !== "p")) {
          issue("TEXT_ROLE_APPROXIMATED", "approximate", "text semantics", "Text remains editable using an approved native text role.", "content", node);
        }
        item.components = flattened(node.children, node);
        return item;
      }
      const childElements = node.children.filter((child): child is SourceElement => child.kind === "element");
      if (tag === "div" && ALLOWED_CHILDREN[parent].has("ow-columns") && equalGrids.get(node.id) === childElements.length &&
        node.children.every((child) => child.kind === "element" ?
          child.tag === "div" && !child.interaction && child.attrs.hidden === undefined && !positioned.has(child.id) &&
            !child.classes.some((name) => /(?:^|:)(?:col|row)-(?:span|start|end)-/.test(name)) : !child.text.trim())) {
        issue("GRID_TO_COLUMNS", "approximate", "equal grid", "Equal tracks become editable native columns with OpenWeb's 640 px stacking breakpoint.", "style", node);
        const grid = component("ow-columns", node);
        grid.components = childElements.map((child) => {
          visibility(child);
          const column = component("ow-column", child);
          column.components = children(child.children, child, "ow-column");
          return column;
        });
        return grid;
      }
      const style = styles.get(node.id);
      if (tag === "div" && !node.children.length && style?.height && !style["background-color"]) {
        return component("ow-spacer", node);
      }
      const type = tag === "section" && ALLOWED_CHILDREN[parent].has("ow-section") ? "ow-section" : "ow-container";
      if (tag !== "div" && type === "ow-container") {
        issue("STRUCTURE_APPROXIMATED", "approximate", "semantic structure", "Child order is retained in a native container. The source tag is unavailable.", "content", node);
      }
      const item = component(type, node);
      item.components = children(node.children, node, type);
      return item;
    }

    if (body) visibility(body);
    const components = body ? children(body.children, body, "wrapper") : [];
    // Decorative evidence that is not tied to a converted <img>: inline SVG and CSS backgrounds.
    for (const v of doc.vectors) observe({ reason: "unsupported_svg", identity: { kind: "svg", document: doc.id, digest: v.digest }, sourceNode: null, section: v.section, primary: false });
    const sections = new Map<string, string>();
    const index = (n: SourceElement) => {
      sections.set(n.id, sectionOf(n));
      for (const c of n.children) if (c.kind === "element") index(c);
    };
    index(doc.root);
    for (const [id, value] of backgrounds.bound) {
      observe({ reason: "unsupported_css_background", identity: { kind: "css", document: doc.id, value }, sourceNode: id, section: sections.get(id) ?? "Document", primary: false });
    }
    for (const value of backgrounds.unbound) {
      observe({ reason: "unsupported_css_background", identity: { kind: "css", document: doc.id, value }, sourceNode: null, section: "Document", primary: false });
    }
    // Surface and size rules authored on the source body cannot be represented on the v1 wrapper.
    if (body && Object.keys(styles.get(body.id) ?? {}).length) {
      const bodyStyle = styles.get(body.id)!;
      for (const property of ["background-color", "width", "max-width", "height", "min-height",
        "margin-top", "margin-right", "margin-bottom", "margin-left", "padding-top", "padding-right", "padding-bottom", "padding-left"]) {
        if (!bodyStyle[property]) continue;
        issue("BODY_STYLE_UNSUPPORTED", "unsupported", property, "Native v1 cannot style its document body.", "style", body);
      }
    }
    for (const { node, component: item, href } of links) {
      const target = href.startsWith("#") && href !== "#" ? anchors.get(href.slice(1)) : null;
      const verdict = checkLinkUrl(href);
      if (target) item.attributes.href = `#${target}`;
      else if (verdict.ok && !href.startsWith("#") && !/[?#]/.test(href)) item.attributes.href = href;
      if (item.attributes.href === undefined) {
        item.type = "ow-paragraph";
        item.attributes["data-ow"] = "paragraph";
        issue("LINK_REVIEW", "decision", "link", "The destination is empty, unresolved, relative, carries parameters or is outside the allowed URL grammar.", "interaction",
          node, "Assign a destination after reviewing the source.");
        continue;
      }
      const style = styles.get(node.id) ?? {};
      if (!style["background-color"] && node.attrs.role !== "button") {
        if (!Object.keys(style).length) rules.push({ selectors: [`#${item.attributes.id}`], style });
        style["background-color"] = "transparent";
        style.color ??= "#0000ee";
        style["font-weight"] ??= "400";
        for (const side of ["top", "right", "bottom", "left"]) style[`padding-${side}`] ??= "0";
        issue("LINK_STYLE_APPROXIMATED", "approximate", "plain link", "The unfilled source link remains unfilled. Native links use different text decoration.", "style", node);
      }
    }
    if (doc.direction) issue("DOCUMENT_DIRECTION", "unsupported", "document direction", "Native v1 cannot store text direction.", "content");
    if (doc.language) issue("LANGUAGE_EXPORT_ONLY", "approximate", "document language", "Language is retained for static export. The editable v1 backup does not store it.", "none");
    if (!components.length) {
      issue("NO_NATIVE_CONTENT", "rejected", "project", "The source produced no editable components.", "none");
      return { ok: false, diagnostics };
    }
    if (diagnostics.some((item) => item.disposition === "rejected")) return { ok: false, diagnostics };
    editorKeyOrder(components);
    const validation = validateProject({
      assets: [], styles: rules, pages: [{ type: "main", id: "imported", frames: [{ id: "imported-frame",
        component: { type: "wrapper", components, head: { type: "head" }, docEl: { tagName: "html" },
          stylable: ["background", "background-color", "background-image", "background-repeat", "background-attachment", "background-position", "background-size"] } }] }], symbols: [], dataSources: [],
    });
    if (!validation.ok) {
      issue("NATIVE_PROJECT_REJECTED", "rejected", "project", validation.issues.map((item) => item.code).join(", "), "none");
      return { ok: false, diagnostics };
    }
    return { ok: true, project: validation.project, stats: { ...validation.stats,
      bytes: new TextEncoder().encode(serializeProject(validation.project)).length }, sourceDocument: doc.id,
      language: doc.language, assets: inspection.assets.filter((item) => digests.has(item.sha256)), diagnostics, imageEvidence: evidence };
  } catch (error) {
    if (!(error instanceof ImportLimit)) throw error;
    return { ok: false, diagnostics: [{ code: "CONVERSION_LIMIT", disposition: "rejected", severity: "error", document: documentId,
      feature: "native conversion", reason: error.boundary, changes: "none", intervention: true }] };
  }
}
