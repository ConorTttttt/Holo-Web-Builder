/**
 * Test-only helpers for the M6 hosting tests: synthetic openweb-static-site/1 websites and
 * synthetic release evidence. Real evidence from real conductors is covered by the lab and
 * end-to-end tests (scripts/hosting/lab.test.ts, ui/tests/e2e/hosting.spec.ts).
 */
import { createHash, randomBytes } from "node:crypto";
import { writeZip } from "../../shared/zip.ts";
import { EVIDENCE_PROTOCOL, PUBLISHING_PROTOCOL, type ReleaseEvidence, type ReleaseObservation } from "../../shared/release-verify.ts";

/** A valid 1x1 PNG (accepted by shared/image-sniff.ts). */
export const PNG_1X1 = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64"));

export const sha256 = (b: Uint8Array | string): string => createHash("sha256").update(b).digest("hex");
const holo = (prefix: string): string => prefix + randomBytes(36).toString("base64url");
export const fakeAction = (): string => holo("uhCkk");
export const fakeAgent = (): string => holo("uhCAk");
export const fakeDna = (): string => holo("uhC0k");

export function manifestOf(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  const list = [...files.entries()]
    .filter(([p]) => p !== "openweb-manifest.json")
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, d]) => ({ path, bytes: d.length, sha256: sha256(d) }));
  return new TextEncoder().encode(JSON.stringify({ format: "openweb-static-site", formatVersion: 1, generator: "openweb-studio-static/1", files: list }));
}

export interface Site {
  files: Map<string, Uint8Array>;
  zip: Uint8Array;
  digest: string;
  css: string;
}

/** A small synthetic website; `heading` and `colour` make versions differ. */
export function makeSite(heading: string, colour = "#7a3b12", opts: { image?: boolean } = {}): Site {
  const enc = new TextEncoder();
  const asset = `assets/${sha256(PNG_1X1)}.png`;
  const img = opts.image === false ? "" : `<img class="ow-image" src="${asset}" alt="A loaf of bread" width="1" height="1">`;
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="no-referrer"><title>Synthetic Bakery</title><link rel="stylesheet" href="styles.css"></head><body><section class="ow-section"><h1 class="ow-heading" id="h">${heading}</h1><p class="ow-paragraph">Fresh bread every morning.</p><a class="ow-button" href="#contact">Visit us</a>${img}</section></body></html>`;
  const css = `.ow-section{padding:48px 24px}#h{color:${colour}}`;
  const files = new Map<string, Uint8Array>([
    ["index.html", enc.encode(html)],
    ["styles.css", enc.encode(css)],
  ]);
  if (opts.image !== false) files.set(asset, PNG_1X1);
  const manifest = manifestOf(files);
  files.set("openweb-manifest.json", manifest);
  return { files, zip: zipOf(files), digest: sha256(manifest), css };
}

export function zipOf(files: ReadonlyMap<string, Uint8Array>): Uint8Array {
  return writeZip([...files.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, data]) => ({ path, data })));
}

export interface Identity {
  dna: string;
  site: string;
  author: string;
}
export const newIdentity = (): Identity => ({ dna: fakeDna(), site: fakeAction(), author: fakeAgent() });

export function observation(id: Identity, digest: string, release = fakeAction(), previous: string | null = null, committedAt = Date.now()): ReleaseObservation {
  return { release, site: id.site, previous, author: id.author, committedAt, schemaVersion: 1, manifestFormat: "openweb-static-site/1", digestAlgorithm: "sha-256", manifestDigest: digest };
}

/** Synthetic evidence "as retrieved by the host's peer" for the given release + history. */
export function evidenceFor(id: Identity, release: ReleaseObservation, history: ReleaseObservation[] = [release], observedAt = Date.now()): ReleaseEvidence {
  return {
    protocol: EVIDENCE_PROTOCOL,
    source: "holochain-agent",
    network: { protocol: PUBLISHING_PROTOCOL, publishingDna: id.dna },
    observedAt,
    release,
    site: { site: id.site, author: id.author, createdAt: observedAt - 1000 },
    history: { releases: history, unavailable: 0, truncated: false },
  };
}

export const expectationFor = (id: Identity, release: string) => ({ publishingDna: id.dna, site: id.site, publisher: id.author, release });
