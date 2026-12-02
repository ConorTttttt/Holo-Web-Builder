import { parse, type Expression } from "acorn";
import postcss from "postcss";
import tailwind from "tailwindcss";
import type { Config } from "tailwindcss";
import { blockedKey, IMPORT_LIMITS as limits } from "./model.ts";
import type { Data } from "./model.ts";

type ObjectData = Record<string, Data>;
const object = (value: Data | undefined): value is ObjectData =>
  value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value);

function literal(node: Expression, count: { value: number }, depth = 0): Data {
  if (depth > 10 || ++count.value > limits.tokens) throw new Error("Configuration limit.");
  if (node.type === "Literal" && (
    typeof node.value === "boolean" || (typeof node.value === "number" && Number.isFinite(node.value) && Math.abs(node.value) <= 10_000) ||
    (typeof node.value === "string" && /^[\w "#.,%+()/-]{0,160}$/.test(node.value) &&
      !/url\s*\(|image-set|expression|\/\*/i.test(node.value))
  )) return node.value;
  if (node.type === "ArrayExpression" && node.elements.length <= 12) {
    return node.elements.map((element) => {
      if (!element || element.type === "SpreadElement") throw new Error("Sparse arrays are unsupported.");
      return literal(element, count, depth + 1);
    });
  }
  if (node.type === "ObjectExpression") {
    const out: ObjectData = Object.create(null);
    for (const prop of node.properties) {
      if (prop.type !== "Property" || prop.computed || prop.method || prop.shorthand || prop.kind !== "init") throw new Error("Nonliteral property.");
      const key = prop.key.type === "Identifier" ? prop.key.name : prop.key.type === "Literal" ? prop.key.value : null;
      if (typeof key !== "string" || !/^[\w.-]{1,80}$/.test(key) || blockedKey(key) || Object.hasOwn(out, key)) throw new Error("Invalid key.");
      out[key] = literal(prop.value, count, depth + 1);
    }
    return out;
  }
  throw new Error("Executable configuration is unsupported.");
}

const wrappers = new Set([
  "globalThis.tailwind=globalThis.tailwind||{};",
  "if(typeofmodule!=='undefined')module.exports=globalThis.tailwind.config;",
]);

/** Parse only a literal assignment. The two export wrappers are recognised and discarded. */
export function extractTailwind(script: string): Data | undefined {
  if (script.length > limits.tokenBytes) return undefined;
  try {
    const syntax = parse(script, { ecmaVersion: 2022, sourceType: "script" });
    let config: Data | undefined;
    for (const statement of syntax.body) {
      if (wrappers.has(script.slice(statement.start, statement.end).replace(/\s/g, ""))) continue;
      if (statement.type !== "ExpressionStatement" || statement.expression.type !== "AssignmentExpression" ||
        statement.expression.operator !== "=" || config !== undefined) return undefined;
      const { left, right } = statement.expression;
      if (left.type !== "MemberExpression" || left.computed || left.property.type !== "Identifier" || left.property.name !== "config") return undefined;
      const target = script.slice(left.object.start, left.object.end).replace(/\s/g, "");
      if (target !== "tailwind" && target !== "globalThis.tailwind") return undefined;
      config = literal(right, { value: 0 });
    }
    if (!object(config) || Object.keys(config).some((key) => !["theme", "darkMode"].includes(key))) return undefined;
    if (config.darkMode !== undefined && config.darkMode !== "class" && config.darkMode !== "media") return undefined;
    if (config.theme !== undefined && (!object(config.theme) || Object.keys(config.theme).some((key) => key !== "extend") ||
      (config.theme.extend !== undefined && !object(config.theme.extend)))) return undefined;
    return config;
  } catch {
    return undefined;
  }
}

const groups = ["colors", "spacing", "fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "maxWidth",
  "borderRadius", "boxShadow", "transitionDuration", "transitionDelay", "transitionTimingFunction"] as const;
const tokenString = /^[\w "#.,%+()/-]{1,160}$/;
function safeThemeValue(group: string, value: Data, depth = 0): boolean {
  if (typeof value === "string") {
    if (!tokenString.test(value) || /url\s*\(|image-set|expression|\/\*/i.test(value)) return false;
    return group !== "colors" || /^(?:#[0-9a-f]{3,8}|transparent|currentColor|(?:rgba?|hsla?|oklch)\([\d.%, /+-]+\))$/i.test(value);
  }
  if (typeof value === "number") return Math.abs(value) <= 10_000 && group !== "colors";
  if (Array.isArray(value)) return depth < 2 && value.every((item) => safeThemeValue(group, item, depth + 1));
  return object(value) && depth < 3 && Object.values(value).every((item) => safeThemeValue(group, item, depth + 1));
}

export async function compileUtilities(classes: readonly string[], data?: Data): Promise<{ css: string; rejected: number; groups: string[] }> {
  const accepted = classes.filter((item) => /^[!@A-Za-z0-9][\w:/@!.-]{0,100}$/.test(item) || /^-[A-Za-z][\w:/.-]{0,95}$/.test(item));
  const theme = object(data) && object(data.theme) && object(data.theme.extend) ? data.theme.extend : {};
  const extend = Object.fromEntries(Object.entries(theme).filter(([key, value]) =>
    groups.some((group) => group === key) && object(value) && safeThemeValue(key, value)));
  const excluded = Object.keys(theme).filter((key) => !Object.hasOwn(extend, key));
  const config: Config = {
    content: [{ raw: accepted.join(" "), extension: "html" }],
    corePlugins: { preflight: false },
    darkMode: object(data) && data.darkMode === "class" ? "class" : "media",
    theme: { extend } as Config["theme"] & object,
  };
  if (!accepted.length) return { css: "", rejected: classes.length, groups: excluded };
  const result = await postcss([tailwind(config) as unknown as import("postcss").AcceptedPlugin]).process("@tailwind utilities;", { from: undefined });
  return { css: result.css, rejected: classes.length - accepted.length, groups: excluded };
}
