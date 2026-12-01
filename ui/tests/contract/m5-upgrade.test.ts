/**
 * Milestone 5: non-destructive upgrade and rollback against the ORIGINAL Milestone 4
 * launcher (code from tag `m4-portability-and-export`, run from a git worktree in
 * .dev/m4-launcher) and the pinned holochain 0.7.1 binary. SYNTHETIC data, isolated
 * state directories, loopback only. Nothing is ever uninstalled or reset.
 *
 *  1. M4 creates a website with an image and 5 revisions.
 *  2. The M5 launcher opens the same directory: installs the publishing app for the
 *     same agent, records a release; websites, revisions, contents and image unchanged;
 *     the website cell's full signed chain is identical (admin dump, in memory only).
 *  3. Repeated start: no second install. Partial installs recover (app disabled before
 *     enable; publishing.json written but app not installed).
 *  4. Rollback: the M4 launcher reopens the directory with identical data.
 *  5. Publishing disabled: the editor API keeps working; re-enabled: release intact.
 */
import { AdminWebsocket, type CellId } from "@holochain/client";
import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { freePort, LOOPBACK, startConductor, stopManaged, waitForOutput, writeConductorConfig } from "../../../scripts/lib/dev-runtime.ts";
import { isAlive, LauncherProcess, ROOT } from "../e2e/launcher-process";

const WT = path.join(ROOT, ".dev/m4-launcher");
const launched: LauncherProcess[] = [];
type Api = (p: string, body: unknown) => Promise<{ ok: boolean; value?: unknown; error?: { code: string } }>;

beforeAll(() => {
  if (!existsSync(WT)) execFileSync("git", ["worktree", "add", "--detach", WT, "m4-portability-and-export"], { cwd: ROOT, stdio: "ignore" });
  if (!existsSync(path.join(WT, "node_modules"))) symlinkSync(path.join(ROOT, "node_modules"), path.join(WT, "node_modules"));
  if (existsSync(path.join(ROOT, "ui/node_modules")) && !existsSync(path.join(WT, "ui/node_modules"))) symlinkSync(path.join(ROOT, "ui/node_modules"), path.join(WT, "ui/node_modules"));
  // The M4 launcher needs a built UI and the (unchanged) website hApp + DNA.
  cpSync(path.join(ROOT, "ui/dist"), path.join(WT, "ui/dist"), { recursive: true });
  mkdirSync(path.join(WT, "dnas/site_builder/workdir"), { recursive: true });
  copyFileSync(path.join(ROOT, "workdir/openweb_studio.happ"), path.join(WT, "workdir/openweb_studio.happ"));
  copyFileSync(path.join(ROOT, "dnas/site_builder/workdir/site_builder.dna"), path.join(WT, "dnas/site_builder/workdir/site_builder.dna"));
  const m4Head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: WT, encoding: "utf8" }).trim();
  const tag = execFileSync("git", ["rev-parse", "m4-portability-and-export^{commit}"], { cwd: ROOT, encoding: "utf8" }).trim();
  expect(m4Head).toBe(tag);
});

afterAll(async () => {
  for (const L of launched) {
    if (L.child.exitCode === null && L.child.signalCode === null) await L.stop().catch(() => undefined);
    for (const p of L.pids()) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  }
});

/** Start the ORIGINAL M4 launcher from the worktree (its own .dev is inside ours). */
async function startM4(stateRel: string): Promise<LauncherProcess> {
  const child = spawn("node", [path.join(WT, "scripts/launcher/main.ts"), "--state-dir", stateRel], { cwd: WT, stdio: ["pipe", "pipe", "pipe"] });
  const L = LauncherProcess.attach(child, path.join(WT, stateRel));
  const line = await L.waitFor(/^LAUNCHER_LISTENING /, 30_000);
  L.origin = line.split(" ")[1] ?? "";
  const out = await L.waitFor(/^CONDUCTOR_(READY|FAILED)/, 150_000);
  expect(out).toBe("CONDUCTOR_READY");
  launched.push(L);
  return L;
}
async function startM5(stateFromRoot: string, extra: string[] = []): Promise<LauncherProcess> {
  const L = await LauncherProcess.start(stateFromRoot, undefined, extra);
  launched.push(L);
  return L;
}
async function session(L: LauncherProcess): Promise<Api> {
  const secret = new URL(await L.newLaunchUrl()).hash.slice("#launch=".length);
  const r = await fetch(`${L.origin}/api/session`, { method: "POST", headers: { "Content-Type": "application/json", Origin: L.origin }, body: JSON.stringify({ launchSecret: secret }) });
  const token = ((await r.json()) as { value: { sessionToken: string } }).value.sessionToken;
  return async (p, body) => {
    const res = await fetch(`${L.origin}${p}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: L.origin, Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
    return (await res.json()) as { ok: boolean; value?: unknown; error?: { code: string } };
  };
}
const op = (): string => randomBytes(16).toString("base64url");
const project = (text: string, image?: string): unknown => ({
  assets: [],
  styles: [],
  pages: [
    {
      frames: [
        {
          component: {
            type: "wrapper",
            components: [
              { type: "ow-heading", tagName: "h1", components: [{ type: "textnode", content: text }] },
              ...(image === undefined ? [] : [{ type: "ow-image", attributes: { "data-ow": "image", role: "img", "aria-label": "Photo", "data-asset": image } }]),
            ],
          },
        },
      ],
      type: "main",
    },
  ],
  symbols: [],
  dataSources: [],
});

interface Snapshot {
  sites: unknown;
  revisions: unknown;
  contents: unknown[];
  image: string;
}
async function snapshot(api: Api): Promise<Snapshot> {
  const sites = (await api("/api/sites/list", {})).value as { site: string }[];
  const site = sites[0]?.site as string;
  const revisions = (await api("/api/revisions/list", { site })).value as { revision: string }[];
  const contents: unknown[] = [];
  for (const r of revisions) contents.push((await api("/api/revisions/load", { site, revision: r.revision })).value);
  const withImg = contents.find((c) => ((c as { assets: unknown[] }).assets ?? []).length > 0) as { assets: { asset: string }[] };
  const img = (await api("/api/assets/get", { asset: withImg.assets[0]?.asset })).value as { dataBase64: string };
  return { sites, revisions, contents, image: createHash("sha256").update(img.dataBase64).digest("hex") };
}

interface ChainRecord {
  key: string;
  /** "CapGrant" for a grant create, "Delete" for a delete, else the action type / entry type. */
  kind: string;
}
/**
 * Every launcher start (M4 or M5) appends a session CapGrant and, on stop, its Delete to
 * the website chain. Anything else appended would be a change made by publishing.
 */
function expectPrefixPlusGrantLifecycle(before: ChainRecord[], after: ChainRecord[]): void {
  expect(after.slice(0, before.length).map((r) => r.key)).toEqual(before.map((r) => r.key)); // unchanged, byte for byte
  for (const r of after.slice(before.length)) expect(["CapGrant", "Delete"]).toContain(r.kind);
}

/** The website cell's full signed chain, read with the launcher STOPPED (in memory only). */
async function websiteChain(stateAbs: string): Promise<ChainRecord[]> {
  const adminPort = await freePort();
  const dead = `http://${LOOPBACK}:${await freePort()}`;
  const c = startConductor(writeConductorConfig({ dir: path.join(stateAbs, "c"), adminPort, adminOrigin: "m5-upgrade-test", bootstrapUrl: dead, relayUrl: dead }), readFileSync(path.join(stateAbs, "keystore-passphrase"), "utf8").trim());
  try {
    await waitForOutput(c, "Conductor ready.", 120_000);
    const admin = await AdminWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${adminPort}`), wsClientOptions: { origin: "m5-upgrade-test" }, defaultTimeout: 60_000 });
    const app = (await admin.listApps({})).find((a) => a.installed_app_id === "openweb_studio");
    const cell = app?.cell_info["site_builder"]?.[0];
    if (cell === undefined || cell.type !== "provisioned") throw new Error("no website cell");
    const recs = (await admin.dumpFullState({ cell_id: cell.value.cell_id as CellId })).source_chain_dump.records;
    const norm = (x: unknown): unknown => {
      if (x instanceof Uint8Array) return Buffer.from(x).toString("hex");
      if (Array.isArray(x)) return x.map(norm).sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
      if (x !== null && typeof x === "object") return Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, norm(v)]));
      return x;
    };
    const exact = (v: unknown): string => JSON.stringify(v, (_k, x) => (x instanceof Uint8Array ? Buffer.from(x).toString("hex") : x));
    const out = recs.map((r) => {
      const a = r.action as unknown as { data?: { type?: string } };
      const e = r.entry as unknown as { entry_type?: string } | null;
      const kind = e?.entry_type === "CapGrant" ? "CapGrant" : String(a.data?.type ?? "");
      return { key: `${exact([r.action_address, r.signature, r.action])} ${JSON.stringify(norm(r.entry))}`, kind };
    });
    await admin.client.close();
    return out;
  } finally {
    await stopManaged(c);
  }
}

it("an M4 installation upgrades to M5 publishing without changing its signed history, and M4 still opens it", async () => {
  const id = randomBytes(3).toString("hex");
  const rel = `.dev/t/${id}`; // relative to the M4 worktree
  const fromRoot = `.dev/m4-launcher/.dev/t/${id}`;
  const abs = path.join(WT, rel);

  // 1. Milestone 4 creates the data.
  const m4 = await startM4(rel);
  let api = await session(m4);
  const png = readFileSync(path.join(ROOT, "ui/tests/fixtures/images/landscape.png"));
  const sha = createHash("sha256").update(png).digest("hex");
  const put = (await api("/api/assets/put", { mime: "image/png", sha256: sha, dataBase64: png.toString("base64") })).value as { asset: string };
  const created = (await api("/api/sites/create", { siteId: "3b0d6c1e-8f4a-4c2b-9e7d-5a1f0c3b2d4e", name: "Upgrade Bakery", first: { project: project("Version 1"), assets: [], opId: op() } })).value as { summary: { site: string; latestRevision: string } };
  let parent = created.summary.latestRevision;
  for (const [i, t] of ["Version 2", "Version 3 with photo", "Version 4", "Version 5"].entries()) {
    const withImg = i === 1;
    const r = await api("/api/revisions/save", { site: created.summary.site, expectedParent: parent, name: "Upgrade Bakery", project: project(t, withImg ? sha : undefined), assets: withImg ? [{ sha256: sha, asset: put.asset }] : [], opId: op() });
    expect(r.ok).toBe(true);
    parent = (r.value as { revision: { revision: string } }).revision.revision;
  }
  const m4Data = await snapshot(api);
  expect((m4Data.revisions as unknown[]).length).toBe(5);
  await m4.stop();
  const chainM4 = await websiteChain(abs);

  // 2. Milestone 5 opens the same directory, installs publishing, records a release.
  const m5 = await startM5(fromRoot);
  expect(m5.safeLog().join("\n")).toContain("installed the publishing app alongside the website app (same agent; local-only network)");
  api = await session(m5);
  expect(await snapshot(api)).toEqual(m4Data);
  const prep = (await api("/api/publish/prepare", { site: created.summary.site, revision: parent, lang: "en" })).value as { confirmation: string; manifestDigest: string; network: string };
  expect(prep.network).toBe("local-only");
  const done = await api("/api/publish/confirm", { confirmation: prep.confirmation, opId: op() });
  expect(done.ok).toBe(true);
  const release = (done.value as { release: string }).release;
  await m5.stop();
  const chainM5 = await websiteChain(abs);
  expectPrefixPlusGrantLifecycle(chainM4, chainM5); // every signed M4 record unchanged; publishing wrote nothing here
  const pubRecord = JSON.parse(readFileSync(path.join(abs, "publishing.json"), "utf8")) as { networkSeed: string };
  expect(pubRecord.networkSeed).toMatch(/^openweb-publishing-local-[0-9a-f]{32}$/);

  // 3a. Repeated start: no second install; the release is still there.
  const again = await startM5(fromRoot);
  expect(again.safeLog().join("\n")).not.toContain("installed the publishing app");
  api = await session(again);
  const st = (await api("/api/publish/state", { site: created.summary.site })).value as { releases: { release: string }[] };
  expect(st.releases.map((r) => r.release)).toEqual([release]);
  await again.stop();

  // 3b. Partial install: the app was installed but not enabled (crash in between).
  const adminPort = await freePort();
  const dead = `http://${LOOPBACK}:${await freePort()}`;
  const c = startConductor(writeConductorConfig({ dir: path.join(abs, "c"), adminPort, adminOrigin: "m5-upgrade-test", bootstrapUrl: dead, relayUrl: dead }), readFileSync(path.join(abs, "keystore-passphrase"), "utf8").trim());
  await waitForOutput(c, "Conductor ready.", 120_000);
  const admin = await AdminWebsocket.connect({ url: new URL(`ws://${LOOPBACK}:${adminPort}`), wsClientOptions: { origin: "m5-upgrade-test" }, defaultTimeout: 60_000 });
  await admin.disableApp({ installed_app_id: "openweb_publishing" });
  await admin.client.close();
  await stopManaged(c);
  const recovered = await startM5(fromRoot);
  api = await session(recovered);
  expect(((await api("/api/publish/status", {})).value as { state: string }).state).toBe("running");
  await recovered.stop();

  // 4. Rollback: the ORIGINAL M4 launcher reopens the directory.
  const back = await startM4(rel);
  api = await session(back);
  expect(await snapshot(api)).toEqual(m4Data);
  await back.stop();
  expectPrefixPlusGrantLifecycle(chainM4, await websiteChain(abs));

  // 5. Publishing disabled: the editor API works; publishing reports a typed error.
  const off = await startM5(fromRoot, ["--publishing", "disabled"]);
  api = await session(off);
  expect(((await api("/api/publish/status", {})).value as { state: string }).state).toBe("disabled");
  expect((await api("/api/publish/state", { site: created.summary.site })).error?.code).toBe("PUBLISHING_UNAVAILABLE");
  const saved = await api("/api/revisions/save", { site: created.summary.site, expectedParent: parent, name: "Upgrade Bakery", project: project("Version 6, publishing off"), assets: [], opId: op() });
  expect(saved.ok).toBe(true);
  await off.stop();
  const on = await startM5(fromRoot);
  api = await session(on);
  const st2 = (await api("/api/publish/state", { site: created.summary.site })).value as { releases: { release: string }[] };
  expect(st2.releases.map((r) => r.release)).toEqual([release]);
  await on.stop();
  for (const L of [m5, again, recovered, off, on]) expect(L.safeLog().join("\n")).not.toMatch(/uninstall(ed|ing)? /i);
}, 900_000);

it("an install interrupted after recording its intent resumes with the same network seed", async () => {
  const id = randomBytes(3).toString("hex");
  const rel = `.dev/t/${id}`;
  const fromRoot = `.dev/m4-launcher/.dev/t/${id}`;
  const abs = path.join(WT, rel);
  const m4 = await startM4(rel);
  await m4.stop();
  const pubDna = execFileSync("hc", ["dna", "hash", path.join(ROOT, "dnas/publishing/workdir/openweb_publishing.dna")], { encoding: "utf8" }).trim();
  const seed = `openweb-publishing-local-${randomBytes(16).toString("hex")}`;
  writeFileSync(path.join(abs, "publishing.json"), JSON.stringify({ publishingDnaHash: pubDna, networkSeed: seed }, null, 2) + "\n", { mode: 0o600 });
  const m5 = await startM5(fromRoot);
  expect(m5.safeLog().join("\n")).toContain("installed the publishing app");
  const api = await session(m5);
  expect(((await api("/api/publish/status", {})).value as { state: string }).state).toBe("running");
  expect((JSON.parse(readFileSync(path.join(abs, "publishing.json"), "utf8")) as { networkSeed: string }).networkSeed).toBe(seed);
  await m5.stop();
  // A data directory bound to ANOTHER publishing DNA is refused, never reset.
  writeFileSync(path.join(abs, "publishing.json"), JSON.stringify({ publishingDnaHash: "uhC0k" + "X".repeat(48), networkSeed: seed }, null, 2) + "\n", { mode: 0o600 });
  const mismatch = await startM5(fromRoot);
  const api2 = await session(mismatch);
  expect(((await api2("/api/publish/status", {})).value as { state: string }).state).toBe("unavailable");
  expect((await api2("/api/sites/list", {})).ok).toBe(true); // the editor is unaffected
  await mismatch.stop();
}, 600_000);
