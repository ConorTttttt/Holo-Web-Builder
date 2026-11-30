/**
 * Milestone 3 performance and storage measurements against a REAL conductor,
 * through the SAME launcher handlers the HTTP API uses (validation included).
 *
 * Usage (inside nix develop, after build:happ):
 *   node scripts/m3-perf.ts [--saves 40]
 * Writes .dev/logs/m3/perf.json and prints a summary. Uses a disposable state
 * directory under .dev/t/ (removed by `npm run dev:clean-runs`).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import type { Result } from "../shared/app-errors.ts";
import { API_PATHS, type AssetMetaDto, type CreateSiteResult, type RevisionContentDto, type RevisionMetaDto, type SaveResultDto, type SiteSummaryDto } from "../shared/launcher-api.ts";
import { validateProject } from "../ui/src/project/validate.ts";
import { HolochainRuntime } from "./launcher/holochain-runtime.ts";
import { PERSISTENCE_HANDLERS } from "./launcher/persistence.ts";
import { dnaHashOf, onShutdown, shortId } from "./lib/dev-runtime.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const SAVES = Number(process.argv[process.argv.indexOf("--saves") + 1]) || 40;
const dir = path.join(ROOT, ".dev", "t", `p${shortId().slice(0, 5)}`);
const logLines: string[] = [];
const log = (l: string): void => void logLines.push(l);
const dnaHash = dnaHashOf(path.join(ROOT, "dnas/site_builder/workdir/site_builder.dna"));
let runtime = new HolochainRuntime({ dir, happ: path.join(ROOT, "workdir/openweb_studio.happ"), dnaHash, log });
onShutdown(async () => void (await runtime.stop()));

async function call<T>(p: string, body: unknown): Promise<T> {
  const h = PERSISTENCE_HANDLERS[p];
  if (h === undefined) throw new Error(`no handler ${p}`);
  const r = (await h(runtime, body)) as Result<T>;
  if (!r.ok) throw new Error(`${p} failed: ${r.error.code}`);
  return r.value;
}

const now = (): number => performance.now();
async function timed<T>(fn: () => Promise<T>): Promise<[T, number]> {
  const t0 = now();
  const v = await fn();
  return [v, Math.round((now() - t0) * 10) / 10];
}
const stats = (xs: number[]): { n: number; p50: number; p95: number; max: number; mean: number } => {
  const s = [...xs].sort((a, b) => a - b);
  const q = (f: number): number => s[Math.min(s.length - 1, Math.floor(f * s.length))] ?? 0;
  return { n: s.length, p50: q(0.5), p95: q(0.95), max: s.at(-1) ?? 0, mean: Math.round((s.reduce((a, b) => a + b, 0) / Math.max(1, s.length)) * 10) / 10 };
};
const opId = (): string => randomBytes(16).toString("base64url");
function dirBytes(p: string): number {
  let n = 0;
  for (const f of readdirSync(p)) {
    const q = path.join(p, f);
    const st = statSync(q);
    n += st.isDirectory() ? dirBytes(q) : st.size;
  }
  return n;
}
/**
 * On-disk bytes of the cell's DHT database (main file + WAL + SHM), where the source
 * chain lives. Excludes the compiled-WASM cache (wasm.db), keystore and logs. The
 * databases are not readable with the system SQLite ("unsupported file format"), so
 * used pages cannot be counted: SQLite checkpoints the WAL in bursts and never
 * shrinks it, which makes short-phase deltas approximate. The end-to-end ratio against
 * the logical payload is the reliable figure.
 */
const dbBytes = (): number => {
  const d = path.join(dir, "c", "databases");
  return readdirSync(d)
    .filter((f) => f.startsWith("dht-"))
    .reduce((n, f) => n + statSync(path.join(d, f)).size, 0);
};
/** Logical payload actually committed (project JSON + image bytes), for the ratio. */
let payloadBytes = 0;
/** Everything under the conductor's databases directory (for context). */
const allDbBytes = (): number => dirBytes(path.join(dir, "c", "databases"));

/**
 * Database size after a clean conductor stop (SQLite checkpoints its WAL on
 * close, so this counts what is really stored), then start again.
 */
let lastAll = 0;
async function settled(): Promise<number> {
  await runtime.stop();
  const n = dbBytes();
  lastAll = allDbBytes();
  runtime = new HolochainRuntime({ dir, happ: path.join(ROOT, "workdir/openweb_studio.happ"), dnaHash, log });
  await runtime.start();
  return n;
}

/** A valid project of roughly `targetBytes` (sections of heading + paragraph). */
function project(targetBytes: number, label: string, images: string[] = []): unknown {
  const sections: unknown[] = [];
  let i = 0;
  const para = "Fresh bread every morning, made with local flour and patience. ".repeat(8);
  const make = (): unknown => ({
    type: "wrapper",
    components: [...sections, ...images.map((sha) => ({ type: "ow-image", attributes: { "data-ow": "image", role: "img", "aria-label": "Photo", "data-asset": sha } }))],
  });
  for (;;) {
    sections.push({
      type: "ow-section",
      attributes: { "data-ow": "section", id: `s${i}` },
      components: [
        { type: "ow-heading", tagName: "h2", attributes: { "data-ow": "heading" }, components: [{ type: "textnode", content: `${label} section ${i}` }] },
        { type: "ow-paragraph", attributes: { "data-ow": "paragraph" }, components: [{ type: "textnode", content: para }] },
      ],
    });
    i++;
    const data = { assets: [], styles: [], pages: [{ frames: [{ component: make() }], type: "main" }], symbols: [], dataSources: [] };
    if (JSON.stringify(data).length >= targetBytes || i > 2000) {
      const v = validateProject(data);
      if (!v.ok) throw new Error("synthetic project invalid");
      return v.project.data;
    }
  }
}

/** A valid, incompressible PNG of about `bytes` (stored deflate of random rows). */
function noisePng(bytes: number): Uint8Array {
  const side = Math.floor(Math.sqrt(bytes / 3));
  const raw = Buffer.alloc((side * 3 + 1) * side);
  for (let y = 0; y < side; y++) randomBytes(side * 3).copy(raw, y * (side * 3 + 1) + 1);
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(side, 0);
  ihdr.writeUInt32BE(side, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]));
}
const putBody = (data: Uint8Array): unknown => ({ mime: "image/png", sha256: createHash("sha256").update(data).digest("hex"), dataBase64: Buffer.from(data).toString("base64") });

async function main(): Promise<void> {
  mkdirSync(path.join(ROOT, ".dev", "logs", "m3"), { recursive: true });
  const out: Record<string, unknown> = { dnaHash, saves: SAVES, when: new Date().toISOString() };

  const [, coldStart] = await timed(() => runtime.start());
  out["coldStartMs"] = coldStart;
  const db0 = await settled();

  // Website creation (empty, and with a first revision).
  const createTimes: number[] = [];
  for (let i = 0; i < 5; i++) {
    const [, t] = await timed(() => call<CreateSiteResult>(API_PATHS.sitesCreate, { siteId: randomUUID(), name: `Empty ${i}`, first: null }));
    createTimes.push(t);
  }
  out["createSiteEmptyMs"] = stats(createTimes);

  // Saves and reopen at three representative sizes.
  const sizes = { small: 4_000, medium: 60_000, large: 240_000 } as const;
  const perSize: Record<string, unknown> = {};
  let mediumSite = "";
  for (const [label, bytes] of Object.entries(sizes)) {
    const p0 = project(bytes, "v0");
    const [created, tCreate] = await timed(() => call<CreateSiteResult>(API_PATHS.sitesCreate, { siteId: randomUUID(), name: `Site ${label}`, first: { project: p0, assets: [], opId: opId() } }));
    payloadBytes += Buffer.byteLength(JSON.stringify(p0));
    let parent = created.summary.latestRevision;
    const saveTimes: number[] = [];
    const n = label === "medium" ? SAVES : 10;
    const before = await settled();
    for (let i = 1; i <= n; i++) {
      const p = project(bytes, `v${i}`);
      const [r, t] = await timed(() => call<SaveResultDto>(API_PATHS.revisionsSave, { site: created.summary.site, expectedParent: parent, name: `Site ${label}`, project: p, assets: [], opId: opId() }));
      if (r.status !== "created") throw new Error("expected created");
      payloadBytes += r.revision.projectBytes;
      parent = r.revision.revision;
      saveTimes.push(t);
    }
    const growth = (await settled()) - before;
    const reopen: number[] = [];
    for (let i = 0; i < 5; i++) reopen.push((await timed(() => call<RevisionContentDto>(API_PATHS.revisionsLoad, { site: created.summary.site, revision: null })))[1]);
    const [hist, tHist] = await timed(() => call<RevisionMetaDto[]>(API_PATHS.revisionsList, { site: created.summary.site }));
    perSize[label] = {
      projectBytes: JSON.stringify(project(bytes, "v1")).length,
      createWithFirstRevisionMs: tCreate,
      saveMs: stats(saveTimes),
      reopenMs: stats(reopen),
      historyEntries: hist.length,
      historyMs: tHist,
      dbGrowthBytes: growth,
      dbGrowthPerSaveBytes: Math.round(growth / n),
    };
    if (label === "medium") mediumSite = created.summary.site;
  }
  out["bySize"] = perSize;

  // Unchanged save (redundant revision avoided).
  const latest = await call<RevisionContentDto>(API_PATHS.revisionsLoad, { site: mediumSite, revision: null });
  const [same, tSame] = await timed(() => call<SaveResultDto>(API_PATHS.revisionsSave, { site: mediumSite, expectedParent: latest.meta.revision, name: latest.meta.name, project: latest.project, assets: [], opId: opId() }));
  out["unchangedSave"] = { status: same.status, ms: tSame };

  // Assets: insertion time and deduplication effectiveness.
  const img = noisePng(900_000);
  const dbA = await settled();
  const [first, tFirst] = await timed(() => call<AssetMetaDto>(API_PATHS.assetsPut, putBody(img)));
  payloadBytes += first.bytes;
  const dbB = await settled();
  const dupTimes: number[] = [];
  for (let i = 0; i < 5; i++) {
    const [m, t] = await timed(() => call<AssetMetaDto>(API_PATHS.assetsPut, putBody(img)));
    if (!m.deduplicated || m.asset !== first.asset) throw new Error("expected deduplication");
    dupTimes.push(t);
  }
  const dbC = await settled();
  const small = noisePng(20_000);
  const [smallMeta, tSmall] = await timed(() => call<AssetMetaDto>(API_PATHS.assetsPut, putBody(small)));
  payloadBytes += smallMeta.bytes;
  const getTimes: number[] = [];
  for (let i = 0; i < 5; i++) getTimes.push((await timed(() => call(API_PATHS.assetsGet, { asset: first.asset })))[1]);
  out["assets"] = {
    imageBytes: img.length,
    firstPutMs: tFirst,
    smallImageBytes: small.length,
    smallPutMs: tSmall,
    duplicatePutsMs: stats(dupTimes),
    getMs: stats(getTimes),
    dbGrowthFirstPutBytes: dbB - dbA,
    dbGrowthFiveDuplicatePutsBytes: dbC - dbB,
    deduplicated: "5 of 5 identical uploads returned the existing asset",
  };

  // A site with an image, reopened (content + image retrieval).
  const pImg = project(20_000, "img", [first.sha256]);
  const withImg = await call<CreateSiteResult>(API_PATHS.sitesCreate, { siteId: randomUUID(), name: "Photo site", first: { project: pImg, assets: [{ sha256: first.sha256, asset: first.asset }], opId: opId() } });
  payloadBytes += Buffer.byteLength(JSON.stringify(pImg));
  const [, tOpenImg] = await timed(async () => {
    const c = await call<RevisionContentDto>(API_PATHS.revisionsLoad, { site: withImg.summary.site, revision: null });
    for (const a of c.assets) await call(API_PATHS.assetsGet, { asset: a.asset });
  });
  out["reopenWithImageMs"] = tOpenImg;

  const [sites, tList] = await timed(() => call<SiteSummaryDto[]>(API_PATHS.sitesList, {}));
  out["listSites"] = { sites: sites.length, totalRevisions: sites.reduce((n, s) => n + s.revisionCount, 0), ms: tList };

  // Restart recovery: stop the conductor, start again, time to the first listing.
  const dbBeforeRestart = await settled();
  await runtime.stop();
  runtime = new HolochainRuntime({ dir, happ: path.join(ROOT, "workdir/openweb_studio.happ"), dnaHash, log });
  const [, tStart] = await timed(() => runtime.start());
  const [again, tFirstList] = await timed(() => call<SiteSummaryDto[]>(API_PATHS.sitesList, {}));
  out["restart"] = { conductorStartMs: tStart, firstListMs: tFirstList, sitesRecovered: again.length, sitesBefore: sites.length };
  const reopened = await call<RevisionContentDto>(API_PATHS.revisionsLoad, { site: withImg.summary.site, revision: null });
  const asset = await call<{ dataBase64: string }>(API_PATHS.assetsGet, { asset: reopened.assets[0]?.asset });
  out["restartContentIntact"] = Buffer.from(asset.dataBase64, "base64").equals(Buffer.from(img));

  out["storage"] = {
    note: "cell DHT database files (main + WAL + SHM) after a clean conductor stop; excludes the WASM cache; WAL never shrinks, so this is an upper bound",
    cellDbBytesFresh: db0,
    cellDbBytesEnd: dbBeforeRestart,
    payloadBytesCommitted: payloadBytes,
    onDiskPerPayloadByte: Math.round(((dbBeforeRestart - db0) / Math.max(1, payloadBytes)) * 100) / 100,
    allDatabaseFilesBytesEnd: lastAll,
    dataDir: path.relative(ROOT, dir),
  };
  await runtime.stop();

  writeFileSync(path.join(ROOT, ".dev/logs/m3/perf.json"), JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify(out, null, 2));
}

main().then(
  () => process.exit(0),
  async (e: unknown) => {
    console.error(`PERF FAILED: ${e instanceof Error ? e.message.slice(0, 200) : "unknown"}`);
    await runtime.stop();
    process.exit(1);
  },
);
