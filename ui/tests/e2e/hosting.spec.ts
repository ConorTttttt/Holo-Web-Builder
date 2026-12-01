/**
 * Milestone 6, end to end: from a website created in OpenWeb Studio to independently
 * verified hosting, in the virtual hosting lab (docs/hosting/virtual-hosting-laboratory.md).
 * Nothing is mocked:
 * - the real UI, development launcher and Holochain 0.7.1 conductor (publisher A);
 * - an independent hosting publishing peer (own agent, publishing app only);
 * - the official Holo Edge Node images (published 0.6.1-rc.3; official recipes 0.7.0, 0.7.1);
 * - two OCI static-host containers and a loopback Caddy;
 * - a sandboxed system Chrome as the visitor.
 * Isolation: a Docker --internal network (no route off the machine) whose gateway carries
 * the project-owned bootstrap+relay; launcher and peer use it via --lab-bridge.
 *
 * Needs: docker, images openweb-static-host:m6 (nix build .#static-host-image) and the
 * Edge Node images listed in scripts/hosting/lab/edgenode.ts (missing ones are reported).
 */
import { randomBytes } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { startBootstrap, stopManaged, waitForTcp, freePort, type ManagedProcess } from "../../../scripts/lib/dev-runtime.ts";
import { caddyConfig, startCaddy } from "../../../scripts/hosting/caddy.ts";
import { verifyHostedWebsite, type HostedReport } from "../../../scripts/hosting/hosted-verify.ts";
import { inspectPackage } from "../../../scripts/hosting/package.ts";
import { LocalStaticProvider } from "../../../scripts/hosting/provider.ts";
import { PublishingPeer } from "../../../scripts/hosting/publishing-peer.ts";
import { ReleaseStore } from "../../../scripts/hosting/release-store.ts";
import {
  EDGE_IMAGES,
  createLabNetwork,
  docker,
  edgeEvidence,
  exec,
  happConfig,
  installedPublishingApp,
  restartEdgeNode,
  startEdgeNode,
  stopEdgeNode,
  teardownLab,
  waitForConductor,
  writeLabTemplate,
  type EdgeNode,
  type LabNetwork,
} from "../../../scripts/hosting/lab/edgenode.ts";
import { STATIC_HOST_IMAGE, health, imageId, restartStaticHost, securityProfile, startStaticHost, stats, stopContainer, type StaticHost } from "../../../scripts/hosting/lab/static-host.ts";
import type { ReleaseEvidence } from "../../../shared/release-verify.ts";
import { canvas, expect, test } from "./fixtures";
import { isAlive, LauncherProcess, ROOT } from "./launcher-process";

test.describe.configure({ mode: "serial" });
test.setTimeout(300_000);

const CAPTURE = process.env["OPENWEB_CAPTURE"] === "1";
const SHOTS = path.join(ROOT, "docs/milestone-reports/m6-screenshots");
const FIXTURES = path.join(ROOT, "ui/tests/fixtures/hosting");
const IMAGES = path.join(ROOT, "ui/tests/fixtures/images");
const LAB_ID = randomBytes(3).toString("hex");
const OUT = path.join(ROOT, ".dev/t", `m6-${LAB_ID}`);
mkdirSync(OUT, { recursive: true });
if (CAPTURE) mkdirSync(SHOTS, { recursive: true });
const HAPP = path.join(ROOT, "workdir/publishing/openweb_publishing.happ");
const SEED = `openweb-publishing-test-${randomBytes(16).toString("hex")}`;
/** Evidence log for the milestone report (public data only). */
const LOG: Record<string, unknown> = { labId: LAB_ID };
const log = (k: string, v: unknown): void => {
  LOG[k] = v;
  writeFileSync(path.join(OUT, "lab-evidence.json"), JSON.stringify(LOG, null, 2));
};

let net: LabNetwork;
let bootstrap: ManagedProcess;
let bootstrapUrl = "";
let A: LauncherProcess;
let stateA = "";
let portA = 0;
let peer: PublishingPeer;
let hostA: StaticHost;
let hostB: StaticHost;
let storeA: ReleaseStore;
let storeB: ReleaseStore;
let ctxA: BrowserContext;
let visitor: BrowserContext;
let pageA: Page;
const rel: Record<string, { release: string; site: string; publisher: string; digest: string; zip: string }> = {};
const publishAttempts: number[] = [];
const ev: Record<string, ReleaseEvidence> = {};

const violations: string[] = [];
function labHost(h: string): boolean {
  return h === "127.0.0.1" || (net !== undefined && h.startsWith(net.gateway.split(".").slice(0, 3).join(".") + "."));
}
async function guarded(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({ acceptDownloads: true });
  await ctx.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (labHost(u.hostname) || ["data:", "blob:", "about:"].includes(u.protocol)) return route.continue();
    violations.push(`external request ${u.protocol}//${u.host}`);
    return route.abort("blockedbyclient");
  });
  ctx.on("page", (p) => {
    p.on("pageerror", (e) => violations.push(`page error ${e.name}`));
    p.on("dialog", (d) => (violations.push(`dialog ${d.type()}`), void d.dismiss()));
  });
  return ctx;
}
test.afterEach(() => {
  expect(violations, "no external request, page error or JS dialog").toEqual([]);
});

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(OUT, `${name}.png`), fullPage: true });
  if (CAPTURE) copyFileSync(path.join(OUT, `${name}.png`), path.join(SHOTS, `${name}.png`));
}
async function connectPage(page: Page, L: LauncherProcess): Promise<void> {
  await page.goto("about:blank");
  await page.goto(await L.newLaunchUrl());
  await expect(page.getByTestId("connection-status")).toHaveText("Local Holochain connected", { timeout: 60_000 });
}
async function goWebsites(page: Page): Promise<void> {
  const nav = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Websites" });
  const back = page.getByRole("button", { name: "Back to your websites" });
  if (await back.isVisible()) await back.click();
  else if (await nav.isVisible()) await nav.click();
  else await page.getByRole("button", { name: "Get started" }).click();
  await expect(page.getByRole("heading", { name: "Your websites" })).toBeVisible();
}
async function save(page: Page): Promise<void> {
  await page.getByTestId("save-holochain").click();
  await expect(page.getByTestId("status-message")).toContainText("Saved to your local Holochain", { timeout: 60_000 });
  await expect(page.getByTestId("changes-status")).toHaveText("All changes saved");
}
async function setHeading(page: Page, text: string): Promise<void> {
  await canvas(page).locator('[data-ow="heading"]').first().click();
  await expect(page.getByTestId("selected-label")).toHaveText("Heading");
  await page.getByTestId("text-input").fill(text);
  await page.getByTestId("text-input").press("Tab");
  await expect(canvas(page).locator('[data-ow="heading"]').first()).toHaveText(text);
}
async function setImage(page: Page, index: number, file: string, description: string): Promise<void> {
  await canvas(page).locator('[data-ow="image"]').nth(index).click();
  await expect(page.getByTestId("selected-label")).toHaveText("Image");
  await page.getByTestId("image-file").setInputFiles(path.join(IMAGES, file));
  await expect(page.getByTestId("status-message")).toHaveText(/^Image added \(/, { timeout: 60_000 });
  const label = page.getByLabel("Image description");
  await label.fill(description);
  await label.press("Tab");
}
const publishDialog = (page: Page) => page.getByRole("dialog", { name: "Publish a release" });
async function recordRelease(page: Page): Promise<{ release: string; site: string; publisher: string; digest: string }> {
  await page.getByTestId("publish").click();
  const d = publishDialog(page);
  await expect(d.getByTestId("publish-dialog")).toHaveAttribute("data-phase", "select", { timeout: 60_000 });
  await d.getByTestId("publish-review").click();
  await expect(d.getByTestId("publish-review-step")).toBeVisible({ timeout: 60_000 });
  await expect(d.getByTestId("review-network")).toContainText("Synthetic test network");
  await d.getByTestId("publish-understand").check();
  await d.getByTestId("publish-confirm").click();
  // Measured in M6: validating the new release fetches its dependencies from DHT
  // authorities; if peers that were seen earlier are now offline, the zome call can time
  // out ("iroh connect timed out"). The UI then says nothing was published and offers the
  // SAME operation again (never a double publish). Record how many attempts it took.
  let attempts = 1;
  for (;;) {
    const done = d.getByTestId("publish-done");
    const unknown = d.locator('[data-testid="publish-error"][data-code="PUBLISH_OUTCOME_UNKNOWN"]');
    await expect(done.or(unknown)).toBeVisible({ timeout: 90_000 });
    if (await done.isVisible()) break;
    expect(attempts, "publish retries").toBeLessThan(6);
    attempts++;
    await d.getByTestId("publish-retry").click();
  }
  publishAttempts.push(attempts);
  const out = {
    release: (await d.getByTestId("done-release").textContent())?.trim() ?? "",
    site: (await d.getByTestId("done-public-site").textContent())?.trim() ?? "",
    publisher: (await d.getByTestId("done-publisher").textContent())?.trim() ?? "",
    digest: (await d.getByTestId("done-digest").textContent())?.trim() ?? "",
  };
  return out;
}
async function exportWebsiteZip(page: Page): Promise<{ file: string; digest: string }> {
  await page.getByTestId("open-export").click();
  const dialog = page.getByRole("dialog", { name: "Export" });
  await dialog.getByTestId("export-kind-website").check();
  const [dl] = await Promise.all([page.waitForEvent("download"), dialog.getByTestId("export-confirm").click()]);
  await expect(dialog.getByTestId("export-done")).toBeVisible({ timeout: 60_000 });
  const file = path.join(OUT, `${Date.now()}-${dl.suggestedFilename()}`);
  await dl.saveAs(file);
  const digest = (await dialog.getByTestId("export-digest").textContent())?.trim() ?? "";
  await dialog.getByTestId("export-close").click();
  return { file, digest };
}
const expectation = (r: { release: string; site: string; publisher: string }, dna: string) => ({ publishingDna: dna, site: r.site, publisher: r.publisher, release: r.release });
const context = (r: { site: string; publisher: string }, dna: string) => ({ publishingDna: dna, site: r.site, publisher: r.publisher });
async function served(origin: string, evidence: ReleaseEvidence, r: { site: string; publisher: string }): Promise<HostedReport> {
  return verifyHostedWebsite({ origin, allowedOrigins: [origin], evidence, context: context(r, evidence.network.publishingDna) });
}
async function deploy(store: ReleaseStore, which: string, evidence: ReleaseEvidence, opts: { allowHistorical?: boolean } = {}) {
  const p = new LocalStaticProvider(store, {});
  const r = rel[which]!;
  const prep = await p.prepare("bakery", new Uint8Array(readFileSync(r.zip)), evidence, expectation(r, evidence.network.publishingDna), opts);
  expect(prep.ok, JSON.stringify(prep.ok ? {} : { refusal: prep.refusal, issues: prep.issues })).toBe(true);
  if (!prep.ok) throw new Error("refused");
  return p.deploy(prep.prepared);
}

test.beforeAll(async ({ browser }) => {
  test.setTimeout(300_000);
  if (docker(["version", "--format", "{{.Server.Version}}"]).status !== 0) throw new Error("docker is required for the hosting lab");
  if (imageId(STATIC_HOST_IMAGE) === null) throw new Error(`build and load ${STATIC_HOST_IMAGE} first (nix build .#static-host-image && docker load < result)`);
  net = createLabNetwork(LAB_ID);
  // An anchor container brings the bridge up, so its gateway address is usable on the host.
  docker(["run", "-d", "--rm", "--name", `${net.name}-anchor`, "--label", `openweb.lab=${LAB_ID}`, "--network", net.name, "--read-only", "--user", "65532:65532", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--memory", "16m", "--no-healthcheck", "--entrypoint", "/bin/sleep", STATIC_HOST_IMAGE, "86400"]);
  const bp = await freePort();
  bootstrap = startBootstrap(OUT, bp, await freePort(), net.gateway);
  await waitForTcp(bp, 20_000, net.gateway);
  bootstrapUrl = `http://${net.gateway}:${bp}`;
  portA = await freePort();
  stateA = LauncherProcess.newStateDir();
  A = await LauncherProcess.start(stateA, portA, ["--publishing-network", SEED, "--bootstrap-url", bootstrapUrl, "--lab-bridge"]);
  peer = await PublishingPeer.start({ dir: path.join(OUT, "hosting-peer"), bootstrapUrl, networkSeed: SEED, happ: HAPP, allowLabBridge: true });
  storeA = ReleaseStore.open(path.join(OUT, "host-a"));
  storeB = ReleaseStore.open(path.join(OUT, "host-b"));
  hostA = await startStaticHost({ net, suffix: "host-a", hostRoot: storeA.root, sites: [{ label: "bakery", port: 8080 }], runDir: OUT });
  hostB = await startStaticHost({ net, suffix: "host-b", hostRoot: storeB.root, sites: [{ label: "bakery", port: 8080 }], runDir: OUT });
  ctxA = await guarded(browser);
  visitor = await guarded(browser);
  log("lab", { network: net.name, subnet: net.subnet, gateway: net.gateway, bootstrapUrl, peerAgent: peer.agent, publishingDna: peer.publishingDna, hostA: hostA.origins, hostB: hostB.origins, staticHostImage: imageId() });
});
test.afterAll(async () => {
  await A?.stop();
  for (const p of A?.pids() ?? []) if (isAlive(p.pid)) process.kill(p.pid, "SIGTERM");
  await peer?.stop();
  await ctxA?.close();
  await visitor?.close();
  if (bootstrap !== undefined) await stopManaged(bootstrap);
  log("teardown", teardownLab(LAB_ID));
});

test("lab isolation: internal network, no route out, hardened static hosts", async () => {
  const inspect = JSON.parse(docker(["network", "inspect", net.name]).stdout) as { Internal: boolean }[];
  expect(inspect[0]?.Internal).toBe(true);
  const out = docker(["exec", hostA.name, "/bin/wget", "-T", "3", "-q", "-O", "/dev/null", "http://1.1.1.1/"]);
  expect(out.status, "a lab container cannot reach the internet").not.toBe(0);
  const sec = securityProfile(hostA.name);
  expect(sec).toMatchObject({ readOnlyRootfs: true, capDrop: ["ALL"], user: "65532:65532", publishedPorts: {} });
  expect((sec["mounts"] as { destination: string; rw: boolean }[]).every((m) => !m.rw)).toBe(true);
  log("isolation", { internal: true, egressBlocked: true, staticHostSecurity: sec });
});

test("create a small-business website in OpenWeb Studio, save it privately and export its files", async () => {
  pageA = await ctxA.newPage();
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await pageA.getByRole("button", { name: "Create website" }).click();
  const create = pageA.getByRole("dialog", { name: "Create a website" });
  await create.getByLabel("Website name").fill("Hillside Bakery");
  await create.getByTestId("create-confirm").click();
  await setHeading(pageA, "Hillside Bakery — fresh bread every morning");
  await setImage(pageA, 0, "landscape.png", "Our bakery on the hill");
  await save(pageA);
  await shot(pageA, "01-editor-saved");
  const x = await exportWebsiteZip(pageA);
  const pkg = await inspectPackage(new Uint8Array(readFileSync(x.file)));
  expect(pkg.ok, JSON.stringify(pkg.issues)).toBe(true);
  expect(pkg.manifestDigest).toBe(x.digest);
  rel["v1"] = { release: "", site: "", publisher: "", digest: x.digest, zip: x.file };
});

test("explicitly authorise a signed release (v1)", async () => {
  const r = await recordRelease(pageA);
  expect(r.digest).toBe(rel["v1"]!.digest);
  await shot(pageA, "02-release-recorded");
  // Hosting options are stated honestly: nothing pretends to deploy, Holo options show
  // their real status, and the panel is reachable and operable by keyboard.
  const d = publishDialog(pageA);
  const region = d.getByRole("region", { name: "Hosting this release" });
  await expect(region).toBeVisible();
  const status = async (id: string) => d.getByTestId(`hosting-option-${id}`).getAttribute("data-availability");
  expect(await status("export-files")).toBe("available");
  expect(await status("self-hosted")).toBe("available-development-preview");
  expect(await status("holo-hosting")).toBe("not-available");
  expect(await status("my-holoport")).toBe("unverified");
  await expect(d.getByTestId("hosting-option-holo-hosting")).toContainText("Not available");
  await expect(d.getByTestId("hosting-option-my-holoport")).toContainText("Not verified");
  await expect(region.getByRole("button")).toHaveCount(0);
  await expect(region.getByRole("link")).toHaveCount(0);
  await expect(region).not.toContainText(/is live|is hosted|secure|phishing|verified domain|verified organisation/i);
  const summary = region.locator("summary");
  await summary.focus();
  await pageA.keyboard.press("Enter");
  await expect(d.getByTestId("hosting-cli")).toHaveAttribute("open", "");
  await region.scrollIntoViewIfNeeded();
  await shot(pageA, "02b-hosting-options");
  await d.getByTestId("publish-close").click();
  rel["v1"] = { ...rel["v1"]!, ...r };
  log("releaseV1", { ...r, publishAttempts: publishAttempts.at(-1) });
});

test("an independent hosting peer retrieves and validates the release", async () => {
  const t0 = Date.now();
  ev["v1"] = await peer.waitForEvidence(rel["v1"]!.release, 120_000);
  expect(ev["v1"].release.author).toBe(rel["v1"]!.publisher);
  expect(ev["v1"].release.manifestDigest).toBe(rel["v1"]!.digest);
  expect(peer.agent).not.toBe(rel["v1"]!.publisher);
  log("peerRetrievalV1", { ms: Date.now() - t0, peerAgent: peer.agent, publishingDna: ev["v1"].network.publishingDna, source: ev["v1"].source });
});

test("invalid packages cannot be deployed; nothing reaches the host", async () => {
  const p = new LocalStaticProvider(storeA, {});
  const r = rel["v1"]!;
  const good = new Uint8Array(readFileSync(r.zip));
  const altered = new Uint8Array(good);
  const i = Buffer.from(altered).indexOf(Buffer.from("Hillside"));
  altered[i] = "h".charCodeAt(0);
  const cases: [string, Promise<{ ok: boolean; refusal?: string }>][] = [
    ["altered html", p.prepare("bakery", altered, ev["v1"]!, expectation(r, ev["v1"]!.network.publishingDna))],
    ["unexpected publisher", p.prepare("bakery", good, ev["v1"]!, { ...expectation(r, ev["v1"]!.network.publishingDna), publisher: peer.agent })],
    ["editable project", p.prepare("bakery", new Uint8Array(readFileSync(path.join(ROOT, "ui/tests/fixtures/archives/valid/synthetic-bakery.openweb"))), ev["v1"]!, expectation(r, ev["v1"]!.network.publishingDna))],
    ["unverified evidence", p.prepare("bakery", good, { ...ev["v1"]!, source: "unverified" }, expectation(r, ev["v1"]!.network.publishingDna))],
  ];
  const out: Record<string, string> = {};
  for (const [name, c] of cases) {
    const res = await c;
    expect(res.ok, name).toBe(false);
    out[name] = res.refusal ?? "";
  }
  expect(storeA.activeDigest("bakery")).toBeNull();
  log("refusals", out);
});

test("deploy the verified release to two independent container hosts; served files verify", async () => {
  for (const s of [storeA, storeB]) expect((await deploy(s, "v1", ev["v1"]!)).activated).toBe(true);
  for (const h of [hostA, hostB]) {
    const r = await served(h.origins["bakery"]!, ev["v1"]!, rel["v1"]!);
    expect(r.hostIssues).toEqual([]);
    expect(r.status).toBe("hosted-content-verified");
  }
  if (CAPTURE) {
    // Representative synthetic deployment fixtures from this real run (public data only).
    mkdirSync(FIXTURES, { recursive: true });
    copyFileSync(rel["v1"]!.zip, path.join(FIXTURES, "release-v1-website.zip"));
    writeFileSync(path.join(FIXTURES, "host-peer-evidence-v1.json"), JSON.stringify(ev["v1"], null, 2) + "\n");
    writeFileSync(path.join(FIXTURES, "deployment-record-v1.json"), JSON.stringify(storeA.record("bakery", rel["v1"]!.digest), null, 2) + "\n");
  }
  log("deployV1", { hostA: storeA.activeDigest("bakery"), hostB: storeB.activeDigest("bakery"), health: [health(hostA.name), health(hostB.name)], stats: [stats(hostA.name), stats(hostB.name)] });
});

test("an ordinary browser loads the hosted website (HTML, CSS, image; no external requests)", async () => {
  const page = await visitor.newPage();
  await page.goto(hostA.origins["bakery"]!);
  await expect(page.locator("h1, h2").first()).toContainText("Hillside Bakery");
  const img = page.locator("img").first();
  await expect(img).toBeVisible();
  expect(await img.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  const pad = await page.locator("section").first().evaluate((e) => getComputedStyle(e).paddingTop);
  expect(pad).not.toBe("0px"); // the stylesheet applied
  await shot(page, "03-hosted-website-host-a");
  await page.setViewportSize({ width: 375, height: 800 });
  await shot(page, "04-hosted-website-mobile");
  await page.close();
});

for (const [variant, image, flavour, version] of [
  ["E3-official-recipe-0.7.1", EDGE_IMAGES.pr152071, "0.7", "0.7.1"],
  ["E2-official-main-0.7.0", EDGE_IMAGES.main070, "0.7", "0.7.0"],
  ["E1-published-latest-0.6.1-rc.3", EDGE_IMAGES.published, "0.6", "0.6.1-rc.3"],
] as const) {
  test(`official Edge Node ${variant}: install the publishing hApp and retrieve the release`, async () => {
    if (docker(["image", "inspect", image]).status !== 0) {
      log(`edge-${variant}`, { result: "not-run", reason: "image not present" });
      test.skip(true, `image ${image} not present`);
    }
    const happDir = path.join(OUT, `edge-${variant}`);
    mkdirSync(happDir, { recursive: true });
    copyFileSync(HAPP, path.join(happDir, "openweb_publishing.happ"));
    writeFileSync(path.join(happDir, "config.json"), JSON.stringify(happConfig({ happFile: HAPP, networkSeed: SEED, bootstrapUrl, holochainVersion: version }), null, 2));
    chmodSync(happDir, 0o755);
    const template = path.join(OUT, `edge-${variant}.template.yaml`);
    writeLabTemplate(template, net, Number(new URL(bootstrapUrl).port), flavour);
    const e: EdgeNode = startEdgeNode({ net, image, suffix: `edge-${variant.slice(0, 2).toLowerCase()}`, template, happDir });
    const result: Record<string, unknown> = { image, container: e.name };
    try {
      await waitForConductor(e);
      result["conductorVersion"] = exec(e, "holochain --version").stdout.trim();
      result["conductorSha256"] = exec(e, "sha256sum /bin/holochain | cut -d' ' -f1").stdout.trim();
      const validate = exec(e, "happ_config_file validate --input /openweb/config.json");
      result["configValidate"] = validate.status;
      result["configValidateOutput"] = (validate.stdout + validate.stderr).trim().slice(0, 300);
      if (!version.startsWith("0.6")) expect(validate.status, "happ_config_file validate").toBe(0);
      const inst = exec(e, "install_happ /openweb/config.json openweb-lab-edge", undefined, 180_000);
      writeFileSync(path.join(OUT, `edge-${variant}-install.log`), inst.stdout + "\n--- stderr ---\n" + inst.stderr);
      result["installExit"] = inst.status;
      if (version.startsWith("0.6")) {
        // Measured (not assumed): the published image's 0.6.1-rc.3 conductor INSTALLS and
        // enables the bundle, but (1) derives a different DNA hash for the same bundle and
        // seed, i.e. a different network, and (2) cannot instantiate the hdk 0.7.1 WASM
        // (host import missing), so every zome call fails. Its tools are `hc sandbox`.
        expect(inst.status, "install_happ").toBe(0);
        const appId = /App ID = (\S+)/.exec(inst.stdout)?.[1] ?? "";
        const dna = /"installed_hash":"(uhC0k[A-Za-z0-9_-]{48})"/.exec(inst.stdout)?.[1] ?? "";
        expect(appId).not.toBe("");
        result["appId"] = appId;
        result["dna"] = dna;
        expect(dna, "0.6.1-rc.3 derives another DNA hash => another network").not.toBe(peer.publishingDna);
        const call = exec(e, `echo "" | hc sandbox zome-call-auth -r 4444 --piped '${appId}' >/dev/null 2>&1; echo "" | hc sandbox zome-call -r 4444 --piped '${appId}' '${dna}' publishing get_release '"${rel["v1"]!.release}"'`, undefined, 60_000);
        const err = (call.stdout + call.stderr).match(/Error while importing [^:]*: unknown import/)?.[0] ?? (call.stdout + call.stderr).slice(-300);
        expect(call.stdout + call.stderr).toMatch(/unknown import/);
        result["zomeCall"] = err;
        result["result"] = "incompatible";
        result["blocker"] = ["DNA hash differs for the same bundle and seed (0.6 vs 0.7 hashing): separate network", `WASM built with hdk 0.7.1 does not load: ${err}`];
        return;
      }
      const app = inst.status === 0 ? installedPublishingApp(e) : null;
      expect(inst.status, "install_happ").toBe(0);
      expect(app).not.toBeNull();
      expect(app!.dna).toBe(peer.publishingDna); // same publishing network as OpenWeb
      expect(app!.agent).not.toBe(rel["v1"]!.publisher);
      result["appId"] = app!.appId;
      result["dna"] = app!.dna;
      result["agent"] = app!.agent;
      const t0 = Date.now();
      let got: ReleaseEvidence | null = null;
      while (got === null || got.history === null || got.history.releases.length === 0) {
        try {
          got = edgeEvidence(e, app!, rel["v1"]!.release);
        } catch (x) {
          result["lastError"] = String(x).slice(0, 300);
        }
        if (Date.now() - t0 > 180_000) throw new Error(`release not retrievable by ${variant}: ${String(result["lastError"] ?? "")}`);
        if (got === null || got.history === null || got.history.releases.length === 0) await new Promise((r) => setTimeout(r, 3000));
      }
      result["retrievalMs"] = Date.now() - t0;
      expect(got.release.manifestDigest).toBe(rel["v1"]!.digest);
      expect(got.release.author).toBe(rel["v1"]!.publisher);
      // A Holo node independently verifies the release: the host deploys on ITS evidence.
      const p = new LocalStaticProvider(ReleaseStore.open(path.join(OUT, `host-${variant}`)), {});
      const prep = await p.prepare("bakery", new Uint8Array(readFileSync(rel["v1"]!.zip)), got, expectation(rel["v1"]!, got.network.publishingDna));
      expect(prep.ok).toBe(true);
      result["deployAuthorisedOnEdgeEvidence"] = prep.ok;
      // Persistence: restart the container; the agent, app and release survive.
      stopEdgeNode(e);
      restartEdgeNode(e);
      await waitForConductor(e);
      const again = installedPublishingApp(e);
      expect(again?.agent).toBe(app!.agent);
      const t1 = Date.now();
      let after: ReleaseEvidence | null = null;
      while (after === null && Date.now() - t1 < 120_000) {
        try {
          after = edgeEvidence(e, again!, rel["v1"]!.release);
        } catch {
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
      expect(after?.release.manifestDigest).toBe(rel["v1"]!.digest);
      result["afterContainerRestart"] = { sameAgent: true, retrievalMs: Date.now() - t1 };
      result["stats"] = stats(e.name);
      result["result"] = "compatible";
    } finally {
      log(`edge-${variant}`, result);
      docker(["logs", "--tail", "200", e.name]);
      stopEdgeNode(e);
    }
  });
}

test("the website stays available when the OpenWeb launcher and authoring conductor stop", async () => {
  await pageA.close();
  const stopped = await A.stop();
  expect(stopped).toContain("LAUNCHER_STOPPED");
  for (const p of A.pids()) expect(isAlive(p.pid), p.marker).toBe(false);
  for (const h of [hostA, hostB]) expect((await served(h.origins["bakery"]!, ev["v1"]!, rel["v1"]!)).status).toBe("hosted-content-verified");
  log("authoringStopped", { launcherStopped: true, hostsVerified: 2 });
});

test("previously deployed files stay available when the hosting peer stops", async () => {
  const revoked = await peer.stop();
  expect(revoked).toBe(true);
  // Evidence observed earlier (within its validity window) still describes the release.
  for (const h of [hostA, hostB]) expect((await served(h.origins["bakery"]!, ev["v1"]!, rel["v1"]!)).status).toBe("hosted-content-verified");
  log("peerStopped", { grantRevoked: revoked, hostsVerified: 2 });
});

test("static host restart recovers the active release; with host A stopped, host B keeps serving", async () => {
  await stopContainer(hostA.name);
  const down = await verifyHostedWebsite({ origin: hostA.origins["bakery"]!, allowedOrigins: [hostA.origins["bakery"]!], evidence: ev["v1"]!, context: context(rel["v1"]!, ev["v1"]!.network.publishingDna), timeoutMs: 2000 });
  expect(down.status).toBe("host-unreachable");
  expect((await served(hostB.origins["bakery"]!, ev["v1"]!, rel["v1"]!)).status).toBe("hosted-content-verified");
  await restartStaticHost(hostA);
  expect((await served(hostA.origins["bakery"]!, ev["v1"]!, rel["v1"]!)).status).toBe("hosted-content-verified");
  log("restartAndTwoHosts", { hostAWhileStopped: down.status, hostB: "hosted-content-verified", hostAAfterRestart: "hosted-content-verified" });
});

test("publish a second version, deploy it to host A; host B is identified as serving an older release", async () => {
  // The hosting peer is the always-on node: it comes back first, then the publisher.
  peer = await PublishingPeer.start({ dir: path.join(OUT, "hosting-peer"), bootstrapUrl, networkSeed: SEED, happ: HAPP, allowLabBridge: true });
  A = await LauncherProcess.start(stateA, portA, ["--publishing-network", SEED, "--bootstrap-url", bootstrapUrl, "--lab-bridge"]);
  pageA = await ctxA.newPage();
  await connectPage(pageA, A);
  await goWebsites(pageA);
  await pageA.getByTestId("site-card").filter({ hasText: "Hillside Bakery" }).getByTestId("site-open").click();
  await setHeading(pageA, "Hillside Bakery — now open on Sundays");
  await save(pageA);
  const x = await exportWebsiteZip(pageA);
  const r = await recordRelease(pageA);
  expect(r.digest).toBe(x.digest);
  expect(r.site).toBe(rel["v1"]!.site);
  await publishDialog(pageA).getByTestId("publish-close").click();
  rel["v2"] = { ...r, zip: x.file };
  log("releaseV2", { ...r, publishAttempts: publishAttempts.at(-1) });
  ev["v2"] = await peer.waitForEvidence(r.release, 120_000, 2);
  ev["v1now"] = await peer.waitForEvidence(rel["v1"]!.release, 60_000, 2);
  await deploy(storeA, "v2", ev["v2"]);
  expect((await served(hostA.origins["bakery"]!, ev["v2"], rel["v2"]!)).status).toBe("hosted-content-verified");
  const b = await served(hostB.origins["bakery"]!, ev["v1now"], rel["v1"]!);
  expect(b.status).toBe("older-release-hosted");
  const page = await visitor.newPage();
  await page.goto(hostA.origins["bakery"]!);
  await expect(page.locator("h1, h2").first()).toContainText("Sundays");
  await shot(page, "05-hosted-v2-host-a");
  await page.close();
  log("deployV2", { hostA: "hosted-content-verified", hostB: b.status });
});

test("roll host A back to v1: served and verified as an older release; Holochain history untouched", async () => {
  const p = new LocalStaticProvider(storeA, {});
  const r = await p.rollback("bakery", rel["v1"]!.release);
  expect(r.previous).toBe(rel["v2"]!.digest);
  const v = await served(hostA.origins["bakery"]!, ev["v1now"]!, rel["v1"]!);
  expect(v.status).toBe("older-release-hosted");
  // the publishing network still shows v2 as the latest release
  const now = await peer.waitForEvidence(rel["v2"]!.release, 60_000, 2);
  expect(now.history?.releases.map((x) => x.release).sort()).toEqual([rel["v1"]!.release, rel["v2"]!.release].sort());
  const page = await visitor.newPage();
  await page.goto(hostA.origins["bakery"]!);
  await expect(page.locator("h1, h2").first()).toContainText("fresh bread every morning");
  await shot(page, "06-rolled-back-host-a");
  await page.close();
  log("rollback", { hostA: v.status, historyLength: now.history?.releases.length });
});

test("altered served content is detected; an exact clone on another origin also matches (limitation)", async () => {
  // Two isolated synthetic origins on loopback (Caddy host processes): a TAMPERED copy and
  // an EXACT CLONE of the legitimate release.
  const tStore = ReleaseStore.open(path.join(OUT, "host-tampered"));
  const cStore = ReleaseStore.open(path.join(OUT, "host-clone"));
  await deploy(tStore, "v2", ev["v2"]!);
  await deploy(cStore, "v2", ev["v2"]!);
  const tf = path.join(tStore.siteDir("bakery"), "active", "styles.css");
  chmodSync(path.join(tStore.siteDir("bakery"), "releases", rel["v2"]!.digest), 0o755);
  chmodSync(tf, 0o644);
  // Same-length tampering (one character changed): only the SHA-256 comparison catches it.
  const css = readFileSync(tf, "utf8");
  const at = css.indexOf("{");
  writeFileSync(tf, css.slice(0, at) + "{" + css.slice(at + 1).replace(/[0-9]/, (d) => String((Number(d) + 1) % 10)));
  expect(readFileSync(tf).length).toBe(Buffer.byteLength(css));
  const [tp, cp] = [await freePort(), await freePort()];
  const tc = await startCaddy(path.join(OUT, "caddy-tampered"), caddyConfig({ sitesRoot: path.join(tStore.root, "sites"), sites: [{ label: "bakery", listen: `127.0.0.1:${tp}` }], health: `127.0.0.1:${await freePort()}` }), [tp]);
  const cc = await startCaddy(path.join(OUT, "caddy-clone"), caddyConfig({ sitesRoot: path.join(cStore.root, "sites"), sites: [{ label: "bakery", listen: `127.0.0.1:${cp}` }], health: `127.0.0.1:${await freePort()}` }), [cp]);
  try {
    const tampered = await served(`http://127.0.0.1:${tp}`, ev["v2"]!, rel["v2"]!);
    expect(tampered.status).toBe("hosted-content-mismatch");
    expect(tampered.release?.fileIssues).toContainEqual({ code: "ALTERED_FILE", path: "styles.css" });
    const legit = await served(hostB.origins["bakery"]!, ev["v1now"]!, rel["v1"]!);
    const clone = await served(`http://127.0.0.1:${cp}`, ev["v2"]!, rel["v2"]!);
    // The clone passes CONTENT verification: integrity is not origin authenticity.
    expect(clone.status).toBe("hosted-content-verified");
    expect(clone.origin).not.toBe(hostA.origins["bakery"]);
    log("tamperAndClone", { tampered: tampered.status, tamperedIssues: tampered.release?.fileIssues, cloneOrigin: clone.origin, cloneStatus: clone.status, legitimateHostB: legit.status });
  } finally {
    await stopManaged(tc);
    await stopManaged(cc);
  }
});

test("the host side never holds private authoring data or publisher credentials", async () => {
  const forbidden = ["project.json", "keystore-passphrase", "state.json", ".openweb"];
  const walk = (d: string): string[] => {
    const out: string[] = [];
    // Symbolic links (`active`) are skipped: their targets are walked as release directories.
    for (const e of readdirSafe(d)) if (!e.link) out.push(...(e.dir ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    return out;
  };
  for (const root of [storeA.root, storeB.root]) {
    const files = walk(root);
    for (const f of files) expect(forbidden.some((x) => f.endsWith(x)), f).toBe(false);
    const text = files.map((f) => readFileSync(f).toString("latin1")).join("\n");
    expect(text).not.toContain(SEED); // not even the network seed is on the static hosts
  }
  // The container sees only the read-only sites/ tree.
  const ls = docker(["exec", hostA.name, "/bin/ls", "-a", "/srv/sites/bakery"]).stdout.split("\n").filter(Boolean).sort();
  expect(ls).toEqual([".", "..", "active", "releases"]);
  const write = docker(["exec", hostA.name, "/bin/sh", "-c", "echo x > /srv/sites/bakery/x"]);
  expect(write.status).not.toBe(0);
});

function readdirSafe(d: string): { name: string; dir: boolean; link: boolean }[] {
  try {
    return readdirSync(d, { withFileTypes: true }).map((e) => ({ name: e.name, dir: e.isDirectory() && !e.isSymbolicLink(), link: e.isSymbolicLink() }));
  } catch {
    return [];
  }
}
