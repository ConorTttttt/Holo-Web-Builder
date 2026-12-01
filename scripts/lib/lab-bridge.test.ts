// M6 security boundary: a non-loopback bootstrap/relay is accepted ONLY for a local Docker
// lab bridge, ONLY when explicitly allowed (--lab-bridge / allowLabBridge), and the
// launcher additionally requires a synthetic test network. Everything else stays refused.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { isLabBridgeAddress, writeConductorConfig } from "./dev-runtime.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(path.join(tmpdir(), "owlab-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const cfg = (url: string, allowLabBridge?: boolean) => () =>
  writeConductorConfig({ dir: path.join(dir, "c"), adminPort: 1, adminOrigin: "x", bootstrapUrl: url, relayUrl: url, ...(allowLabBridge !== undefined ? { allowLabBridge } : {}) });

/** A real br-* address on this machine, if Docker has an up bridge right now. */
const bridge = Object.entries(networkInterfaces())
  .filter(([n]) => n.startsWith("br-"))
  .flatMap(([, a]) => a ?? [])
  .find((a) => a.family === "IPv4" && /^172\.(1[6-9]|2\d|3[01])\./.test(a.address))?.address;

describe("lab bridge allowance", () => {
  it.each(["8.8.8.8", "93.184.216.34", "10.0.0.1", "192.168.1.1", "172.32.0.1", "172.15.0.1", "169.254.169.254", "dev-test-bootstrap2.holochain.org", "172.31.255.254"])("%s is never a lab bridge (not a local br- address)", (h) => {
    expect(isLabBridgeAddress(h)).toBe(false);
  });

  it("without allowLabBridge, only loopback is accepted (unchanged behaviour)", () => {
    expect(cfg("http://127.0.0.1:9")).not.toThrow();
    expect(cfg("http://172.30.0.1:9")).toThrow(/loopback/);
    expect(cfg("https://dev-test-bootstrap2.holochain.org")).toThrow(/loopback/);
  });

  it("with allowLabBridge, a public or LAN address is still refused", () => {
    for (const u of ["https://dev-test-bootstrap2.holochain.org", "http://192.168.1.1:9", "http://172.29.250.1:9"]) expect(cfg(u, true), u).toThrow(/loopback/);
  });

  it.runIf(bridge !== undefined)("with allowLabBridge, a real local br- gateway is accepted and plaintext relay applies to it only", () => {
    const p = cfg(`http://${bridge}:9`, true)();
    const c = JSON.parse(readFileSync(p.configPath, "utf8")) as { network: { bootstrap_url: string; advanced: unknown } };
    expect(c.network.bootstrap_url).toBe(`http://${bridge}:9`);
    expect(c.network.advanced).toEqual({ irohTransport: { relayAllowPlainText: true } });
  });

  it("the launcher refuses a non-loopback bootstrap without --lab-bridge, and --lab-bridge without a test network", () => {
    const run = (extra: string[]) =>
      spawnSync(process.execPath, ["scripts/launcher/main.ts", "--state-dir", path.join(".dev", "t", "labarg-never-created"), ...extra], { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
    const seed = `openweb-publishing-test-${"a".repeat(32)}`;
    const a = run(["--publishing-network", seed, "--bootstrap-url", "http://172.30.0.1:9"]);
    expect(a.status).not.toBe(0);
    expect(a.stderr).toContain("--bootstrap-url must be a loopback http URL");
    const b = run(["--bootstrap-url", "http://172.30.0.1:9", "--lab-bridge"]);
    expect(b.status).not.toBe(0);
    expect(b.stderr).toContain("--bootstrap-url must be a loopback http URL");
    const c = run(["--publishing-network", seed, "--bootstrap-url", "http://192.168.1.1:9", "--lab-bridge"]);
    expect(c.status).not.toBe(0);
  });
});
