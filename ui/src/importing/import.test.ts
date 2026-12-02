import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { writeZip } from "../../../shared/zip.ts";
import { buildBackup, readBackup } from "../portable/backup.ts";
import { generateStaticSite } from "../export/static-site.ts";
import { convertDocument } from "./convert.ts";
import { inspectFiles } from "./inspect.ts";
import { extractTailwind } from "./tailwind.ts";
import type { ImportFile } from "./model.ts";

const encode = (text: string) => new TextEncoder().encode(text);
const file = (path: string, text: string): ImportFile => ({ path, bytes: encode(text) });
const fixture = (path: string) => new Uint8Array(readFileSync(new URL(`../../tests/fixtures/${path}`, import.meta.url)));
const image = fixture("images/landscape.png");
const zip = writeZip([
  { path: "website/index.html", data: fixture("importing/site.html") },
  { path: "website/styles/site.css", data: fixture("importing/site.css") },
  { path: "website/media/local.png", data: image },
]);
const source = { path: "source.zip", bytes: zip };
const candidateFrom = async (...files: ImportFile[]) => {
  const inspection = await inspectFiles(files);
  const candidate = convertDocument(inspection, inspection.documents[0]?.id ?? "");
  if (!candidate.ok) throw new Error(candidate.diagnostics.map((item) => item.code).join(", "));
  return { candidate, inspection };
};

describe("detached website import", () => {
  it("converts local ZIP and loose HTML/CSS to the same validated, editable project", async () => {
    const { candidate, inspection } = await candidateFrom(source);
    const loose = await candidateFrom(
      { path: "website/media/local.png", bytes: image },
      { path: "website/index.html", bytes: fixture("importing/site.html") },
      { path: "website/styles/site.css", bytes: fixture("importing/site.css") },
    );
    expect(loose.candidate.project.data).toEqual(candidate.project.data);
    expect(inspection.assets).toHaveLength(1);
    expect(inspection.resources.filter((item) => item.kind === "image").map((item) => item.asset)).toEqual([candidate.assets[0]!.sha256, candidate.assets[0]!.sha256]);
    expect(candidate.project.data.styles).toEqual(expect.arrayContaining([
      expect.objectContaining({ style: expect.objectContaining({ color: "#24352a", "font-size": "34px" }) }),
      expect.objectContaining({ style: expect.objectContaining({ color: "#435e49", width: "90%", "line-height": "1.5" }) }),
    ]));
    expect(candidate.diagnostics.some((item) => item.code === "GRID_TO_COLUMNS")).toBe(true);
    expect(JSON.stringify(candidate.project.data)).toContain("ow-columns");
    expect(JSON.stringify(candidate.project.data)).toContain('"href":"#imp-source-');
    const backup = await buildBackup({ name: "Field Notes", project: candidate.project, assets: candidate.assets });
    expect(backup.ok).toBe(true);
    if (!backup.ok) return;
    const reopened = await readBackup(backup.backup.bytes);
    expect(reopened.ok && reopened.content.project.data).toEqual(candidate.project.data);
    const input = { name: "Field Notes", lang: candidate.language, project: candidate.project, images: candidate.assets };
    const output = await generateStaticSite(input);
    expect(output.ok).toBe(true);
    expect(await generateStaticSite(input)).toEqual(output);
    const native = await inspectFiles([{ path: "renamed.zip", bytes: backup.backup.bytes }]);
    expect(native.documents).toHaveLength(0);
    expect(native.diagnostics[0]?.code).toBe("NATIVE_BACKUP");
  });

  it("inspects standalone CSS and keeps media, layers and font rules inert", async () => {
    const result = await inspectFiles([file("site.css", "@layer theme { :root {color:#111} } @media (min-width:640px) {p { color:#222 }}")]);
    expect(result.stylesheets[0]?.rules.map((rule) => rule.conditions[0])).toEqual(["@layer theme", "@media (min-width:640px)"]);
    expect(result.documents).toHaveLength(0);
  });

  it("uses importance, specificity and order in the supported CSS subset", async () => {
    const { candidate } = await candidateFrom(file("index.html", `<style>p {color:red!important} .x {width:10px}
      section .x {width:20px} section > .x {width:30px}</style>
      <section><p class="x" style="color:blue; margin: 1px 2px">Example</p></section>`));
    expect(candidate.project.data.styles).toEqual([expect.objectContaining({ style: {
      color: "#ff0000", width: "30px", "margin-top": "1px", "margin-right": "2px", "margin-bottom": "1px", "margin-left": "2px",
    } })]);
  });

  it("recovers malformed markup and strips scripts, event handlers, active attributes and link schemes without requests", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Inspection attempted a request"));
    try {
      const { candidate, inspection } = await candidateFrom(file("site.html", `<html bad="one" bad="two"><head>
        <meta http-equiv="refresh" content="1"><style>@import "https://example.invalid/a.css";p{background:url(https://example.invalid/image)}</style>
        </head><body><script>void 0</script><p onclick="void 0">Example<p>Still here
        <a href="javascript:void(0)">Unavailable</a><iframe src="https://example.invalid/embed"></iframe>
        <details><summary>Summary</summary><p>Preserved hidden content</p></details>`));
      const project = JSON.stringify(candidate.project.data);
      expect(project).toContain("Preserved hidden content");
      expect(project).not.toMatch(/javascript:|example\.invalid|onclick|iframe/);
      expect(inspection.diagnostics.map((item) => item.code)).toEqual(expect.arrayContaining([
        "HTML_RECOVERED", "CSS_IMPORT_BLOCKED", "META_DIRECTIVE_BLOCKED", "SCRIPT_BLOCKED", "HANDLER_BLOCKED", "HTML_SUBTREE_BLOCKED",
      ]));
      expect(candidate.diagnostics.map((item) => item.code)).toEqual(expect.arrayContaining(["LINK_REVIEW", "INTERACTION_STATIC"]));
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });

  it("checks ZIP structure and nested formats before accepting candidates", async () => {
    const damaged = zip.slice();
    damaged[0] = 0;
    const result = await inspectFiles([{ path: "invalid.zip", bytes: damaged }]);
    expect(result.diagnostics[0]?.code).toBe("FILE_UNSUPPORTED");
    const disguised = writeZip([{ path: "nested.html", data: zip }]);
    const nested = await inspectFiles([{ path: "archive.zip", bytes: disguised }]);
    expect(nested.diagnostics[0]?.code).toBe("NESTED_ARCHIVE");
    const collision = await inspectFiles([source, file("Website/index.html", "<p>Other</p>")]);
    expect(collision.documents).toHaveLength(0);
    expect(collision.diagnostics.at(-1)?.code).toBe("IMPORT_LIMIT");
  });

  it("distinguishes duplicate viewport files from different source content", async () => {
    const a = "<body><section><p>First</p></section>";
    const result = await inspectFiles([file("desktop_1440px.html", a), file("tablet_768px.html", a),
      file("mobile_390px.html", a.replace("First", "Second"))]);
    expect(result.comparisons.filter((item) => item.relation === "identical")).toHaveLength(1);
    expect(result.comparisons.filter((item) => item.relation === "different" && item.structureMatches && !item.contentMatches)).toHaveLength(2);
  });

  it("hashes decoded images, corrects mismatched types and diagnoses oversized or missing data", async () => {
    const data = Buffer.from(image).toString("base64");
    const oversized = Buffer.from(fixture("images/oversized-noise.png")).toString("base64");
    const { inspection } = await candidateFrom(file("index.html", `<p>Image samples</p>
        <img src="data:image/jpeg;base64,${data}"><img src="data:image/png;base64,${data}">
        <img src="data:image/png;base64,${oversized}"><img src="data:image/png;base64,??=="><img src="missing.png">`));
    expect(inspection.assets).toHaveLength(1);
    expect(inspection.assets[0]?.mime).toBe("image/png");
    expect(inspection.diagnostics.map((item) => item.code)).toEqual(expect.arrayContaining([
      "IMAGE_TYPE_MISMATCH", "IMAGE_TOO_LARGE", "RESOURCE_REJECTED", "MISSING_LOCAL_RESOURCE",
    ]));
    expect(inspection.resources[2]?.declaredWidth).toBeGreaterThan(0);
  });

  it("accepts only literal Tailwind config and uses the pinned compiler", async () => {
    expect(extractTailwind("tailwind.config = {theme:{extend:{colors: {leaf:'#123456'}}}}")).toBeDefined();
    for (const config of [
      "tailwind.config = {theme: entirelyDynamic()}",
      "tailwind.config = {theme: {extend:{['computed']: '#123456'}}}",
      "tailwind.config = {theme: {extend:{constructor: '#123456'}}}",
      "tailwind.config = {theme: {extend:{colors:{a:'#111',a:'#222'}}}}",
      "tailwind.config = {plugins:[]}",
    ]) expect(extractTailwind(config)).toBeUndefined();
    const { candidate, inspection } = await candidateFrom(file("example.html", `<script>
        tailwind.config = {theme:{extend:{colors:{leaf:'#123456'}}}}
      </script><p class="text-leaf p-4 md:text-lg">Example</p>`));
    expect(candidate.project.data.styles).toEqual([expect.objectContaining({ style: expect.objectContaining({ color: "#123456", "padding-top": "1rem" }) })]);
    expect(inspection.documents[0]?.stylesheet.some((rule) => rule.conditions.length)).toBe(true);
  });

  it("parses front matter, fenced YAML and typed references while rejecting unsafe structures", async () => {
    const result = await inspectFiles([
      file("DESIGN.md", "---\nname: Example\ncolors:\n  ink: '#123456'\n---\n\n```yaml\ncolors:\n  primary: '{colors.ink}'\n  loop: '{colors.loop}'\nspacing:\n  gap: '{colors.ink}'\n```"),
      file("duplicate.json", '{"colors":{"a":"#000","a":"#fff"}}'),
      file("anchor.yaml", "colors:\n  a: &a '#fff'\n  b: *a"),
      file("tag.yaml", "colors:\n  a: !custom '#fff'"),
    ]);
    expect(result.tokenFiles[0]?.resolved["colors.primary"]).toBe("#123456");
    expect(result.tokenFiles[0]?.resolved["spacing.gap"]).toBeUndefined();
    expect(result.diagnostics.filter((issue) => issue.code === "TOKEN_UNRESOLVED")).toHaveLength(2);
    expect(result.diagnostics.filter((issue) => issue.code === "TOKEN_DOCUMENT_REJECTED")).toHaveLength(3);
  });

  it("keeps partial findings visible but refuses a candidate after a rejected companion", async () => {
    const inspected = await inspectFiles([file("index.html", "<h1>Valid source</h1>"), file("invalid.css", "h1 {")]);
    expect(inspected.documents).toHaveLength(1);
    expect(convertDocument(inspected, "index.html")).toMatchObject({
      ok: false, diagnostics: [expect.objectContaining({ code: "BATCH_NOT_CONFIRMABLE" })],
    });
  });

  it("clears earlier staged resources when diagnostics exhaust the batch budget", async () => {
    const inspected = await inspectFiles([file("a.html", '<img src="https://example.invalid/image">'),
      file("z.html", "<p onclick=''>Local text</p>".repeat(3_010))]);
    expect(inspected.documents).toEqual([]);
    expect(inspected.resources).toEqual([]);
    expect(inspected.assets).toEqual([]);
    expect(inspected.diagnostics.at(-1)).toMatchObject({ code: "IMPORT_LIMIT", reason: "diagnostics" });
  });

  it("reports unsupported source visibility on CSS-hidden inline content", async () => {
    const { candidate } = await candidateFrom(file("index.html",
      `<style>.concealed{display:none}@media(max-width:600px){.conditional{visibility:hidden}}</style>
      <p>Visible <span class="concealed">Temporarily hidden</span><span class="conditional">May be hidden</span></p>`));
    expect(candidate.diagnostics.filter((item) => item.code === "VISIBILITY_REVIEW")).toHaveLength(2);
    expect(JSON.stringify(candidate.project.data)).toContain("Temporarily hidden");
  });

  it("does not resolve a fragment when a flattened inline node has the same source identifier", async () => {
    const { candidate } = await candidateFrom(file("index.html",
      '<h1 id="repeat">Heading</h1><p><span id="repeat">Text</span></p><a href="#repeat">Link</a>'));
    expect(candidate.diagnostics.map(({ code }) => code)).toEqual(expect.arrayContaining(["DUPLICATE_ANCHOR", "LINK_REVIEW"]));
    expect(JSON.stringify(candidate.project.data)).not.toContain('"href"');
  });

  it("honours cancellation and never projects a batch beyond traversal limits", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(inspectFiles([source], controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    const result = await inspectFiles([file("nested.html", "<div>".repeat(75) + "Nested" + "</div>".repeat(75))]);
    expect(result.documents).toHaveLength(0);
    expect(result.diagnostics.at(-1)?.code).toBe("IMPORT_LIMIT");
  });
});
