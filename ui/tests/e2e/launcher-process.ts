/**
 * Test helper: run the real development launcher (and therefore a real
 * conductor) as a child process with an isolated state directory under .dev/.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import path from "node:path";

export const ROOT = path.resolve(import.meta.dirname, "../../..");

export class LauncherProcess {
  readonly lines: string[] = [];
  origin = "";
  port = 0;
  private waiters: { re: RegExp; from: number; resolve: (l: string) => void }[] = [];
  readonly child: ChildProcessWithoutNullStreams;
  readonly stateDir: string;
  private constructor(child: ChildProcessWithoutNullStreams, stateDir: string) {
    this.child = child;
    this.stateDir = stateDir;
    let buf = "";
    child.stdout.on("data", (c: Buffer) => {
      buf += c.toString("utf8");
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        this.lines.push(line);
        for (const w of [...this.waiters]) {
          if (w.re.test(line)) {
            this.waiters.splice(this.waiters.indexOf(w), 1);
            w.resolve(line);
          }
        }
      }
    });
    child.stderr.on("data", (c: Buffer) => this.lines.push(`stderr: ${c.toString("utf8").trim()}`));
  }

  /** Wrap a launcher process spawned elsewhere (e.g. the M4 launcher from a worktree). */
  static attach(child: ChildProcessWithoutNullStreams, stateDirAbs: string): LauncherProcess {
    return new LauncherProcess(child, stateDirAbs);
  }

  static newStateDir(): string {
    return `.dev/t/${randomBytes(3).toString("hex")}`;
  }

  /** `port`: reuse the same origin across launcher restarts (so a page can reconnect in place). */
  static async start(stateDir: string, port?: number, extraArgs: string[] = []): Promise<LauncherProcess> {
    const { launcher, outcome } = await LauncherProcess.launch(stateDir, port, extraArgs);
    if (!outcome.startsWith("CONDUCTOR_READY")) throw new Error(`conductor failed: ${outcome}`);
    return launcher;
  }

  /** Start and report the outcome line (CONDUCTOR_READY or CONDUCTOR_FAILED <code>) without throwing. */
  /** `extraArgs`: e.g. ["--publishing-network", seed, "--bootstrap-url", url] (M5 tests). */
  static async launch(stateDir: string, port?: number, extraArgs: string[] = []): Promise<{ launcher: LauncherProcess; outcome: string }> {
    const args = ["scripts/launcher/main.ts", "--state-dir", stateDir, ...(port === undefined ? [] : ["--port", String(port)]), ...extraArgs];
    const child = spawn("node", args, { cwd: ROOT, stdio: ["pipe", "pipe", "pipe"] });
    const p = new LauncherProcess(child, path.join(ROOT, stateDir));
    const listening = await p.waitFor(/^LAUNCHER_LISTENING /, 30_000);
    p.origin = listening.split(" ")[1] ?? "";
    p.port = Number(new URL(p.origin).port);
    const outcome = await p.waitFor(/^CONDUCTOR_(READY|FAILED)/, 150_000);
    return { launcher: p, outcome };
  }

  waitFor(re: RegExp, timeoutMs: number, fromIndex = 0): Promise<string> {
    const existing = this.lines.slice(fromIndex).find((l) => re.test(l));
    if (existing !== undefined) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const w = { re, from: fromIndex, resolve };
      this.waiters.push(w);
      setTimeout(() => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) {
          this.waiters.splice(i, 1);
          reject(new Error(`timed out waiting for ${String(re)}`));
        }
      }, timeoutMs);
    });
  }

  /** The launch URL printed at startup (single use). */
  firstLaunchUrl(): string {
    const l = this.lines.find((x) => x.startsWith("LAUNCH_URL "));
    return l?.split(" ")[1] ?? "";
  }

  /** Press Enter in the launcher terminal and return the new launch URL. */
  async newLaunchUrl(): Promise<string> {
    const from = this.lines.length;
    this.child.stdin.write("\n");
    const l = await this.waitFor(/^LAUNCH_URL /, 5_000, from);
    return l.split(" ")[1] ?? "";
  }

  /** Lines safe to show in reports (launch URLs removed). */
  safeLog(): string[] {
    return this.lines.filter((l) => !l.startsWith("LAUNCH_URL"));
  }

  pids(): { pid: number; marker: string }[] {
    const f = path.join(this.stateDir, "pids.json");
    return existsSync(f) ? (JSON.parse(readFileSync(f, "utf8")) as { pid: number; marker: string }[]) : [];
  }

  async stop(signal: NodeJS.Signals = "SIGTERM"): Promise<string | null> {
    if (this.child.exitCode !== null) return null;
    const exited = new Promise<void>((r) => this.child.once("exit", () => r()));
    const from = this.lines.length;
    this.child.kill(signal);
    await exited;
    return this.lines.slice(from).find((l) => l.startsWith("LAUNCHER_STOPPED")) ?? null;
  }
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Raw HTTP request with full header control (Host, Origin, Content-Type). */
export function rawRequest(port: number, method: string, urlPath: string, headers: Record<string, string>, body?: string): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, method, path: urlPath, headers, setHost: !("Host" in headers) }, (res) => {
      let data = "";
      res.on("data", (c: Buffer) => (data += c.toString("utf8")));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: data }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}
