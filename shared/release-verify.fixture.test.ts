/**
 * The committed representative synthetic release records (captured from a real
 * two-agent Playwright run: ui/tests/fixtures/verification/) verify with the library,
 * independently of the editor and of any conductor; the altered copy does not.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { evaluate, parseEvidence, readWebsiteZip, verifyWebsiteFiles } from "./release-verify.ts";

const DIR = path.resolve(import.meta.dirname, "../ui/tests/fixtures/verification");
const present = existsSync(path.join(DIR, "release-evidence.json"));

describe.skipIf(!present)("committed synthetic release fixtures", () => {
  const ev = parseEvidence(JSON.parse(readFileSync(path.join(DIR, "release-evidence.json"), "utf8")) as unknown);
  it("the evidence parses strictly and came from a Holochain agent of the publishing network", () => {
    expect(ev.ok).toBe(true);
    if (ev.ok) expect(ev.evidence.source).toBe("holochain-agent");
  });
  it("the released website files verify against the release; the altered copy does not", async () => {
    if (!ev.ok) throw new Error("evidence");
    const e = ev.evidence;
    const ctx = { publishingDna: e.network.publishingDna, site: e.release.site, publisher: e.release.author, release: e.release.release, now: e.observedAt + 60_000 };
    const good = await readWebsiteZip(new Uint8Array(readFileSync(path.join(DIR, "release-website.zip"))));
    if (!good.ok) throw new Error("zip");
    const rep = evaluate(ctx, await verifyWebsiteFiles(good.files), e);
    expect(rep.conclusion).toBe("files-match-authorised-release");
    expect(rep.properties.find((p) => p.id === "evidence-sufficient")?.reason).toBe("OK");
    // A day later the same evidence no longer describes the current state.
    const later = evaluate({ ...ctx, now: e.observedAt + 86_400_000 }, await verifyWebsiteFiles(good.files), e);
    expect(later.properties.find((p) => p.id === "evidence-sufficient")?.reason).toBe("EVIDENCE_STALE");
    expect(later.conclusion).toBe("files-match-authorised-release");
    const bad = await readWebsiteZip(new Uint8Array(readFileSync(path.join(DIR, "release-website-altered.zip"))));
    if (!bad.ok) throw new Error("zip");
    expect(evaluate(ctx, await verifyWebsiteFiles(bad.files), e).conclusion).toBe("files-do-not-match");
  });
});
