# ADR 0009 — Browser tests use the system Google Chrome with its sandbox enabled

- **Status:** Accepted (host-specific; revisit for CI or other machines)
- **Milestone:** 2

## Context
This Ubuntu 26.04 host sets `kernel.apparmor_restrict_unprivileged_userns=1`. Chromium's
user-namespace sandbox works only for binaries with an AppArmor profile that grants
`userns`. Playwright's own Chromium download has no such profile, and Playwright launches
Chromium with the sandbox **disabled** by default. The owner's instructions forbid
disabling browser sandbox protections or changing AppArmor.

The host has Google Chrome 153 at `/opt/google/chrome/chrome`. Its AppArmor profile
grants `userns`, and it ships a setuid sandbox helper.

## Decision
Playwright uses `channel: "chrome"` (the system browser) with
`launchOptions.chromiumSandbox: true`. No browser is downloaded, and no system setting is
changed. Each test gets a fresh temporary browser profile (the user's own Chrome profile
is not used).

## Consequences
- Tests run with the Chromium sandbox enabled.
- The suite depends on a system Chrome. Other machines need Chrome installed (or a
  browser with an equivalent profile). CI must make the same choice explicitly rather than
  fall back to `--no-sandbox`.
- Only Chromium is covered. Firefox and WebKit are not tested in M2.
