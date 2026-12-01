# OpenWeb Studio (working name): technical proof of concept

A local-first, no-code static website builder built on Holochain. **Private, unreleased,
not production-ready.** No project licence has been selected yet (see `DECISIONS.md`, D07).

**Current state: Milestone 6, independent website hosting and Holo Hosting research**
(development preview), on top of Milestone 5, verifiable decentralised publishing. There is a
React application (welcome, dashboard, settings) with a three-panel visual editor built on
GrapesJS core, plus a **development-only** launcher that connects the UI to a real local
Holochain conductor.

Websites are **saved privately on your own Holochain source chain**: they are private
entries, readable only by your conductor. The app supports:
- explicit Save (Ctrl+S) with conflict detection;
- your own images (PNG, JPEG, WebP or GIF, up to 1 MiB, deduplicated);
- revision history and restore, which never deletes anything;
- **Export → Editable project** (`.openweb`): a backup you can **Import** into OpenWeb
  Studio on this or another computer, under another Holochain agent, and keep editing.
  It carries the website, not your identity or earlier versions
  ([format](docs/formats/project-backup.md));
- **Export → Website files** (`.zip`): plain HTML, CSS and images that work in any
  browser or on any static host, with a deterministic content fingerprint
  ([format](docs/formats/static-website.md));
- **Preview** of the generated website at desktop, tablet and mobile widths, isolated from
  the app.

- **Publish** (Milestone 5) records a **signed public release** of one saved version. It
  is recorded in a **separate publishing app** under the same Holochain agent; your
  private websites and their history are never moved or changed.
  - The release states the website files' fingerprint, and nothing else about your
    private data ([protocol](docs/formats/publishing-protocol.md)).
  - Another installation on the same (synthetic, isolated) publishing network can
    retrieve the release.
  - **Verify website files** checks separately supplied files against a release and
    reports each property separately
    ([verification](docs/formats/release-verification.md); CLI `scripts/openweb-verify.ts`).
  - Recording a release is **not hosting**: nothing is put online. A matching release
    does not mean a website is safe or belongs to an organisation.

- **Hosting** (Milestone 6, **development preview, command line only**). A host
  operator:
  - runs its own **hosting publishing peer**, an independent agent that holds only
    public release records;
  - verifies a website package against the signed release, and deploys it into
    immutable, read-only release directories served by Caddy, either on the machine or
    in a reproducible OCI container (`nix build .#static-host-image`);
  - can roll back;
  - checks what is actually served over HTTP.

  Tools: `scripts/openweb-host.ts`, [deployment protocol](docs/hosting/deployment-protocol.md),
  [hosted-content verification](docs/hosting/hosted-content-verification.md).
  - **Holo's official Edge Node recipes** (Holochain 0.7.0 / 0.7.1) run the publishing
    app unchanged. The **published** Edge Node image (0.6.1-rc.3) does not
    ([details](docs/hosting/edgenode-deployment.md)).
  - **Holo offers no static website hosting** that OpenWeb could use
    ([research](docs/research/holo-hosting-integration.md)).
  - Nothing is hosted publicly. Only isolated lab networks are used.

Everything works without internet access. Publishing networks are local-only by default.
Synthetic test networks run on a project-owned loopback bootstrap. No public network is
used.
Verified results: [`docs/milestone-reports/`](docs/milestone-reports/).

Specification: [`START_HERE.md`](START_HERE.md), [`DESIGN_BRIEF.md`](DESIGN_BRIEF.md),
[`DECISIONS.md`](DECISIONS.md), [`CLAUDE_CODE_PROMPT.md`](CLAUDE_CODE_PROMPT.md).
Approved plan and owner instructions: [`docs/plan/`](docs/plan/).

## Prerequisites

- Linux x86_64 (verified: Ubuntu 26.04). macOS/WSL2 should work through Nix but are untested.
- [Nix](https://developer.holochain.org/get-started/) with flakes and the
  `holochain-ci.cachix.org` substituter.
- About 10 GB free disk (Rust `target/` ≈ 6.4 GB) and 8 GB+ free RAM.
- **Google Chrome** at `/opt/google/chrome` for browser tests only (ADR 0009). Tests run
  Chrome with its sandbox enabled; no browser is downloaded.
- `unshare` (util-linux) for the network-isolated runs.

Nothing is installed globally. Everything comes from the pinned flake (Holonix `main-0.7`:
holochain 0.7.1, hc 0.7.1, lair 0.7.1, Rust 1.95.0, Node 24.18.0). The global
`holochain`/`hc` binaries are never used.

## Setup

```bash
cd /mnt/holochain/openweb-studio
nix develop -c holochain --version                         # holochain 0.7.1
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 nix develop -c npm ci   # exact pinned npm dependencies
```

Prefix every command with `nix develop -c`, or open a shell with `nix develop`.

## Run the app (development launcher)

```bash
nix develop -c npm run dev:launcher
```

This builds the hApp and the UI, starts a project-owned conductor and a loopback
bootstrap/relay server, and serves the app on
`http://127.0.0.1:<port>`. The terminal shows a **single-use launch link** (valid for
2 minutes). Open it in a browser on this computer. Press **Enter** in the terminal for a
new link (for example after reloading the page) and **Ctrl+C** to stop. Stopping revokes
the session's signing access. Security design:
[`docs/security/dev-launcher.md`](docs/security/dev-launcher.md).

**Your saved websites** live in `.dev/dna-<DNA hash prefix>/`, one directory per
application data format (DNA). A launcher built for a different DNA refuses another
DNA's directory and never resets or deletes it
([`docs/database-transition.md`](docs/database-transition.md)).
- If the connection ends (for example after restarting the launcher), use
  **Reconnect** in the app and paste a new launch link. Unsaved changes stay in the
  window.
- Reloading the page ends the session and loses unsaved changes. The app warns first.

UI-only work without Holochain: `nix develop -c npm run dev:ui` (Vite dev server, no CSP;
do not use it for security testing).

## Build and test

```bash
export CARGO_BUILD_JOBS=6

nix develop -c npm run build:happ        # zomes → WASM (reproducible, ADR 0005) → .dna → .happ
nix develop -c npm test                  # build:happ + Sweettest (real in-process conductors)
nix develop -c npm run typecheck         # strict TypeScript: scripts/, shared/, ui/
nix develop -c npm run test:unit         # Vitest: errors, validation, round trip, launcher guards
nix develop -c npm run test:e2e          # Playwright: editor, security, launcher, persistence, portability (real conductors)
nix develop -c npm run test:contract     # repository contract against the real adapters + conductor
nix develop -c node scripts/m3-perf.ts   # save/reopen/asset/restart timings and storage growth
nix develop -c bash scripts/check-dna-reproducible.sh   # clean rebuild elsewhere → same DNA hash
nix develop -c npm run smoke:m1          # real conductor + client smoke test (M1, hardened in M2)
nix develop -c npm run auth:regression   # token-reuse/expiry/origin probes across restarts
nix develop -c npm run lint:zomes        # clippy with the reproducible-build flags
nix develop -c cargo fmt --all -- --check

nix develop -c bash scripts/m4-revision-bench.sh <label>  # revision-history benchmark (1..1000 revisions)
nix develop -c node ui/tests/fixtures/archives/generate.ts # regenerate hostile archives + sample exports

VERIFY_REQUIRE_CLEAN=1 nix develop -c bash scripts/verify-m6.sh  # everything (+ isolated runs + hosting lab), logged;
                                         # exits non-zero if any required step fails (scripts/lib/verify-harness.sh)
nix develop -c npm run dev:clean-runs -- --created-before <ISO> --expect-count <N> --evidence-dir .dev/logs/cleanup-<m> --dry-run
                                         # disposable test-conductor data, approved scope only (docs/test-data-retention.md)

# Milestone 6 hosting (development preview)
nix build .#static-host-image && docker load < result                 # reproducible OCI static host
cd ui && OPENWEB_HOSTING_LAB=1 nix develop -c npx playwright test --project=hosting   # virtual hosting lab, end to end
nix develop -c node scripts/openweb-host.ts inspect --package <site>-website.zip   # see docs/hosting/
```

Network-isolated runs (loopback only, ADR 0006):

```bash
nix develop -c unshare --user --map-root-user --net bash -c 'ip link set lo up && node scripts/m1-smoke.ts'
# Chrome refuses to run as namespace root with its sandbox on, so drop back to your uid:
nix develop -c unshare --user --map-root-user --net bash -c \
  "ip link set lo up && unshare --user --map-user=$(id -u) --map-group=$(id -g) bash -c 'cd ui && npx playwright test --project=launcher'"
# Offline editing and export/import evidence (the first test proves external TCP and DNS fail):
nix develop -c unshare --user --map-root-user --net bash -c \
  "ip link set lo up && unshare --user --map-user=$(id -u) --map-group=$(id -g) bash -c 'cd ui && OPENWEB_EXPECT_OFFLINE=1 npx playwright test --project=persistence --project=portability'"
```

Always build zomes with `npm run build:zomes`/`build:happ`, never a bare `cargo build`
(a bare build gives a different DNA hash).

## Repository layout

```
dnas/site_builder/            DNA + integrity/coordinator zomes (+ Sweettest, test-only testkit coordinator)
workdir/                      happ.yaml, web-happ.yaml (bundles are build outputs)
shared/                       app-errors, launcher-api, csp, image-sniff, zip (used by UI, launcher, scripts)
scripts/launcher/             development launcher (dev only): guards, sessions, runtime, persistence endpoints
scripts/lib/                  dev-runtime, app-auth-probe, secret-encodings, verify-harness (all verify-*.sh)
scripts/hosting/              M6: package inspection, release store, Caddy config, hosted verification,
                              hosting publishing peer, provider interface; lab/ = Edge Node + static-host drivers
scripts/openweb-host.ts       M6 deployment CLI (inspect, observe, deploy, status, list, rollback, verify-served, serve)
scripts/*.ts|sh               build-zomes, m1-smoke, auth-regression, m3-perf, clean-test-runs,
                              check-dna-reproducible, verify-m2/m3/m4/m5/m6, m4-revision-bench
ui/src/                       React app: screens, editor (incl. export + preview dialogs), project (schema,
                              validation, shared site styles), portable (backup format, workflows),
                              export (static website generator),
                              domain (repositories + Holochain adapters), editor save controller,
                              launcher client, ui primitives, styles
ui/tests/                     e2e (Playwright), contract (real adapters), fixtures (projects incl. 30
                              malicious; images incl. hostile; archives: 75 hostile + sample backup;
                              exports: sample static website), screenshot scripts
docs/                         architecture, frontend, editor integration, design system, schema,
                              formats/ (backup + static website specs), security/, adr/, dependency
                              inventory, reports, plan, upstream-drafts, hosting/ (M6 lab, deployment,
                              verification, Edge Node, container, managed Holo), research/
```

## What is deliberately not implemented yet

Hosting from inside the app (one-click), public hosting, managed Holo Hosting, TLS, custom
domains and domain verification, publisher identity
verification, key rotation, ownership transfer, revocation, browser verification,
phishing reporting, full revision-history export,
identity recovery, desktop packaging, multiple pages, collaboration, deleting websites,
encryption at rest. The UI shows these as
unavailable (or omits them) and says when they arrive.
