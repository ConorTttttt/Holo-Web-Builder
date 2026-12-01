// M6: verifying website files AS SERVED over HTTP, against a misbehaving test server.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isProjectTestHost, parseOrigin, verifyHostedWebsite, type HostedReport } from "./hosted-verify.ts";
import { evidenceFor, fakeAction, fakeAgent, makeSite, newIdentity, observation } from "./test-helpers.ts";

const id = newIdentity();
const site = makeSite("Served bakery");
const rel = observation(id, site.digest);
const ctx = { publishingDna: id.dna, site: id.site, publisher: id.author };

type Mode =
  | "ok"
  | "alter-css"
  | "alter-html"
  | "alter-image"
  | "missing-css"
  | "wrong-mime"
  | "redirect-root"
  | "redirect-cross"
  | "gzip"
  | "listing"
  | "spa-fallback"
  | "slow"
  | "huge"
  | "root-differs"
  | "other-version";
let mode: Mode = "ok";
const other = makeSite("Another version", "#000");
const TYPES: Record<string, string> = { html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", json: "application/json", png: "image/png" };

let server: Server;
let origin = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    const files = mode === "other-version" ? other.files : site.files;
    let p = decodeURIComponent((req.url ?? "/").split("?")[0]!.slice(1));
    if (mode === "slow" && p === "styles.css") return; // never answers
    if (p === "" && mode === "redirect-root") return void res.writeHead(302, { location: "/index.html" }).end();
    if (p === "" && mode === "redirect-cross") return void res.writeHead(302, { location: "http://example.org/" }).end();
    if (p === "assets/" && mode === "listing") return void res.writeHead(200, { "content-type": "text/html" }).end("<a href=x>x</a>");
    if (p === "") p = "index.html";
    let body = files.get(p);
    if (p === "index.html" && mode === "root-differs" && req.url === "/") body = new TextEncoder().encode("<p>different</p>");
    if (body === undefined || (mode === "missing-css" && p === "styles.css")) {
      if (mode === "spa-fallback") body = files.get("index.html")!;
      else return void res.writeHead(404).end("not found");
    }
    body = new Uint8Array(body);
    const ext = p.split(".").pop() ?? "";
    if ((mode === "alter-css" && p === "styles.css") || (mode === "alter-html" && p === "index.html") || (mode === "alter-image" && p.startsWith("assets/"))) body[body.length - 3] = (body[body.length - 3] as number) ^ 1;
    const headers: Record<string, string> = { "content-type": mode === "wrong-mime" && ext === "css" ? "text/plain" : (TYPES[ext] ?? "application/octet-stream") };
    if (mode === "huge" && p === "styles.css") {
      res.writeHead(200, headers);
      const chunk = Buffer.alloc(256 * 1024, 32);
      for (let i = 0; i < 12; i++) res.write(chunk);
      return void res.end();
    }
    if (mode === "gzip") {
      headers["content-encoding"] = "gzip";
      return void res.writeHead(200, headers).end(gzipSync(body));
    }
    res.writeHead(200, headers).end(body);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections(); // the "slow" mode leaves a request unanswered
  return new Promise<void>((r) => server.close(() => r()));
});

async function check(m: Mode, ev = evidenceFor(id, rel), context: typeof ctx = ctx): Promise<HostedReport> {
  mode = m;
  return verifyHostedWebsite({ origin, allowedOrigins: [origin], evidence: ev, context, timeoutMs: 1500 });
}
const codes = (r: HostedReport) => r.hostIssues.map((i) => i.code);

describe("verifyHostedWebsite", () => {
  it("verifies the authorised files as served (root page, HTML, CSS, image, manifest)", async () => {
    const r = await check("ok");
    expect(r.hostIssues).toEqual([]);
    expect(r.status).toBe("hosted-content-verified");
    expect(r.release?.conclusion).toBe("files-match-authorised-release");
    expect(r.responses.map((x) => x.path).sort()).toEqual(["/", ...site.files.keys()].sort());
    expect(r.responses.every((x) => x.status === 200 && x.sha256 !== null)).toBe(true);
    expect(r.origin).toBe(origin);
    expect(r.observedAt).toBeGreaterThan(Date.now() - 10_000);
  });

  it.each([
    ["alter-html", "hosted-content-mismatch"],
    ["alter-css", "hosted-content-mismatch"],
    ["alter-image", "hosted-content-mismatch"],
    ["missing-css", "hosted-content-mismatch"],
    ["other-version", "hosted-content-mismatch"],
  ] as const)("detects %s", async (m, status) => {
    const r = await check(m);
    expect(r.status).toBe(status);
    expect(r.release?.conclusion).not.toBe("files-match-authorised-release");
  });

  it("incorrect MIME types are a hosting problem even when the bytes match", async () => {
    const r = await check("wrong-mime");
    expect(r.status).toBe("hosted-content-mismatch");
    expect(r.hostIssues).toContainEqual({ code: "WRONG_CONTENT_TYPE", path: "styles.css" });
    expect(r.release?.properties.find((p) => p.id === "files-match-manifest")?.status).toBe("verified");
  });

  it("redirects are never followed; cross-origin redirects are reported as such", async () => {
    expect(codes(await check("redirect-root"))).toContain("REDIRECT");
    const x = await check("redirect-cross");
    expect(codes(x)).toContain("CROSS_ORIGIN_REDIRECT");
    expect(x.responses.find((r) => r.path === "/")?.status).toBe(302);
  });

  it("verifies the DECODED representation of a compressed response", async () => {
    const r = await check("gzip");
    expect(r.status).toBe("hosted-content-verified");
    expect(r.responses.find((x) => x.path === "styles.css")?.contentEncoding).toBe("gzip");
  });

  it("reports directory listings and a fallback that hides missing files", async () => {
    expect(codes(await check("listing"))).toContain("DIRECTORY_LISTING");
    expect(codes(await check("spa-fallback"))).toContain("MISSING_NOT_404");
  });

  it("a root page that differs from index.html is reported", async () => {
    expect(codes(await check("root-differs"))).toContain("ROOT_DIFFERS_FROM_INDEX");
  });

  it("bounds time and size per response", async () => {
    const slow = await check("slow");
    expect(codes(slow)).toContain("TIMEOUT");
    expect(slow.status).toBe("hosted-content-mismatch");
    const huge = await check("huge");
    expect(codes(huge)).toContain("RESPONSE_TOO_LARGE");
  }, 15_000);

  it("an older release being served is identified as historical", async () => {
    const newer = observation(id, other.digest, fakeAction(), rel.release);
    const r = await check("ok", evidenceFor(id, rel, [rel, newer]));
    expect(r.status).toBe("older-release-hosted");
  });

  it("wrong publisher or website: the served files match a release, but not the expected one", async () => {
    expect((await check("ok", evidenceFor(id, rel), { ...ctx, publisher: fakeAgent() })).status).toBe("hosted-content-mismatch");
    expect((await check("ok", evidenceFor(id, rel), { ...ctx, site: fakeAction() })).status).toBe("hosted-content-mismatch");
  });

  it("without evidence from a Holochain agent, verification is unavailable (never 'verified')", async () => {
    const r = await check("ok", { ...evidenceFor(id, rel), source: "unverified" });
    expect(r.status).toBe("verification-unavailable");
  });

  it("an unreachable host is reported as unreachable, not as a mismatch", async () => {
    const dead = "http://127.0.0.1:9";
    const r = await verifyHostedWebsite({ origin: dead, allowedOrigins: [dead], evidence: evidenceFor(id, rel), context: ctx, timeoutMs: 1000 });
    expect(r.status).toBe("host-unreachable");
  });
});

describe("fetch destinations (SSRF)", () => {
  it.each([
    ["not in the allow-list", "http://127.0.0.1:1234", ["http://127.0.0.1:9999"]],
    ["public address", "http://93.184.216.34", ["http://93.184.216.34"]],
    ["public name", "https://example.org", ["https://example.org"]],
    ["metadata service", "http://169.254.169.254", ["http://169.254.169.254"]],
    ["private LAN outside the lab range", "http://192.168.1.10", ["http://192.168.1.10"]],
    ["credentials in the URL", "http://user:pw@127.0.0.1:1234", ["http://user:pw@127.0.0.1:1234"]],
    ["a path instead of an origin", "http://127.0.0.1:1234/admin", ["http://127.0.0.1:1234/admin"]],
    ["file URL", "file:///etc/passwd", ["file:///etc/passwd"]],
  ])("refuses %s without any request", async (_n, o, allowed) => {
    let fetched = 0;
    const r = await verifyHostedWebsite({
      origin: o,
      allowedOrigins: allowed,
      evidence: evidenceFor(id, rel),
      context: ctx,
      fetchImpl: (async () => {
        fetched++;
        throw new Error("must not fetch");
      }) as typeof fetch,
    });
    expect(r.hostIssues).toEqual([{ code: "DESTINATION_REFUSED" }]);
    expect(fetched).toBe(0);
  });

  it("host and origin classifiers", () => {
    expect(isProjectTestHost("127.0.0.1")).toBe(true);
    expect(isProjectTestHost("172.30.0.1")).toBe(true);
    expect(isProjectTestHost("172.32.0.1")).toBe(false);
    expect(isProjectTestHost("10.0.0.1")).toBe(false);
    expect(isProjectTestHost("example.org")).toBe(false);
    expect(parseOrigin("http://127.0.0.1:80/")).toBe("http://127.0.0.1");
    expect(parseOrigin("http://127.0.0.1:80/x")).toBeNull();
  });
});
