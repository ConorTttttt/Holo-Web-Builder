// @vitest-environment jsdom
/**
 * The ProjectRepository/AssetRepository contract against the REAL adapters
 * (ui/src/domain/holochain.ts), the REAL development launcher and a REAL
 * conductor. Run with `npm run test:contract` (not part of the unit run).
 *
 * The only substitution is transport plumbing: Node's fetch stands in for the
 * browser's, sending the same-origin `Origin` header a browser would send.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ASSET_REPOSITORY_CONTRACT, PROJECT_REPOSITORY_CONTRACT } from "../../src/domain/repository-contract";
import type { AssetRepository, ProjectRepository, Sha256Hex } from "../../src/domain/types";
import { isAlive, LauncherProcess, ROOT } from "../e2e/launcher-process";

let L: LauncherProcess;
let projects: ProjectRepository;
let assets: AssetRepository;

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const s = createServer();
    s.listen(0, "127.0.0.1", () => {
      const a = s.address();
      s.close(() => resolve(typeof a === "object" && a !== null ? a.port : 0));
    });
  });

beforeAll(async () => {
  L = await LauncherProcess.start(LauncherProcess.newStateDir(), await freePort());
  const nodeFetch = globalThis.fetch;
  const origin = L.origin;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    nodeFetch(new URL(String(input), origin), { ...init, headers: { ...(init?.headers as Record<string, string>), Origin: origin } })) as typeof fetch;
  const client = await import("../../src/launcher/client");
  const secret = new URL(L.firstLaunchUrl()).hash.slice("#launch=".length);
  const s = await client.establishSession(secret);
  if (!s.ok) throw new Error(`session: ${s.error.code}`);
  const repos = await import("../../src/domain/holochain");
  projects = repos.holochainProjectRepository;
  assets = repos.holochainAssetRepository;
}, 240_000);

afterAll(async () => {
  await L?.stop();
  for (const p of L?.pids() ?? []) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
});

describe("ProjectRepository contract: Holochain adapter, real launcher and conductor", () => {
  for (const c of PROJECT_REPOSITORY_CONTRACT) {
    it(c.name, async () => {
      await c.run(projects, (cond, msg) => expect(cond, msg).toBeTruthy());
    });
  }
  it(ASSET_REPOSITORY_CONTRACT.name, async () => {
    const png = new Uint8Array(readFileSync(path.join(ROOT, "ui/tests/fixtures/images/landscape.png")));
    const sha = createHash("sha256").update(png).digest("hex") as Sha256Hex;
    await ASSET_REPOSITORY_CONTRACT.run(projects, assets, png, sha, (cond, msg) => expect(cond, msg).toBeTruthy());
  });
});
