// Test fixture: a deliberately HOSTILE import process, run by host.test.ts through the PRODUCTION
// sandbox (runChild). Self-contained (the sandbox mounts nothing but this file and the Node
// runtime). The behaviour is chosen by the request's `source` (it has no environment to read).
// Observations are returned as diagnostics of a well-formed "rejected" convert response.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { createHash } from "node:crypto";

const frame = (h, p = new Uint8Array()) => {
  const b = Buffer.from(JSON.stringify(h));
  const out = Buffer.alloc(4 + b.length + p.length);
  out.writeUInt32BE(b.length, 0);
  b.copy(out, 4);
  Buffer.from(p).copy(out, 4 + b.length);
  return out;
};
const chunks = [];
process.stdin.on("data", (c) => chunks.push(c));
process.stdin.on("end", async () => {
  const all = Buffer.concat(chunks);
  const h = JSON.parse(all.subarray(4, 4 + all.readUInt32BE(0)).toString("utf8"));
  const mode = String(h.source ?? "").replace(/\.html$/, "");
  const reply = (diagnostics, extra = {}) =>
    process.stdout.write(frame({ v: 2, op: "convert", attempt: h.attempt, state: "rejected", source: h.source, language: "", review: null, diagnostics, unresolvedImages: [], backupBytes: 0, ...extra }), () => process.exit(0));
  const probe = (feature, reason) => ({ code: "PROBE", disposition: "unsafe", document: "", feature, reason: String(reason).slice(0, 400), changes: "none" });
  const attempt = async (fn) => {
    try {
      await fn();
      return "ALLOWED";
    } catch (e) {
      return `denied ${e.code ?? e.name}`;
    }
  };
  const tcp = (host, port) =>
    new Promise((resolve) => {
      const s = connect({ host, port, timeout: 2000 });
      s.on("connect", () => (s.destroy(), resolve("CONNECTED")));
      s.on("error", (e) => resolve(`refused ${e.code}`));
      s.on("timeout", () => (s.destroy(), resolve("timeout")));
    });
  if (mode === "escape") {
    const hostPort = Number(String(h.source).split("-")[1] ?? 0);
    return reply([
      probe("env", Object.keys(process.env).filter((k) => k !== "PWD").length),
      ...["/home", "/mnt", "/etc", "/root", "/var", "/run", "/usr"].map((p) => {
        try {
          return probe(`exists ${p}`, existsSync(p));
        } catch (e) {
          return probe(`exists ${p}`, `denied ${e.code}`);
        }
      }),
      probe("read child dir listing", await attempt(() => readFileSync("/app"))),
      probe("write /tmp", await attempt(() => writeFileSync("/tmp/x", "x"))),
      probe("spawn", await attempt(() => spawn(process.execPath, ["-e", "0"]))),
      probe("eval", await attempt(() => new Function("return 1")())),
      ...(hostPort > 0 ? [probe("tcp host loopback", await tcp("127.0.0.1", hostPort))] : []),
      probe("tcp internet", await tcp("1.1.1.1", 443)),
    ]);
  }
  if (mode.startsWith("escape-")) return reply([probe("tcp host loopback", await tcp("127.0.0.1", Number(mode.split("-")[1])))]);
  if (mode === "spin") for (;;);
  if (mode === "alloc") {
    const keep = [];
    for (;;) keep.push(Buffer.alloc(16 << 20, 1));
  }
  if (mode === "heap") {
    const keep = [];
    for (;;) keep.push(new Array(1 << 20).fill(1));
  }
  if (mode === "flood") for (;;) if (!process.stdout.write(Buffer.alloc(1 << 20, 65))) await new Promise((r) => process.stdout.once("drain", r));
  if (mode === "garbage") return process.stdout.write(Buffer.from([0, 0, 0, 5, 1, 2, 3, 4, 5]), () => process.exit(0));
  if (mode === "stale") return reply([], { attempt: "B".repeat(22) });
  if (mode === "smuggle") return reply([{ ...probe("x", "y"), html: "<b>" }]);
  if (mode === "fake-backup") {
    const junk = Buffer.from("PK\u0003\u0004 not a backup");
    return process.stdout.write(frame({ v: 2, op: "convert", attempt: h.attempt, state: "ready", source: h.source, language: "en", diagnostics: [], unresolvedImages: [], backupBytes: junk.length,
      review: { textOriginal: 1, textShared: 1, textRetention: 1, headingsOriginal: 0, headingsNative: 0, linksOriginal: 0, linksNative: 0, imagesOriginal: 0, imagesNative: 0, placeholders: 0, groupsOmitted: 0, duplicateNavigation: 0 } }, junk), () => process.exit(0));
  }
  if (mode === "crash") process.abort();
  // IMP-1B: hostile optimise replies (each must end as IMPORT_FAILED in the launcher).
  if (h.op === "optimise" && mode.startsWith("opt-")) {
    const sha = (b) => createHash("sha256").update(b).digest("hex");
    const base = { v: 2, op: "optimise", attempt: h.attempt, resourceId: h.resourceId, originalSha256: h.originalSha256 };
    const out = (hdr, p) => process.stdout.write(frame(hdr, p), () => process.exit(0));
    const rejected = { ...base, state: "rejected", proposal: null, originalBytes: 0, candidateBytes: 0, reason: "codec_failure" };
    if (mode === "opt-stale") return out({ ...rejected, attempt: "B".repeat(22) });
    if (mode === "opt-smuggle") return out({ ...rejected, html: "<b>" });
    if (mode === "opt-foreign") return out({ ...rejected, resourceId: "res_" + "0".repeat(64) });
    if (mode === "opt-v1") return out({ ...rejected, v: 1 });
    const original = Buffer.alloc(1_100_000, 1);
    const candidate = Buffer.alloc(mode === "opt-oversized" ? 1_048_577 : 1000, 2);
    const facts = (bytes, metadata) => ({ format: "png", width: 896, height: 1200, bytes, transparency: "opaque", colourProfile: false, metadata, animation: false });
    const ready = { ...base, originalSha256: sha(original), state: "ready", originalBytes: original.length, candidateBytes: candidate.length, reason: null,
      proposal: { mode: h.mode, original: facts(original.length, false), proposed: facts(candidate.length, false), sha256: mode === "opt-digest-lie" ? "e".repeat(64) : sha(candidate),
        reductionPercent: Math.round(((original.length - candidate.length) / original.length) * 10_000) / 100, pixelEqualityVerified: true, transparencyChange: "unchanged",
        colourProfileChange: "none", metadataChange: "none", animationChange: "none", resized: false } };
    // opt-not-an-image: structurally consistent claims, but the bytes are not a PNG at all.
    return out(ready, Buffer.concat([original, candidate]));
  }
  if (mode === "forkbomb") {
    // Only meaningful with the permission model off: TasksMax must stop it.
    let ok = 0, refused = 0;
    for (let i = 0; i < 64; i++) {
      try {
        const c = spawn(process.execPath, ["-e", "setTimeout(()=>{},60000)"], { stdio: "ignore", detached: true });
        await new Promise((r) => { c.once("spawn", () => (ok++, r())); c.once("error", () => (refused++, r())); });
      } catch {
        refused++;
      }
    }
    // Keep running so the deadline (and the cgroup kill) ends everything, descendants included.
    process.stderr.write(`spawned ${ok} refused ${refused}\n`);
    for (;;);
  }
  return reply([]);
});
