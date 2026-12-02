/**
 * IMP-0L research prototype: a deliberately hostile "import process" used to test the host.
 * The behaviour is chosen by the request's `source` (it has no environment to read).
 * Observations are reported back as diagnostics of a well-formed "rejected" response.
 */
import { spawn } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { frame, unframe } from "./protocol.ts";

const chunks: Buffer[] = [];
process.stdin.on("data", (c: Buffer) => chunks.push(c));
process.stdin.on("end", async () => {
  const f = unframe(new Uint8Array(Buffer.concat(chunks)), 64 << 20);
  const h = f?.header as { attempt: string; source: string };
  const mode = h.source.replace(/\.html$/, "");
  const say = (obs: Record<string, string>) =>
    process.stdout.write(
      frame({ v: 1, attempt: h.attempt, state: "rejected", truncated: false, backupBytes: 0,
        diagnostics: Object.entries(obs).map(([k, v]) => ({ code: "PROBE", disposition: "unsafe", feature: k.slice(0, 80), reason: v.slice(0, 400) })) }),
      () => process.exit(0),
    );
  const tryIt = async (fn: () => unknown | Promise<unknown>): Promise<string> => {
    try {
      await fn();
      return "ALLOWED";
    } catch (e) {
      return `denied (${(e as NodeJS.ErrnoException).code ?? (e as Error).name})`;
    }
  };
  const tcp = (host: string, port: number) =>
    new Promise<string>((resolve) => {
      const s = connect({ host, port, timeout: 2000 });
      s.on("connect", () => (s.destroy(), resolve("CONNECTED")));
      s.on("error", (e: NodeJS.ErrnoException) => resolve(`refused (${e.code})`));
      s.on("timeout", () => (s.destroy(), resolve("timeout")));
    });
  switch (mode) {
    case "escape":
      return say({
        env: `keys=${Object.keys(process.env).length}`,
        "read /etc/hostname": await tryIt(() => readFileSync("/etc/hostname")),
        "list /home": await tryIt(() => readdirSync("/home")),
        "read owner conductor dir": await tryIt(() => readFileSync("/mnt/holochain/openweb-studio/package.json")),
        "write cwd": await tryIt(() => writeFileSync("x.txt", "x")),
        "write /tmp": await tryIt(() => writeFileSync("/tmp/owimport-probe.txt", "x")),
        "spawn process": await tryIt(() => spawn("true")),
        "eval string": await tryIt(() => new Function("return 1")()),
        "tcp 1.1.1.1:443": await tcp("1.1.1.1", 443),
        "tcp 127.0.0.1 (owner bootstrap)": await tcp("127.0.0.1", 35709),
      });
    case "spin":
      for (;;);
    case "alloc": {
      const keep: Buffer[] = [];
      for (;;) keep.push(Buffer.alloc(16 << 20, 1));
    }
    case "heap": {
      const keep: number[][] = [];
      for (;;) keep.push(new Array(1 << 20).fill(1));
    }
    case "flood":
      for (;;) if (!process.stdout.write(Buffer.alloc(1 << 20, 65))) await new Promise((r) => process.stdout.once("drain", r));
    case "garbage":
      return process.stdout.write(Buffer.from([0, 0, 0, 5, 1, 2, 3, 4, 5]), () => process.exit(0));
    case "stale":
      return process.stdout.write(frame({ v: 1, attempt: "A".repeat(22), state: "rejected", truncated: false, backupBytes: 0, diagnostics: [] }), () => process.exit(0));
    case "smuggle":
      return process.stdout.write(frame({ v: 1, attempt: h.attempt, state: "rejected", truncated: false, backupBytes: 0, diagnostics: [{ code: "X", disposition: "unsafe", feature: "f", reason: "<img src=x onerror=alert(1)>", html: "<b>" }] }), () => process.exit(0));
    case "fake-backup": {
      const junk = new TextEncoder().encode("PK\u0003\u0004 not a backup");
      return process.stdout.write(frame({ v: 1, attempt: h.attempt, state: "ready", truncated: false, backupBytes: junk.length, diagnostics: [] }, junk), () => process.exit(0));
    }
    case "descendants": {
      // Only meaningful when the permission model is disabled for this probe (host option).
      spawn("sleep", ["6001"], { detached: true, stdio: "ignore" }).unref();
      spawn("bash", ["-c", "sleep 6002 & disown; sleep 6003"], { detached: true, stdio: "ignore" }).unref();
      for (;;);
    }
    case "crash":
      process.abort();
  }
});
