/** Detached worker lifecycle and resource check. Pass a local FORM & FIELD ZIP as the optional second argument. */
import assert from "node:assert/strict";
import { open } from "node:fs/promises";
import { basename } from "node:path";
import { runIsolatedImport, checkInputSizes } from "../src/importing/isolated.ts";
import { compileUtilities } from "../src/importing/tailwind.ts";
import { readBackup } from "../src/portable/backup.ts";
import { IMPORT_LIMITS } from "../src/importing/model.ts";
import { writeZip } from "../../shared/zip.ts";

const encode = (text) => new TextEncoder().encode(text);
const html = (markup) => ({ files: [{ path: "index.html", bytes: encode(markup) }] });
const small = html("<main><h1>Local acceptance</h1><p>Example</p></main>");
const large = html("<h1>Large source</h1><!--" + "x".repeat(IMPORT_LIMITS.sourceBytes - 35) + "-->");
const near = html("<h1>Bounded</h1>" + "<i>x</i>".repeat(3_900));
const invalid = html("<style>p{</style><p>Malformed style</p>");
const many = { source: "page-0.html", files: [{ path: "fixture.zip", bytes: writeZip(Array.from({ length: 24 }, (_, i) =>
  ({ path: `page-${i}.html`, data: small.files[0].bytes })) ) }] };
const rejected = { files: [...small.files, { path: "bad.zip", bytes: new Uint8Array([80, 75, 3, 4]) }] };
assert(!checkInputSizes([{ path: "large.html", size: IMPORT_LIMITS.sourceBytes + 1 }]));
assert(!checkInputSizes([{ path: "large.zip", size: IMPORT_LIMITS.archiveBytes + 1 }]));
const measurements = [];
async function check(name, input, expected, options) {
  const start = performance.now();
  let heartbeats = 0;
  let maximumGap = 0;
  let previous = start;
  const poll = setInterval(() => {
    const now = performance.now();
    maximumGap = Math.max(maximumGap, now - previous);
    previous = now;
    heartbeats++;
  }, 10);
  try {
    const outcome = await runIsolatedImport(input, options);
    assert.equal(outcome.state, expected, name);
    const elapsedMs = performance.now() - start;
    if (outcome.state === "ready") assert((await readBackup(outcome.backup)).ok);
    measurements.push({ name, state: outcome.state, elapsedMs, heartbeats, maximumGap, ...outcome.measurements,
      processPeakKiB: process.resourceUsage().maxRSS });
  } finally { clearInterval(poll); }
}
await check("small-cold", small, "ready");
await check("large-near-byte-limit", large, "ready");
await check("max-document-zip", many, "ready");
await check("near-node-limit-refused-by-native-budget", near, "rejected");
await check("malformed-css", invalid, "rejected");
await check("malformed-companion", rejected, "rejected");
await check("deadline", large, "deadline", { deadlineMs: 1 });
const active = new AbortController();
let cancelledAt;
await check("active-cancellation", large, "cancelled", { signal: active.signal, onStarted: () => {
  cancelledAt = performance.now();
  active.abort();
} });
assert(cancelledAt !== undefined);
measurements.at(-1).cancelToJoinedMs = performance.now() - cancelledAt;
await check("after-cancellation", small, "ready");
await check("repeat-fresh-worker", small, "ready");
if (process.argv[2]) {
  const path = basename(process.argv[2]);
  const handle = await open(process.argv[2], "r");
  try {
    const stat = await handle.stat();
    assert(stat.isFile() && checkInputSizes([{ path, size: stat.size }]));
    const bytes = new Uint8Array(stat.size);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    assert.equal(bytesRead, bytes.length);
    await check("stitch-zip", { files: [{ path, bytes }], source: process.argv[3] }, "ready");
  } finally { await handle.close(); }
}
for (const name of ["compiler-cold", "compiler-warm"]) {
  const start = performance.now();
  await compileUtilities(["grid", "grid-cols-2", "md:grid-cols-3", "px-4", "font-medium"]);
  measurements.push({ name, elapsedMs: performance.now() - start, processPeakKiB: process.resourceUsage().maxRSS });
}
console.log(JSON.stringify(measurements, null, 2));
