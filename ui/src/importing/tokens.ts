import { isAlias, isMap, isScalar, isSeq, parseDocument, type Node } from "yaml";
import { sha256Hex } from "../portable/backup.ts";
import { blockedKey, IMPORT_LIMITS as limits, ImportLimit, report } from "./model.ts";
import type { Data, Diagnostic, ImportFile, TokenFile } from "./model.ts";
import { utf8 } from "./acquire.ts";

const tokenKey = /^[A-Za-z0-9_-]{1,80}$/;
const groups = new Set(["version", "omitted", "colors", "typography", "spacing", "rounded", "components", "motion", "elevation", "breakpoints", "borders", "widths", "shadows"]);
const reference = /^\{([A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)+)\}$/;
type Table = Record<string, Data>;
const table = (): Table => Object.create(null) as Table;

function yamlValue(node: Node | null, depth: number, count: { value: number }): Data {
  if (depth > 16 || ++count.value > limits.tokens * 3) throw new ImportLimit("token tree");
  if (node === null) return null;
  if (node.tag || node.anchor || isAlias(node)) throw new Error("Explicit tags, anchors and aliases are unsupported.");
  if (isScalar(node)) {
    const value: unknown = node.value;
    if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
    if (typeof value === "string" && value.length <= limits.valueLength) return value;
  }
  if (isSeq(node)) return node.items.map((item) => yamlValue(item as Node | null, depth + 1, count));
  if (isMap(node)) {
    const value = table();
    for (const pair of node.items) {
      const key: unknown = isScalar(pair.key) && !pair.key.tag && !pair.key.anchor ? pair.key.value : null;
      if (typeof key !== "string" || !tokenKey.test(key) || blockedKey(key) || Object.hasOwn(value, key)) {
        throw new Error("The token document has an invalid or duplicate key.");
      }
      value[key] = yamlValue(pair.value as Node | null, depth + 1, count);
    }
    return value;
  }
  throw new Error("Unsupported token value.");
}

function chunks(source: string): string[] {
  const lines = source.split(/\r?\n/);
  const out: string[] = [];
  let start = 0;
  if (lines[0]?.trimEnd() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && /^---\s*$/.test(line));
    if (end < 0) throw new Error("Unclosed front matter.");
    out.push(lines.slice(1, end).join("\n"));
    start = end + 1;
  }
  for (let i = start; i < lines.length; i++) {
    const fence = /^ {0,3}(`{3,}|~{3,})([^\s]*)\s*$/.exec(lines[i]!);
    if (!fence) continue;
    const marker = fence[1]!;
    const end = lines.findIndex((line, j) => j > i && new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(line));
    if (end < 0) {
      if (/^ya?ml$/i.test(fence[2]!)) throw new Error("Unclosed YAML fence.");
      break;
    }
    if (/^ya?ml$/i.test(fence[2]!)) out.push(lines.slice(i + 1, end).join("\n"));
    i = end;
    if (out.length > 24) throw new ImportLimit("token blocks");
  }
  return out;
}

function flatten(value: Data, path: string, out: Table) {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const [key, entry] of Object.entries(value)) flatten(entry, path ? `${path}.${key}` : key, out);
    return;
  }
  if (Object.hasOwn(out, path)) throw new Error("A token is declared more than once.");
  if (Object.keys(out).length >= limits.tokens) throw new ImportLimit("tokens");
  out[path] = value;
}

function compatible(path: string, value: Data): boolean {
  if (typeof value === "string" && /(?:url\s*\(|expression\s*\(|javascript:|[;{}<>\\])/i.test(value)) return false;
  const parts = path.split(".");
  if (parts[0] === "colors" || /^(?:color|backgroundColor|borderColor)$/.test(parts.at(-1)!)) {
    return typeof value === "string" && /^(?:#[\da-f]{3,8}|transparent|(?:rgba?|hsla?|oklch|oklab|color)\([\w.% ,+\/-]+\))$/i.test(value) &&
      (!value.startsWith("#") || [4, 5, 7, 9].includes(value.length));
  }
  if (["spacing", "rounded", "widths", "breakpoints"].includes(parts[0]!)) {
    return typeof value === "number" || (typeof value === "string" && /^(?:0|-?(?:\d*\.)?\d+(?:px|rem|em|%))$/.test(value));
  }
  const key = parts.at(-1);
  const dimension = typeof value === "string" && /^(?:0|-?(?:\d*\.)?\d+(?:px|em|rem|%))$/.test(value);
  if (key === "fontSize" || key === "letterSpacing") return dimension;
  if (key === "lineHeight") return dimension || (typeof value === "number" && value > 0 && value <= 10) ||
    (typeof value === "string" && /^[1-9](?:\.\d{1,3})?$/.test(value));
  if (key === "fontWeight") return typeof value === "number" ? Number.isInteger(value) && value >= 1 && value <= 1000 :
    typeof value === "string" && /^(?:[1-9]\d{0,2}|1000|normal|bold)$/.test(value);
  if (key === "duration" || key === "delay") return typeof value === "string" && /^\d{1,5}(?:\.\d{1,3})?ms$/.test(value);
  if (Array.isArray(value)) return value.every((item) => typeof item === "string" && compatible("inert", item));
  return value !== null && typeof value !== "object";
}

export async function inspectTokens(file: ImportFile, diagnostics: Diagnostic[]): Promise<TokenFile | undefined> {
  if (file.bytes.length > limits.tokenBytes) throw new ImportLimit("token bytes");
  try {
    const source = utf8.decode(file.bytes);
    const markdown = /\.md$/i.test(file.path);
    if (/\.json$/i.test(file.path)) JSON.parse(source);
    const blocks = markdown ? chunks(source) : [source];
    const tokens = table();
    const resolved = table();
    const count = { value: 0 };
    for (const block of blocks) {
      const parsed = parseDocument(block, { schema: "core", uniqueKeys: false, strict: true });
      if (parsed.errors.length || parsed.warnings.length) throw new Error("Malformed or unsupported structured token data.");
      const data = yamlValue(parsed.contents, 0, count);
      if (!data || Array.isArray(data) || typeof data !== "object") throw new Error("Token data must be a mapping.");
      for (const [group, value] of Object.entries(data)) {
        if (group === "name" || group === "description") continue;
        if (!groups.has(group)) {
          report(diagnostics, file.path, "TOKEN_EXTENSION", "unsupported", "design tokens", "An unrecognised group is retained as inert data.", "none");
        }
        flatten(value, group, tokens);
      }
    }
    const invalid = new Set<string>();
    function resolve(path: string, chain: ReadonlySet<string>): Data | undefined {
      if (Object.hasOwn(resolved, path)) return resolved[path];
      if (chain.has(path) || chain.size >= 32 || invalid.has(path)) return undefined;
      let value = tokens[path];
      const ref = typeof value === "string" ? reference.exec(value)?.[1] : undefined;
      if (ref) value = resolve(ref, new Set([...chain, path]));
      if (value === undefined || !compatible(path, value)) {
        invalid.add(path);
        return undefined;
      }
      resolved[path] = value;
      return value;
    }
    for (const path of Object.keys(tokens)) {
      if (resolve(path, new Set()) === undefined) {
        report(diagnostics, file.path, "TOKEN_UNRESOLVED", "unsupported", "design token", "Token value, reference type, missing target or reference chain is unsupported.", "style");
      }
    }
    return { id: file.path, bytes: file.bytes.length, sha256: await sha256Hex(file.bytes), blocks: blocks.length, tokens, resolved };
  } catch (error) {
    if (error instanceof ImportLimit) throw error;
    report(diagnostics, file.path, "TOKEN_DOCUMENT_REJECTED", "rejected", "design tokens", "The token file is malformed or uses unsupported YAML constructs or keys.", "none");
    return undefined;
  }
}
