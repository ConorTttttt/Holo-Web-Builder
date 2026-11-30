import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LIMITS } from "./schema";
import { ISSUE_TEXT, parseProjectJson, validateProject, type IssueCode } from "./validate";
import { checkLinkUrl, checkStyleValue } from "./values";

const FIX = path.resolve(import.meta.dirname, "../../tests/fixtures/projects");
const validText = readFileSync(path.join(FIX, "valid-basic.json"), "utf8");
const valid = (): Record<string, unknown> => JSON.parse(validText) as Record<string, unknown>;
const expected = JSON.parse(readFileSync(path.join(FIX, "malicious/expected.json"), "utf8")) as Record<string, IssueCode>;

describe("valid projects", () => {
  it("accepts the valid fixture and rebuilds an equal, separate object", () => {
    const r = parseProjectJson(validText);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.project.data).toEqual(JSON.parse(validText));
    expect(r.project.data).not.toBe(JSON.parse(validText));
    expect(r.stats.components).toBeGreaterThan(10);
  });

  it("keeps text that looks like HTML as plain text (it is escaped when rendered)", () => {
    const r = parseProjectJson(validText);
    expect(r.ok && JSON.stringify(r.project.data).includes("<script>alert('this is text")).toBe(true);
  });
});

describe("malicious fixtures are rejected before loading", () => {
  const files = readdirSync(path.join(FIX, "malicious")).filter((f) => f !== "expected.json");
  it("has a fixture for every expectation", () => {
    expect(files.sort()).toEqual(Object.keys(expected).sort());
    expect(files.length).toBeGreaterThanOrEqual(25);
  });
  it.each(files)("%s", (file) => {
    const text = readFileSync(path.join(FIX, "malicious", file), "utf8");
    const r = parseProjectJson(text);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.error.code).toBe("VALIDATION_FAILED");
    expect(r.issues.map((i) => i.code)).toContain(expected[file]);
    // Every issue has a plain-language explanation; none echoes raw input.
    for (const i of r.issues) {
      expect(ISSUE_TEXT[i.code]).toBeTruthy();
      expect(i.path).not.toMatch(/[<>"'`=()]/);
    }
  });
  it("prototype pollution leaves Object.prototype untouched", () => {
    parseProjectJson(readFileSync(path.join(FIX, "malicious/prototype-pollution.json"), "utf8"));
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    expect(({} as Record<string, unknown>)["isAdmin"]).toBeUndefined();
  });
});

describe("limits", () => {
  it("rejects projects over 256 KiB before parsing", () => {
    const big = valid();
    const pages = big["pages"] as { frames: { component: { components: unknown[] } }[] }[];
    pages[0]!.frames[0]!.component.components.push({ type: "ow-paragraph", components: [{ type: "textnode", content: "x".repeat(9_000) }] });
    let text = JSON.stringify(big);
    while (text.length <= LIMITS.maxProjectBytes) text = text.replace('"x', '"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
    const r = parseProjectJson(text + " ".repeat(10));
    expect(!r.ok && r.issues[0]?.code).toBe("TOO_LARGE");
  });
  it("survives pathological nesting in raw JSON without a stack overflow", () => {
    const text = "[".repeat(100_000) + "]".repeat(100_000);
    expect(() => parseProjectJson(text)).not.toThrow();
    expect(parseProjectJson(text).ok).toBe(false);
  });
  it("rejects over-long text content", () => {
    const p = valid();
    const s = JSON.stringify(p).replace("Welcome to my website", "y".repeat(LIMITS.maxTextLength + 1));
    const r = parseProjectJson(s);
    expect(!r.ok && r.issues.map((i) => i.code)).toContain("TEXT_TOO_LONG");
  });
  it("rejects columns with 1 or 5 columns", () => {
    for (const n of [1, 5]) {
      const p = valid() as { pages: { frames: { component: { components: unknown[] } }[] }[] };
      p.pages[0]!.frames[0]!.component.components.push({ type: "ow-columns", components: Array.from({ length: n }, () => ({ type: "ow-column" })) });
      const r = validateProject(p);
      expect(!r.ok && r.issues.map((i) => i.code)).toContain("COLUMN_COUNT");
    }
  });
});

describe("untrusted object shapes", () => {
  it("never invokes getters", () => {
    let called = false;
    const p = valid();
    Object.defineProperty(p, "styles", { enumerable: true, get: () => ((called = true), []) });
    const r = validateProject(p, 100);
    expect(called).toBe(false);
    expect(r.ok).toBe(false);
  });
  it("rejects class instances and exotic prototypes", () => {
    class Evil {
      pages = [];
    }
    expect(validateProject(new Evil(), 10).ok).toBe(false);
    expect(validateProject(Object.create({ pages: [] }), 10).ok).toBe(false);
  });
  it("does not echo hostile key names in issue paths", () => {
    const p = valid();
    (p as Record<string, unknown>)["<img src=x onerror=alert(1)>"] = 1;
    const r = validateProject(p);
    expect(!r.ok && r.issues[0]?.path).toBe("project.‹invalid name›");
  });
  it.each([null, 1, "x", [], true])("rejects non-object root %s", (v) => {
    expect(validateProject(v).ok).toBe(false);
  });
});

describe("link destinations", () => {
  it.each(["#", "#contact", "https://example.org", "https://example.org/a?b=c#d", "http://example.org", "mailto:hello@example.org", "tel:+441234567890"])("allows %s", (u) => {
    expect(checkLinkUrl(u).ok).toBe(true);
  });
  it.each([
    "javascript:alert(1)",
    "JAVASCRIPT:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "java\u0000script:alert(1)",
    String.fromCharCode(0x200b) + "javascript:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html,hi",
    "file:///etc/passwd",
    "blob:https://example.org/x",
    "//evil.example",
    "/relative/path",
    "relative",
    "https://user:pass@example.org",
    "https://",
    "#1bad",
    "#a b",
    "mailto:<script>",
    "tel:javascript",
    "ftp://example.org",
    "https://example.org/" + "a".repeat(LIMITS.maxUrlLength),
  ])("refuses %j", (u) => {
    expect(checkLinkUrl(u).ok).toBe(false);
  });
});

describe("CSS values", () => {
  it.each([
    ["color", "#0f5f63"],
    ["color", "rgb(1, 2, 3)"],
    ["color", "rgba(1,2,3,0.5)"],
    ["color", "transparent"],
    ["length", "16px"],
    ["length", "1.5rem"],
    ["length", "-8px"],
    ["length", "50%"],
    ["length", "0"],
    ["length-auto", "auto"],
    ["line-height", "1.4"],
    ["font-weight", "700"],
  ] as const)("allows %s %s", (k, v) => expect(checkStyleValue(k, v)).toBe(true));
  it.each([
    ["color", "url(https://tracker.example/p.gif)"],
    ["color", "red"],
    ["color", "#0f5f63;background:url(x)"],
    ["color", "expression(alert(1))"],
    ["color", "rgb(1,2,3) !important"],
    ["length", "16px;"],
    ["length", "calc(100% - 1px)"],
    ["length", "var(--x)"],
    ["length", "16px /* */"],
    ["length", "\\31 6px"],
    ["length", "99999px"],
    ["font-weight", "bolder; @import"],
    ["font-family", "Comic Sans MS"],
    ["font-family", "x; src: url(https://evil.example/f.woff)"],
    ["line-height", "1.4}body{background:url(x)"],
  ] as const)("refuses %s %j", (k, v) => expect(checkStyleValue(k, v)).toBe(false));
});
