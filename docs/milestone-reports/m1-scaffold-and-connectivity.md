# Milestone 1 report: scaffold and real Holochain connectivity

- **Date:** 30 November 2026
- **Status:** all 10 required deliverables met (section 1). Awaiting owner review. **Milestone 2 has not been started.**
- **Host:** Ubuntu 26.04.1 x86_64, 12 cores, 30 GiB RAM, Nix 2.25.4. A reboot between
  discovery and this milestone raised free memory from about 8 GiB to about 25 GiB.

## 1. Required deliverables

| # | Requirement | Result | Evidence |
|---|---|---|---|
| 1 | Local Git repository | ✅ | `git init -b main`, no remote; 7 commits (section 9) |
| 2 | Pinned, reproducible environment | ✅ | `flake.lock` (Holonix `main-0.7` @ `a6cdfbd3`), `Cargo.lock`, `package-lock.json`, exact pins; WASM byte-identical from a second checkout path |
| 3 | Verified Holochain 0.7.1 tooling | ✅ | `holochain 0.7.1`, `holochain_cli 0.7.1`, `lair_keystore 0.7.1`, `hc-scaffold 0.700.1`, `kitsune2_bootstrap_srv 0.5.2`; `holochain --build-info`: hdk 0.7.1 / hdi 0.8.1 / lair 0.7.1 |
| 4 | Functioning scaffold | ✅ | Official `hc-scaffold` 0.700.1 headless web-app + `site_builder` DNA + zome pair, committed unmodified (`09b56dc`) |
| 5 | Rust → WebAssembly compilation | ✅ | `npm run build:zomes`: both zomes build for `wasm32-unknown-unknown` |
| 6 | Packaged hApp | ✅ | `site_builder.dna` (826 KB), `openweb_studio.happ` (826 KB) |
| 7 | Real zome call | ✅ | Sweettest (in-process conductor) **and** a separate `holochain` 0.7.1 process called through `@holochain/client` 0.21.1 with signed calls |
| 8 | Passing initial Sweettest | ✅ | 4/4 pass (section 5) |
| 9 | Documented setup and commands | ✅ | `README.md`, `CLAUDE.md`, ADRs 0001–0006 |
| 10 | Milestone report with real results | ✅ | this document |

## 2. What was implemented

- **Scaffold** (official, unmodified in its own commit). No LICENSE file or licence field
  was generated.
- **Coordinator extern `ping`** (read-only): returns the caller's agent key, DNA hash and
  name. Inputs over 256 bytes are rejected with a typed `OVERSIZED:` error.
- **Integrity rule `validate_delete`**: authors may delete only their own `CapGrant`, so
  session grants can be revoked. Found necessary during testing (section 6, F2).
- **Reproducible zome build** (`scripts/build-zomes.sh`): removes local paths from the WASM
  so the DNA hash doesn't depend on the builder (F4).
- **Dev runtime** (`scripts/lib/dev-runtime.ts`, development only): writes a
  loopback-only conductor config, runs a project-owned bootstrap/relay and conductor, and
  always cleans up its processes.
- **End-to-end smoke test** (`scripts/m1-smoke.ts`): 15 checks plus 1 warning,
  including security negatives and a real process restart.
- **Docs:** architecture, schema, dependency inventory (with generated TSVs), six ADRs,
  the approved plan and the owner's authorisation (verbatim).

**Not implemented** (correctly out of scope): editor UI, entry types, persistence of
drafts, export, publishing, hosting.

## 3. Repository structure

```
.
├── START_HERE.md  DESIGN_BRIEF.md  DECISIONS.md  CLAUDE_CODE_PROMPT.md   (preserved)
├── README.md  CLAUDE.md  .gitignore
├── flake.nix  flake.lock                    Holonix main-0.7 (pinned)
├── Cargo.toml  Cargo.lock                   workspace, exact hdk/hdi pins
├── package.json  package-lock.json          npm workspace (ui), exact pins
├── .github/workflows/test.yaml              scaffold default (local only, never pushed)
├── dnas/site_builder/
│   ├── workdir/dna.yaml
│   └── zomes/
│       ├── integrity/site_builder/src/lib.rs        validate (+ validate_delete)
│       └── coordinator/site_builder/
│           ├── src/{lib.rs, runtime.rs}             ping
│           └── tests/ping.rs                        Sweettest (4 tests)
├── workdir/{happ.yaml, web-happ.yaml}
├── scripts/
│   ├── build-zomes.sh                       reproducible WASM build
│   ├── lib/dev-runtime.ts                   dev-only process/config management
│   ├── m1-smoke.ts                          end-to-end smoke test
│   └── {package.json, tsconfig.json}        ESM, strict TS
├── ui/{package.json, src/…}                 placeholder (scaffold assets) until M2
└── docs/
    ├── architecture.md  schema.md  dependency-inventory.md
    ├── dependencies/{rust-crates.tsv, npm-packages.tsv}
    ├── adr/0001 … 0006
    ├── plan/{m0-technical-discovery-plan.md, 2026-11-30-implementation-authorisation.md}
    └── milestone-reports/m1-scaffold-and-connectivity.md
```

## 4. Exact versions

| Component | Version |
|---|---|
| Holonix | `main-0.7` @ `a6cdfbd31afd2094b7ccc9b3bd7cf9442ec055da` (2026-11-02); nixpkgs `nixos-26.05` |
| holochain / hc / lair / hc-scaffold / bootstrap srv | 0.7.1 / 0.7.1 / 0.7.1 / 0.700.1 / 0.5.2 |
| rustc / cargo | 1.95.0 (Holonix); global 1.99.0 unused |
| hdk / hdi / holochain (tests) / holochain_serialized_bytes / serde | =0.7.1 / =0.8.1 / 0.7.1 / =0.0.57 / 1.0.228 |
| kitsune2 (library, via `holochain` dev-dependency) | 0.5.4 |
| Node / npm | 24.18.0 / 11.16.0 |
| @holochain/client / typescript / @types/node | 0.21.1 / 6.0.3 / 24.19.4 |

Licences: [`../dependency-inventory.md`](../dependency-inventory.md). **CAL-1.0 is
compiled into the DNA** (hdk, hdi) and applies to @holochain/client and the holochain
crate (tests). This is flagged for the open licence decision. TypeScript is pinned below
`latest` (7.0.2) for typescript-eslint compatibility.

**Current DNA hash:** `uhC0kY3ZpukXrCdIlgRHAq_IY71zpXWU43sM4r5L-Qc-ohnh7Zg1j`.
WASM SHA-256: integrity `a5c82f90a6dd3200…`, coordinator `de6fd277d9902267…`.

## 5. Commands executed and results

All run inside `nix develop -c …` with `CARGO_BUILD_JOBS=6`.

| Command | Result |
|---|---|
| `nix run "github:holochain/holonix?ref=main-0.7#hc-scaffold" -- --version` | `holochain_scaffolding_cli 0.700.1` |
| `hc-scaffold -t headless web-app openweb_studio "…" -F --setup-nix` (scratch dir, copied in without overwrites) | ✅ |
| `hc-scaffold dna site_builder` · `hc-scaffold zome site_builder --dna site_builder --integrity … --coordinator …` | ✅ |
| `npm install --save-dev --save-exact @holochain/client@0.21.1 typescript@6.0.3 @types/node@24.19.4` · later `npm ci` | ✅ 0 vulnerabilities |
| `npm run build:happ` (first attempt, before ADR 0003) | ❌ linker split path with spaces (F1); fixed |
| `npm run build:happ` | ✅ (~11–19 s incremental) |
| `npm test` (build + Sweettest) | ✅ **4 passed, 0 failed** (24.4 s test time; 39.8 s total) |
| `npm run typecheck:scripts` (strict TS) | ✅ |
| `cargo fmt --all -- --check` | ✅ clean |
| `cargo clippy --release --target wasm32-unknown-unknown` | ⚠ 19 `unused variable` warnings, all in the scaffold's placeholder `validate` (kept until M3); no other lints |
| Fresh-target build at a different checkout path | ✅ byte-identical WASM |
| `npm run smoke:m1` (host network namespace) | ✅ **15 passed, 0 failed, 1 warning** |
| Smoke test inside `unshare --user --map-root-user --net` (only `lo`) | ✅ **15 passed, 0 failed, 1 warning** |

**Sweettest cases:** `ping_round_trip_returns_caller_identity`,
`ping_rejects_oversized_message_with_typed_error`, `ping_works_after_conductor_restart`,
`author_can_revoke_own_scoped_capability_grant`.

**Smoke test checks:**
- Project-owned loopback bootstrap/relay starts.
- The conductor starts from the project-written config.
- The admin API rejects a foreign Origin (HTTP 400).
- The hApp installs and is enabled via the admin API.
- The app interface rejects a foreign Origin (HTTP 400).
- A single-use token can't be reused ("invalid app authentication token").
- A signed `ping` round-trips (~5 ms).
- An oversized input is rejected (`OVERSIZED`).
- A call after revocation is rejected (`not authorized with reason BadCapGrant`).
- TCP sockets are loopback-only.
- **WARN:** UDP binds all interfaces (F6).
- The network namespace is recorded.
- The conductor stops on SIGTERM.
- The app persists across a real process restart.
- Token reuse is rejected again after the restart.
- The same agent answers after the restart.

**Complete smoke-run record (20 runs that wrote reports, plus 2 that crashed first):**
- **2 crashed before any report**, during development: the Lair socket path was too long
  (F3), then the plaintext relay was refused (F5). Both fixed.
- **4 failures from earlier versions of the checks**, each explained and fixed:
  - 1 socket-audit failure. The combined TCP/UDP check flagged the wildcard UDP binding;
    it was split into an enforced TCP check plus a UDP warning.
  - 3 runs where my post-revocation check expected the wrong wording. The conductor's
    actual reason, `BadCapGrant`, was correct.
- **1 intermittent failure, not reproduced and not root-caused (F7).** The second
  token-reuse probe was rejected for an unidentified reason. Mitigations are in place.
- **15 runs passed**, including the last 3 consecutive runs of the final script through
  `npm run smoke:m1`.

## 6. Findings, known issues and limitations

| ID | Finding | Status |
|---|---|---|
| F1 | The checkout path contains spaces; `nix develop` puts an unquoted `-rpath` in `NIX_LDFLAGS` and native linking fails | Worked around in `flake.nix` (ADR 0003). **Option:** move the checkout to a path without spaces (your folder, your call) |
| F2 | The scaffold placeholder validation rejects every Delete, so capability grants can't be revoked | Fixed (ADR 0004). DNA hash changed |
| F3 | Lair's Unix socket path exceeded the 107-byte Linux limit under long run directories | Short run dirs plus an early check |
| F4 | The integrity WASM embedded `/home/<user>/.cargo/…`, making the DNA hash builder-specific and leaking the username | Fixed with path remapping (ADR 0005). DNA hash changed |
| F5 | kitsune2's iroh transport refuses `http://` relays unless `relayAllowPlainText` is set. Without a relay URL it **falls back to public n0 relays** | Plaintext allowed only for loopback; the relay URL is always set |
| F6 | **The kitsune2 0.5.4 iroh endpoint binds UDP on `0.0.0.0`/`[::]`** (no bind option) | Open, upstream. TCP is loopback-only; strict isolation via network namespace (ADR 0006) |
| F7 | One intermittent smoke failure (second token-reuse probe, unexpected rejection reason) in 1 of 7 runs of the near-final script | **Not root-caused.** Hypothesis: 5 s connect timeout just after a restart. Timeout raised to 15 s; failures now record a safe category. 3/3 runs passed after the change. Will be re-watched in M2 |
| F8 | **`hc sandbox generate` writes public bootstrap/relay URLs and runs the conductor with them.** One throwaway probe (random seed, synthetic agent, no content) **may have contacted the public dev-test bootstrap/relay for a few seconds** on 30 Nov | Not used again; the dev runtime refuses non-loopback endpoints (ADR 0002) |
| F9 | Conductor error messages can contain the **capability secret** (`… cap secret Some(<secret>) …`) | The smoke test never prints raw errors. **M2 requirement:** the launcher and UI must map conductor errors to typed codes and never display or log raw messages |
| F10 | A background resource sampler from the first Sweettest run kept running about 29 min after the test (my process, harmless) | Stopped. Future samplers are tied to their test's lifetime |
| L1 | 19 clippy warnings remain in the scaffold placeholder validation | Replaced in M3 |
| L2 | Reproducibility is verified across checkout paths on one host only | Verify on a second machine before any shared network |
| L3 | The smoke test's run directories accumulate in `.dev/r/` (829 MB total, gitignored) | A cleanup command will come with the M2 launcher |

## 7. Security considerations (current state)

- **Admin API:** loopback only, one non-browser allowed origin, never exposed to web content.
- **App API:** a per-session interface with one allowed origin; single-use 30 s tokens.
- **Signing:** capability limited to listed functions (never `All`), assigned to a
  per-session key held in memory, revoked at session end, with revocation verified. Signing
  credentials are never written to disk or logs. The keystore passphrase is random per run
  and passed on stdin.
- **Network:** test networks use project-owned loopback bootstrap/relay plus random seeds;
  public endpoints are refused. UDP wildcard binding remains (F6).
- **Privacy:** all actions, including CapGrant/Delete actions from dev sessions, are public
  metadata. Private entries (from M3) hide content only, not activity. The DNA no longer
  embeds usernames or paths.
- **Data:** synthetic only. No real user data, no external services used (except
  possibly F8).

## 8. Resource usage

| Activity | Wall time | Peak memory |
|---|---|---|
| First Sweettest build (native `holochain` + deps, 6 jobs) | 8 min 24 s | about 3.0 GB max RSS; system used ≤ 8.2 GB, available ≥ 22.5 GB |
| Incremental `npm test` | 39.8 s | about 3.0 GB |
| Zome WASM build (fresh target, 96 crates) | 15.6 s | about 0.5 GB |
| Smoke test (conductor + bootstrap) | about 5 s | small |

Disk: `target/` 6.4 GB, `.dev/` 829 MB, `node_modules/` 34 MB. Project volume 662 GB
free; root (Nix store) 58 GB free. Dev-shell closure size not measured separately. No
global Nix garbage collection was run. No unrelated processes were touched; all
project-started processes were confirmed stopped after each run.

## 9. Git commits (local only, no remote)

| Commit | Summary |
|---|---|
| `2d34bfe` | Original specification documents (unchanged) |
| `09b56dc` | Unmodified scaffold output (hc-scaffold 0.700.1) |
| `92c7105` | Environment: exact pin, dev-shell path fix, `.gitignore` |
| `c4a44d3` | **[DNA hash]** Integrity: authors may revoke their own capability grants |
| `0ee98a8` | **[DNA hash]** Reproducible zome builds; scaffold `hc-spin` scripts replaced |
| `d82306f` | Coordinator `ping` + Sweettest suite |
| `5f98461` | Dev runtime + end-to-end smoke test |
| (next) | Documentation, plan, ADRs, this report |

## 10. Recommended next milestone

**Milestone 2: editor shell, typed repositories, JSON round trip, dev launcher.**

1. **Dev launcher** (built on `dev-runtime.ts`), development only:
   - persistent conductor under `.dev/`;
   - loopback-only session endpoint authenticated with a one-time launch secret;
   - per-session app interface limited to the Vite origin;
   - function-listed grants, revoked on exit;
   - **typed, sanitised errors** (F9);
   - a `.dev/r` cleanup command.
2. **UI:**
   - React + strict TS + Vite + GrapesJS 0.23.9 (`storageManager` autosave/autoload off,
     custom storage);
   - typed interfaces `ProjectRepository`, `ReleaseRepository`, `AssetRepository`,
     `WebsiteExporter`, with only the needed adapters (a visibly labelled in-memory test
     adapter; Holochain adapter stubs until M3);
   - project JSON validated **before** `loadProjectData`;
   - design tokens; dashboard and editor shell; device presets; undo/redo; save status;
     keyboard operation.
3. **Tests:** Vitest (round trip, validators) plus Playwright (keyboard path, no
   console/CSP errors).

**Decisions for you (none block M2):**
- (a) Optionally move the checkout to a path without spaces (removes the F1 workaround).
- (b) Whether to report F6 (UDP wildcard binding) and F8 (`hc sandbox` public defaults)
  upstream. That would be external communication, so I won't do it without your approval.
