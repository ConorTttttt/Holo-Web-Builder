# Milestone 2 report: visual editor foundation

- **Date:** 30 November 2026
- **Status:** all 16 acceptance criteria met (section 2). Awaiting owner review. **Milestone 3 has not been started.**
- **Checkout:** `/mnt/holochain/openweb-studio` (moved this milestone; section 3.1).
- **Host:** Ubuntu 26.04.1 x86_64, 12 cores, 30 GiB RAM, Nix 2.25.4, Google Chrome 153 (system).

## 1. Executive summary

OpenWeb Studio now has a working visual editor application:
- a welcome screen, a website dashboard and settings;
- a three-panel editor built on GrapesJS core 0.23.9 with OpenWeb's own interface;
- a development-only launcher that connects the browser to a **real** Holochain 0.7.1
  conductor. The settings page makes a real signed zome call.

Websites are edited in **temporary workspaces**. They are labelled "Temporary · not saved"
everywhere, and they are never presented as saved, because saving to Holochain is
Milestone 3.

Security work took the larger share of the milestone:
- **Error boundary:** a structured error layer. With a real conductor, it is proven to
  remove a capability secret that the raw conductor error contains.
- **F7 root-caused:** the intermittent token-reuse failure was a timing heuristic in
  `@holochain/client`. The restriction itself held. A precise probe now separates
  rejections from timeouts. 20 restart cycles all passed.
- **Validation boundary:** an allowlist validator with 30 malicious fixtures, plus runtime
  guards and a CSP proven to block scripts and remote requests even when the validator is
  bypassed.
- **Launcher:** the browser holds no Holochain credentials.

Four GrapesJS defaults were unsafe or would leak data. All four are now disabled and covered by
tests:
- telemetry to `app.grapesjs.com`;
- remote icon CSS;
- localStorage autosave;
- parsing of content dragged in from outside the app.

Upstream report drafts are ready for your review. **Nothing was submitted.**

## 2. Acceptance criteria

| # | Criterion | Result | Evidence |
|---|---|---|---|
| 1 | Holochain application still builds | ✅ | `build:happ`; DNA hash unchanged `uhC0kY3Zpuk…Zg1j` |
| 2 | M1 regression tests pass, warnings documented | ✅ | Sweettest 4/4; smoke 17/17 + 1 known WARN (UDP, F6) ×6 runs; 19 clippy warnings (scaffold, §9) |
| 3 | Dev launcher connects the frontend to a real conductor | ✅ | Playwright `launcher.spec.ts` 10/10 (host and network namespace); screenshot 09 |
| 4 | Raw conductor errors and signing credentials protected | ✅ | §5.1; real-conductor boundary check in every smoke run; unit tests with 50 random secrets |
| 5 | React application starts | ✅ | `app.spec.ts`; screenshot 01 |
| 6 | Website dashboard | ✅ | screenshots 02, 08 |
| 7 | GrapesJS editor integrated | ✅ | screenshots 04–07 |
| 8 | Approved components added visually and edited | ✅ | 9 components; click, keyboard and drag and drop (`editor.spec.ts`) |
| 9 | Styling, selection, deletion, undo/redo | ✅ | `editor.spec.ts` (buttons and keyboard) |
| 10 | Desktop/tablet/mobile previews | ✅ | 768/375 px measured; honest "not tested as responsive" note |
| 11 | Editable project JSON round trip | ✅ | Vitest (lossless, idempotent) + Playwright (edit → apply → re-export equal) |
| 12 | Unsafe data rejected before loading | ✅ | 30 fixtures rejected in Vitest **and** through the real dialog in Chrome |
| 13 | Vitest and Playwright evidence | ✅ | 184 unit tests, 34 browser tests (§7) |
| 14 | Temporary vs persisted clearly distinguished | ✅ | badges, status bar, dashboard sections, disabled Save with reason; test asserts no "saved to Holochain" claim |
| 15 | Docs and dependency inventories updated | ✅ | §11 |
| 16 | Unrelated projects unaffected | ✅ | §10: only project-owned processes, loopback, project directory; no sudo; no system changes |

## 3. Owner decisions carried out

### 3.1 Project location
- **Moved to `/mnt/holochain/openweb-studio`** (same drive as the other projects) with
  `cp -a`, preserving Git history, all documents and `.dev/` data.
- **Verified before any change:**
  - every file outside `target/` is byte-identical (SHA-256), except `.git/index`
    (Git's stat cache);
  - `git fsck` is clean and HEAD is unchanged;
  - no tracked file referenced the old path (only disposable M1 run configs did).
- **Workaround removed only after proof.** With the `NIX_LDFLAGS` fix removed
  (ADR 0003, now superseded), the native build and Sweettest passed 4/4. The DNA hash and
  both WASM SHA-256 digests are identical to M1. The smoke test passed on the host and in
  the namespace.
- **Finding:** the original directory had **already been renamed** before this milestone,
  from "Holochain Web Builder" to `…/Downloads/openweb-studio`, so it no longer contained
  spaces. The move was still made, because Downloads is not a durable project location.
- **The original directory is untouched and not deleted.** It still holds the M1 test-run
  data (≈1.4 GB `.dev/`, 6.4 GB `target/`). Deleting it is your decision.

### 3.2 Upstream findings (drafts only: [`../upstream-drafts/`](../upstream-drafts/))

| Finding | Known upstream? | Draft |
|---|---|---|
| Cap secret in zome-call errors (F9) | No public issue found. Confirmed in holochain 0.7.1 source (`app_interface.rs:105`) and `secure_primitive` `Debug` (unchanged in 0.9.0-dev.7) | **Private disclosure.** First message asks only for a security contact |
| UDP binds all interfaces (F6) | No issue; kitsune2 `main` still calls `builder.bind()` with no address option | Public feature request |
| `hc sandbox generate` uses public servers (F8) | Related closed issues #5557, #4424; no exact match. Source: `NetworkConfig::default()` | Public issue |
| Build path changes the DNA hash (F4) | **Yes, #6082** (open, opened 30 Nov 2026) | Comment on #6082 |

**Before anything is sent, please note two things:**
- **No private security channel is published.** There is no `SECURITY.md`, and GitHub
  private vulnerability reporting is disabled on holochain, kitsune2 and
  holochain-client-js.
- **The upstream `AI_POLICY.md`** requires concise, human-owned submissions with AI
  assistance disclosed. The drafts follow it, but the sender must review them and take
  responsibility for them.

All four reproductions use synthetic data only.

## 4. Completed features

**Application:**
- **Welcome:** "Build something that's yours."
- **Dashboard:**
  - branding and a Create website action;
  - an honest "No saved websites yet" state;
  - a Temporary workspaces section labelled "Not saved";
  - settings navigation and a local connection status.
- **Settings:** launcher and conductor state, permitted actions, a real Holochain test
  call, and Disconnect.

**Editor (three panels):**
- **Toolbar:**
  - back, project name, "Temporary · not saved" badge, undo/redo;
  - Desktop/Tablet/Mobile preview;
  - Project JSON;
  - Save to Holochain, Export and Publish, which are disabled but focusable and explain
    why.
- **Left panel:** Components (9 types; drag, or Enter/Space to insert) and Layers (page
  outline).
- **Canvas:** GrapesJS, restyled with OpenWeb tokens.
- **Right panel:**
  - selected-element actions: move up/down, select parent, delete;
  - content: text, heading level, link destination, image description, column count;
  - typography: font (local stacks), size, weight, line height, letter spacing, alignment;
  - colours: text, background, line;
  - spacing and layout: padding, margins, width, max width, minimum height, gap, corner
    radius, vertical alignment.
- **Status bar:** connection, storage, changes, selection, and messages (live region).

**Components:** Section, Container, Heading, Paragraph, Image placeholder, Button,
Columns (2–4), Spacer, Divider.

**Accessible alternatives:** every drag-and-drop action has a keyboard path. A
keyboard-only Playwright test adds, edits, styles, selects, deletes and undoes without a
mouse.

**Typed interfaces:** `ProjectRepository`, `AssetRepository`, `WebsiteExporter`,
`ReleaseRepository`, plus branded IDs, `Result` and `AppError`.
- The M2 adapters report "not available".
- The repository contract suite is ready for the M3 Holochain adapter.
- The test double exists only in the tests.

**Design system:** CSS tokens and primitives, system fonts and local SVG icons; WCAG AA
contrast was measured. Docs: [`../design-system.md`](../design-system.md).

## 5. Security implementation

### 5.1 Error handling (`shared/app-errors.ts`)
- **Model:**
  - a closed set of 17 codes;
  - messages from a fixed catalogue only;
  - diagnostics limited to allowlisted enums and bounded integers.
- **No raw text is ever copied:** regular expressions only *choose* a code.
- **Errors from the launcher are rebuilt locally.**
- **Evidence:**
  - Unit tests run 50 random 64-byte secrets in the exact holochain 0.7.1 format, plus
    tokens, paths and URLs, through the boundary. No encoding of any of them survives.
  - Every smoke run produces a real conductor error after revocation and reports:
    *"raw conductor error contained the secret: yes; mapped error contains it: no"*.
  - The conductor log is scanned for every secret and token used in each run: none found.
- **Log review:** all existing `.dev/` logs were scanned without printing any values. No
  credentials were found (details in [`../security/error-handling.md`](../security/error-handling.md)).
- **One latent risk fixed:** the M1 smoke test's catch-all printed `e.message`. It never
  fired in recorded runs.
- **Disposable credentials:** test keystores and grants are synthetic and their signing
  keys were memory-only. `npm run dev:clean-runs` deletes them (§10).

### 5.2 Development launcher (ADR 0007, [`../security/dev-launcher.md`](../security/dev-launcher.md))
- **Network surface:**
  - the HTTP server listens on 127.0.0.1 only;
  - exact Host (anti-DNS-rebinding), exact Origin and Sec-Fetch-Site checks;
  - POST plus `application/json` only;
  - no CORS headers;
  - Bearer authentication, never cookies.
- **Session:** a 256-bit, single-use, 120 s launch link (URL fragment, terminal only),
  exchanged for a session token kept in memory. Only the token's hash is stored. One
  session at a time, with idle and absolute expiry.
- **The browser holds no Holochain credentials:**
  - the launcher signs calls itself;
  - the grant lists only `site_builder.ping`;
  - the conductor interfaces accept only non-browser origins.
- **Shutdown:** a controlled stop revokes the grant **with verification**: exactly 1
  active grant before revocation and 0 after.
- **Crash recovery:** after a `SIGKILL`, the next start stops the orphaned processes,
  verified as ours through `/proc` cmdline, and revokes the stale grant.
- **Persistent data:** stored in `.dev/launcher/`. The same agent is present after a
  restart.

**Design change from the M0 plan:** the plan had the browser hold signing credentials.
That conflicts with the new requirement that raw conductor errors never reach the
browser. The change is reversible and documented in ADR 0007.

### 5.3 Project validation (ADR 0008, [`../security/project-validation.md`](../security/project-validation.md))
- **Validator:** strict allowlist, reject on any issue, and the object is rebuilt before
  `loadProjectData`. One schema drives both the validator and the GrapesJS types.
- **Limits:** 256 KiB, 2,000 components, depth 24.
- **What it blocks:**
  - scripts and inline event handlers;
  - unsafe URLs, including obfuscated, zero-width and bidi tricks;
  - custom HTML, SVG, `@import`, `url()` and tracking pixels;
  - remote assets and `<head>` injection;
  - `icon`, `traits` and `toolbar` definitions;
  - prototype pollution and getters.
- **Runtime guards:** non-allowlisted types and attributes are stripped on add and on
  every update. Paste is forced to plain text, and external drops are refused.
- **CSP:** `script-src 'self'`, `connect-src 'self'`, `img-src 'self' data:` and more.
  Proven in Chrome by injecting hostile DOM straight into the canvas: the inline script,
  the `onerror` handler, the remote image, the CSS background and the stylesheet were all
  blocked, and no request left 127.0.0.1.
- **Mutation check:** with the external-drop fix reverted, the test fails (4 foreign
  elements entered the canvas). With the fix restored, it passes.

### 5.4 GrapesJS defaults (found by reading the 0.23.9 source)

| Default | Risk | Now |
|---|---|---|
| `telemetry: true` | POSTs to app.grapesjs.com when the host is not "localhost" (we use 127.0.0.1) | off; CSP blocks it; tests fail on any external request |
| `cssIcons` → cdnjs | remote stylesheet | `""` |
| `storageManager` → localStorage autosave | data written to the browser | `false`; tested: nothing in storage |
| `canvas.allowExternalDrop: true` | external HTML, links, files or JSON component definitions dropped into the canvas | `false` + attribute guard |

### 5.5 Remaining risks
See [`../security/known-limitations.md`](../security/known-limitations.md) (S1–S13).
The most important:
- the launcher is development-only;
- launcher children survive a `SIGKILL`, and the next start cleans them up;
- iroh binds UDP on all interfaces (F6);
- the GrapesJS canvas is same-origin, mitigated by layers 5.3 and 5.2;
- `style-src 'unsafe-inline'` is required by GrapesJS;
- only Chromium is tested;
- there has been no screen-reader audit yet.

## 6. Authentication regression (F7) findings

- **Root cause, proven deterministically:** in `@holochain/client` 0.21.1,
  `WsClient.authenticate()` resolves after a **fixed 10 ms** unless the socket closes within
  those 10 ms. Holochain 0.7.1 rejects a bad token by **dropping the connection without an
  error frame** (`conductor/interface/websocket.rs`).
- **Consequence:** if the rejection takes longer than 10 ms, the client reports success,
  and the next request fails with `ClientClosedWithPendingRequests`. The old classifier
  labelled that "category: other", which is what M1 recorded. **The restriction itself
  always held.**
- **Unit reproduction:** a local WebSocket server that rejects after 50 ms makes the stock
  client report `ClientClosedWithPendingRequests`, while the new probe reports `rejected`
  (`scripts/lib/app-auth-probe.test.ts`).
- **The M1 timeout hypothesis was wrong.** In this milestone the failure reappeared once,
  in the namespace run right after the project move, and it occurred on the **first**
  probe, not after a restart.
- **New probe** (`scripts/lib/app-auth-probe.ts`) has four outcomes:
  - `rejected`: the conductor dropped the connection after receiving the token;
  - `accepted`: `app_info` was answered;
  - `timeout`: inconclusive, **counted as a failure**;
  - `connect_failed`: the connection could not be opened.
  Every rejection is confirmed by a fresh-token control, so a dead conductor can't pass
  as a rejection.
- **Repeated across restarts** (`scripts/auth-regression.ts`, real conductor). Probes run
  right after each "Conductor ready":

  | Run | Cycles | Explicit rejections | Timeouts | Rejection latency | Stock client |
  |---|---|---|---|---|---|
  | Host (investigation) | 8 | 24/24 | 0 | 0.19–1.10 ms | `InvalidTokenError` 8/8 |
  | Namespace (investigation) | 8 | 24/24 | 0 | 0.19–0.97 ms | `InvalidTokenError` 8/8 |
  | Host (final verify) | 10 | 30/30 | 0 | 0.20–0.94 ms | `InvalidTokenError` 10/10 |
  | Namespace (final verify) | 10 | 30/30 | 0 | 0.19–1.06 ms | `InvalidTokenError` 10/10 |

  Each cycle also checks two more things: a foreign Origin gets HTTP 400, and a
  post-rejection control token is accepted. Both passed in all 36 cycles.
- **What this means:** across 36 restart cycles, 108 explicit rejections were measured.
  Every one took **under 1.1 ms**, well inside the client's 10 ms window, so the stock
  client also labelled them correctly here. The M1 and early-M2 failures must therefore
  have come from occasional slower rejections under host load. The deterministic
  reproduction shows how that is mislabelled. Tests now use the probe, so a slow
  rejection still counts as a rejection, and a timeout fails the test instead of passing
  it.
- **Smoke test:** now uses the probe. It passed 10/10 during development and 6/6 in the
  final run.

## 7. Test results (final run: `scripts/verify-m2.sh`)

All 19 steps exited 0. Logs: `.dev/logs/verify-m2/` (gitignored). Wall time and peak
RSS are per step.

| Step | Result | Wall | Peak RSS |
|---|---|---|---|
| `npm run build:happ` | ✅ (incremental) | 0 s | 134 MB |
| `hc dna hash` | ✅ `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j` (unchanged) | 0 s | 16 MB |
| `npm test` (Sweettest) | ✅ **4 passed, 0 failed** | 26 s | 1.24 GB |
| `npm run typecheck` (scripts + shared + ui, strict) | ✅ | 3 s | 476 MB |
| `cargo fmt --all -- --check` | ✅ | 0 s | 38 MB |
| `npm run lint:zomes` (clippy) | ✅ exit 0, **19 warnings** (scaffold placeholders) | 0 s (cached) | 134 MB |
| `npm run test:unit` (Vitest) | ✅ **184 passed** in 7 files | 2 s | 197 MB |
| `npm run build:ui` | ✅ JS 1.39 MB (381 KB gzip), CSS 76 KB | 2 s | 474 MB |
| Playwright, all projects (host) | ✅ **34 passed**, 0 failed, 0 skipped, 0 flaky | 27 s | 422 MB |
| M1 smoke test, host ×3 | ✅ 17 passed, 0 failed, 1 WARN (UDP, F6), each run | 5–6 s | 0.43 GB |
| M1 smoke test, network namespace ×3 | ✅ 17 passed, 0 failed, 1 WARN, each run | 5–6 s | 0.41 GB |
| Auth regression, host, 10 restarts | ✅ 10/10 cycles; 30/30 explicit rejections (0.20–0.94 ms); 0 timeouts | 40 s | 279 MB |
| Auth regression, namespace, 10 restarts | ✅ 10/10 cycles; 30/30 explicit rejections (0.19–1.06 ms); 0 timeouts | 40 s | 279 MB |
| Playwright launcher suite, network namespace | ✅ **10 passed** (Chrome sandbox on, uid dropped in a nested userns) | 14 s | 423 MB |
| `npm audit` | ✅ 0 vulnerabilities | 1 s | 101 MB |

Smoke test checks (now 17): the M1 checks, plus the probe-based token-reuse check with a
fresh-token control, plus "error boundary strips capability secret from a real conductor
error" and "conductor log contains no capability secret or app token from this run".

**Browser tests (Playwright 1.65.1, system Chrome 153, sandbox on):**

| Suite | Tests | Covers |
|---|---|---|
| `app.spec.ts` | 6 | startup; unavailable state; navigation; temporary labelling; no "saved" claim; reload loss |
| `editor.spec.ts` | 11 | add (click, keyboard, drag and drop); in-place and panel text editing; delete and undo/redo; styling and unsafe values; links; reordering; columns; viewport widths; JSON round trip; keyboard-only flow |
| `security.spec.ts` | 7 | 30 malicious fixtures through the dialog; size and nesting limits; code-like text inert; HTML paste becomes plain text; external drop refused; CSP defence in depth; no browser storage |
| `launcher.spec.ts` | 10 | loopback and headers; launch link and real ping; reuse refused; foreign Origin, rebinding, CSRF and unauthenticated requests; cross-origin page; no admin or app access; fetch hijack; disconnect; revocation and persistence; SIGKILL recovery |

Every browser test also fails automatically on any request leaving 127.0.0.1, any JS
dialog, any page error, or any unexpected CSP violation.

**Unit tests (Vitest 5.1.2): 184 in 7 files.**

| File | Tests |
|---|---|
| `validate.test.ts` | 101 |
| `launcher-guards.test.ts` | 36 |
| `app-errors.test.ts` | 24 |
| `roundtrip.test.ts` | 7 |
| `repository-contract.test.ts` | 6 |
| `app-auth-probe.test.ts` | 6 |
| `operations.test.ts` | 4 |

**Failures, warnings and skips:**
- **Step failures in the first full verify run** (fixed, then re-run):
  - `clippy` exit 101: my verify script called bare `cargo clippy`. The getrandom cfg is
    only set by `build-zomes.sh`. Fixed by adding `npm run lint:zomes`.
  - Launcher suite in the namespace exit 1: Chrome refuses to run as namespace root with
    its sandbox on. Fixed by dropping back to the real uid in a nested user namespace.
    The sandbox was **not** disabled.
- **Warnings:** the smoke test's UDP WARN (F6, every run); 19 clippy unused-variable
  warnings, all in scaffold placeholders (18 in `validate`, 1 in `signal_action`). The
  M1 report wrongly said all 19 were in `validate`.
- **Skips:** none.
- **Bugs found by tests and fixed during the milestone:**
  - Runtime guard ran before attachment and would have deleted bold/italic text.
  - GrapesJS reports the type of inline formatting as `""`.
  - Grant listing returns `revoked_at: null`. The first revocation check was therefore
    vacuous, and the stale-grant cleanup never ran. Both are fixed, and a positive
    control now guards against a recurrence.
  - The 413 response dropped the connection.
  - "Unsaved changes" relied on GrapesJS's dirty counter.
  - Missing launcher-present-but-not-connected state.
  - Unclear swatch and canvas background.

## 8. Commands executed (main ones; all inside `nix develop -c`, `CARGO_BUILD_JOBS=6`)

```
cp -a <old checkout> /mnt/holochain/openweb-studio            # + SHA-256 tree comparison, git fsck
npm test                                                      # relocated, workaround removed
node scripts/m1-smoke.ts   (host, and in unshare --user --map-root-user --net)   ×10 during dev
node scripts/auth-regression.ts 8   (host and namespace)
gh search issues … / gh api repos/holochain/…                 # read-only upstream research
npm install --workspace ui --save-exact react@19.3.1 react-dom@19.3.1 grapesjs@0.23.9
npm install --workspace ui --save-dev --save-exact vite@8.4.0 @vitejs/plugin-react@6.3.0 \
  vitest@5.1.2 jsdom@31.0.1 @types/react@19.3.3 @types/react-dom@19.3.0 @playwright/test@1.65.1
npm install --save-dev --save-exact @msgpack/msgpack@3.1.3 ws@8.23.1 @types/ws@8.18.2
npx vitest run · npx tsc -p {scripts,ui} · npm run build:ui · npx playwright test
node scripts/launcher/main.ts --state-dir .dev/t/manual       # manual API probing with curl
node ui/tests/capture-screenshots.ts                          # real launcher + conductor
bash scripts/verify-m2.sh                                     # final full run (§7)
node scripts/clean-test-runs.ts                               # disposable test data (§10)
```

## 9. Known limitations
- No persistence yet. Workspaces are lost on reload, with a warning when there are changes.
- Preview widths are not responsive design. No media-query styles are created, and the UI
  says so.
- Images are placeholders only. Upload and storage are M3 (AssetBlob).
- A single page only. No templates beyond "example" and "blank".
- Rich text is limited to bold and italic, and uses GrapesJS's `execCommand`-based
  editor.
- The launcher requires `127.0.0.1` (not `localhost`). Reloading ends the session.
- The Vite dev server (HMR) can't be used with the launcher.
- Only Chromium is tested. No screen-reader audit has been done.
- Scaffold placeholder validation remains in the DNA (M3 replaces it, with a DNA hash
  change).
- ESLint is not installed (strict `tsc` is the gate). fflate is deferred to M4.

## 10. Resource usage and host safety

| Activity | Wall time | Peak memory |
|---|---|---|
| First build + Sweettest at the new path (path-dependent cargo fingerprints) | 51 s | 3.0 GB max RSS |
| Final verification (19 steps) | ≈ 3 min (188 s of steps) | Sweettest 1.24 GB; others ≤ 0.5 GB |
| System memory available during verification (38 samples, every 5 s) | | min 23.2 GB, max 25.0 GB (30.5 GB total) |

**Disk:**
- `target/` 6.5 GB.
- `node_modules/` 148 MB (was 34 MB).
- `ui/dist` 1.5 MB.
- `.git` 3.1 MB.
- `.dev/`: 3.9 GB before cleanup → **1.8 MB after `npm run dev:clean-runs`**, which
  removed 66 disposable test-conductor data dirs (4.1 GB: databases and synthetic
  keystores, M1 runs included). Reports and logs were kept.
- Project drive: 655 GB free at the end. Root (Nix store): 58 GB free, unchanged. No new
  Nix store paths were needed beyond the existing dev shell.

**Host safety:**
- **Processes:** every process started was project-owned and stopped. After each run,
  `pgrep` confirmed no `holochain`, `kitsune2-bootstrap-srv`, Vite or launcher process was
  left. The only processes killed were our own: launcher children, verified via `/proc`
  cmdline in the SIGKILL-recovery test.
- **System:** no sudo, no system configuration changes, no AppArmor changes, and no
  browser-sandbox changes. No global Nix garbage collection. No other conductor, Caddy,
  bootstrap or relay service was touched.
- **Network:**
  - No public bootstrap or relay was used.
  - External network use was limited to dependency installs (npm registry), and read-only
    GitHub API/search queries for the upstream research, using generic terms and no
    project information.
  - Every browser test blocked and failed on any non-loopback request. None occurred.

## 11. Dependency changes
- **Added, runtime (UI bundle):**
  - react and react-dom 19.3.1 (MIT);
  - grapesjs 0.23.9 (BSD-3-Clause), which brings backbone, underscore and codemirror
    (MIT).
- **Added, dev:**
  - vite 8.4.0, @vitejs/plugin-react 6.3.0, vitest 5.1.2, jsdom 31.0.1 and the React
    types (MIT);
  - @playwright/test 1.65.1 (Apache-2.0);
  - ws 8.23.1 (MIT) and @msgpack/msgpack 3.1.3 (ISC), previously transitive, now pinned
    because the probe uses them directly;
  - @types/ws (MIT).
- **Build-only transitive licences to note:** lightningcss is MPL-2.0 and lru-cache is
  BlueOak-1.0.0. Neither is shipped.
- **@holochain/client (CAL-1.0)** is no longer part of the browser bundle. It is used only
  by the Node launcher and scripts.
- **No Rust dependency changes.** `npm audit`: 0 vulnerabilities.
- Full inventory: [`../dependency-inventory.md`](../dependency-inventory.md) and
  [`../dependencies/npm-packages.tsv`](../dependencies/npm-packages.tsv) (127 entries).

**Documentation added or updated:**
- README, CLAUDE.md, architecture, schema (§3–4 new), dependency inventory;
- ADR 0003 (superseded), ADRs 0007–0009;
- frontend architecture, editor integration, design system;
- `security/` (launcher, validation, error handling, known limitations);
- upstream drafts;
- this report;
- the M2 authorisation, recorded verbatim in `docs/plan/`.

## 12. Git commits (local only, no remote)

| Commit | Summary |
|---|---|
| `69ad0dd` | Relocate checkout; remove the dev-shell `NIX_LDFLAGS` workaround (ADR 0003 superseded); record the M2 authorisation verbatim |
| `2bbe00f` | Security: structured error boundary, precise app-auth probe, F7 root cause, hardened smoke test (also adds the UI dependency pins) |
| `b032f48` | Development launcher: loopback UI server, authenticated sessions, scoped signing, typed API |
| `3be6399` | Editor core: schema, validation boundary, GrapesJS integration, malicious fixtures |
| `8e5e3d8` | UI: React shell, design system, three-panel editor, typed repositories, browser tests |
| `f566e4f` | Launcher: verified revocation (`revoked_at: null` fix), crash recovery, clean 413; end-to-end launcher tests |
| `f85c7f0` | Docs: upstream report drafts (not submitted) |
| `643c744` | Dev commands, test-run cleanup, real-app screenshots, canvas polish |
| `00510a7` | Build: `lint:zomes` (same flags; DNA hash re-verified unchanged); `verify-m2.sh` |
| `442cf84` | Docs: architecture, schema, inventory, ADRs 0007–0009, frontend/editor/design/security docs, this report |

**No commit changes the DNA hash.** No integrity, `dna.yaml` or build-flag changes were
made. The build script change only adds a lint mode, and the hash was re-verified.

## 13. Repository structure (tracked files, M2 additions marked *)

```
├── README.md  CLAUDE.md  (4 original spec docs, unchanged)  flake.nix/lock  Cargo.*  package*.json
├── vitest.config.ts*
├── dnas/site_builder/…                 (unchanged; DNA hash unchanged)
├── shared/*                            app-errors(.test) · launcher-api · csp
├── scripts/
│   ├── build-zomes.sh (lint mode*) · m1-smoke.ts (hardened*) · auth-regression.ts*
│   ├── clean-test-runs.ts* · verify-m2.sh*
│   ├── lib/ dev-runtime.ts (shutdown hook*) · app-auth-probe(.test).ts* · secret-encodings.ts*
│   └── launcher/* main · holochain-runtime · http-guard · sessions · launcher-guards.test
├── ui/*
│   ├── index.html · vite.config.ts · playwright.config.ts · tsconfig.json · public/favicon.svg
│   ├── src/ App · main · screens/ · editor/ · project/ · domain/ · launcher/ · workspace/ · ui/ · styles/
│   └── tests/ e2e/ (app, editor, security, launcher + fixtures, launcher-process)
│             fixtures/projects/ (valid-basic + malicious/ 30 + expected.json) · capture-screenshots.ts
└── docs/
    ├── architecture · schema · dependency-inventory · frontend-architecture* · editor-integration*
    ├── design-system* · security/* (4) · adr/ 0001–0009 (0007–0009*) · upstream-drafts/* (5)
    ├── plan/ (+ 2026-11-30-milestone-2-authorisation.md*)
    └── milestone-reports/ m1 · m2 (this) · m2-screenshots/* (9 PNG)
```

## 14. Screenshots (real running application)
All captured from the real development launcher and a real conductor, in system Chrome
with its sandbox on, by `ui/tests/capture-screenshots.ts`:
[`m2-screenshots/`](m2-screenshots/).

| File | Shows |
|---|---|
| 01-welcome.png | Welcome screen, "Local Holochain connected" |
| 02-dashboard-empty.png | Dashboard, honest empty state |
| 03-create-website-dialog.png | Create dialog with the "will not be saved" notice |
| 04-editor-heading-selected.png | Three-panel editor, heading selected |
| 05-editor-styled-layers.png | Styled heading, Layers outline |
| 06-editor-mobile-preview-button.png | Mobile preview width with the honest note |
| 07-project-json-malicious-rejected.png | Malicious JSON rejected with an explanation |
| 08-dashboard-temporary-workspace.png | Temporary workspace labelled "Not saved" |
| 09-settings-real-holochain-ping.png | Real signed zome call (round trip, agent, DNA) |

## 15. Outstanding decisions (yours)
1. **Upstream drafts:** approve wording, channel and sending account. For draft 1, choose
   whether to send the first-contact message to the organisation's general address.
2. **Original checkout directory** (`…/Downloads/openweb-studio`): delete it when you're
   satisfied with the move.
3. **ADR 0007** (the launcher signs; the browser holds no credentials) deviates from the
   M0 plan. Please confirm it, or ask for the original model.
4. Still open, unchanged:
   - audience (D01);
   - licence (D07), including the CAL-1.0 obligations of hdk/hdi, which are compiled
     into the DNA;
   - governance (D09);
   - packaging and the first desktop OS;
   - identity recovery;
   - collaboration.

## 16. Recommended Milestone 3 plan: private drafts in real Holochain
1. **Integrity (DNA hash change, separate commits):**
   - `SiteDraft` and `DraftRevision` private entries (approved v0 schema);
   - deterministic bounds: ≤ 256 KiB and `schema_version`;
   - same-author checks on `site_draft`/`parent` via `must_get_action`, using public
     metadata only;
   - update and delete rejected;
   - keep the `CapGrant` rule;
   - replace the scaffold placeholder, which clears the 19 clippy warnings.
2. **Coordinator:**
   - `create_site`, `save_revision(expected_parent)` (STALE when it doesn't match),
     `list_sites` and `load_latest`, by querying the local source chain;
   - typed `INVALID | STALE | OVERSIZED | NOT_FOUND` errors.
3. **Launcher:** add these functions to the `Listed` grant and to typed endpoints. The
   launcher re-validates `project_json` with the **same** validator, compiled for Node
   from `ui/src/project`.
4. **UI:**
   - a Holochain `ProjectRepository` that must pass the existing contract suite;
   - "Saved to your local Holochain" shown only after a confirmed commit;
   - dirty, saving, saved and failed states, with a failed save keeping the editor
     content;
   - saved websites listed on the dashboard;
   - temporary workspaces kept, with an explicit "Save to Holochain" conversion.
5. **Assets:** a decision point on whether to add `AssetBlob` (≤ 1 MiB, MIME allowlist,
   hash check) in M3 or in M4.
6. **Tests:**
   - Sweettest: authorship forgery, stale parent, oversize, private content not
     retrievable by a second agent;
   - Playwright: save, reload, reopen, conductor restart recovery, offline in the
     namespace;
   - repository contract run against Holochain.
7. **Network:** start with a fresh dev conductor (`.dev/launcher` deleted), because the
   DNA hash will change.
