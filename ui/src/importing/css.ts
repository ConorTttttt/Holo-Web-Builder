import postcss, { type ChildNode, type Container, type Root } from "postcss";
import { parse as parseSelector, SelectorType, type Selector } from "css-what";
import { FONT_STACKS } from "../project/schema.ts";
import { checkStyleProperty } from "../project/values.ts";
import { IMPORT_LIMITS as limits, ImportLimit, report } from "./model.ts";
import type { Declaration, Diagnostic, SourceDocument, SourceElement, SourceRule } from "./model.ts";

export function parseCss(source: string, document: string, diagnostics: Diagnostic[], origin: SourceRule["origin"]): SourceRule[] {
  if (source.length > limits.cssBytes || new TextEncoder().encode(source).length > limits.cssBytes) throw new ImportLimit("stylesheet bytes");
  const rules: SourceRule[] = [];
  let entries = 0;
  function walk(container: Container, conditions: string[], depth: number) {
    if (depth > 12) throw new ImportLimit("stylesheet nesting");
    for (const node of container.nodes ?? []) {
      if (++entries > limits.declarations) throw new ImportLimit("stylesheet entries");
      if (node.type === "atrule") {
        if (!/^[a-z-]{1,40}$/i.test(node.name) || node.params.length > limits.valueLength) throw new ImportLimit("at-rule");
        report(diagnostics, document, node.name === "import" ? "CSS_IMPORT_BLOCKED" : "CSS_CONDITION",
          node.name === "import" ? "unsafe" : "unsupported", `@${node.name}`, "This rule stays in the inspection record.", "style");
        if (node.nodes) walk(node, [...conditions, `@${node.name} ${node.params}`], depth + 1);
      } else if (node.type === "rule") {
        if (node.selector.length > limits.selectorLength) {
          report(diagnostics, document, "CSS_SELECTOR_LIMIT", "unsupported", "selector", "Selector length exceeds the supported limit.", "style");
          continue;
        }
        if (rules.length >= limits.rules) throw new ImportLimit("stylesheet rules");
        rules.push({ selector: node.selector, conditions, origin, declarations: declarations(node.nodes, document, diagnostics) });
        if (node.nodes.some((child) => child.type === "rule" || child.type === "atrule")) {
          report(diagnostics, document, "CSS_NESTING", "unsupported", "selector", "Nested rules require cascade support.", "style");
        }
      } else if (node.type === "decl" && conditions.length) {
        if (rules.length >= limits.rules) throw new ImportLimit("stylesheet rules");
        rules.push({ selector: "", conditions, origin, declarations: declarations([node], document, diagnostics) });
      }
    }
  }
  let parsed: Root;
  try { parsed = postcss.parse(source); }
  catch {
    report(diagnostics, document, "CSS_REJECTED", "rejected", "stylesheet", "The stylesheet could not be parsed.", "style");
    return [];
  }
  walk(parsed, [], 0);
  if (rules.reduce((n, rule) => n + rule.declarations.length, 0) > limits.declarations) throw new ImportLimit("stylesheet declarations");
  return rules;
}

function declarations(nodes: readonly ChildNode[], document: string, diagnostics: Diagnostic[]): Declaration[] {
  if (nodes.length > limits.declarations) throw new ImportLimit("declarations");
  const out: Declaration[] = [];
  for (const node of nodes) {
    if (node.type !== "decl") continue;
    if (node.value.length > limits.valueLength || !/^[A-Za-z-][A-Za-z0-9-]{0,63}$/.test(node.prop)) {
      report(diagnostics, document, "CSS_DECLARATION_LIMIT", "unsupported", "declaration", "Unsupported property syntax or value length.", "style");
      continue;
    }
    out.push({ property: node.prop.startsWith("--") ? node.prop : node.prop.toLowerCase(), value: node.value.trim(), important: Boolean(node.important) });
  }
  return out;
}

export function inlineCss(source: string, document: string, diagnostics: Diagnostic[]): Declaration[] {
  if (source.length > 4_096) throw new ImportLimit("inline CSS");
  let root: Root;
  try { root = postcss.parse(`x{${source}}`); }
  catch {
    report(diagnostics, document, "INLINE_CSS_REJECTED", "rejected", "inline style", "Invalid declaration syntax.", "style");
    return [];
  }
  const first = root.first;
  if (root.nodes.length !== 1 || first?.type !== "rule" || first.nodes.some((node) => node.type !== "decl" && node.type !== "comment")) {
    report(diagnostics, document, "INLINE_CSS_REJECTED", "rejected", "inline style", "Expected declarations only.", "style");
    return [];
  }
  return declarations(first.nodes, document, diagnostics);
}

function recognised(selector: Selector[]): boolean {
  return selector.length <= 16 && selector.filter((part) => part.type === SelectorType.Descendant).length <= 1 && selector.every((part) =>
    part.type === SelectorType.Tag && part.namespace == null ||
    part.type === SelectorType.Universal && part.namespace == null ||
    part.type === SelectorType.Child || part.type === SelectorType.Descendant ||
    part.type === SelectorType.Attribute && part.namespace == null && part.ignoreCase !== true &&
    (part.name === "class" && part.action === "element" || part.name === "id" && part.action === "equals"));
}

interface Subject { node: SourceElement; parent?: Subject }
function matches(selector: Selector[], subject: Subject, index = selector.length - 1): boolean {
  if (index < 0) return true;
  const part = selector[index]!;
  if (part.type === SelectorType.Child) return subject.parent !== undefined && matches(selector, subject.parent, index - 1);
  if (part.type === SelectorType.Descendant) {
    for (let ancestor = subject.parent; ancestor; ancestor = ancestor.parent) if (matches(selector, ancestor, index - 1)) return true;
    return false;
  }
  if (part.type === SelectorType.Tag && part.name.toLowerCase() !== subject.node.tag) return false;
  if (part.type === SelectorType.Attribute &&
    (part.name === "class" ? !subject.node.classes.includes(part.value) : subject.node.attrs.id !== part.value)) return false;
  return matches(selector, subject, index - 1);
}

type Rank = [number, number, number, number, number];
function outranks(a: Rank, b: Rank): boolean {
  for (const [i, value] of a.entries()) if (value !== b[i]) return value > b[i]!;
  return true;
}

function expanded(property: string, value: string): [string, string][] {
  if ((property === "margin" || property === "padding") && /^[\w.% -]+$/.test(value)) {
    const parts = value.split(/\s+/);
    if (parts.length > 4) return [[property, value]];
    const [top, right = top, bottom = top, left = right] = parts;
    return ["top", "right", "bottom", "left"].map((side, i) => [`${property}-${side}`, [top, right, bottom, left][i]!]);
  }
  if (property === "background" && (checkStyleProperty("background-color", value) || /^(?:white|black)$/i.test(value))) {
    return [["background-color", value]];
  }
  return [[property, value]];
}

const inherited = new Set(["color", "font-family", "font-size", "font-style", "font-weight", "line-height", "letter-spacing", "text-align"]);
const colorNames: Record<string, string> = { white: "#ffffff", black: "#000000", red: "#ff0000", blue: "#0000ff", green: "#008000" };
function projectValue(property: string, value: string, custom: ReadonlyMap<string, string>): string {
  if (property === "color" || property.endsWith("-color")) {
    const rgb = /^rgb\(\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s*\/\s*(var\(--[\w-]+(?:,\s*(?:0|1|0?\.\d{1,3}))?\)|\d(?:\.\d+)?))?\s*\)$/i.exec(value);
    if (rgb && rgb.slice(1, 4).every((v) => Number(v) <= 255)) {
      const arg = rgb[4]?.startsWith("var(") ? rgb[4].slice(4, -1).split(/,\s*/) : undefined;
      const alpha = arg ? custom.get(arg[0]!) ?? arg[1] : rgb[4] ?? "1";
      if (alpha && /^(?:0|1|0?\.\d{1,3})$/.test(alpha)) {
        if (Number(alpha) === 1) return "#" + rgb.slice(1, 4).map((channel) => Number(channel).toString(16).padStart(2, "0")).join("");
        return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})`;
      }
    }
    return Object.hasOwn(colorNames, value.toLowerCase()) ? colorNames[value.toLowerCase()]! : value;
  }
  return value;
}

/** IMP-1B: a background declaration that paints an image or gradient (not a plain colour). */
export const paintsBackgroundImage = (property: string, value: string): boolean =>
  (property === "background-image" || property === "background") && /\b(?:url|(?:repeating-)?(?:linear|radial|conic)-gradient|image-set|image|element|cross-fade)\s*\(/i.test(value);

/** IMP-1B decorative-background evidence collected while resolving styles. */
export interface BackgroundEvidence {
  /** Element id → winning unsupported background value (never exported; hashed for identity). */
  bound: Map<string, string>;
  /** Background image/gradient values of rules that apply conditionally or to unsupported selectors. */
  unbound: string[];
}

/** Resolve only the unconditional supported selector subset. Unsupported rules remain in the IR. */
export function resolveStyles(doc: SourceDocument, diagnostics: Diagnostic[], backgrounds?: BackgroundEvidence): { styles: Map<string, Record<string, string>>; equalGrids: Map<string, number>; positioned: Set<string>; hidden: Set<string> } {
  const selectors: { parts: Selector[]; rule: SourceRule; specificity: [number, number, number]; conditionalHide: boolean }[] = [];
  const unmatchedClasses = new Set(doc.inventory.classes);
  const count = Object.values(doc.inventory.tags).reduce((a, b) => a + b, 0);
  let work = 0;
  for (const rule of doc.stylesheet) {
    if (rule.selector === "") continue;
    let parts: Selector[][] = [];
    try { parts = parseSelector(rule.selector); } catch { /* Report the unsupported selector below. */ }
    if (rule.origin === "utilities") {
      for (const part of parts.flat()) if (part.type === SelectorType.Attribute && part.name === "class") unmatchedClasses.delete(part.value);
    }
    const conditionalHide = rule.conditions.length > 0 && rule.declarations.some(({ property, value }) =>
      property === "display" && /^none$/i.test(value) || property === "visibility" && /^(?:hidden|collapse)$/i.test(value));
    const unboundBackground = () => {
      if (!backgrounds) return;
      for (const d of rule.declarations) if (paintsBackgroundImage(d.property, d.value)) backgrounds.unbound.push(d.value);
    };
    if (rule.conditions.length && !conditionalHide) {
      unboundBackground();
      continue;
    }
    for (const selector of parts) {
      if (!recognised(selector)) continue;
      work += count * selector.reduce((cost, part) => part.type === SelectorType.Descendant ? cost * 64 : cost + 1, 1) + count * rule.declarations.length;
      if (work > limits.cascadeWork) throw new ImportLimit("selector matching work");
      selectors.push({ parts: selector, rule, conditionalHide, specificity: [
        selector.filter((p) => p.type === SelectorType.Attribute && p.name === "id").length,
        selector.filter((p) => p.type === SelectorType.Attribute && p.name === "class").length,
        selector.filter((p) => p.type === SelectorType.Tag).length,
      ] });
    }
    if (!parts.length || parts.some((selector) => !recognised(selector))) {
      if (!parts.some((selector) => recognised(selector))) unboundBackground();
      report(diagnostics, doc.id, "CSS_SELECTOR_UNSUPPORTED", "unsupported", "selector", "The selector requires unsupported state, structure or syntax.", "style");
    }
  }
  if (doc.tailwind.requested && unmatchedClasses.size) {
    report(diagnostics, doc.id, "UTILITY_CLASSES_UNRESOLVED", "unsupported", "utility classes",
      `${unmatchedClasses.size} class names had no generated utility rule. Some may be custom markers or stylesheet classes.`, "style");
  }
  const out = new Map<string, Record<string, string>>();
  const equalGrids = new Map<string, number>();
  const positioned = new Set<string>();
  const hidden = new Set<string>();
  const reported = new Set<string>();
  function visit(subject: Subject, parent: Record<string, string>, inheritedCustom: ReadonlyMap<string, string>) {
    const { node } = subject;
    const winners = new Map<string, { rank: Rank; value: string }>();
    let order = 0;
    function apply(declarations: Declaration[], spec: [number, number, number], inline: boolean) {
      for (const decl of declarations) {
        const rank: Rank = [Number(decl.important), inline ? 10_000 : spec[0], spec[1], spec[2], ++order];
        for (const [property, value] of expanded(decl.property, decl.value)) {
          const old = winners.get(property);
          if (!old || outranks(rank, old.rank)) winners.set(property, { rank, value });
        }
      }
    }
    for (const selector of selectors) {
      if (!matches(selector.parts, subject)) continue;
      if (selector.conditionalHide) hidden.add(node.id);
      else apply(selector.rule.declarations, selector.specificity, false);
    }
    if (node.attrs.style) apply(inlineCss(node.attrs.style, doc.id, diagnostics), [0, 0, 0], true);
    if (/^none$/i.test(winners.get("display")?.value ?? "") ||
      /^(?:hidden|collapse)$/i.test(winners.get("visibility")?.value ?? "")) hidden.add(node.id);
    const style: Record<string, string> = Object.fromEntries(Object.entries(parent).filter(([key, value]) =>
      inherited.has(key) && !((key === "font-size" || key === "letter-spacing" || key === "line-height") && /(?:em|%)$/.test(value) && !value.endsWith("rem"))));
    if ([...winners.keys()].some((key) => /^grid-(?:column|row|area)/.test(key)) ||
      ["absolute", "fixed"].includes(winners.get("position")?.value ?? "")) positioned.add(node.id);
    const columns = /^repeat\(([2-4]),\s*minmax\(0,\s*1fr\)\)$/.exec(winners.get("grid-template-columns")?.value ?? "");
    if (columns && winners.get("display")?.value === "grid" && ![...winners.keys()].some((key) =>
      /^grid-(?:template-rows|auto|template-areas)/.test(key))) equalGrids.set(node.id, Number(columns[1]));
    const custom = new Map(inheritedCustom);
    for (const [property, entry] of winners) if (property.startsWith("--tw-")) custom.set(property, entry.value);
    for (const [property, entry] of winners) {
      if (/^--tw-(?:text|bg|border)-opacity$/.test(property)) continue;
      const value = projectValue(property, entry.value, custom);
      // Before the once-per-property `reported` suppression: every element counts (IMP-1B).
      if (backgrounds && paintsBackgroundImage(property, entry.value) && !checkStyleProperty(property, value)) backgrounds.bound.set(node.id, entry.value);
      if (checkStyleProperty(property, value)) {
        style[property] = value;
      } else if (property === "font-family" && /(?:^|,)\s*(?:sans-serif|serif|monospace|system-ui)\s*$/i.test(value)) {
        style[property] = /(?:^|,)\s*monospace\s*$/i.test(value) ? FONT_STACKS.Monospace :
          /(?:^|,)\s*serif\s*$/i.test(value) ? FONT_STACKS.Serif : FONT_STACKS["System sans-serif"];
        if (!reported.has("font-family")) {
          reported.add("font-family");
          report(diagnostics, doc.id, "FONT_FALLBACK", "approximate", "font-family", "The native project uses the corresponding eligible system stack.", "style", node.offset);
        }
      } else if (!reported.has(property)) {
        reported.add(property);
        report(diagnostics, doc.id, "CSS_VALUE_UNSUPPORTED", "unsupported", property, "The winning declaration is outside the native property and value grammar.", "style", node.offset);
      }
    }
    out.set(node.id, style);
    for (const child of node.children) if (child.kind === "element") visit({ node: child, parent: subject }, style, custom);
  }
  visit({ node: doc.root }, {}, new Map());
  return { styles: out, equalGrids, positioned, hidden };
}
