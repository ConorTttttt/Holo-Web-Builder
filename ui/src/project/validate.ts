/**
 * Project validation boundary. ALL project data is untrusted; nothing reaches
 * GrapesJS `loadProjectData` unless it passes here.
 *
 * Strategy: strict allowlist and reject-on-any-issue. On success, the result
 * is a freshly built object containing only allowlisted fields. The input
 * object itself is never passed on, so prototype tricks, getters and
 * unexpected keys cannot survive. GrapesJS parser options are a second layer,
 * never the boundary (docs/security/project-validation.md).
 */
import { appError, type AppError } from "../../../shared/app-errors.ts";
import { DIGEST_HEX } from "../../../shared/image-sniff.ts";
import {
  ALLOWED_ATTRS,
  ALLOWED_CHILDREN,
  BLOCK_TYPES,
  ID_PATTERN,
  INLINE_TAGS,
  LIMITS,
  STYLE_PROPS,
  TAGS,
  TEXT_TYPES,
  isContainerType,
  type OwType,
} from "./schema.ts";
import { checkLinkUrl, checkPlainText, checkStyleProperty } from "./values.ts";

export type IssueCode =
  | "TOO_LARGE"
  | "NOT_JSON"
  | "WRONG_SHAPE"
  | "UNKNOWN_FIELD"
  | "FORBIDDEN_KEY"
  | "TYPE_NOT_ALLOWED"
  | "CHILD_NOT_ALLOWED"
  | "TAG_NOT_ALLOWED"
  | "ATTRIBUTE_NOT_ALLOWED"
  | "UNSAFE_URL"
  | "BAD_ATTRIBUTE_VALUE"
  | "STYLE_NOT_ALLOWED"
  | "UNSAFE_STYLE_VALUE"
  | "SELECTOR_NOT_ALLOWED"
  | "TOO_DEEP"
  | "TOO_MANY_COMPONENTS"
  | "TOO_MANY_STYLES"
  | "TEXT_TOO_LONG"
  | "DUPLICATE_ID"
  | "COLUMN_COUNT";

/** Plain-language explanation for each issue (the only text shown to people). */
export const ISSUE_TEXT: Readonly<Record<IssueCode, string>> = {
  TOO_LARGE: "The project is larger than the 256 KiB limit.",
  NOT_JSON: "This is not valid project JSON.",
  WRONG_SHAPE: "Part of the project is not in the expected format.",
  UNKNOWN_FIELD: "The project contains a setting that OpenWeb Studio does not support.",
  FORBIDDEN_KEY: "The project contains a reserved name that is not allowed.",
  TYPE_NOT_ALLOWED: "The project contains a kind of element that is not allowed (for example scripts, embeds or custom HTML).",
  CHILD_NOT_ALLOWED: "An element is placed somewhere it is not allowed.",
  TAG_NOT_ALLOWED: "An element uses an HTML tag that is not allowed.",
  ATTRIBUTE_NOT_ALLOWED: "An element has an attribute that is not allowed (for example an event handler).",
  UNSAFE_URL: "A link uses an address that is not allowed. Use https://, http://, mailto:, tel: or #section.",
  BAD_ATTRIBUTE_VALUE: "An element has an attribute value that is not allowed.",
  STYLE_NOT_ALLOWED: "A style uses a property that is not allowed.",
  UNSAFE_STYLE_VALUE: "A style value is not allowed (for example external images, imports or scripts).",
  SELECTOR_NOT_ALLOWED: "A style targets something other than an element in this page.",
  TOO_DEEP: `Elements are nested more than ${LIMITS.maxDepth} levels deep.`,
  TOO_MANY_COMPONENTS: `The project has more than ${LIMITS.maxComponents} elements.`,
  TOO_MANY_STYLES: `The project has more than ${LIMITS.maxStyleRules} style rules.`,
  TEXT_TOO_LONG: "Some text is longer than allowed.",
  DUPLICATE_ID: "Two elements share the same identifier.",
  COLUMN_COUNT: `Columns must contain between ${LIMITS.minColumns} and ${LIMITS.maxColumns} columns.`,
};

export interface ValidationIssue {
  path: string;
  code: IssueCode;
}

declare const validatedBrand: unique symbol;
/** Project data that has passed validation. Only validate() can create one. */
export type ValidatedProject = { readonly [validatedBrand]: true; readonly data: Readonly<Record<string, unknown>> };

export type ValidationResult =
  | { ok: true; project: ValidatedProject; stats: { components: number; styleRules: number; bytes: number }; assetRefs: readonly string[] }
  | { ok: false; error: AppError; issues: ValidationIssue[] };

const MAX_ISSUES = 25;
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const WRAPPER_STYLABLE = new Set(["background", "background-color", "background-image", "background-repeat", "background-attachment", "background-position", "background-size"]);
const GJS_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Keys from untrusted input appear in paths only if they look like identifiers. */
const safeKey = (k: string): string => (/^[A-Za-z0-9_-]{1,40}$/.test(k) ? k : "‹invalid name›");

type Obj = Record<string, unknown>;

class Walker {
  issues: ValidationIssue[] = [];
  components = 0;
  ids = new Set<string>();
  assetRefs = new Set<string>();
  stopped = false;

  issue(path: string, code: IssueCode): void {
    if (this.issues.length < MAX_ISSUES) this.issues.push({ path, code });
    if (code === "TOO_MANY_COMPONENTS" || code === "TOO_DEEP") this.stopped = true;
  }

  /** A plain data object (JSON.parse output or GrapesJS JSON), with only allowed keys. */
  obj(v: unknown, path: string, allowed: readonly string[]): Obj | null {
    if (typeof v !== "object" || v === null || Array.isArray(v)) {
      this.issue(path, "WRONG_SHAPE");
      return null;
    }
    const proto = Object.getPrototypeOf(v) as unknown;
    if (proto !== Object.prototype && proto !== null) {
      this.issue(path, "WRONG_SHAPE");
      return null;
    }
    let ok = true;
    for (const k of Object.keys(v)) {
      if (FORBIDDEN_KEYS.has(k)) {
        this.issue(`${path}.${safeKey(k)}`, "FORBIDDEN_KEY");
        ok = false;
      } else if (!allowed.includes(k)) {
        this.issue(`${path}.${safeKey(k)}`, "UNKNOWN_FIELD");
        ok = false;
      }
    }
    // Accessor properties are never data; refuse rather than invoke them.
    for (const k of Object.keys(v)) {
      const d = Object.getOwnPropertyDescriptor(v, k);
      if (d !== undefined && !("value" in d)) {
        this.issue(`${path}.${safeKey(k)}`, "WRONG_SHAPE");
        ok = false;
      }
    }
    return ok ? (v as Obj) : null;
  }

  arr(v: unknown, path: string): unknown[] | null {
    if (!Array.isArray(v)) {
      this.issue(path, "WRONG_SHAPE");
      return null;
    }
    return v;
  }

  emptyArray(v: unknown, path: string): void {
    if (v === undefined) return;
    const a = this.arr(v, path);
    if (a !== null && a.length > 0) this.issue(path, "UNKNOWN_FIELD");
  }

  // ---- components ---------------------------------------------------------

  textChildren(list: unknown, path: string, depth: number, parentIsInline: boolean): Obj[] {
    const a = this.arr(list, path);
    if (a === null) return [];
    const out: Obj[] = [];
    a.forEach((c, i) => {
      const r = this.textChild(c, `${path}[${i}]`, depth + 1, parentIsInline);
      if (r !== null) out.push(r);
    });
    return out;
  }

  textChild(v: unknown, path: string, depth: number, _parentIsInline: boolean): Obj | null {
    if (this.stopped) return null;
    if (++this.components > LIMITS.maxComponents) {
      this.issue(path, "TOO_MANY_COMPONENTS");
      return null;
    }
    if (depth > LIMITS.maxDepth) {
      this.issue(path, "TOO_DEEP");
      return null;
    }
    if (typeof v !== "object" || v === null) return (this.issue(path, "WRONG_SHAPE"), null);
    const type = (v as Obj)["type"];
    if (type === "textnode") {
      const o = this.obj(v, path, ["type", "content"]);
      if (o === null) return null;
      const content = o["content"];
      if (typeof content !== "string") return (this.issue(`${path}.content`, "WRONG_SHAPE"), null);
      if (!checkPlainText(content, LIMITS.maxTextLength)) return (this.issue(`${path}.content`, "TEXT_TOO_LONG"), null);
      return { type: "textnode", content };
    }
    // Inline formatting from the rich-text editor: <b>, <strong>, <i>, <em>, <br>.
    const tag = (v as Obj)["tagName"];
    if ((type === undefined || type === "default" || type === "text") && typeof tag === "string" && INLINE_TAGS.has(tag)) {
      const o = this.obj(v, path, ["type", "tagName", "components", "void"]);
      if (o === null) return null;
      if (o["void"] !== undefined && !(o["void"] === true && tag === "br")) return (this.issue(`${path}.void`, "WRONG_SHAPE"), null);
      const out: Obj = { tagName: tag };
      if (type !== undefined) out["type"] = type;
      if (tag === "br") {
        if (o["components"] !== undefined) this.issue(`${path}.components`, "CHILD_NOT_ALLOWED");
        if (o["void"] === true) out["void"] = true;
        return out;
      }
      if (o["components"] !== undefined) out["components"] = this.textChildren(o["components"], `${path}.components`, depth, true);
      return out;
    }
    this.issue(path, typeof type === "string" && TAGS[type as OwType] !== undefined ? "CHILD_NOT_ALLOWED" : "TYPE_NOT_ALLOWED");
    return null;
  }

  attributes(v: unknown, path: string, type: OwType): Obj | null {
    if (v === undefined) return {};
    const allowed = ALLOWED_ATTRS[type];
    const o = this.obj(v, path, ["id", "data-ow", ...Object.keys(allowed)]);
    if (o === null) return null;
    const out: Obj = {};
    for (const [k, val] of Object.entries(o)) {
      const p = `${path}.${safeKey(k)}`;
      if (typeof val !== "string") {
        this.issue(p, "BAD_ATTRIBUTE_VALUE");
        continue;
      }
      if (k === "data-ow") {
        if (val !== type.slice(3)) this.issue(p, "BAD_ATTRIBUTE_VALUE");
        else out[k] = val;
        continue;
      }
      if (k === "id") {
        if (!ID_PATTERN.test(val)) this.issue(p, "BAD_ATTRIBUTE_VALUE");
        else if (this.ids.has(val)) this.issue(p, "DUPLICATE_ID");
        else {
          this.ids.add(val);
          out[k] = val;
        }
        continue;
      }
      const kind = allowed[k];
      if (kind === "url") {
        if (checkLinkUrl(val).ok) out[k] = val;
        else this.issue(p, "UNSAFE_URL");
      } else if (kind === "text") {
        if (checkPlainText(val, 300)) out[k] = val;
        else this.issue(p, "BAD_ATTRIBUTE_VALUE");
      } else if (kind === "role-img") {
        if (val === "img") out[k] = val;
        else this.issue(p, "BAD_ATTRIBUTE_VALUE");
      } else if (kind === "asset-ref") {
        // A reference to a stored image by SHA-256 digest; never a URL or bytes.
        if (DIGEST_HEX.test(val)) {
          out[k] = val;
          this.assetRefs.add(val);
        } else this.issue(p, "BAD_ATTRIBUTE_VALUE");
      }
    }
    return out;
  }

  component(v: unknown, path: string, parentType: string, depth: number): Obj | null {
    if (this.stopped) return null;
    if (++this.components > LIMITS.maxComponents) return (this.issue(path, "TOO_MANY_COMPONENTS"), null);
    if (depth > LIMITS.maxDepth) return (this.issue(path, "TOO_DEEP"), null);
    if (typeof v !== "object" || v === null || Array.isArray(v)) return (this.issue(path, "WRONG_SHAPE"), null);
    const rawType = (v as Obj)["type"];
    if (typeof rawType !== "string" || !Object.prototype.hasOwnProperty.call(TAGS, rawType)) {
      this.issue(`${path}.type`, "TYPE_NOT_ALLOWED");
      return null;
    }
    const type = rawType as OwType;
    const allowedParent = isContainerType(parentType) && ALLOWED_CHILDREN[parentType].has(type);
    if (!allowedParent) this.issue(path, "CHILD_NOT_ALLOWED");
    const o = this.obj(v, path, ["type", "tagName", "attributes", "components"]);
    if (o === null) return null;

    const out: Obj = { type };
    const tag = o["tagName"];
    if (tag !== undefined) {
      if (typeof tag !== "string" || !TAGS[type].includes(tag)) this.issue(`${path}.tagName`, "TAG_NOT_ALLOWED");
      else out["tagName"] = tag;
    }
    const attrs = this.attributes(o["attributes"], `${path}.attributes`, type);
    if (attrs !== null && Object.keys(attrs).length > 0) out["attributes"] = attrs;

    const kids = o["components"];
    if (kids !== undefined) {
      if (TEXT_TYPES.has(type)) {
        out["components"] = this.textChildren(kids, `${path}.components`, depth, false);
      } else if (isContainerType(type)) {
        const a = this.arr(kids, `${path}.components`);
        if (a !== null) {
          const built: Obj[] = [];
          a.forEach((c, i) => {
            const r = this.component(c, `${path}.components[${i}]`, type, depth + 1);
            if (r !== null) built.push(r);
          });
          out["components"] = built;
        }
      } else {
        const a = this.arr(kids, `${path}.components`);
        if (a !== null && a.length > 0) this.issue(`${path}.components`, "CHILD_NOT_ALLOWED");
      }
    }
    if (type === "ow-columns") {
      const n = Array.isArray(kids) ? kids.length : 0;
      if (n < LIMITS.minColumns || n > LIMITS.maxColumns) this.issue(`${path}.components`, "COLUMN_COUNT");
    }
    return allowedParent ? out : null;
  }

  wrapper(v: unknown, path: string): Obj | null {
    const o = this.obj(v, path, ["type", "stylable", "components", "head", "docEl"]);
    if (o === null) return null;
    if (o["type"] !== "wrapper") this.issue(`${path}.type`, "TYPE_NOT_ALLOWED");
    const out: Obj = { type: "wrapper" };
    if (o["stylable"] !== undefined) {
      const s = this.arr(o["stylable"], `${path}.stylable`);
      if (s !== null && s.every((x) => typeof x === "string" && WRAPPER_STYLABLE.has(x))) out["stylable"] = [...(s as string[])];
      else this.issue(`${path}.stylable`, "UNKNOWN_FIELD");
    }
    // <head> could carry <script>/<meta>/<link>; only the empty default is accepted.
    if (o["head"] !== undefined) {
      const h = this.obj(o["head"], `${path}.head`, ["type"]);
      if (h !== null && h["type"] === "head") out["head"] = { type: "head" };
      else if (h !== null) this.issue(`${path}.head`, "TYPE_NOT_ALLOWED");
    }
    if (o["docEl"] !== undefined) {
      const d = this.obj(o["docEl"], `${path}.docEl`, ["tagName"]);
      if (d !== null && d["tagName"] === "html") out["docEl"] = { tagName: "html" };
      else if (d !== null) this.issue(`${path}.docEl`, "TAG_NOT_ALLOWED");
    }
    if (o["components"] !== undefined) {
      const a = this.arr(o["components"], `${path}.components`);
      if (a !== null) {
        const built: Obj[] = [];
        a.forEach((c, i) => {
          const r = this.component(c, `${path}.components[${i}]`, "wrapper", 1);
          if (r !== null) built.push(r);
        });
        out["components"] = built;
      }
    }
    return out;
  }

  // ---- styles ---------------------------------------------------------------

  styles(v: unknown, path: string): Obj[] {
    if (v === undefined) return [];
    const a = this.arr(v, path);
    if (a === null) return [];
    if (a.length > LIMITS.maxStyleRules) {
      this.issue(path, "TOO_MANY_STYLES");
      return [];
    }
    const out: Obj[] = [];
    a.forEach((rule, i) => {
      const p = `${path}[${i}]`;
      // No media queries, states, at-rules or selector extras in Milestone 2.
      const o = this.obj(rule, p, ["selectors", "style"]);
      if (o === null) return;
      const sels = this.arr(o["selectors"], `${p}.selectors`);
      const sel = sels?.length === 1 ? sels[0] : undefined;
      const id = typeof sel === "string" && sel.startsWith("#") ? sel.slice(1) : "";
      if (!ID_PATTERN.test(id)) {
        this.issue(`${p}.selectors`, "SELECTOR_NOT_ALLOWED");
        return;
      }
      const st = this.obj(o["style"] ?? {}, `${p}.style`, Object.keys(STYLE_PROPS));
      if (st === null) {
        // Re-report the offending property names with a precise code.
        const raw = o["style"];
        if (typeof raw === "object" && raw !== null) {
          for (const k of Object.keys(raw)) if (!Object.prototype.hasOwnProperty.call(STYLE_PROPS, k) && !FORBIDDEN_KEYS.has(k)) this.issue(`${p}.style.${safeKey(k)}`, "STYLE_NOT_ALLOWED");
        }
        return;
      }
      if (Object.keys(st).length > LIMITS.maxStylePropsPerRule) {
        this.issue(`${p}.style`, "TOO_MANY_STYLES");
        return;
      }
      const style: Record<string, string> = {};
      for (const [k, val] of Object.entries(st)) {
        if (checkStyleProperty(k, val)) style[k] = val as string;
        else this.issue(`${p}.style.${safeKey(k)}`, "UNSAFE_STYLE_VALUE");
      }
      out.push({ selectors: [`#${id}`], style, __target: id });
    });
    return out;
  }
}

/** Validate an already-parsed value (e.g. GrapesJS getProjectData()). */
export function validateProject(input: unknown, knownBytes?: number): ValidationResult {
  const w = new Walker();
  let bytes = knownBytes;
  if (bytes === undefined) {
    try {
      bytes = new TextEncoder().encode(JSON.stringify(input) ?? "").length;
    } catch {
      return fail([{ path: "project", code: "WRONG_SHAPE" }]);
    }
  }
  if (bytes > LIMITS.maxProjectBytes) return fail([{ path: "project", code: "TOO_LARGE" }]);

  const root = w.obj(input, "project", ["assets", "styles", "pages", "symbols", "dataSources"]);
  if (root === null) return fail(w.issues);
  // Assets (uploads) arrive in a later milestone; symbols and data sources are not supported.
  w.emptyArray(root["assets"], "project.assets");
  w.emptyArray(root["symbols"], "project.symbols");
  w.emptyArray(root["dataSources"], "project.dataSources");

  const pages = w.arr(root["pages"], "project.pages");
  let wrapper: Obj | null = null;
  let pageOut: Obj | null = null;
  if (pages !== null) {
    if (pages.length !== 1) w.issue("project.pages", "WRONG_SHAPE");
    const page = w.obj(pages[0], "project.pages[0]", ["frames", "type", "id"]);
    if (page !== null) {
      if (page["type"] !== undefined && page["type"] !== "main") w.issue("project.pages[0].type", "WRONG_SHAPE");
      if (page["id"] !== undefined && !(typeof page["id"] === "string" && GJS_ID.test(page["id"]))) w.issue("project.pages[0].id", "BAD_ATTRIBUTE_VALUE");
      const frames = w.arr(page["frames"], "project.pages[0].frames");
      if (frames !== null) {
        if (frames.length !== 1) w.issue("project.pages[0].frames", "WRONG_SHAPE");
        const frame = w.obj(frames[0], "project.pages[0].frames[0]", ["component", "id"]);
        if (frame !== null) {
          if (frame["id"] !== undefined && !(typeof frame["id"] === "string" && GJS_ID.test(frame["id"]))) w.issue("project.pages[0].frames[0].id", "BAD_ATTRIBUTE_VALUE");
          wrapper = w.wrapper(frame["component"], "project.pages[0].frames[0].component");
          const fOut: Obj = { component: wrapper };
          if (typeof frame["id"] === "string") fOut["id"] = frame["id"];
          pageOut = { frames: [fOut] };
          if (typeof page["id"] === "string") pageOut["id"] = page["id"];
          if (page["type"] === "main") pageOut["type"] = "main";
        }
      }
    }
  }

  const rules = w.styles(root["styles"], "project.styles");
  const styles = rules.map(({ __target, ...rule }) => {
    if (!w.ids.has(__target as string)) w.issue("project.styles", "SELECTOR_NOT_ALLOWED");
    return rule;
  });

  if (w.issues.length > 0 || wrapper === null || pageOut === null) return fail(w.issues.length > 0 ? w.issues : [{ path: "project", code: "WRONG_SHAPE" }]);
  const data = { assets: [], styles, pages: [pageOut], symbols: [], dataSources: [] };
  return { ok: true, project: { data } as unknown as ValidatedProject, stats: { components: w.components, styleRules: styles.length, bytes }, assetRefs: [...w.assetRefs].sort() };
}

/** Parse and validate project JSON text from an untrusted source. */
export function parseProjectJson(text: string): ValidationResult {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes > LIMITS.maxProjectBytes) return fail([{ path: "project", code: "TOO_LARGE" }]);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch {
    return fail([{ path: "project", code: "NOT_JSON" }]);
  }
  return validateProject(parsed, bytes);
}

function fail(issues: ValidationIssue[]): ValidationResult {
  return { ok: false, error: appError("VALIDATION_FAILED", { operation: "project.validate" }), issues };
}

/** Image digests referenced by a validated project (sorted, unique). */
export function assetRefsOf(project: ValidatedProject): string[] {
  const r = validateProject(project.data);
  return r.ok ? [...r.assetRefs] : [];
}

/** Canonical serialisation stored in a DraftRevision (the validator fixes key order). */
export function serializeProject(project: ValidatedProject): string {
  return JSON.stringify(project.data);
}

export { BLOCK_TYPES };
