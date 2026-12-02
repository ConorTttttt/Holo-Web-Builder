// @vitest-environment jsdom
/**
 * Milestone 5 architecture gate, real-process feasibility (SYNTHETIC data, isolated
 * `.dev/t/<id>` state directory, loopback-only bootstrap/relay).
 *
 *  1. The REAL, unmodified Milestone 4 launcher + pinned holochain 0.7.1 binary create
 *     a website with images and five revisions in a fresh data directory.
 *  2. Launcher stopped. The same binary is started on that data directory; the
 *     feasibility publishing hApp is installed for the SAME agent key; a release is
 *     committed. The website cell's full signed source chain (admin `dumpFullState`)
 *     must be identical before and after.
 *  3. Rollback: the unmodified M4 launcher is started again on that directory and must
 *     show exactly the same websites, revisions, contents and images.
 *
 * Run (pinned shell, after `npm run build:happ` and the experiment's build.sh):
 *   npx vitest run --config experiments/m5-publishing-feasibility/vitest.config.ts
 */
import { AdminWebsocket, AppWebsocket, decodeHashFromBase64, type CellId } from "@holochain/client";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { fixtureProject, opId, uuid, withImage } from "../../ui/src/domain/repository-contract";
import type { AssetRepository, ProjectRepository, ProjectRevision, RevisionMeta, Sha256Hex } from "../../ui/src/domain/types";
import { isAlive, LauncherProcess, ROOT } from "../../ui/tests/e2e/launcher-process";
import { freePort, LOOPBACK, startBootstrap, startConductor, stopManaged, waitForOutput, waitForTcp, writeConductorConfig, type ManagedProcess } from "../../scripts/lib/dev-runtime";

const HAPP = path.join(ROOT, "experiments/m5-publishing-feasibility/workdir/openweb_publishing_feasibility.happ");
const ADMIN_ORIGIN = "openweb-m5-feasibility";
const launchers: LauncherProcess[] = [];
const managed: ManagedProcess[] = [];

// Cleanup only for a failed run: anything still alive is stopped (never other processes).
afterAll(async () => {
  for (const m of managed) if (m.child.exitCode === null && m.child.signalCode === null) await stopManaged(m).catch(() => undefined);
  for (const L of launchers) {
    if (L.child.exitCode === null && L.child.signalCode === null) await L.stop().catch(() => undefined);
    for (const p of L.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  }
});

async function connectRepos(L: LauncherProcess): Promise<{ projects: ProjectRepository; assets: AssetRepository }> {
  const nodeFetch = globalThis.fetch;
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    nodeFetch(new URL(String(input), L.origin), { ...init, headers: { ...(init?.headers as Record<string, string>), Origin: L.origin } })) as typeof fetch;
  const client = await import("../../ui/src/launcher/client");
  const s = await client.establishSession(new URL(L.firstLaunchUrl()).hash.slice("#launch=".length));
  if (!s.ok) throw new Error(`session: ${s.error.code}`);
  const repos = await import("../../ui/src/domain/holochain");
  return { projects: repos.holochainProjectRepository, assets: repos.holochainAssetRepository };
}

function ok<T>(r: { ok: true; value: T } | { ok: false; error: { code: string } }): T {
  if (!r.ok) throw new Error(`repository error ${r.error.code}`);
  return r.value;
}

/** Stable serialization (bytes as hex). */
function canon(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x instanceof Uint8Array ? Buffer.from(x).toString("hex") : x));
}

/**
 * Entry content in canonical order. Needed because the admin dump re-serializes a
 * CapGrant's listed functions (a set) in arbitrary order; the stored entry itself is
 * fixed by the entry hash inside the signed action, which is compared exactly.
 */
function canonEntry(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (x instanceof Uint8Array) return Buffer.from(x).toString("hex");
    if (Array.isArray(x)) return x.map(norm).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    if (x !== null && typeof x === "object") return Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, y]) => [k, norm(y)]));
    return x;
  };
  return JSON.stringify(norm(v));
}

function dirBytes(p: string): number {
  const st = statSync(p);
  return st.isDirectory() ? readdirSync(p).reduce((n, f) => n + dirBytes(path.join(p, f)), 0) : st.size;
}

interface Snapshot {
  revisions: RevisionMeta[];
  contents: ProjectRevision[];
  image: string;
}

async function snapshot(projects: ProjectRepository, assets: AssetRepository): Promise<Snapshot> {
  const list = ok(await projects.list());
  expect(list.length).toBe(1);
  const revisions = ok(await projects.listRevisions(list[0]!.id));
  const contents: ProjectRevision[] = [];
  for (const r of revisions) contents.push(ok(await projects.loadRevision(list[0]!.id, r.id)));
  const withAsset = contents.find((c) => c.assets.length > 0)!;
  const img = ok(await assets.get(withAsset.assets[0]!));
  return { revisions, contents, image: createHash("sha256").update(img.data).digest("hex") };
}

it("an M4 data directory keeps its complete signed history when a publishing app is added, and M4 still opens it afterwards", async () => {
  const stateDir = LauncherProcess.newStateDir();
  const port = await freePort();

  // ---- 1. Milestone 4 creates the data, through its real launcher and adapters.
  const L1 = await LauncherProcess.start(stateDir, port);
  launchers.push(L1);
  const { projects, assets } = await connectRepos(L1);
  const png = new Uint8Array(readFileSync(path.join(ROOT, "ui/tests/fixtures/images/landscape.png")));
  const sha = createHash("sha256").update(png).digest("hex") as Sha256Hex;
  const stored = ok(await assets.put({ data: png, mime: "image/png", sha256: sha }));
  const created = ok(await projects.create({ siteId: uuid(), name: "Synthetic Bakery", first: { project: fixtureProject("Version 1"), assets: [], opId: opId() } }));
  let parent = created.summary.latestRevision;
  for (const [i, h] of ["Version 2", "Version 3", "Version 4", "Version 5"].entries()) {
    const withImg = i === 1;
    const out = ok(
      await projects.saveRevision({
        projectId: created.summary.id,
        expectedParent: parent,
        name: "Synthetic Bakery",
        project: withImg ? withImage(sha, h) : fixtureProject(h),
        assets: withImg ? [{ sha256: sha, locator: stored.locator }] : [],
        opId: opId(),
      }),
    );
    parent = out.revision.id;
  }
  const m4 = await snapshot(projects, assets);
  expect(m4.revisions.length).toBe(5);
  await L1.stop();
  const state = JSON.parse(readFileSync(path.join(ROOT, stateDir, "state.json"), "utf8")) as { dnaHash: string; networkSeed: string };
  const passphrase = readFileSync(path.join(ROOT, stateDir, "keystore-passphrase"), "utf8").trim();

  // ---- 2. "Upgrade": same data directory, same binary, add the publishing app.
  const bsPort = await freePort();
  const bootstrap = startBootstrap(path.join(ROOT, stateDir), bsPort, await freePort());
  managed.push(bootstrap);
  await waitForTcp(bsPort, 20_000);
  const local = `http://${LOOPBACK}:${bsPort}`;
  const adminPort = await freePort();
  const paths = writeConductorConfig({ dir: path.join(ROOT, stateDir, "c"), adminPort, adminOrigin: ADMIN_ORIGIN, bootstrapUrl: local, relayUrl: local });
  // Optional: run the upgrade phase with another conductor binary (advisory candidate),
  // so the data is created by the pinned binary and reopened afterwards by the pinned M4 launcher.
  const savedPath = process.env.PATH;
  const phase2Bin = process.env.M5_PHASE2_BIN_DIR;
  if (phase2Bin) process.env.PATH = `${path.resolve(ROOT, phase2Bin)}:${savedPath}`;
  const conductor = startConductor(paths, passphrase);
  process.env.PATH = savedPath;
  const { readlinkSync } = await import("node:fs");
  const phase2Exe = readlinkSync(`/proc/${conductor.child.pid}/exe`);
  managed.push(conductor);
  await waitForOutput(conductor, "Conductor ready.", 120_000);
  const admin = await AdminWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${adminPort}`), wsClientOptions: { origin: ADMIN_ORIGIN }, defaultTimeout: 60_000 });
  const apps = await admin.listApps({});
  const web = apps.find((a) => a.installed_app_id === "openweb_studio")!;
  const webCell = web.cell_info["site_builder"]![0]!;
  if (webCell.type !== "provisioned") throw new Error("no website cell");
  const webCellId: CellId = webCell.value.cell_id;
  const dump = async (c: CellId): Promise<string[]> =>
    (await admin.dumpFullState({ cell_id: c })).source_chain_dump.records.map((r) => canon([r.action_address, r.signature, r.action]) + " " + canonEntry(r.entry));
  const chainBefore = await dump(webCellId);

  await admin.installApp({
    source: { type: "path", value: HAPP },
    agent_key: web.agent_pub_key,
    installed_app_id: "openweb_publishing_feasibility",
    network_seed: `openweb-publishing-test-${uuid()}`,
  });
  await admin.enableApp({ installed_app_id: "openweb_publishing_feasibility" });
  const pubInfo = (await admin.listApps({})).find((a) => a.installed_app_id === "openweb_publishing_feasibility")!;
  const pubCell = pubInfo.cell_info["publishing"]![0]!;
  if (pubCell.type !== "provisioned") throw new Error("no publishing cell");
  const pubCellId: CellId = pubCell.value.cell_id;
  expect(Buffer.from(pubInfo.agent_pub_key).equals(Buffer.from(web.agent_pub_key))).toBe(true);
  expect(Buffer.from(pubCellId[0]).equals(Buffer.from(webCellId[0]))).toBe(false);

  await admin.authorizeSigningCredentials(pubCellId, { type: "listed", value: [["pubfeas", "publish"], ["pubfeas", "get_release"]] });
  const { port: appPort } = await admin.attachAppInterface({ allowed_origins: ADMIN_ORIGIN, installed_app_id: "openweb_publishing_feasibility" });
  const { token } = await admin.issueAppAuthenticationToken({ installed_app_id: "openweb_publishing_feasibility", single_use: true, expiry_seconds: 30 });
  const app = await AppWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${appPort}`), token, wsClientOptions: { origin: ADMIN_ORIGIN }, defaultTimeout: 60_000 });
  const digest = Buffer.from(readFileSync(path.join(ROOT, "ui/tests/fixtures/exports/synthetic-bakery.manifest-digest.txt"), "utf8").trim(), "hex");
  const rev3 = m4.revisions[2]!.id;
  const out = (await app.callZome({
    role_name: "publishing",
    zome_name: "pubfeas",
    fn_name: "publish",
    payload: {
      op_id: "op00000000000000000001",
      private_site_id: "3b0d6c1e-8f4a-4c2b-9e7d-5a1f0c3b2d4e",
      private_revision: decodeHashFromBase64(rev3),
      expected_previous: null,
      manifest_digest: new Uint8Array(digest),
      fail_after: null,
    },
  })) as { release: Uint8Array };
  const rel = (await app.callZome({ role_name: "publishing", zome_name: "pubfeas", fn_name: "get_release", payload: out.release })) as { author: Uint8Array } | null;
  expect(rel).not.toBeNull();
  expect(Buffer.from(rel!.author).equals(Buffer.from(web.agent_pub_key))).toBe(true);
  const chainAfter = await dump(webCellId);
  expect(chainAfter).toEqual(chainBefore);
  const pubChain = await dump(pubCellId);
  await app.client.close();
  // Revoke the signing grant this test created (never leave live grants behind).
  const grants = await admin.listCapabilityGrants({ installed_app_id: "openweb_publishing_feasibility", include_revoked: false });
  for (const [cellId, infos] of grants) for (const g of infos) await admin.revokeZomeCallCapability({ action_hash: g.action_hash, cell_id: cellId });
  const left = await admin.listCapabilityGrants({ installed_app_id: "openweb_publishing_feasibility", include_revoked: false });
  expect(left.reduce((n, [, infos]) => n + infos.length, 0)).toBe(0);
  await admin.client.close();
  await stopManaged(conductor);
  await stopManaged(bootstrap);

  // ---- 3. Rollback: the unmodified M4 launcher opens the same directory.
  const L2 = await LauncherProcess.start(stateDir, port);
  launchers.push(L2);
  const again = await connectRepos(L2);
  const after = await snapshot(again.projects, again.assets);
  expect(after.revisions).toEqual(m4.revisions);
  expect(canon(after.contents)).toBe(canon(m4.contents));
  expect(after.image).toBe(m4.image);
  await L2.stop();

  const report = {
    stateDir,
    phase2Binary: phase2Bin ?? "pinned",
    phase2Exe,
    m4DnaBundleHash: state.dnaHash,
    websiteCellDna: Buffer.from(webCellId[0]).toString("base64url"),
    publishingCellDna: Buffer.from(pubCellId[0]).toString("base64url"),
    websiteSignedRecords: chainBefore.length,
    publishingSignedRecords: pubChain.length,
    revisions: m4.revisions.length,
    dataDirBytes: dirBytes(path.join(ROOT, stateDir, "c")),
    m4LauncherAfterRollback: L2.safeLog().filter((l) => /CONDUCTOR_|installed|error|fail/i.test(l)),
  };
  mkdirSync(path.join(ROOT, ".dev/logs/m5"), { recursive: true }); // fresh checkouts have no log directory yet
  writeFileSync(path.join(ROOT, `.dev/logs/m5/feasibility-real${phase2Bin ? "-candidate" : ""}.json`), JSON.stringify(report, null, 2) + "\n");
}, 600_000);
