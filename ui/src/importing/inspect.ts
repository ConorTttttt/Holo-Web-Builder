import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { sha256Hex } from "../portable/backup.ts";
import { acquire, discover, localPath, utf8 } from "./acquire.ts";
import { parseCss } from "./css.ts";
import { IMPORT_LIMITS as limits, ImportLimit, report } from "./model.ts";
import type { Data, ImportFile, Inspection, Resource, SourceDocument, SourceElement, SourceNode, SourceRule } from "./model.ts";
import { compileUtilities, extractTailwind } from "./tailwind.ts";
import { authoredAspectRatio, classifyRaster } from "./image-diagnostics.ts";
import { inspectTokens } from "./tokens.ts";

const htmlNamespace = "http://www.w3.org/1999/xhtml";
const forbiddenElements = new Set(["script", "iframe", "object", "embed", "base", "template", "svg", "math", "canvas"]);
const hints = new Set(["data-component-id", "data-component-type", "data-component-variant", "data-design-text-token", "data-stitch-vh"]);
const allowedAttrs = new Set(["id", "style", "href", "alt", "title", "dir", "lang", "role", "type", "open", "hidden", "aria-label",
  "aria-hidden", "aria-expanded", "aria-labelledby", "aria-controls", "aria-current", "aria-describedby", "aria-selected"]);
const interactive: Record<string, NonNullable<SourceElement["interaction"]>> = {
  a: "link", details: "disclosure", dialog: "dialog", form: "form", button: "control", input: "control", select: "control", textarea: "control",
};
const dict = (): Record<string, number> => Object.create(null) as Record<string, number>;
const add = (map: Record<string, number>, key: string) => { map[key] = (map[key] ?? 0) + 1; };
const encoder = new TextEncoder();
const digest = (value: unknown) => sha256Hex(encoder.encode(JSON.stringify(value)));
const isElement = (node: Html.Node): node is Html.Element => "tagName" in node;
/** IMP-1B: landmark elements that name a section in image diagnostics (generated, never copied). */
const LANDMARKS: Record<string, string> = { header: "Header", nav: "Nav", main: "Main", section: "Section", article: "Article", aside: "Aside", footer: "Footer", dialog: "Dialog", form: "Form", figure: "Figure" };

function signatures(node: SourceNode): [unknown, unknown, unknown] {
  if (node.kind === "text") return ["text", node.text.replace(/\s+/g, " ").trim(), ""];
  const children = node.children.filter((child) => child.kind !== "text" || child.text.trim()).map(signatures);
  return [
    [node.tag, children.map((child) => child[0])],
    [node.attrs.alt, node.attrs.href, node.attrs.src, node.imageSourceDigest, children.map((child) => child[1])],
    [node.classes, node.attrs.style, node.attrs.hidden, children.map((child) => child[2])],
  ];
}

function cdnPlugins(src: string): string[] | undefined {
  if (src.length > 300) return undefined;
  try {
    const url = new URL(src);
    if (url.origin !== "https://cdn.tailwindcss.com" || url.username || url.password || url.pathname !== "/") return undefined;
    return (url.searchParams.get("plugins") ?? "").split(",").filter((item) => /^[a-z-]{1,40}$/.test(item));
  } catch { return undefined; }
}

function imageSet(value: string): string[] {
  // Local paths and a single embedded data URL cover the first feasibility subset.
  if (/^data:/i.test(value.trimStart())) return [value.trim().split(/\s+/, 1)[0]!];
  return value.split(",").slice(0, 32).map((part) => part.trim().split(/\s+/, 1)[0]!).filter(Boolean);
}

async function parseDocument(
  file: ImportFile, files: ReadonlyMap<string, Uint8Array>, inspection: Inspection,
  cache: Map<string, Partial<Resource>>, signal?: AbortSignal,
): Promise<SourceDocument | undefined> {
  const id = file.path;
  const diagnostics = inspection.diagnostics;
  const source = utf8.decode(file.bytes);
  if (!/^\s*(?:<!--[\s\S]*?-->\s*)*<(?:!doctype\s+html\b|[a-z][\w-]*(?:\s|\/?>))/i.test(source)) {
    report(diagnostics, id, "HTML_FORMAT", "rejected", "HTML", "The source lacks a recognisable HTML opening.", "none");
    return undefined;
  }
  let malformed = 0;
  const html = parse(source, { scriptingEnabled: false, sourceCodeLocationInfo: true, onParseError: (error) => {
    if (error.code !== "missing-doctype") malformed++;
  } });
  const root = html.childNodes.find(isElement);
  if (!root) return undefined;
  const inventory = {
    tags: dict(), metadata: dict(), classes: [] as string[], accessibility: dict(), handlers: 0, inlineStyles: 0,
    styleBlocks: 0, scripts: 0, links: 0, anchors: 0, depth: 0, malformed, stylesheetDependencies: 0,
    cssAtRules: dict(), cssProperties: dict(), cssSelectors: [] as string[], fonts: [] as string[], icons: [] as string[], linkKinds: dict(),
  };
  const allClasses = new Set<string>();
  const rawRules: { source: string; path: string; offset: number }[] = [];
  const plugins = new Set<string>();
  const fonts = new Set<string>();
  const icons = new Set<string>();
  const pending: { node: SourceElement; kind: Resource["kind"]; ref: string }[] = [];
  // IMP-1B evidence: generated section labels, every <img>, outermost blocked inline SVGs.
  const sectionCounts: Record<string, number> = Object.create(null) as Record<string, number>;
  const images: SourceElement[] = [];
  const vectors: { section: string; digest: string }[] = [];
  const vectorSources: { section: string; text: string }[] = [];
  let occurrences = 0;
  let requested = false;
  let config: Data | undefined;
  let configSeen = false;
  let configConflict = false;
  let count = 0;
  let stylesheetBytes = 0;
  if (malformed) report(diagnostics, id, "HTML_RECOVERED", "approximate", "HTML", `${malformed} parse errors were handled by the HTML parser.`, "content");

  function addStylesheet(css: string, path: string, offset: number) {
    stylesheetBytes += encoder.encode(css).length;
    if (rawRules.length >= 24 || stylesheetBytes > limits.cssBytes) throw new ImportLimit("combined source stylesheets");
    rawRules.push({ source: css, path, offset });
  }

  function visit(node: Html.Element, depth: number, blocked: boolean, parentSection: string): SourceElement | undefined {
    if (++count > limits.nodes || depth > limits.depth) throw new ImportLimit("HTML tree");
    const offset = node.sourceCodeLocation?.startOffset ?? 0;
    const tag = node.tagName.toLowerCase();
    inventory.depth = Math.max(depth, inventory.depth);
    add(inventory.tags, tag);
    const attrs: Record<string, string> = Object.create(null);
    const get = (name: string) => node.attrs.find((attr) => attr.name === name)?.value;
    const here = blocked || forbiddenElements.has(tag) || node.namespaceURI !== htmlNamespace;
    if (tag === "script") {
      inventory.scripts++;
      const src = get("src");
      const fromCdn = src ? cdnPlugins(src) : undefined;
      if (fromCdn) {
        requested = true;
        for (const plugin of fromCdn) plugins.add(plugin);
      }
      const body = node.childNodes.filter((n): n is Html.TextNode => "value" in n).map((n) => n.value).join("");
      if (!blocked && !src && /tailwind\s*\.\s*config\b/.test(body)) {
        requested = true;
        const next = extractTailwind(body);
        if (configSeen && JSON.stringify(next) !== JSON.stringify(config)) configConflict = true;
        configSeen = true;
        config = next;
        if (!next) configConflict = true;
      }
      report(diagnostics, id, "SCRIPT_BLOCKED", "unsafe", "script", "Scripts and executable configuration are excluded from conversion.", "interaction", offset);
    } else if (here && !blocked) {
      report(diagnostics, id, "HTML_SUBTREE_BLOCKED", "unsupported", tag === "svg" ? "inline SVG" : "embedded content",
        "This subtree has no approved native representation.", "content", offset);
      if (tag === "svg") {
        const loc = node.sourceCodeLocation;
        vectorSources.push({ section: parentSection, text: loc ? source.slice(loc.startOffset, loc.endOffset) : `svg@${offset}` });
      }
    }
    const landmark = !here && Object.hasOwn(LANDMARKS, tag) ? LANDMARKS[tag]! : undefined;
    if (landmark !== undefined) sectionCounts[landmark] = (sectionCounts[landmark] ?? 0) + 1;
    const section = tag === "body" ? "Body" : landmark !== undefined ? `${landmark} ${sectionCounts[landmark]}` : parentSection;
    const element: SourceElement = { kind: "element", id: `source-${count}`, tag, offset, attrs, classes: [], children: [], section };
    if (Object.hasOwn(interactive, tag)) element.interaction = interactive[tag]!;
    if (get("role") === "tab" || get("role") === "tabpanel") element.interaction = "tabs";
    for (const attr of node.attrs) {
      const { name, value } = attr;
      if (name.startsWith("aria-") || name === "role" || name === "alt" || name === "tabindex") add(inventory.accessibility, name);
      if (name.startsWith("on")) {
        inventory.handlers++;
        report(diagnostics, id, "HANDLER_BLOCKED", "unsafe", "event handler", "Imported event handlers are discarded.", "interaction", offset);
      }
      if (name === "style") inventory.inlineStyles++;
      if (name === "id") inventory.anchors++;
      if (hints.has(name)) add(inventory.metadata, name);
      if (!here && (allowedAttrs.has(name) || hints.has(name)) && value.length <= (name === "style" ? 4_096 : 2_048)) attrs[name] = value;
      else if (!here && allowedAttrs.has(name)) {
        report(diagnostics, id, "ATTRIBUTE_LIMIT", "unsupported", "attribute", "The attribute value exceeds the source field budget.", "content", offset);
      }
    }
    const classes = (get("class") ?? "").split(/\s+/).filter(Boolean);
    if (classes.length > 128) throw new ImportLimit("element classes");
    for (const item of classes) {
      if (item.length > 160) continue;
      allClasses.add(item);
      if (allClasses.size > limits.classes) throw new ImportLimit("unique classes");
    }
    element.classes = classes.filter((item) => item.length <= 160);
    if (tag === "a") {
      inventory.links++;
      const url = get("href") ?? "";
      add(inventory.linkKinds, url.startsWith("#") ? "fragment" : /^(?:https?:)?\/\//i.test(url) ? "web" :
        /^(?:mailto|tel):/i.test(url) ? "contact" : /^[a-z][a-z0-9+.-]*:/i.test(url) ? "scheme" : url ? "relative" : "empty");
    }
    if (!here) {
      if (tag === "style") {
        inventory.styleBlocks++;
        const css = node.childNodes.filter((n): n is Html.TextNode => "value" in n).map((n) => n.value).join("");
        addStylesheet(css, id, offset);
      }
      if (tag === "link") {
        const ref = get("href");
        const rel = get("rel")?.toLowerCase().split(/\s+/) ?? [];
        if (ref && rel.includes("stylesheet")) {
          inventory.stylesheetDependencies++;
          const kind = /fonts?\.|material\+|material%20/i.test(ref) ? (/symbols|icons/i.test(ref) ? "icon" : "font") : "stylesheet";
          pending.push({ node: element, kind, ref });
          try {
            const url = new URL(ref);
            if (url.origin === "https://fonts.googleapis.com") {
              for (const value of url.searchParams.getAll("family")) {
                for (const spec of value.split("|").slice(0, 20)) {
                  const family = spec.split(":")[0]!;
                  if (/^[A-Za-z0-9 -]{1,55}$/.test(family)) (/Material (?:Symbols|Icons)/i.test(family) ? icons : fonts).add(family);
                }
              }
            }
          } catch { /* Relative file paths are resolved within the in-memory input. */ }
          const path = localPath(id, ref);
          const local = path ? files.get(path) : undefined;
          if (path && local && /\.css$/i.test(path)) addStylesheet(utf8.decode(local), path, offset);
        } else if (ref) {
          pending.push({ node: element, kind: rel.some((item) => item.includes("icon")) ? "other" :
            /font/i.test(ref) ? "font" : "other", ref });
        }
      }
      if (tag === "meta" && get("http-equiv")) report(diagnostics, id, "META_DIRECTIVE_BLOCKED", "unsafe", "metadata", "Browser directives are discarded.", "interaction", offset);
      const src = get("src");
      if (src) pending.push({ node: element, kind: tag === "img" ? "image" : tag === "source" ? "responsive" : "other", ref: src });
      if (tag === "img") {
        images.push(element);
        const aspect = /(?:^|;)\s*aspect-ratio\s*:\s*([^;!]{1,64})/i.exec(get("style") ?? "")?.[1]?.trim();
        element.authoredRatio = authoredAspectRatio(aspect, get("width"), get("height"));
      }
      const srcset = get("srcset");
      if (srcset && tag === "img") element.responsive = true;
      if (srcset) {
        for (const ref of imageSet(srcset)) pending.push({ node: element, kind: "responsive", ref });
        report(diagnostics, id, "RESPONSIVE_IMAGE_UNSUPPORTED", "unsupported", "srcset", "Responsive image candidates are inventoried. Only the img source can reach native v1.", "style", offset);
      }
    }
    const children = tag === "template" && "content" in node ? (node as Html.Template).content.childNodes : node.childNodes;
    for (const child of children) {
      if (isElement(child)) {
        const converted = visit(child, depth + 1, here, section);
        if (converted) element.children.push(converted);
      } else {
        if (++count > limits.nodes) throw new ImportLimit("HTML nodes");
        if (!here && "value" in child && tag !== "style") element.children.push({ kind: "text", text: child.value });
      }
    }
    // <picture> with <source> candidates: its <img> is a responsive image (only its src reaches v1).
    if (tag === "picture" && element.children.some((c) => c.kind === "element" && c.tag === "source")) {
      for (const c of element.children) if (c.kind === "element" && c.tag === "img") c.responsive = true;
    }
    return here || ["style", "link", "meta"].includes(tag) ? undefined : element;
  }

  const tree = visit(root, 1, false, "Document");
  if (!tree) return undefined;
  if (requested) report(diagnostics, id, "TAILWIND_PROFILE", "approximate", "Tailwind reset",
    "Uses pinned v3 core utilities. Tailwind preflight and browser CDN defaults are excluded.", "style");
  if (configConflict) {
    config = undefined;
    report(diagnostics, id, "TAILWIND_CONFIG_REJECTED", "rejected", "Tailwind configuration", "A configuration is unsupported or conflicts with another assignment.", "style");
  }
  inventory.classes = [...allClasses].sort();
  inventory.fonts = [...fonts].sort();
  inventory.icons = [...icons].sort();
  const stylesheet: SourceRule[] = [];
  let rejectedClasses = 0;
  if (requested) {
    const generated = await compileUtilities(inventory.classes, config);
    rejectedClasses = generated.rejected;
    if (rejectedClasses) report(diagnostics, id, "UTILITY_SYNTAX_UNSUPPORTED", "unsupported", "Tailwind utilities",
      `${rejectedClasses} class candidates used unsupported syntax or arbitrary values.`, "style");
    if (plugins.size) report(diagnostics, id, "TAILWIND_PLUGINS_UNSUPPORTED", "unsupported", "Tailwind plugins",
      "Plugin requests are inventoried. The feasibility compiler uses pinned core utilities.", "style");
    if (generated.groups.length) report(diagnostics, id, "TAILWIND_GROUPS_UNSUPPORTED", "unsupported", "Tailwind theme",
      `${generated.groups.length} theme groups were excluded by the compiler profile.`, "style");
    stylesheet.push(...parseCss(generated.css, id, diagnostics, "utilities"));
  }
  async function discoverCss(css: string, path: string, offset: number, kind: Resource["kind"]) {
    // Discovery only. CSS escapes, nested functions, unquoted spaces and imports are never resolved.
    for (const match of css.matchAll(/\burl\(\s*(?:"([^"\\]*)"|'([^'\\]*)'|([^\s)'"\\]+))\s*\)/gi)) {
      const ref = match[1] ?? match[2] ?? match[3] ?? "";
      await discover(inspection, files, path, offset, /\.(?:woff2?|ttf|otf)(?:$|[?#])/i.test(ref) ? "font" : kind, ref, cache);
    }
  }
  for (const rule of rawRules) {
    signal?.throwIfAborted();
    const parsed = parseCss(rule.source, id, diagnostics, "source");
    stylesheet.push(...parsed);
    if (stylesheet.length > limits.rules) throw new ImportLimit("document stylesheet rules");
    await discoverCss(rule.source, rule.path, rule.offset, "background");
  }
  for (const item of pending) {
    signal?.throwIfAborted();
    if (item.kind === "stylesheet" && localPath(id, item.ref) && !/\.css$/i.test(item.ref)) {
      report(diagnostics, id, "STYLESHEET_FORMAT", "unsupported", "stylesheet", "Local stylesheet needs a CSS source file.", "style", item.node.offset);
    }
    const result = await discover(inspection, files, id, item.node.offset, item.kind, item.ref, cache);
    if (item.kind === "image" && item.node.tag === "img" && item.node.imageCheck === undefined) {
      const path = result.origin === "local" ? localPath(id, item.ref) : undefined;
      item.node.imageCheck = classifyRaster(result, item.ref, path, path === undefined ? undefined : files.get(path), { document: id, occurrence: `finding-${++occurrences}` });
    }
    if (item.kind === "image") {
      item.node.imageSourceDigest = result.sha256 ?? await sha256Hex(encoder.encode(item.ref));
      if (result.asset) item.node.attrs.src = result.asset;
      if (result.asset) report(diagnostics, id, "RASTER_EXTRACTED", "faithful", "image", "Validated local raster bytes are addressed by digest.", "none", item.node.offset);
    }
  }
  // An <img> without a usable src: responsive candidates only, or nothing at all.
  for (const img of images) {
    if (img.imageCheck !== undefined) continue;
    img.imageCheck = { reason: img.responsive ? "unsupported_responsive_image" : "invalid_image", identity: { kind: "occurrence", document: id, occurrence: `finding-${++occurrences}` }, dimensions: null };
  }
  for (const v of vectorSources) vectors.push({ section: v.section, digest: await sha256Hex(encoder.encode(v.text)) });
  const stack = [tree];
  while (stack.length) {
    const element = stack.pop()!;
    if (element.attrs.style) await discoverCss(element.attrs.style, id, element.offset, "background");
    for (const child of element.children) if (child.kind === "element") stack.push(child);
  }
  if (stylesheet.reduce((count, rule) => count + rule.declarations.length, 0) > limits.declarations) throw new ImportLimit("document declarations");
  inventory.cssSelectors = [...new Set(stylesheet.map((rule) => rule.selector).filter(Boolean))].sort();
  for (const rule of stylesheet) {
    for (const condition of rule.conditions) add(inventory.cssAtRules, condition.match(/^@[\w-]+/)?.[0] ?? "@unknown");
    for (const declaration of rule.declarations) add(inventory.cssProperties, declaration.property);
  }
  const language = /^[A-Za-z0-9-]{1,35}$/.test(tree.attrs.lang ?? "") ? tree.attrs.lang! : "";
  const direction = ["ltr", "rtl", "auto"].includes(tree.attrs.dir ?? "") ? tree.attrs.dir! : "";
  const width = id.match(/(?:^|[_-])(\d{3,4})px(?=[_./-]|$)/i)?.[1];
  const [structure, content, style] = signatures(tree);
  return {
    id, bytes: file.bytes.length, sha256: await sha256Hex(file.bytes), root: tree, stylesheet, inventory, language, direction, vectors,
    ...(width ? { widthHint: Number(width) } : {}),
    tailwind: { requested, plugins: [...plugins].sort(), rejectedClasses, ...(config === undefined ? {} : { config }) },
    structureDigest: await digest(structure),
    contentDigest: await digest([language, direction, content]),
    styleDigest: await digest([stylesheet, style]),
  };
}

export async function inspectFiles(input: readonly ImportFile[], signal?: AbortSignal): Promise<Inspection> {
  const result: Inspection = { documents: [], tokenFiles: [], stylesheets: [], resources: [], assets: [], comparisons: [], diagnostics: [] };
  try {
    const files = await acquire(input, result, signal);
    const byPath = new Map(files.map((file) => [file.path, file.bytes]));
    const cache = new Map<string, Partial<Resource>>();
    for (const file of files) {
      signal?.throwIfAborted();
      try {
        if (/\.html?$/i.test(file.path)) {
          if (result.documents.length >= limits.documents) throw new ImportLimit("documents");
          const document = await parseDocument(file, byPath, result, cache, signal);
          if (document) result.documents.push(document);
        } else if (/\.(?:md|json|ya?ml)$/i.test(file.path)) {
          const tokens = await inspectTokens(file, result.diagnostics);
          if (tokens) result.tokenFiles.push(tokens);
        } else if (/\.css$/i.test(file.path)) {
          result.stylesheets.push({ id: file.path, rules: parseCss(utf8.decode(file.bytes), file.path, result.diagnostics, "source") });
        }
      } catch (error) {
        if (signal?.aborted || error instanceof ImportLimit) throw error;
        if (!(error instanceof TypeError && /encoded data/.test(error.message))) throw error;
        report(result.diagnostics, file.path, "SOURCE_ENCODING", "rejected", "file", "Only valid UTF-8 source is supported.", "none");
      }
    }
    for (const [i, left] of result.documents.entries()) {
      for (const right of result.documents.slice(i + 1)) {
        const structureMatches = left.structureDigest === right.structureDigest;
        const contentMatches = left.contentDigest === right.contentDigest;
        const styleMatches = left.styleDigest === right.styleDigest;
        result.comparisons.push({ left: left.id, right: right.id, structureMatches, contentMatches, styleMatches,
          relation: left.sha256 === right.sha256 ? "identical" :
            structureMatches && contentMatches && styleMatches ? "equivalent-structure-content-style" : "different" });
      }
    }
  } catch (error) {
    if (!(error instanceof ImportLimit)) throw error;
    // Refuse conversion of a batch that exceeded a hard budget.
    result.documents.length = 0;
    result.assets.length = 0;
    result.resources.length = 0;
    result.stylesheets.length = 0;
    result.tokenFiles.length = 0;
    result.comparisons.length = 0;
    result.diagnostics = result.diagnostics.slice(0, limits.diagnostics - 1);
    report(result.diagnostics, "batch", "IMPORT_LIMIT", "rejected", "inspection budget", error.boundary, "none");
  }
  return result;
}
