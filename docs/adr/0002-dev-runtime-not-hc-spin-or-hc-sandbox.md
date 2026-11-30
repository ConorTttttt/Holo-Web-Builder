# ADR 0002 — Project-owned dev runtime instead of `hc-spin` / `hc sandbox generate`

- **Status:** Accepted for the proof of concept (development only)
- **Milestone:** 1

## Context
The scaffold's `start`/`network`/`launch:happ` scripts use `hc-spin`, and its `network`
script runs `hc sandbox clean`. Findings:

1. `hc-spin` 0.700.1 has no persistent data-directory option (restart persistence cannot
   be demonstrated) and its Electron window requires a sudo AppArmor profile on this host
   (`apparmor_restrict_unprivileged_userns=1`). Sudo is not permitted.
2. `hc sandbox clean` deletes every sandbox listed in `./.hc`, which could destroy
   persistent development data.
3. **`hc sandbox generate` (hc 0.7.1) writes public endpoints** — bootstrap
   `https://dev-test-bootstrap2.holochain.org/` and an n0 iroh relay — into the conductor
   config, and runs the conductor with that config while installing the app. The trailing
   `network mem` argument had no effect on the written config. One throwaway probe (random
   network seed, fresh synthetic agent, no content) was run this way on 30 Nov 2026 and
   **may have contacted those public services for a few seconds**. It is not used again.
4. If no relay URL is configured, kitsune2's iroh transport falls back to public n0 relays.

## Decision
- Remove the `hc-spin`-based scripts and the `@holochain/hc-spin`, `concurrently`,
  `get-port-cli` devDependencies.
- `scripts/lib/dev-runtime.ts` writes the conductor config itself:
  - admin websocket on a free loopback port, `allowed_origins` = a single launcher origin;
  - in-process Lair keystore under the run directory, random per-run passphrase passed on
    stdin and never logged;
  - `bootstrap_url` and `relay_url` **must** be loopback URLs pointing to a project-owned
    `kitsune2-bootstrap-srv` (which embeds an iroh relay); anything else is refused;
  - `network.advanced.irohTransport.relayAllowPlainText = true` only for loopback relays.
- The app is installed through the admin API with a random network seed.
- Sessions use `attachAppInterface` with a single allowed origin, single-use app tokens
  with 30 s expiry, and a signing capability **listed to exact functions** (not the
  `authorizeSigningCredentials` default of all functions), revoked when the session ends.
- All child processes are owned by the script and terminated on exit or failure.

## Consequences
- The Milestone 2 launcher builds on `dev-runtime.ts`; it remains development-only and must
  never become the desktop security architecture (desktop target: Kangaroo Tauri,
  subject to assessment).
- `npm run start`/`network` from the scaffold no longer exist; documented in README.
