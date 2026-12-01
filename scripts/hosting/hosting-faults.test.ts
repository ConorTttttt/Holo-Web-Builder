// M6: interrupted deployments, retries and concurrent deployments, through the real CLI
// (scripts/openweb-host.ts) in child processes that die (exit 137) at each fault point.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ReleaseStore, type FaultPoint } from "./release-store.ts";
import { evidenceFor, makeSite, newIdentity, observation, type Site } from "./test-helpers.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CLI = path.join(ROOT, "scripts/openweb-host.ts");
const work = mkdtempSync(path.join(tmpdir(), "owfaults-"));
afterAll(() => {
  const fix = (p: string): void => {
    if (lstatSync(p).isDirectory()) {
      chmodSync(p, 0o700);
      for (const n of readdirSync(p)) fix(path.join(p, n));
    }
  };
  fix(work);
  rmSync(work, { recursive: true, force: true });
});

const id = newIdentity();
interface Prepared {
  site: Site;
  release: string;
  zip: string;
  evidence: string;
}
let n = 0;
function prepare(heading: string): Prepared {
  const site = makeSite(heading);
  const rel = observation(id, site.digest);
  const zip = path.join(work, `p${++n}.zip`);
  const evidence = path.join(work, `e${n}.json`);
  writeFileSync(zip, site.zip);
  writeFileSync(evidence, JSON.stringify(evidenceFor(id, rel)));
  return { site, release: rel.release, zip, evidence };
}
function deployArgs(hostRoot: string, p: Prepared): string[] {
  return [CLI, "deploy", "--host-root", hostRoot, "--label", "bakery", "--package", p.zip, "--evidence", p.evidence, "--network", id.dna, "--site", id.site, "--publisher", id.author, "--release", p.release];
}
function run(a: string[], env: Record<string, string> = {}) {
  return spawnSync(process.execPath, a, { encoding: "utf8", env: { ...process.env, ...env } });
}
const servedText = (hostRoot: string) => readFileSync(path.join(hostRoot, "sites", "bakery", "active", "index.html"), "utf8");

const POINTS: FaultPoint[] = ["after-validation", "during-staging", "before-store", "after-store", "after-record", "during-activation", "after-activation"];

describe("interrupted deployment (process killed at each point)", () => {
  it.each(POINTS)("killed at %s: the previous website keeps serving; a retry completes exactly once", (point) => {
    const hostRoot = path.join(work, `h-${point}`);
    const v1 = prepare("Version one");
    const v2 = prepare("Version two");
    expect(run(deployArgs(hostRoot, v1)).status).toBe(0);

    const crashed = run(deployArgs(hostRoot, v2), { OPENWEB_HOST_TEST_FAULTS: "1", OPENWEB_HOST_FAULT: point });
    expect(crashed.status).toBe(137);
    // the website being served is ALWAYS a complete release
    const after = ReleaseStore.open(hostRoot);
    const active = after.activeDigest("bakery");
    expect([v1.site.digest, v2.site.digest]).toContain(active);
    expect(servedText(hostRoot)).toContain(point === "after-activation" ? "Version two" : "Version one");
    // no partially written release directory is ever visible under releases/
    for (const d of readdirSync(path.join(hostRoot, "sites", "bakery", "releases"))) {
      // throws if incomplete
      expect(d === v1.site.digest || d === v2.site.digest).toBe(true);
    }

    const retry = run(deployArgs(hostRoot, v2));
    expect(retry.status, retry.stdout + retry.stderr).toBe(0);
    const s = ReleaseStore.open(hostRoot);
    expect(s.activeDigest("bakery")).toBe(v2.site.digest);
    expect(servedText(hostRoot)).toContain("Version two");
    expect(readdirSync(path.join(hostRoot, "sites", "bakery", "releases")).sort()).toEqual([v1.site.digest, v2.site.digest].sort());
    expect(readdirSync(path.join(hostRoot, "staging"))).toEqual([]);
    expect(readdirSync(path.join(hostRoot, "sites", "bakery")).sort()).toEqual(["active", "releases"]);
    // exactly one activation of v2 is logged (the retry repairs a missing log line)
    expect(s.activations("bakery").filter((a) => a.digest === v2.site.digest)).toHaveLength(1);
  });

  it("killed during rollback: one of the two complete releases is served; a retry rolls back", async () => {
    const hostRoot = path.join(work, "h-rollback");
    const v1 = prepare("Version one");
    const v2 = prepare("Version two");
    expect(run(deployArgs(hostRoot, v1)).status).toBe(0);
    expect(run(deployArgs(hostRoot, v2)).status).toBe(0);
    const rb = [CLI, "rollback", "--host-root", hostRoot, "--label", "bakery", "--to", v1.release];
    expect(run(rb, { OPENWEB_HOST_TEST_FAULTS: "1", OPENWEB_HOST_FAULT: "during-rollback" }).status).toBe(137);
    expect(servedText(hostRoot)).toContain("Version two");
    expect(run(rb).status).toBe(0);
    expect(servedText(hostRoot)).toContain("Version one");
    expect(readdirSync(path.join(hostRoot, "sites", "bakery")).sort()).toEqual(["active", "releases"]);
  });

  it("fault injection is inert unless BOTH test variables are set", () => {
    const hostRoot = path.join(work, "h-inert");
    const v1 = prepare("One");
    expect(run(deployArgs(hostRoot, v1), { OPENWEB_HOST_FAULT: "after-validation" }).status).toBe(0);
  });
});

describe("concurrent deployments", () => {
  it("two simultaneous deployments of different versions: never a mixed or partial result", async () => {
    const hostRoot = path.join(work, "h-concurrent");
    const v0 = prepare("Version zero");
    expect(run(deployArgs(hostRoot, v0)).status).toBe(0);
    const a = prepare("Version A");
    const b = prepare("Version B");
    const go = (p: Prepared) =>
      new Promise<{ code: number | null; out: string }>((resolve) => {
        const c = spawn(process.execPath, deployArgs(hostRoot, p), { stdio: ["ignore", "pipe", "pipe"] });
        let out = "";
        c.stdout.on("data", (d: Buffer) => (out += d.toString()));
        c.stderr.on("data", (d: Buffer) => (out += d.toString()));
        c.on("exit", (code) => resolve({ code, out }));
      });
    const [ra, rb] = await Promise.all([go(a), go(b)]);
    // each either succeeded or was told the website is busy (exit 3) - nothing else
    for (const r of [ra, rb]) expect([0, 3], r.out).toContain(r.code);
    expect([ra.code, rb.code]).toContain(0);
    const s = ReleaseStore.open(hostRoot);
    const active = s.activeDigest("bakery");
    expect([a.site.digest, b.site.digest]).toContain(active);
    expect((await s.verifyAtRest("bakery", active!)).ok).toBe(true);
    // a busy one retried afterwards succeeds
    for (const [r, p] of [[ra, a], [rb, b]] as const) if (r.code === 3) expect(run(deployArgs(hostRoot, p)).status).toBe(0);
    expect(existsSync(path.join(hostRoot, "locks", "bakery.lock"))).toBe(false);
  });
});
