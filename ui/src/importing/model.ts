/** Detached data model. Source values remain inert until explicitly projected. */
export const IMPORT_LIMITS = {
  archiveBytes: 12 * 1024 * 1024,
  expandedBytes: 16 * 1024 * 1024,
  sourceBytes: 2 * 1024 * 1024,
  cssBytes: 256 * 1024,
  tokenBytes: 128 * 1024,
  archiveEntries: 96,
  documents: 24,
  nodes: 8_000,
  depth: 64,
  rules: 2_000,
  declarations: 12_000,
  classes: 1_000,
  selectorLength: 300,
  valueLength: 512,
  tokens: 1_024,
  assetReferences: 512,
  diagnostics: 3_000,
  cascadeWork: 2_000_000,
} as const;

export type Disposition = "exact" | "faithful" | "approximate" | "decision" | "unsupported" | "missing" | "unsafe" | "rejected";
export interface Diagnostic {
  code: string;
  disposition: Disposition;
  severity: "info" | "warning" | "error";
  document: string;
  location?: number;
  feature: string;
  reason: string;
  replacement?: string;
  changes: "none" | "content" | "style" | "interaction";
  intervention: boolean;
}

export class ImportLimit extends Error {
  readonly boundary: string;
  constructor(boundary: string) {
    super("External input exceeded the inspection budget.");
    this.boundary = boundary;
  }
}

export function report(
  diagnostics: Diagnostic[], document: string, code: string, disposition: Disposition, feature: string,
  reason: string, changes: Diagnostic["changes"], location?: number, replacement?: string,
): void {
  if (diagnostics.length >= IMPORT_LIMITS.diagnostics) throw new ImportLimit("diagnostics");
  diagnostics.push({
    code, disposition, document, feature, reason, changes,
    severity: disposition === "rejected" ? "error" : disposition === "exact" || disposition === "faithful" ? "info" : "warning",
    intervention: ["decision", "missing", "rejected"].includes(disposition),
    ...(location === undefined ? {} : { location }),
    ...(replacement === undefined ? {} : { replacement }),
  });
}

export type Data = string | number | boolean | null | Data[] | { [key: string]: Data };
export interface SourceText { kind: "text"; text: string }
export interface SourceElement {
  kind: "element";
  id: string;
  tag: string;
  offset: number;
  attrs: Record<string, string>;
  classes: string[];
  imageSourceDigest?: string;
  children: SourceNode[];
  interaction?: "disclosure" | "dialog" | "form" | "control" | "tabs" | "link";
}
export type SourceNode = SourceText | SourceElement;
export interface Declaration {
  property: string;
  value: string;
  important: boolean;
}
export interface SourceRule {
  selector: string;
  conditions: string[];
  declarations: Declaration[];
  origin: "utilities" | "source";
}
export interface SourceDocument {
  id: string;
  bytes: number;
  sha256: string;
  language: string;
  direction: string;
  widthHint?: number;
  root: SourceElement;
  stylesheet: SourceRule[];
  tailwind: { config?: Data; plugins: string[]; requested: boolean; rejectedClasses: number };
  inventory: {
    tags: Record<string, number>;
    metadata: Record<string, number>;
    classes: string[];
    accessibility: Record<string, number>;
    handlers: number;
    inlineStyles: number;
    styleBlocks: number;
    scripts: number;
    links: number;
    anchors: number;
    depth: number;
    malformed: number;
    stylesheetDependencies: number;
    cssAtRules: Record<string, number>;
    cssProperties: Record<string, number>;
    cssSelectors: string[];
    fonts: string[];
    icons: string[];
    linkKinds: Record<string, number>;
  };
  structureDigest: string;
  contentDigest: string;
  styleDigest: string;
}
export interface ImportAsset {
  sha256: string;
  mime: "image/png" | "image/jpeg" | "image/webp" | "image/gif";
  data: Uint8Array;
  width: number;
  height: number;
}
export interface Resource {
  document: string;
  location: number;
  kind: "image" | "background" | "responsive" | "stylesheet" | "font" | "icon" | "other";
  origin: "embedded" | "local" | "external" | "invalid";
  bytes?: number;
  sha256?: string;
  width?: number;
  height?: number;
  asset?: string;
  reason?: string;
  declaredWidth?: number;
  declaredHeight?: number;
}
export interface TokenFile {
  id: string;
  bytes: number;
  sha256: string;
  blocks: number;
  tokens: Record<string, Data>;
  resolved: Record<string, Data>;
}
export interface Inspection {
  documents: SourceDocument[];
  assets: ImportAsset[];
  resources: Resource[];
  tokenFiles: TokenFile[];
  stylesheets: { id: string; rules: SourceRule[] }[];
  comparisons: ScreenComparison[];
  diagnostics: Diagnostic[];
}
export interface ScreenComparison {
  left: string;
  right: string;
  relation: "identical" | "equivalent-structure-content-style" | "different";
  structureMatches: boolean;
  contentMatches: boolean;
  styleMatches: boolean;
}
export interface ImportFile { path: string; bytes: Uint8Array }
export const blockedKey = (key: string) => ["__proto__", "prototype", "constructor"].includes(key);
