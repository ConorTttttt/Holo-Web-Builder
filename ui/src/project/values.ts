/**
 * Value grammars for the project validation boundary: link URLs, plain text
 * attributes and CSS values. Each is an allowlist (accept known-good shapes),
 * not a filter of known-bad ones.
 */
import { FONT_STACKS, LIMITS, STYLE_PROPS, type ValueKind } from "./schema.ts";

/** Build a RegExp character class from code-point ranges (keeps this source ASCII-only). */
function charClass(ranges: ReadonlyArray<readonly [number, number]>): RegExp {
  const esc = (n: number): string => "\\" + "u" + n.toString(16).padStart(4, "0");
  return new RegExp("[" + ranges.map(([a, b]) => (a === b ? esc(a) : esc(a) + "-" + esc(b))).join("") + "]");
}
const INVISIBLE_RANGES = [
  [0x061c, 0x061c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180e, 0x180e], [0x200b, 0x200f],
  [0x2028, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff], [0xfff9, 0xfffb],
] as const;
/** C0/C1 controls, all whitespace (incl. Unicode spaces), bidi overrides, zero-width chars. */
const UNSAFE_CHARS = charClass([[0x0000, 0x0020], [0x007f, 0x00a0], [0x00ad, 0x00ad], [0x2000, 0x200a], [0x202f, 0x202f], [0x205f, 0x205f], [0x3000, 0x3000], ...INVISIBLE_RANGES]);
const UNSAFE_TEXT_CHARS = charClass([[0x0000, 0x001f], [0x007f, 0x009f], ...INVISIBLE_RANGES]);

export type UrlVerdict = { ok: true } | { ok: false; reason: "too-long" | "unsafe-characters" | "scheme-not-allowed" | "malformed" | "credentials" };

/**
 * Approved link destinations for Milestone 2 (single-page sites):
 * `#section-id`, `https://…`, `http://…`, `mailto:…`, `tel:…`.
 * Everything else (javascript:, data:, vbscript:, file:, blob:, //host,
 * relative paths, obfuscated schemes) is refused.
 */
export function checkLinkUrl(v: string): UrlVerdict {
  if (v.length === 0 || v.length > LIMITS.maxUrlLength) return { ok: false, reason: "too-long" };
  if (UNSAFE_CHARS.test(v)) return { ok: false, reason: "unsafe-characters" };
  if (v === "#") return { ok: true };
  if (v.startsWith("#")) return /^#[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(v) ? { ok: true } : { ok: false, reason: "malformed" };
  if (v.startsWith("https://") || v.startsWith("http://")) {
    let u: URL;
    try {
      u = new URL(v);
    } catch {
      return { ok: false, reason: "malformed" };
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") return { ok: false, reason: "scheme-not-allowed" };
    if (u.username !== "" || u.password !== "") return { ok: false, reason: "credentials" };
    if (u.hostname === "") return { ok: false, reason: "malformed" };
    return { ok: true };
  }
  if (v.startsWith("mailto:")) return /^mailto:[^\s<>"'`\\]{3,254}$/.test(v) && v.includes("@") ? { ok: true } : { ok: false, reason: "malformed" };
  if (v.startsWith("tel:")) return /^tel:\+?[0-9()-]{3,32}$/.test(v) ? { ok: true } : { ok: false, reason: "malformed" };
  return { ok: false, reason: "scheme-not-allowed" };
}

export function checkPlainText(v: string, max: number): boolean {
  return v.length <= max && !UNSAFE_TEXT_CHARS.test(v);
}

const NUMBER = String.raw`-?(?:\d{1,4}(?:\.\d{1,3})?|\.\d{1,3})`;
const LENGTH = new RegExp(String.raw`^(?:0|${NUMBER}(?:px|rem|em|%))$`);
const HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const RGB = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d{1,3})\s*)?\)$/;
const FONT_VALUES: ReadonlySet<string> = new Set(Object.values(FONT_STACKS));

/** Generic tripwires, applied before the per-kind grammar (belt and braces). */
const CSS_TRIPWIRE = /url\s*\(|image-set|expression|javascript|@|\\|\/\*|[;{}<>!`]|&#/i;

export function checkStyleValue(kind: ValueKind, v: string, allowed?: readonly string[]): boolean {
  if (v.length === 0 || v.length > LIMITS.maxStyleValueLength) return false;
  if (CSS_TRIPWIRE.test(v) || UNSAFE_TEXT_CHARS.test(v)) return false;
  switch (kind) {
    case "color":
      return HEX.test(v) || RGB.test(v) || v === "transparent";
    case "length":
      return LENGTH.test(v);
    case "length-auto":
      return v === "auto" || LENGTH.test(v);
    case "line-height":
      return /^\d(?:\.\d{1,2})?$/.test(v) || LENGTH.test(v) || v === "normal";
    case "font-weight":
      return ["300", "400", "500", "600", "700", "normal", "bold"].includes(v);
    case "font-family":
      return FONT_VALUES.has(v);
    case "enum":
      return allowed?.includes(v) ?? false;
  }
}

export function checkStyleProperty(prop: string, value: unknown): boolean {
  const spec = Object.prototype.hasOwnProperty.call(STYLE_PROPS, prop) ? STYLE_PROPS[prop] : undefined;
  return spec !== undefined && typeof value === "string" && checkStyleValue(spec.kind, value, spec.enum);
}
