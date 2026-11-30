# ADR 0007 — Development launcher signs zome calls; the browser holds no Holochain credentials

- **Status:** Accepted for development (reversible). **Deviates from the approved M0 plan**, see below.
- **Milestone:** 2

## Context
The M0 plan (§3) had the launcher hand the browser an app-interface token and
session signing credentials, which the UI would keep in memory and use to call the
conductor directly with `@holochain/client`.

The Milestone 2 instruction adds: "Do not expose raw conductor errors to the browser". In
holochain 0.7.1, some conductor errors include the capability secret (finding F9). If the
browser talks to the conductor directly, raw conductor errors (and the secret they may
contain) arrive in browser memory before any mapping can happen. In addition, the GrapesJS
canvas is a same-origin iframe, so anything held in the page's JavaScript memory is
reachable by code that might run there if every other defence failed.

## Decision
The browser talks only to the launcher's small JSON API on the same origin. The launcher:
- owns the admin and app WebSocket connections (non-browser `allowed_origins`, so browsers
  cannot connect even if they discover the ports);
- generates the signing key pair and capability secret in its own memory, grants a
  capability listing only the functions the UI needs (M2: `site_builder.ping`), and signs
  calls itself;
- maps every conductor error to a typed `AppError` (`shared/app-errors.ts`) before it
  leaves the process.

Browser authentication: a single-use, 120-second launch secret printed on the launcher's
terminal (in the URL fragment) is exchanged for an in-memory Bearer session token. There
are no cookies and no CORS headers. All API requests need an exact Origin, an exact Host,
and the `application/json` content type. Details: [`../security/dev-launcher.md`](../security/dev-launcher.md).

## Consequences
- Signing keys, cap secrets, app tokens and raw conductor errors never reach the browser.
  The browser holds only a session token, which works only against the loopback launcher.
- The launcher is a privileged backend. It must allowlist every zome function it exposes
  (M3 adds save/load functions) and must validate inputs again on its side.
- This is closer to the eventual desktop model (for example a Tauri transport that keeps the
  signing key out of the webview) than browser-side signing.
- **Not the production architecture.** Packaging (Kangaroo Tauri was the preferred
  candidate) must be designed and reviewed separately.

## Alternatives considered
- Browser-side signing as in the M0 plan: rejected for M2 because of the raw-error
  requirement and the same-origin canvas exposure.
- A cookie session: rejected (ambient authority would need CSRF tokens; Bearer is simpler).
