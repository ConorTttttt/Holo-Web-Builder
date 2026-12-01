// Tests for scripts/lib/verify-harness.sh: the shared step harness of every verify-*.sh.
// M5 regression: verify-m5.sh exited 0 although step 21 had failed (the old per-script
// step() recorded exit codes but nothing combined them). These tests drive the real
// harness with synthetic steps and assert the overall exit status and the evidence.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const repo = path.resolve(import.meta.dirname, "../..");
const harness = path.join(repo, "scripts/lib/verify-harness.sh");
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

interface Run {
  code: number | null;
  stdout: string;
  runDir: string;
  summary: string[][];
  result: string;
}

/** Run `body` (bash using step/advisory/skip/verify_finish) in a throwaway git repo. */
function run(body: string, root?: string, env: Record<string, string> = {}): Run & { root: string } {
  const dir = root ?? mkdtempSync(path.join(tmpdir(), "verify-harness-"));
  if (root === undefined) {
    dirs.push(dir);
    execFileSync("git", ["init", "-q", dir]);
    execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "t"]);
  }
  const script = path.join(dir, "v.sh");
  writeFileSync(script, `set -uo pipefail\ncd "${dir}"\nVERIFY_NAME=t VERIFY_LOG_ROOT=logs source "${harness}"\n${body}\n`);
  // Never inherit the harness settings of an enclosing verification run (verify-m5.sh runs
  // this test with VERIFY_REQUIRE_CLEAN=1, which would refuse these throwaway repos).
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VERIFY_")));
  const r = spawnSync("bash", [script], { encoding: "utf8", env: { ...inherited, ...env } });
  const latest = path.join(dir, "logs/t/LATEST");
  const runDir = existsSync(latest) ? path.join(dir, "logs/t", readFileSync(latest, "utf8").trim()) : "";
  const read = (f: string): string => (runDir !== "" && existsSync(path.join(runDir, f)) ? readFileSync(path.join(runDir, f), "utf8") : "");
  return {
    root: dir,
    code: r.status,
    stdout: r.stdout + r.stderr,
    runDir,
    summary: read("summary.tsv").trim().split("\n").slice(1).filter(Boolean).map((l) => l.split("\t")),
    result: read("result.txt"),
  };
}
const statuses = (r: Run): string[] => r.summary.map((row) => `${row[0]}:${row[1]}:${row[2]}`);

describe("verify harness", () => {
  it("passes only when every required step passes", () => {
    const r = run("step 01-a true\nstep 02-b true\nverify_finish");
    expect(r.code).toBe(0);
    expect(statuses(r)).toEqual(["01-a:required:PASS", "02-b:required:PASS"]);
    expect(r.result.split("\n")[0]).toBe("PASS");
  });

  it("M5 regression: a failed required step makes the run fail even when later steps and a rerun pass", () => {
    const r = run(
      "step 20-before true\nstep 21-feasibility bash -c 'echo boom; exit 1'\nstep 22-after true\nstep 21b-feasibility-rerun true\nverify_finish",
    );
    expect(r.code).toBe(1);
    expect(statuses(r)).toEqual([
      "20-before:required:PASS",
      "21-feasibility:required:FAIL",
      "22-after:required:PASS",
      "21b-feasibility-rerun:required:PASS",
    ]);
    expect(r.result).toMatch(/^FAIL\nrequired: 3 passed, 1 failed, 0 skipped/);
    expect(r.result).toContain("failed: 21-feasibility");
    // the failure output is preserved
    expect(readFileSync(path.join(r.runDir, "21-feasibility.log"), "utf8")).toContain("boom");
  });

  it("keeps running after a failure (every step is evidenced)", () => {
    const r = run("step 01 false\nstep 02 bash -c 'echo ran > marker'\nverify_finish");
    expect(r.code).toBe(1);
    expect(existsSync(path.join(r.root, "marker"))).toBe(true);
  });

  it("advisory findings are recorded but never fail the run", () => {
    const r = run("step 01 true\nadvisory 02-audit bash -c 'echo 11 advisories; exit 1'\nverify_finish");
    expect(r.code).toBe(0);
    expect(statuses(r)).toEqual(["01:required:PASS", "02-audit:advisory:ADVISORY"]);
    expect(r.result).toContain("advisory: 0 passed, 1 reported findings, 0 skipped");
  });

  it("an advisory step cannot hide a required failure", () => {
    const r = run("step 01 false\nadvisory 02 true\nverify_finish");
    expect(r.code).toBe(1);
  });

  it("a skipped required step (exit 77 or skip) makes the run INCOMPLETE, not PASS", () => {
    const a = run("step 01 true\nstep 02 bash -c 'exit 77'\nverify_finish");
    expect(a.code).toBe(2);
    expect(statuses(a)).toContain("02:required:SKIP");
    expect(a.result.split("\n")[0]).toBe("INCOMPLETE");
    const b = run("step 01 true\nskip 02-edgenode 'image not pulled'\nverify_finish");
    expect(b.code).toBe(2);
    expect(readFileSync(path.join(b.runDir, "02-edgenode.log"), "utf8")).toContain("image not pulled");
  });

  it("an advisory skip does not make the run incomplete", () => {
    const r = run("step 01 true\nadvisory 02 bash -c 'exit 77'\nverify_finish");
    expect(r.code).toBe(0);
    expect(statuses(r)).toContain("02:advisory:SKIP");
  });

  it("a run with no required steps is never PASS", () => {
    expect(run("verify_finish").code).toBe(2);
  });

  it("a script that ends without verify_finish is ABORTED (non-zero), even via exit 0", () => {
    const r = run("step 01 true\nexit 0\nverify_finish");
    expect(r.code).toBe(3);
    expect(r.result).toMatch(/^ABORTED/);
    const missing = run("step 01 true");
    expect(missing.code).toBe(3);
  });

  it("refuses duplicate step names (they would overwrite evidence)", () => {
    const r = run("step 01 bash -c 'echo first'\nstep 01 true\nverify_finish");
    expect(r.code).toBe(1);
    expect(readFileSync(path.join(r.runDir, "01.log"), "utf8")).toContain("first");
  });

  it("a command that cannot be executed is a failure", () => {
    expect(run("step 01 /nonexistent/command\nverify_finish").code).toBe(1);
  });

  it("never deletes an earlier run: a rerun gets its own directory", () => {
    const first = run("step 01 bash -c 'echo original failure; exit 1'\nverify_finish");
    expect(first.code).toBe(1);
    const second = run("step 01 true\nverify_finish", first.root);
    expect(second.code).toBe(0);
    expect(second.runDir).not.toBe(first.runDir);
    expect(readFileSync(path.join(first.runDir, "01.log"), "utf8")).toContain("original failure");
    expect(readdirSync(path.join(first.root, "logs/t")).filter((n) => n !== "LATEST")).toHaveLength(2);
  });

  it("records the git state, and VERIFY_REQUIRE_CLEAN refuses a dirty tree", () => {
    const r = run("step 01 true\nverify_finish");
    const state = readFileSync(path.join(r.runDir, "git-state.txt"), "utf8");
    expect(state).toMatch(/head: [0-9a-f]{40}/);
    // v.sh itself is untracked, so this tree is dirty
    expect(state).toContain("clean_at_start: no");
    expect(r.runDir).toMatch(/-dirty$/);
    const refused = run("step 01 true\nverify_finish", r.root, { VERIFY_REQUIRE_CLEAN: "1" });
    expect(refused.code).not.toBe(0);
    expect(refused.stdout).toContain("uncommitted changes");
  });
});

describe("repository verify scripts", () => {
  const scripts = readdirSync(path.join(repo, "scripts")).filter((n) => /^verify-.*\.sh$/.test(n));
  it.each(scripts)("%s uses the shared harness and finishes through it", (name) => {
    const s = readFileSync(path.join(repo, "scripts", name), "utf8");
    expect(s).toMatch(/^VERIFY_NAME=[\w-]+ source scripts\/lib\/verify-harness\.sh$/m);
    expect(s.trimEnd().endsWith("verify_finish")).toBe(true);
    expect(s).not.toMatch(/^step\(\)/m); // no private copy of the old step()
    expect(s).not.toMatch(/rm -rf "\$OUT"/); // never delete earlier evidence
    expect(s).not.toMatch(/; true'$/m); // no swallowed exit codes
  });
});
