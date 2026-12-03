#!/usr/bin/env bash
# IMP-1B release-candidate verification (run inside `nix develop`, from a CLEAN committed tree).
#
#   OPENWEB_IMPORT_PRIVATE=/private/imp1b-run [OPENWEB_IMP1A_PRIVATE=/private/imp0l-run] \
#   [OPENWEB_IMP1B_INVENTORY=/private/imp0l-fixtures/SHA256SUMS] VERIFY_REQUIRE_CLEAN=1 \
#     bash scripts/verify-imp1b.sh
#
# OPENWEB_IMPORT_PRIVATE holds manifest.json listing the SIX primary original archives (FORM &
# FIELD, Flowspace, Olive & Ember, STILL, COMMON GROUND, NODE ATLAS), outside git. Their SHA-256
# must match the owner's APPROVED inventory (the SHA256SUMS delivered with the fixture package);
# a newly computed inventory is never accepted as approval. Missing fixtures, unavailable
# isolation, a skipped/flaky/empty suite or any divergence is a FAILURE: this gate has no skips.
# Harness: scripts/lib/verify-harness.sh (one private log directory per run; 0 PASS, 1 FAIL).
# Starts and stops only project-owned processes; the owner's installation is never touched.
set -uo pipefail
cd "$(dirname "$0")/.."
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
BASE=da7c2eeb30b39957eef41c528f0331c18525b21f
WEB_DNA=uhC0k1Png_QbXJTmEb7yUKg880W25DodEAtpbkgbI6Rr8J7-DB67I
PUB_DNA=uhC0kWmDqBXtUB8gxlMFlWfhg-xXMtBThuhB1vLe7CE8iXS_ZGTDs
EXPORT_DIGEST=8df5057caf837d312dd7879e48a8412d58e9a51323673fdd912c2f3230cbb996
VERIFY_NAME=verify-imp1b source scripts/lib/verify-harness.sh
ROOT=$(pwd -P)
PRIV="${OPENWEB_IMPORT_PRIVATE:-}"
BASE_PRIV="${OPENWEB_IMP1A_PRIVATE:-$PRIV}"
INVENTORY="${OPENWEB_IMP1B_INVENTORY:-}"
NETNS=(unshare --user --map-root-user --net bash -c)
AS_USER="unshare --user --map-user=$(id -u) --map-group=$(id -g)"
hashes="w=\$(hc dna hash dnas/site_builder/workdir/site_builder.dna); p=\$(hc dna hash dnas/publishing/workdir/openweb_publishing.dna); echo website \$w; echo publishing \$p; test \"\$w\" = $WEB_DNA && test \"\$p\" = $PUB_DNA"
# Absolute evidence directory: some steps run from ui/ (Playwright), where a relative path would
# write evidence into the checkout.
OUT="$ROOT/$OUT"
export OPENWEB_VERIFY_OUT="$OUT"
HEAD_AT_START=$(git rev-parse HEAD)

# 01: baseline, platform and the private fixture inventory (no fixture byte is copied or logged).
step 01-preflight-and-fixtures node --input-type=module - "$ROOT" "$BASE" "$PRIV" "$BASE_PRIV" "$INVENTORY" <<'JS'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, resolve, sep } from "node:path";
const [root, base, privArg, basePrivArg, inventoryArg] = process.argv.slice(2);
assert.equal(process.platform, "linux", "Linux isolation is mandatory");
execFileSync("git", ["merge-base", "--is-ancestor", base, "HEAD"]);
console.log("baseline", base, "is an ancestor of", execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim());
assert(privArg, "OPENWEB_IMPORT_PRIVATE is not set: the six original fixtures are mandatory");
for (const d of [privArg, basePrivArg]) {
  const p = realpathSync(d);
  assert(statSync(p).isDirectory() && p !== root && !p.startsWith(root + sep), "fixture directories must be outside the checkout");
  assert(existsSync(resolve(p, "manifest.json")), `manifest.json missing in ${d}`);
}
const priv = realpathSync(privArg);
const list = JSON.parse(readFileSync(resolve(priv, "manifest.json"), "utf8"));
const expected = ["form & field", "flowspace", "olive & ember", "still", "common ground", "node atlas"];
const norm = (x) => x.trim().replace(/\s+/g, " ").toLowerCase();
assert(Array.isArray(list) && list.length === 6, "exactly six primary fixtures are required");
const seen = new Set();
const archives = list.map((m) => {
  assert(typeof m.name === "string" && expected.includes(norm(m.name)) && !seen.has(norm(m.name)), `unknown or duplicate fixture ${m.name}`);
  seen.add(norm(m.name));
  assert(typeof m.archive === "string" && /\.zip$/i.test(m.archive) && typeof m.document === "string" && m.document.length > 0);
  const p = realpathSync(resolve(priv, m.archive));
  assert(!p.startsWith(root + sep), "archive inside the checkout");
  return { name: m.name, path: p };
});
const inventory = inventoryArg || resolve(dirname(archives[0].path), "SHA256SUMS");
assert(existsSync(inventory), `approved inventory ${inventory} missing`);
const approved = new Map(readFileSync(inventory, "utf8").trim().split("\n").map((l) => { const [h, f] = l.trim().split(/\s+/); return [basename(f), h]; }));
for (const a of archives) {
  const h = createHash("sha256").update(readFileSync(a.path)).digest("hex");
  assert.equal(h, approved.get(basename(a.path)), `${a.name}: archive does not match the approved inventory`);
  console.log(`${a.name}: ${h.slice(0, 12)}… matches the approved inventory`);
}
JS
step 02-build                      bash -c 'npm run build:happ && npm run build:ui && npm run build:import-child'
step 03-dna-hashes-unchanged       bash -c "$hashes"
step 04-dna-reproducible           bash scripts/check-dna-reproducible.sh
step 05-typecheck                  npm run typecheck
step 06-cargo-fmt                  cargo fmt --all -- --check
step 07-unit-all                   npx vitest run
# Explicit IMP-1B suites: older green suites can never satisfy this gate.
step 08-imp1b-unit                 npx vitest run ui/src/importing/imp1b.test.ts scripts/launcher/import/imp1b-optimisation.test.ts shared/imp1b-image-boundary.test.ts ui/src/importing/review-policy.test.ts scripts/launcher/import/host.test.ts --reporter=json --outputFile="$OUT/imp1b-unit.json"
step 09-imp1b-unit-evidence node --input-type=module - "$OUT/imp1b-unit.json" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const r = JSON.parse(readFileSync(process.argv[2], "utf8"));
assert(r.success === true && r.numTotalTests > 0 && r.numPassedTests === r.numTotalTests && r.numPendingTests === 0 && r.numTodoTests === 0, "IMP-1B unit tests missing, skipped or failed");
for (const path of ["ui/src/importing/imp1b.test.ts", "scripts/launcher/import/imp1b-optimisation.test.ts", "shared/imp1b-image-boundary.test.ts", "scripts/launcher/import/host.test.ts"]) {
  const s = r.testResults.filter((t) => t.name.endsWith("/" + path));
  assert(s.length === 1 && s[0].assertionResults.length > 0 && s[0].assertionResults.every((t) => t.status === "passed"), `required suite not executed or not green: ${path}`);
  console.log(path, s[0].assertionResults.length, "passed");
}
JS
step 10-isolation-available        bash -c "node --input-type=module -e 'import { probeIsolation } from \"./scripts/launcher/import/host.ts\"; const i = await probeIsolation(true); console.log(JSON.stringify(i.available ? { available: true, closurePaths: i.closure.length, child: i.childDigest } : i)); process.exit(i.available ? 0 : 1);'"
# STILL: BOTH lossless proposals strictly below 1 MiB, original dimensions, exact RGBA (independent decode).
step 11-still-proposals            node scripts/launcher/import/acceptance-still.ts --private "$PRIV" "$OUT/still-proposals.json"
step 12-browser-editor             bash -c 'cd ui && npx playwright test --project=editor'
step 13-e2e-imp1b-host             bash -c "cd ui && OPENWEB_IMPORT_LIVE=1 OPENWEB_IMPORT_PRIVATE='$PRIV' PLAYWRIGHT_JSON_OUTPUT_FILE='$OUT/imp1b-host.json' npx playwright test --project=import-imp1b --reporter=json,list"
step 14-e2e-imp1b-netns            "${NETNS[@]}" "ip link set lo up && $AS_USER bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 OPENWEB_IMPORT_LIVE=1 OPENWEB_IMPORT_PRIVATE=\"$PRIV\" PLAYWRIGHT_JSON_OUTPUT_FILE=\"$OUT/imp1b-netns.json\" npx playwright test --project=import-imp1b --reporter=json,list'"
step 15-browser-evidence node --input-type=module - "$OUT/imp1b-host.json" "$OUT/imp1b-netns.json" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
for (const file of process.argv.slice(2)) {
  const r = JSON.parse(readFileSync(file, "utf8"));
  assert(r.stats.expected > 0 && r.stats.skipped === 0 && r.stats.unexpected === 0 && r.stats.flaky === 0, `${file}: missing, skipped, flaky or failed browser tests`);
  const tests = [];
  const walk = (s) => { for (const sp of s.specs ?? []) tests.push(...sp.tests); for (const c of s.suites ?? []) walk(c); };
  for (const s of r.suites) walk(s);
  assert(tests.length >= 11 && tests.every((t) => t.projectName === "import-imp1b" && t.expectedStatus === "passed" && t.results.length === 1 && t.results[0].status === "passed"), `${file}: not every IMP-1B browser test passed exactly once`);
  console.log(file, tests.length, "passed once each");
}
JS
# Final owner acceptance: HEADED Chrome on a private Xvfb display (never the owner's desktop):
# ACTUAL browser zoom 75–200 %, accessibility review, reload and launcher-kill interruption.
step 15b-e2e-imp1b-acceptance-headed bash scripts/run-headed.sh bash -c "cd ui && OPENWEB_IMPORT_LIVE=1 OPENWEB_IMPORT_PRIVATE='$PRIV' PLAYWRIGHT_JSON_OUTPUT_FILE='$OUT/imp1b-acceptance.json' npx playwright test --project=import-imp1b-acceptance --reporter=json,list"
step 15c-acceptance-evidence node --input-type=module - "$OUT/imp1b-acceptance.json" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const r = JSON.parse(readFileSync(process.argv[2], "utf8"));
assert(r.stats.expected > 0 && r.stats.skipped === 0 && r.stats.unexpected === 0 && r.stats.flaky === 0, "acceptance tests missing, skipped, flaky or failed");
const tests = [];
const walk = (s) => { for (const sp of s.specs ?? []) for (const t of sp.tests) tests.push({ title: sp.title, t }); for (const c of s.suites ?? []) walk(c); };
for (const s of r.suites) walk(s);
assert(tests.length === 9 && tests.every(({ t }) => t.projectName === "import-imp1b-acceptance" && t.results.length === 1 && t.results[0].status === "passed"), "every acceptance test must pass exactly once");
for (const z of ["75", "100", "125", "150", "200"]) assert(tests.some(({ title }) => title.startsWith(`actual browser zoom ${z} %`)), `browser zoom ${z} % missing`);
console.log(tests.length, "acceptance tests passed once each (actual browser zoom 75/100/125/150/200 %, accessibility, interruption)");
JS
step 16-renderer-parity             bash -c "node ui/tests/renderer-parity.mjs '$OUT/renderer' '$PRIV/manifest.json'"
step 17-renderer-evidence node --input-type=module - "$OUT/renderer" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = process.argv[2];
const r = JSON.parse(readFileSync(`${dir}/renderer-parity-imp1b.json`, "utf8"));
const s = JSON.parse(readFileSync(`${dir}/renderer-parity-summary.json`, "utf8"));
const cases = ["natural", "authored-width", "authored-height", "landscape", "portrait", "transparent", "small-icon", "container", "columns", "missing-placeholder", "replacement", "reopened", "restored"];
const widths = [320, 390, 768, 1024, 1440, 1920], scales = [1, 1.25, 2], zooms = [75, 100, 125];
assert(r.externalRequests === 0 && r.unexplainedStructuralDifferences === 0 && Array.isArray(r.structuralDifferences));
const seen = new Set();
for (const m of r.measurements) {
  assert(cases.includes(m.case) && widths.includes(m.width) && scales.includes(m.scale) && zooms.includes(m.editorZoom));
  assert(Number.isInteger(m.assertions) && m.assertions > 0);
  for (const k of ["maxDx", "maxDy", "maxDw", "maxDh"]) assert.equal(m[k], 0, `${m.case}: ${k}`);
  for (const k of ["cropMatches", "aspectRatioMatches", "surroundingLayoutMatches", "placeholderContractMatches"]) assert.equal(m[k], true, `${m.case}: ${k}`);
  assert(m.overflow.matches);
  seen.add(`${m.case}/${m.width}/${m.scale}/${m.editorZoom}`);
}
for (const c of cases) for (const w of widths) for (const sc of scales) for (const z of zooms) assert(seen.has(`${c}/${w}/${sc}/${z}`), `missing parity ${c}/${w}/${sc}/${z}`);
assert.equal(s.measurements, 180, "historical matrix: 10 projects × 6 widths × 3 scales");
assert(s.projects.filter((p) => p.endsWith("(real)")).length === 6, "all six original fixtures measured");
for (const k of ["worstDx", "worstDy", "worstDw", "worstDh"]) assert.equal(s.strict[k], 0);
assert.equal(s.worstImageCanvasVsExportPx, 0);
assert(s.strictWithoutPlaceholders.worst === 0 && s.strictWithoutPlaceholders.exempted === 0 && s.strictWithoutPlaceholders.comparisons > 0);
console.log(`IMP-1B matrix ${r.measurements.length} (${r.combinations.scenarioWidthScale} scenario/width/scale), historical ${s.measurements}, strict comparisons ${s.strictWithoutPlaceholders.comparisons}, browser-chrome zoom ${r.browserChromeZoom.status}`);
JS
# Historical v1 export bytes are frozen to the approved baseline (never regenerated to hide a change).
step 18-historical-export-fixtures git diff --exit-code "$BASE" -- ui/tests/fixtures/exports
step 19-historical-export-digest   bash -c "d=\$(cat ui/tests/fixtures/exports/synthetic-bakery.manifest-digest.txt); echo \$d; test \"\$d\" = $EXPORT_DIGEST"
step 20-export-regenerated-equal   npx vitest run ui/src/export/static-site.test.ts ui/src/portable/backup.test.ts
step 21-verify-imp1a               env VERIFY_REQUIRE_CLEAN=1 OPENWEB_IMPORT_PRIVATE="$BASE_PRIV" bash scripts/verify-imp1a.sh
step 22-verify-m6                  env -u OPENWEB_IMPORT_LIVE -u OPENWEB_IMPORT_PRIVATE VERIFY_REQUIRE_CLEAN=1 bash scripts/verify-m6.sh
step 23-artifact-scan              node scripts/scan-artifacts.ts
step 24-no-processes-left          bash scripts/lib/check-owned-processes.sh
step 25-no-import-scopes-left      bash -c '! systemctl --user list-units "owimport-*" --all --no-legend | grep .'
step 26-dna-hashes-final           bash -c "$hashes"
# The proposed gate's step 28: the run ends on the SAME commit with a clean tree (restored as a
# failing check after final acceptance; earlier runs only recorded it in result.txt).
step 27-clean-and-pinned           bash -c 'h=$(git rev-parse HEAD); s=$(git status --porcelain); echo "head $h"; test "$h" = "$1" && test -z "$s"' _ "$HEAD_AT_START"
verify_finish
