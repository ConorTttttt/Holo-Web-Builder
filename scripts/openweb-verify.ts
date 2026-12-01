/**
 * openweb-verify: independent release verification (`openweb-release-verification/1`).
 * Needs neither the editor nor a conductor: it checks website files against release
 * evidence and an expected verification context. Specification:
 * docs/formats/release-verification.md.
 *
 * Usage:
 *   node scripts/openweb-verify.ts --files <dir|website.zip> --evidence <evidence.json> \
 *        --network <publishing DNA hash> [--site <hash>] [--publisher <agent key>] \
 *        [--release <hash>] [--digest <hex>] [--json]
 *   node scripts/openweb-verify.ts --files <dir|website.zip>        (file integrity only)
 *
 * Exit codes: 0 = files match the authorised release; 1 = any other conclusion;
 * 2 = usage or unreadable input. Output never contains file contents.
 */
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  ACTION_HASH_B64,
  AGENT_KEY_B64,
  CONCLUSION_TEXT,
  DNA_HASH_B64,
  LIMITS_TEXT,
  PROPERTY_TEXT,
  REASON_TEXT,
  VERIFY_LIMITS,
  evaluate,
  parseEvidence,
  readWebsiteZip,
  verifyWebsiteFiles,
  type VerificationContext,
} from "../shared/release-verify.ts";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? undefined : process.argv[i + 1];
}
function usage(msg: string): never {
  console.error(`openweb-verify: ${msg}`);
  process.exit(2);
}

/** Read a directory of website files without following symbolic links. */
function readDir(root: string): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  let total = 0;
  const walk = (dir: string, rel: string): void => {
    for (const name of readdirSync(dir)) {
      const abs = path.join(dir, name);
      const r = rel === "" ? name : `${rel}/${name}`;
      const st = lstatSync(abs);
      if (st.isSymbolicLink()) usage(`refusing symbolic link: ${r}`);
      if (st.isDirectory()) walk(abs, r);
      else if (st.isFile()) {
        total += st.size;
        if (total > VERIFY_LIMITS.maxTotalBytes || out.size > VERIFY_LIMITS.maxFiles) usage("website files exceed the verifier limits");
        out.set(r, new Uint8Array(readFileSync(abs)));
      }
    }
  };
  walk(root, "");
  return out;
}

async function main(): Promise<void> {
  const filesArg = arg("files");
  if (filesArg === undefined) usage("--files is required");
  const st = lstatSync(filesArg, { throwIfNoEntry: false });
  if (st === undefined) usage("--files does not exist");
  let files: Map<string, Uint8Array>;
  if (st.isDirectory()) files = readDir(filesArg);
  else {
    const z = await readWebsiteZip(new Uint8Array(readFileSync(filesArg)));
    if (!z.ok) usage(`the website archive was refused (${z.issue.code})`);
    files = z.files;
  }
  const check = await verifyWebsiteFiles(files);
  const json = process.argv.includes("--json");
  const evidencePath = arg("evidence");
  if (evidencePath === undefined) {
    if (json) console.log(JSON.stringify({ files: check }, null, 2));
    else {
      console.log(check.ok ? "Website files match their file list." : "Website files do NOT match their file list.");
      for (const i of check.issues) console.log(`  - ${i.code}${i.path !== undefined ? ` ${i.path}` : ""}`);
      console.log(`Fingerprint (SHA-256 of openweb-manifest.json): ${check.manifestDigest ?? "none"}`);
      console.log("No release evidence was supplied, so nothing shows who published these files.");
    }
    // Without release evidence there is no authorised release to match: never exit 0.
    process.exit(1);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(evidencePath, "utf8"));
  } catch {
    usage("the evidence file is not valid JSON");
  }
  const ev = parseEvidence(raw);
  if (!ev.ok) usage(`the evidence was refused (${ev.issue})`);
  const network = arg("network");
  if (network === undefined || !DNA_HASH_B64.test(network)) usage("--network <publishing DNA hash> is required");
  const ctx: VerificationContext = { publishingDna: network };
  const site = arg("site");
  const publisher = arg("publisher");
  const release = arg("release");
  const digest = arg("digest");
  if (site !== undefined) ctx.site = ACTION_HASH_B64.test(site) ? site : usage("--site is not an action hash");
  if (publisher !== undefined) ctx.publisher = AGENT_KEY_B64.test(publisher) ? publisher : usage("--publisher is not an agent key");
  if (release !== undefined) ctx.release = ACTION_HASH_B64.test(release) ? release : usage("--release is not an action hash");
  if (digest !== undefined) ctx.digest = /^[0-9a-f]{64}$/.test(digest) ? digest : usage("--digest is not a lowercase SHA-256 hex digest");
  const report = evaluate(ctx, check, ev.evidence);
  if (json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log(CONCLUSION_TEXT[report.conclusion]);
    for (const p of report.properties) console.log(`  [${p.status}] ${PROPERTY_TEXT[p.id]}: ${REASON_TEXT[p.reason]}`);
    for (const i of report.fileIssues) console.log(`  file issue: ${i.code}${i.path !== undefined ? ` ${i.path}` : ""}`);
    for (const l of LIMITS_TEXT) console.log(`Note: ${l}`);
  }
  process.exit(report.conclusion === "files-match-authorised-release" ? 0 : 1);
}

main().catch(() => usage("unexpected failure (no details are printed)"));
