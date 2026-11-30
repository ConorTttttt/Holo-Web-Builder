# ADR 0006 — Network isolation for local and "offline" tests

- **Status:** Accepted (development/testing)
- **Milestone:** 1 (prepares Milestone 3)

## Context
Offline operation must not be proven only by stopping a bootstrap server. Unrelated projects
on the same host must not be affected, and sudo, firewall changes and system configuration
changes are not allowed. We also found that kitsune2 0.5.4's iroh endpoint binds UDP on
**all interfaces** (`0.0.0.0` / `[::]`). It has no bind-address option (`builder.bind()`
in `kitsune2_transport_iroh` 0.5.4).

## Decision
- Isolated tests run inside an **unprivileged user + network namespace**:
  `unshare --user --map-root-user --net bash -c 'ip link set lo up && …'`.
  The namespace has only its own loopback interface. This works on this host without sudo,
  is limited to the child processes, and does not affect other projects.
- Inside the namespace the conductor, its project-owned bootstrap/relay, and (Milestone 3)
  the browser and Vite all share that loopback. Nothing can reach external networks.
- Outside the namespace (ordinary development runs), the smoke test still audits sockets:
  TCP listeners must be loopback-only (enforced). The wildcard UDP binding is reported as a
  WARN with the upstream reason. It is never counted as a pass.

## Verified (30 Nov 2026)
Smoke test inside the namespace: interfaces = `lo` only, distinct net-namespace id;
15 passed, 0 failed, 1 warning.

## Consequences
The UDP wildcard binding outside a namespace is a known limitation. It should be raised
upstream and re-checked on each kitsune2 upgrade.
