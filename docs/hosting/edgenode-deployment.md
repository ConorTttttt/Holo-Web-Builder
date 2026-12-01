# Official Holo Edge Node as an OpenWeb publishing peer (Milestone 6)

**Driver:** `scripts/hosting/lab/edgenode.ts`.

**Test:** `ui/tests/e2e/hosting.spec.ts` ("official Edge Node …").

**Result log:** `.dev/t/m6-<id>/lab-evidence.json`. Figures: milestone report §6.

## 1. What Edge Node is (verified from source)

- **What it is.** An OCI image (`ghcr.io/holo-host/edgenode`):
  - Chainguard wolfi base;
  - s6-overlay init;
  - a **Holochain conductor started automatically**;
  - tools: `install_happ`, `list_happs`, `enable_happ`, `disable_happ`, `uninstall_happ`
    (all one `happ_tool` script), `happ_config_file` (Rust), `log_tool`.
- **Optional services:** `log-sender` (Unyt accounting), `h2hc-linker` (for browser
  extensions) and Caddy (TLS in front of the linker). These auto-start **only** when
  `LOG_SENDER_*`, `H2HC_LINKER_BOOTSTRAP_URL` or `CADDY_DOMAIN` is set.
- **Where it runs.** A Holo Node / HoloPort runs it under Podman Quadlet
  (`holoport-compatibility.md`).

## 2. Images evaluated (pinned)

| Id | Image | Provenance | Conductor | `/bin/holochain` SHA-256 | Notable crates |
|---|---|---|---|---|---|
| E1 | `ghcr.io/holo-host/edgenode@sha256:bd6336f1a2a4ce47b819123e1ef84353cfc7357df5e1832ea59aba8ab77904d3` (`latest` = `v0.2.0-alpha1`, created 2026-04-23; amd64 manifest `sha256:a4a2c2c7…`) | **published by Holo** | 0.6.1-rc.3 | `8e56b2fe315ce72f5ab6c52eeda716591985b9a80450c292b0b6250468468029` | kitsune2 0.4.0, iroh 0.96.1, SQLite 3.46.1 |
| E2 | `openweb-lab/edgenode:main-ed76b36-hc0.7.0` (image id `7cfee16e9078`) | official `docker/Dockerfile` at `main` `ed76b36`, **built locally**, unmodified (`--build-arg TARGETARCH=amd64`, legacy builder) | 0.7.0 (GitHub release binary) | `ffa40a0c6fab5ce062c4af76328dfe2de143256ddf791a504d72bca698a9ba20` | kitsune2 0.5.0, iroh 1.0.3, noq-proto 1.1.0, SQLite 3.46.1 |
| E3 | `openweb-lab/edgenode:pr152-7d5ce5b-hc0.7.1` (image id `1807d0285cee`) | official Dockerfile at open PR #152 `7d5ce5b`, **built locally**, unmodified | 0.7.1 (GitHub release binary) | `0c14700874349c8417c4bfebfe845e7ab036757442e4388e50dd622bb3c89974` | kitsune2 0.5.1, iroh 1.1.0, noq-proto 1.2.0, SQLite 3.46.1 |
| (OpenWeb pin) | Holonix `holochain-0.7.1` | nix store `fx8695w5…` | 0.7.1 (Nix build) | `b30c5a49577ebc4ccee34e3f7a1c2cfab4590a4624a47700eee31d2211bb0d8a` | kitsune2 0.5.1, iroh 1.1.0, noq-proto 1.2.0 |

- **Base layer.** Both local builds pulled `cgr.dev/chainguard/wolfi-base`
  `sha256:f451ed0bb366a673c00f8c785c525714aee443096c7e2376b7b98aa0b74c88d7`, plus the
  apk packages current on 2026-12-01. The images are therefore **not byte-reproducible**
  later; the Dockerfile does not pin them.
- **Same version, different binaries.** E3's 0.7.1 is the upstream release binary; its
  hash differs from OpenWeb's Nix build of the same version. Version strings alone do not
  identify the binary.
- **No 0.7.x image is published.** The registry holds 102 tags, the newest versioned one
  `v0.2.0-alpha1`. The 0.7.0 Dockerfile was merged on 2026-09-04 without an image. The
  0.7.1 upgrade is an open PR.

## 3. Isolated configuration (the defaults are never run)

**Defaults found in the image:**
- conductor template `bootstrap_url`/`relay_url` =
  `https://dev-test-bootstrap2.holochain.org`;
- the 0.6.x template also uses `https://use1-1.relay.n0.iroh-canary.iroh.link./`;
- admin `allowed_origins: '*'`.

`init.sh` **re-copies the template on every start**, so editing `/data` does not help.

**What the lab does instead:**
1. **Network.** `docker network create --internal`: no NAT, no DNS. An egress check fails
   by design.
2. **Template.** It mounts its own template **read-only** over
   `/usr/local/share/holochain/conductor-config.template.yaml`. It keeps the image's
   structure (admin port 4444, `lair_server_in_proc`, `data_root_path`), but:
   - `bootstrap_url` and `relay_url` both point at the project's `kitsune2-bootstrap-srv`
     on the lab gateway;
   - `advanced.irohTransport.relayAllowPlainText: true` (host-local relay);
   - `report: none`, so no accounting reports are written.
3. **Nothing exposed.** No published ports. The admin interface stays on the container's
   loopback. No `LOG_SENDER_*`, `H2HC_*` or `CADDY_*` variables, so those services idle.
4. **The hApp.** `openweb_publishing.happ` is mounted read-only at `/openweb`. The config
   file uses `happUrl: file:///openweb/openweb_publishing.happ` and `happSha256`, which
   `install_happ` checks. There is no `economics` section, so `install_happ` skips
   log-sender, and no `gw` section.
5. **Data.** A labelled named volume. The image chowns `/data` to uid 65532, which a
   bind mount would leave undeletable without `sudo`.
6. **Limits.** `--memory 1g --cpus 1 --pids-limit 512 --security-opt no-new-privileges`.

**Tools used** (verified names, arguments and behaviour, image E3):

| Tool | Use | Notes |
|---|---|---|
| `happ_config_file validate --input <file>` | checks the config | 0.4.0 requires `modifiers.properties` to be a **string**, although USAGE.md says "any json value" |
| `install_happ <config.json> [node_name]` | `new-agent` → `install-app <happ> <seed> --agent-key --app-id name::version::agent` → `enable-app` | `env.holochain.*` is **not** read: the conductor template decides the network |
| `list_happs` | `hc client call list-apps` (0.7) | JSON output; works for 0.6 images too (their wrapper) |
| `hc client zome-call-auth` / `zome-call --piped` | in-container read calls (`get_release`, `site_info`, `site_history`) | hash arguments as base64 strings (`holo_hash` accepts them) |

Every hosting peer gets an **independent identity**: `install_happ` generates a fresh
agent key per install (`new-agent`).

## 4. Results

| Check | E3 official 0.7.1 recipe | E2 official 0.7.0 (`main`) | E1 published `latest` (0.6.1-rc.3) |
|---|---|---|---|
| Conductor starts on the isolated template | yes | yes | yes |
| `happ_config_file validate` | valid | valid | valid |
| `install_happ` of OpenWeb's publishing hApp | **yes** | **yes** | **yes**: installed and enabled |
| Cell DNA hash = OpenWeb publishing network | **yes**; same hash as the 0.7.1 peers (the value changes per synthetic seed) | **yes** | **no**: another DNA hash for the same bundle and seed, i.e. another network |
| hdk 0.7.1 WASM loads (zome call) | yes | yes | **no**: `Error while importing "env"."__hc__get_init_properties_1": unknown import` |
| Independent agent (≠ publisher, ≠ host peer) | yes | yes | (yes, but unusable) |
| Retrieves and validates release v1 over the network | **yes, ≈ 5–6 s** | **yes, ≈ 5–6 s** | **no** (separate network; WASM fails) |
| Host deployment authorised on the Edge Node's evidence | **yes** | **yes** | no |
| Container restart: same agent, release retrievable | yes | yes | — |
| Memory (`docker stats`) | ≈ 79 MiB | ≈ 79 MiB | — |
| **Result** | **compatible** | **compatible** | **incompatible**: the exact blocker is the 0.6 conductor (DNA hashing and missing 0.7 host functions); kitsune2 0.4 vs 0.5 networking would also differ |

The figures are from the recorded runs (`lab-evidence.json`). The milestone report §6 lists
the final verification run.

- **0.7.0 interoperates with 0.7.1 on this network.** E2 was tested against OpenWeb's
  0.7.1 publisher and hosting peer, for this release-record workload only.
- **Validation receipts** for A's release were already shown in M5 (signed receipts from
  B). Edge Node retrieval is a network `get`, which returns only validated records.

## 5. Advisory status of the Edge Node conductors

Same or older than OpenWeb's pin (`docs/security/advisory-assessment.md`):
- noq-proto 1.1.0 / 1.2.0 (< 1.5);
- SQLite 3.46.1;
- UDP wildcard bind (iroh).

**Running an Edge Node does not resolve any advisory.** Public networks remain prohibited.

## 6. What would make Edge Node a production OpenWeb peer

1. Holo publishes a 0.7.x image (merge PR #152 and push the tag), so HoloPorts run a
   compatible conductor through Node Manager's `latest`.
2. Support for a **non-public bootstrap/relay** in production configuration. Today a
   custom template has to be mounted, because `init.sh` overwrites the config.
3. Agreement on who operates the publishing network's bootstrap/relay. That is an open
   owner decision (hosting, governance).
4. The advisories resolved upstream (an official stable release with noq-proto ≥ 1.5 and
   a newer SQLite).
