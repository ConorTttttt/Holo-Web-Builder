# Development launcher: security design

> **Development only.** Not the production desktop security architecture (ADR 0007).
> Code: `scripts/launcher/` · API contract: `shared/launcher-api.ts` · Tests:
> `scripts/launcher/launcher-guards.test.ts` (36 unit tests), `ui/tests/e2e/launcher.spec.ts`
> (10 browser tests against a real conductor).

## What it does

`npm run dev:launcher` builds the hApp and UI, then starts:
1. an HTTP server on **127.0.0.1 only** (random free port unless `--port`) that serves the
   built UI and a JSON API;
2. a project-owned `kitsune2-bootstrap-srv` on loopback (fresh ports per start);
3. a project-owned `holochain` 0.7.1 conductor with **persistent** data in `.dev/launcher/`
   (or `--state-dir .dev/<dir>`; any directory outside `.dev/` is refused).

## Controls

| Requirement | How |
|---|---|
| Loopback only | `server.listen(port, "127.0.0.1")`; conductor admin/app interfaces on loopback; bootstrap/relay on loopback. Test: only `127.0.0.1:<port>` is listening. |
| Explicit origin restriction | API requests need `Origin` **exactly** `http://127.0.0.1:<port>`; `Sec-Fetch-Site`, when present, must be `same-origin`. |
| DNS rebinding | Every request (static files too) needs `Host` **exactly** `127.0.0.1:<port>`; otherwise 421. `localhost` aliases are refused on purpose: there is one canonical origin. |
| Cross-origin / CSRF | No CORS headers ever (preflights get 405). API is POST + `application/json` only, so HTML forms and "simple" requests are refused (415). Auth is a Bearer header, never a cookie, so there is no ambient authority. |
| Authenticated session | A 256-bit **single-use** launch secret valid for **120 s**, printed only on the launcher's terminal in the URL **fragment** (never sent to servers or in `Referer`). The UI removes it from the address bar at once and exchanges it for a 256-bit session token. Only the token's SHA-256 is stored, in memory. One session at a time (a new one ends the old). Idle timeout 30 min, absolute 12 h. 10 wrong secrets burn the current link. Press Enter in the terminal for a new link. |
| No browser admin access | The browser is never told the admin or app ports. Conductor `allowed_origins` are non-browser strings, so even a page that guesses the ports gets HTTP 400 (tested from a page with no CSP). |
| Short-lived single-use tokens | The launcher's own app connection uses a `single_use`, 30 s app authentication token. |
| Minimum signing permission | `GrantedFunctions::Listed` = `[site_builder, ping]` only, `assigned` to a signing key that exists only in launcher memory. The UI cannot request other functions: the API exposes only `ping` in M2. |
| Credentials in memory only | Signing key, cap secret, app token and session token are never written to disk or logs. The UI keeps its session token in a module closure (not `window`, not storage), and captured `fetch` before any other code ran (tested: a hijacked `window.fetch` sees no Authorization header). |
| Revocation on controlled shutdown | On SIGINT/SIGTERM: end sessions, revoke the grant, **verify** (exactly 1 active grant before, 0 after), close sockets, stop conductor and bootstrap. Prints `LAUNCHER_STOPPED revoked=true|false`. |
| Safe errors | Every conductor or client error goes through `classifyError` → typed `AppError` (catalogue message + allowlisted diagnostics). The launcher log (`.dev/launcher/launcher.log`) contains fixed phrases and `formatForLog()` output only. |
| Project-owned processes | Children are spawned by the launcher. Their PIDs plus a unique marker (the config path) go to `pids.json` (0600). |
| Persistent data | `.dev/launcher/c` (conductor DB + Lair), `state.json` (random network seed), `keystore-passphrase` (0600). Survives restarts (tested: same agent after restart). |
| No public network services | Config writer refuses non-loopback bootstrap/relay URLs. The relay URL is always set (otherwise iroh falls back to public n0 relays, F5). |

## Behaviour after unexpected termination (and other limitations)

- **SIGKILL / crash of the launcher:** its children (conductor, bootstrap server) **keep
  running**, holding the data directory and ports, and the session grant stays active.
  Exposure: the signing private key existed only in the dead process, so the orphaned
  grant cannot be used (it is `assigned` to that key). The browser session also dies with
  the launcher.
  **Next start:** the launcher reads `pids.json` and stops a process only if
  `/proc/<pid>/cmdline` contains its unique marker. It waits up to 15 s, then sends SIGKILL to those
  verified processes. It then revokes every unrevoked grant tagged
  `openweb-dev-launcher-session` (tested end to end).
  If the launcher is never restarted, the orphans keep running until stopped by hand.
- **Reload ends the session** (by design, token in memory only): open a new launch link.
- **Keystore passphrase on disk** (0600, `.dev/launcher/keystore-passphrase`): it protects
  development keys only against other users on this machine, not against this user.
  A production design needs an OS keychain or user-supplied unlock.
- **Single canonical origin:** the UI must be opened at `http://127.0.0.1:<port>`.
  `localhost` is refused.
- **Vite dev server (HMR)** is not supported with the launcher (inline scripts conflict
  with the CSP). Use `npm run dev:launcher` (built UI) for anything involving Holochain.
- **Terminal output** contains the single-use launch link. Do not paste terminal logs
  into shared places while a link is still unused.
- **UDP wildcard bind** (F6) by the conductor's iroh transport: use the network namespace
  (ADR 0006) for strict isolation.
- Other local processes running as the same user can read `.dev/` and could attach to the
  conductor admin port (it accepts the non-browser origin header from any local client).
  The launcher defends against browsers, not against same-user local malware.
