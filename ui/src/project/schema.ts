/**
 * OpenWeb Studio project schema v1: the single source of truth for what a
 * project may contain. Used by the validation boundary (validate.ts) AND by the
 * GrapesJS component definitions (editor/components.ts), so the editor can only
 * create what the validator accepts.
 *
 * Independent of GrapesJS UI code. See docs/security/project-validation.md.
 */

export const PROJECT_SCHEMA = "openweb-project/1" as const;

/** Size and shape limits (draft-revision limit from the approved plan: 256 KiB). */
export const LIMITS = {
  maxProjectBytes: 256 * 1024,
  maxComponents: 2_000,
  maxDepth: 24,
  maxStyleRules: 2_000,
  maxStylePropsPerRule: 40,
  maxTextLength: 10_000,
  maxAttrValueLength: 2_048,
  maxUrlLength: 2_048,
  maxStyleValueLength: 200,
  maxIdLength: 64,
  maxNameLength: 120,
  maxColumns: 4,
  minColumns: 2,
} as const;

export const BLOCK_TYPES = [
  "ow-section",
  "ow-container",
  "ow-heading",
  "ow-paragraph",
  "ow-image",
  "ow-button",
  "ow-columns",
  "ow-spacer",
  "ow-divider",
] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];
export type ContainerType = "wrapper" | "ow-section" | "ow-container" | "ow-columns" | "ow-column";
export type OwType = BlockType | "ow-column";
export type TextType = "ow-heading" | "ow-paragraph" | "ow-button";

export const TEXT_TYPES: ReadonlySet<string> = new Set<TextType>(["ow-heading", "ow-paragraph", "ow-button"]);
/** Inline formatting allowed inside text components (GrapesJS RTE: bold/italic). */
export const INLINE_TAGS: ReadonlySet<string> = new Set(["b", "strong", "i", "em", "br"]);

const FLOW: readonly OwType[] = ["ow-container", "ow-heading", "ow-paragraph", "ow-image", "ow-button", "ow-columns", "ow-spacer", "ow-divider"];

/** Which component types each container may hold. */
export const ALLOWED_CHILDREN: Readonly<Record<ContainerType, ReadonlySet<string>>> = {
  wrapper: new Set<string>(["ow-section", ...FLOW]),
  "ow-section": new Set<string>(FLOW),
  "ow-container": new Set<string>(FLOW),
  "ow-columns": new Set<string>(["ow-column"]),
  "ow-column": new Set<string>(FLOW.filter((t) => t !== "ow-columns")),
};

export function isContainerType(t: string): t is ContainerType {
  return t in ALLOWED_CHILDREN;
}

/** Fixed HTML tag for each type; headings allow a small set. */
export const TAGS: Readonly<Record<OwType, readonly string[]>> = {
  "ow-section": ["section"],
  "ow-container": ["div"],
  "ow-heading": ["h1", "h2", "h3", "h4"],
  "ow-paragraph": ["p"],
  "ow-image": ["div"],
  "ow-button": ["a"],
  "ow-columns": ["div"],
  "ow-column": ["div"],
  "ow-spacer": ["div"],
  "ow-divider": ["hr"],
};

export const LABELS: Readonly<Record<OwType | "wrapper", string>> = {
  wrapper: "Page",
  "ow-section": "Section",
  "ow-container": "Container",
  "ow-heading": "Heading",
  "ow-paragraph": "Paragraph",
  "ow-image": "Image",
  "ow-button": "Button",
  "ow-columns": "Columns",
  "ow-column": "Column",
  "ow-spacer": "Spacer",
  "ow-divider": "Divider",
};

/**
 * Attributes allowed per type, besides `id` (style anchor) and `data-ow` (must
 * equal the type). Values are validated by kind.
 */
export type AttrKind = "url" | "text" | "role-img" | "asset-ref";
export const ALLOWED_ATTRS: Readonly<Record<OwType, Readonly<Record<string, AttrKind>>>> = {
  "ow-section": {},
  "ow-container": {},
  "ow-heading": {},
  "ow-paragraph": {},
  // `data-asset`: SHA-256 hex of a stored image (Milestone 3). Bytes never live in project JSON.
  "ow-image": { role: "role-img", "aria-label": "text", "data-asset": "asset-ref" },
  "ow-button": { href: "url" },
  "ow-columns": {},
  "ow-column": {},
  "ow-spacer": {},
  "ow-divider": {},
};

/** Fonts are local/system stacks only: no web-font downloads. */
export const FONT_STACKS = {
  "System sans-serif": 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  Serif: 'Georgia, "Times New Roman", serif',
  Monospace: 'ui-monospace, "SFMono-Regular", Menlo, monospace',
} as const;

/** Style properties the editor can set, and the value grammar each accepts. */
export type ValueKind = "color" | "length" | "length-auto" | "line-height" | "font-weight" | "font-family" | "enum";
export interface StyleProp {
  kind: ValueKind;
  enum?: readonly string[];
}
export const STYLE_PROPS: Readonly<Record<string, StyleProp>> = {
  color: { kind: "color" },
  "background-color": { kind: "color" },
  "font-family": { kind: "font-family" },
  "font-size": { kind: "length" },
  "font-weight": { kind: "font-weight" },
  "font-style": { kind: "enum", enum: ["normal", "italic"] },
  "line-height": { kind: "line-height" },
  "letter-spacing": { kind: "length" },
  "text-align": { kind: "enum", enum: ["left", "center", "right", "justify"] },
  "padding-top": { kind: "length" },
  "padding-right": { kind: "length" },
  "padding-bottom": { kind: "length" },
  "padding-left": { kind: "length" },
  "margin-top": { kind: "length-auto" },
  "margin-right": { kind: "length-auto" },
  "margin-bottom": { kind: "length-auto" },
  "margin-left": { kind: "length-auto" },
  width: { kind: "length-auto" },
  "max-width": { kind: "length-auto" },
  "min-height": { kind: "length-auto" },
  height: { kind: "length-auto" },
  gap: { kind: "length" },
  "border-radius": { kind: "length" },
  "border-top-width": { kind: "length" },
  "border-top-style": { kind: "enum", enum: ["solid", "dashed", "dotted", "none"] },
  "border-top-color": { kind: "color" },
  "justify-content": { kind: "enum", enum: ["flex-start", "center", "flex-end", "space-between"] },
  "align-items": { kind: "enum", enum: ["stretch", "flex-start", "center", "flex-end"] },
};

/** Safe identifier for element ids and GrapesJS page/frame ids. */
export const ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
