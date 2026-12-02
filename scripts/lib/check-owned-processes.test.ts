/**
 * verify-m6 step 33: the leaked-process check is scoped to ONE checkout. Decoy processes (plain
 * `/usr/bin/sleep` (not a multi-call coreutils, which dispatches on argv[0]) with a rewritten argv[0], started and killed by this test only) stand in for a leaked
 * conductor and bootstrap of the checkout under test, and for a conductor of another installation.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(import.meta.dirname, "check-owned-processes.sh");
const decoys: ChildProcess[] = [];
const dirs: string[] = [];

/** A long-sleeping process whose command line reads like `argv0`, optionally in `cwd`. */
async function decoy(argv0: string, cwd?: string): Promise<ChildProcess> {
  const c = spawn("bash", ["-c", 'exec -a "$0" /usr/bin/sleep 120', argv0], { cwd, stdio: "ignore" });
  decoys.push(c);
  // Wait until the exec has happened and /proc shows the rewritten command line.
  for (let i = 0; i < 200; i++) {
    try {
      if (readFileSync(`/proc/${c.pid}/cmdline`, "utf8").startsWith(argv0)) return c;
    } catch {
      /* not there yet */
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("decoy did not start");
}
function check(root: string): { code: number; out: string } {
  const r = spawnSync("bash", [SCRIPT, root], { encoding: "utf8" });
  return { code: r.status ?? -1, out: r.stdout };
}
function fakeCheckout(name: string): string {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "owcheck-")));
  dirs.push(base);
  const root = path.join(base, name);
  mkdirSync(path.join(root, ".dev/t/leak/c"), { recursive: true });
  return root;
}

afterEach(() => {
  for (const c of decoys.splice(0)) c.kill("SIGKILL");
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe("check-owned-processes (verify-m6 step 33)", () => {
  it("passes when nothing of this checkout runs, even while another installation's conductor runs", async () => {
    const mine = fakeCheckout("openweb-studio");
    const other = fakeCheckout("openweb-studio-other");
    await decoy(`holochain --piped -c ${other}/.dev/dna-x/c/conductor-config.yaml`);
    expect(check(mine).code).toBe(0);
  });

  it("detects a leaked conductor of this checkout (path with spaces included)", async () => {
    const mine = fakeCheckout("open web studio");
    const leaked = await decoy(`holochain --piped -c ${mine}/.dev/t/leak/c/conductor-config.yaml`);
    const r = check(mine);
    expect(r.code).toBe(1);
    expect(r.out).toContain(String(leaked.pid));
  });

  it("detects a leaked bootstrap server by its working directory (its command line has no path)", async () => {
    const mine = fakeCheckout("openweb-studio");
    const leaked = await decoy("kitsune2-bootstrap-srv --listen 127.0.0.1:1 --quic-bind-addr 127.0.0.1:2", mine);
    const r = check(mine);
    expect(r.code).toBe(1);
    expect(r.out).toContain(String(leaked.pid));
  });

  it("does not treat a sibling directory with the same prefix as this checkout", async () => {
    const mine = fakeCheckout("openweb-studio");
    await decoy(`caddy run --config ${mine}-canonical/.dev/caddy/Caddyfile`);
    expect(check(mine).code).toBe(0);
  });

  it("never signals processes (read-only)", () => {
    expect(spawnSync("grep", ["-cE", "\\bkill\\b|pkill", SCRIPT], { encoding: "utf8" }).stdout.trim()).toBe("0");
  });
});
