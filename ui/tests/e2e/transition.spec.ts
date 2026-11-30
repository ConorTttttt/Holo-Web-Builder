/**
 * Database transition (Milestone 3): a DNA change never reuses, resets or
 * deletes older development data. The launcher binds each data directory to
 * one DNA (state.json) and refuses any other, before anything is started or
 * written. Verified byte for byte.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "./fixtures";
import { isAlive, LauncherProcess, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(240_000);

/** SHA-256 of every file below `dir` (relative path → digest). */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const f of readdirSync(d)) {
      const p = path.join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else out[path.relative(dir, p)] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

async function expectRefused(stateDir: string): Promise<void> {
  const abs = path.join(ROOT, stateDir);
  const before = snapshot(abs);
  const { launcher, outcome } = await LauncherProcess.launch(stateDir);
  try {
    expect(outcome).toBe("CONDUCTOR_FAILED DNA_MISMATCH");
    expect(launcher.safeLog().join("\n")).toContain("refusing to use this data directory: it belongs to a different DNA (nothing was changed)");
    expect(launcher.pids()).toEqual([]); // no conductor or bootstrap was started
  } finally {
    await launcher.stop();
    for (const p of launcher.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  }
  const after = snapshot(abs);
  // launcher.log is the launcher's own append-only log; everything else is untouched.
  delete before["launcher.log"];
  delete after["launcher.log"];
  expect(after).toEqual(before);
}

test("a data directory recorded for another DNA is refused and left byte-identical", async () => {
  const stateDir = LauncherProcess.newStateDir();
  const abs = path.join(ROOT, stateDir);
  mkdirSync(path.join(abs, "c"), { recursive: true });
  writeFileSync(path.join(abs, "state.json"), JSON.stringify({ networkSeed: `openweb-dev-${"a".repeat(32)}`, dnaHash: "uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j" }, null, 2) + "\n");
  writeFileSync(path.join(abs, "c", "conductor-data-placeholder.sqlite3"), "previous milestone data (synthetic)\n");
  await expectRefused(stateDir);
});

test("a Milestone 2 data directory (conductor data, no recorded DNA) is refused and left byte-identical", async () => {
  const stateDir = LauncherProcess.newStateDir();
  const abs = path.join(ROOT, stateDir);
  mkdirSync(path.join(abs, "c", "ks"), { recursive: true });
  writeFileSync(path.join(abs, "state.json"), JSON.stringify({ networkSeed: `openweb-dev-${"b".repeat(32)}` }, null, 2) + "\n");
  writeFileSync(path.join(abs, "c", "authored.sqlite3"), "milestone 2 conductor database (synthetic)\n");
  await expectRefused(stateDir);
});

test("a fresh data directory is bound to the current DNA and reopens normally", async () => {
  const stateDir = LauncherProcess.newStateDir();
  const L = await LauncherProcess.start(stateDir);
  const state = JSON.parse(readFileSync(path.join(ROOT, stateDir, "state.json"), "utf8")) as { dnaHash: string };
  expect(state.dnaHash).toMatch(/^uhC0k[A-Za-z0-9_-]{48}$/);
  expect(state.dnaHash).not.toBe("uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j");
  expect(L.safeLog().join("\n")).toContain(`application data format (DNA) ${state.dnaHash}`);
  await L.stop();
  const again = await LauncherProcess.start(stateDir);
  await again.stop();
});
