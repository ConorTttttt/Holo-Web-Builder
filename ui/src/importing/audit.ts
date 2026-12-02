/** Aggregate text and component accounting. No text or resource URL is emitted. */
import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import type { ValidatedProject } from "../project/validate.ts";
import type { SourceDocument, SourceElement, Diagnostic } from "./model.ts";

const groups = new Set(["header", "nav", "main", "section", "article", "aside", "footer", "dialog", "form"]);
const bucket = () => ({ original: new Map<string, number>(), native: new Map<string, number>(), images: 0,
  nativeImages: 0, placeholders: 0, links: 0, nativeLinks: 0, headings: 0, nativeHeadings: 0, linkLabels: [] as string[],
  findings: {} as Record<string, number> });
type Bucket = ReturnType<typeof bucket>;
const addWords = (map: Map<string, number>, text: string) => {
  // Keep punctuation and case. Split on whitespace so flattening an inline tag does not imply exact semantics.
  for (const word of text.match(/[^\s]+/gu) ?? []) map.set(word, (map.get(word) ?? 0) + 1);
};
const obj = (input: unknown) => (input ?? {}) as Record<string, unknown>;
const list = (input: unknown): unknown[] => Array.isArray(input) ? input : [];
const str = (input: unknown) => typeof input === "string" ? input : "";

export function auditContent(raw: string, source: SourceDocument, project: ValidatedProject, diagnostics: readonly Diagnostic[]) {
  const entries = new Map<string, Bucket>();
  const groupAt = new Map<number, string>();
  const groupById = new Map<string, string>();
  let groupNumber = 0;
  function select(key: string): Bucket {
    let entry = entries.get(key);
    if (!entry) entries.set(key, entry = bucket());
    return entry;
  }

  function record(node: Html.Node, group: string, insideBody: boolean) {
    if ("value" in node && insideBody) addWords(select(group).original, node.value);
    if (!("childNodes" in node)) return;
    if ("tagName" in node) {
      if (node.tagName === "style" || node.tagName === "script") return;
      insideBody ||= node.tagName === "body";
      if (insideBody && groups.has(node.tagName)) group = `${node.tagName}:${++groupNumber}`;
      if (node.sourceCodeLocation) groupAt.set(node.sourceCodeLocation.startOffset, group);
      if (insideBody && node.tagName === "img") select(group).images++;
      if (insideBody && node.tagName === "a") {
        select(group).links++;
        select(group).linkLabels.push(textOf(node).replace(/\s+/gu, " ").trim().toLowerCase());
      }
      if (insideBody && /^h[1-6]$/.test(node.tagName)) select(group).headings++;
      if (node.tagName === "template" && "content" in node) {
        for (const child of (node as Html.Template).content.childNodes) record(child, group, insideBody);
      }
    }
    for (const child of node.childNodes) record(child, group, insideBody);
  }
  record(parse(raw, { scriptingEnabled: false, sourceCodeLocationInfo: true }), "body", false);

  function index(node: SourceElement, parent: string) {
    const group = groupAt.get(node.offset) ?? parent;
    groupById.set(`imp-${node.id}`, group);
    for (const child of node.children) if (child.kind === "element") index(child, group);
  }
  index(source.root, "body");

  function visit(value: unknown, current: string) {
    const node = obj(value);
    const attrs = obj(node.attributes);
    const group = groupById.get(str(attrs.id)) ?? current;
    const entry = select(group);
    if (node.type === "textnode") addWords(entry.native, str(node.content));
    if (node.type === "ow-button" && attrs.href) entry.nativeLinks++;
    if (node.type === "ow-heading") entry.nativeHeadings++;
    if (node.type === "ow-image") {
      entry.nativeImages++;
      if (!attrs["data-asset"]) entry.placeholders++;
    }
    for (const child of list(node.components)) visit(child, group);
  }
  const page = obj(list(project.data.pages)[0]);
  visit(obj(list(page.frames)[0]).component, "body");
  for (const issue of diagnostics) {
    const entry = select(issue.location === undefined ? "document" : groupAt.get(issue.location) ?? "document");
    entry.findings[issue.code] = (entry.findings[issue.code] ?? 0) + 1;
  }
  return [...entries].map(([group, value]) => {
    const total = (map: Map<string, number>) => [...map.values()].reduce((sum, count) => sum + count, 0);
    const originalTokens = total(value.original);
    const nativeTokens = total(value.native);
    const shared = [...value.original].reduce((sum, [word, n]) => sum + Math.min(n, value.native.get(word) ?? 0), 0);
    return { group, originalTokens, nativeTokens, sharedTokens: shared, sourceTokensUnmatched: originalTokens - shared,
      nativeTokensUnmatched: nativeTokens - shared, originalImages: value.images, nativeImages: value.nativeImages,
      placeholders: value.placeholders, originalLinks: value.links, nativeLinks: value.nativeLinks,
      originalHeadings: value.headings, nativeHeadings: value.nativeHeadings, linkLabels: value.linkLabels, findings: value.findings };
  });
}

function textOf(node: Html.Node): string {
  if ("value" in node) return node.value;
  return "childNodes" in node ? node.childNodes.map(textOf).join(" ") : "";
}

export type AuditGroup = ReturnType<typeof auditContent>[number];

/**
 * Whole-page review figures for the import decision (IMP-1A). Counts only: no text, labels or
 * locators leave this function. Text retention is whitespace-separated occurrence matching
 * within semantic groups (see docs/importing/imp-0r.md); it cannot establish order, hierarchy
 * or visual fidelity, so it is never the only signal.
 */
export interface ReviewSummary {
  textOriginal: number;
  textShared: number;
  /** shared / original, 0..1 (1 when the source has no text). */
  textRetention: number;
  headingsOriginal: number;
  headingsNative: number;
  linksOriginal: number;
  linksNative: number;
  imagesOriginal: number;
  imagesNative: number;
  placeholders: number;
  /** Semantic groups that had text in the source but none of it survived. */
  groupsOmitted: number;
  /** Navigation-like groups (nav, header) whose link labels repeat an earlier group exactly. */
  duplicateNavigation: number;
}

export function reviewSummary(groups: readonly AuditGroup[]): ReviewSummary {
  const sum = (k: keyof AuditGroup) => groups.reduce((n, g) => n + (typeof g[k] === "number" ? (g[k] as number) : 0), 0);
  const textOriginal = sum("originalTokens");
  const textShared = sum("sharedTokens");
  const seen = new Set<string>();
  let duplicateNavigation = 0;
  for (const g of groups) {
    if (!/^(nav|header):/.test(g.group) || g.linkLabels.length < 2) continue;
    const key = g.linkLabels.join("\u0000");
    if (seen.has(key)) duplicateNavigation++;
    else seen.add(key);
  }
  return {
    textOriginal, textShared, textRetention: textOriginal === 0 ? 1 : Math.round((textShared / textOriginal) * 1000) / 1000,
    headingsOriginal: sum("originalHeadings"), headingsNative: sum("nativeHeadings"),
    linksOriginal: sum("originalLinks"), linksNative: sum("nativeLinks"),
    imagesOriginal: sum("originalImages"), imagesNative: sum("nativeImages"), placeholders: sum("placeholders"),
    groupsOmitted: groups.filter((g) => g.originalTokens > 0 && g.sharedTokens === 0).length,
    duplicateNavigation,
  };
}
