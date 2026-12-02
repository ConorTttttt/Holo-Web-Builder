# Import execution boundary · research and recommendation (IMP-0L)

**Status** The recommendation below is now **implemented for Linux** (IMP-1A):

- `scripts/launcher/import/` holds the host, child, bundle build, endpoints and adversarial tests.
- The threat model is in [website-import-isolation.md](../security/website-import-isolation.md).
- The production stack replaces `unshare` + `env -i` with **bubblewrap**: a mount namespace
  holding only the Node runtime's Nix closure and the one bundled child file.
- `systemd-run` limits gain `OOMPolicy=kill`.
- It stays fail closed and switched off unless the launcher is started with `--site-import`.

The text below is the IMP-0L research record. When it was written, nothing here was wired into
the launcher, the editor or any production route. The prototype lives in
[`experiments/imp0l-import-host/`](../../experiments/imp0l-import-host/) and only runs when
invoked by hand. CSP, launcher API and both DNAs are unchanged.

## Why not a browser worker (measured)

| Probe (2026-12-02, this host) | Result |
| --- | --- |
| Bundle `inspectFiles → convertDocument → buildBackup` as a browser module worker (Vite 8.4.0, ES2022, minified) | Builds, **3.3 MB**. Vite externalises the Node built-ins that Tailwind CSS 3.4.19 pulls in through `jiti`, `fast-glob`, `micromatch` and friends (`fs`, `os`, `path`, `util`, `module`, `v8`, `tty`, `url`, `assert`, `process`). |
| Run that bundle in a sandboxed Chrome 153 module worker on the synthetic ZIP | **Fails at module initialisation**: `TypeError: t.platform is not a function` (the `os` stub). No result. No external request. |
| Product CSP (`shared/csp.ts`) | `worker-src 'none'`: no worker can start in the editor today. |
| Browser memory enforcement | None available per worker. A runaway worker can only crash its renderer process. |

A browser path therefore needs a different utility compiler **and** a CSP change. Neither is
proposed for IMP-1A.

## Candidate: launcher-hosted, short-lived, isolated process

### Prototype

| File | Role |
| --- | --- |
| `protocol.ts` | Framed stdin/stdout protocol, version 1. Strict request and response validators. |
| `child.ts` | One request → the unchanged detached importer → one response → exit. |
| `host.ts` | Builds the isolation stack, enforces caps and deadline, kills the whole cgroup, re-validates the artifact. |
| `hostile.ts`, `probe.ts` | Adversarial children and the scenario runner. |

### Linux isolation stack (outermost first)

1. `systemd-run --user --scope` (transient, project-owned, no system configuration change) with
   `MemoryMax`, `MemorySwapMax=0`, `TasksMax`, `CPUQuota`. Deadline, cancel and protocol
   violations call `systemctl --user kill --signal=SIGKILL <scope>`, which kills **every**
   descendant in the cgroup.
2. `unshare --user --net`: an empty network namespace with no interface up, not even loopback.
   The owner's loopback bootstrap and conductors are unreachable.
3. `env -i`: zero environment variables, so no session tokens, launch secrets, proxies or `HOME`.
4. `node --permission --allow-fs-read=<code dirs only>`: no file writes, no reads outside the
   importer code and `node_modules`, no `child_process`, no workers, no native addons.
   `--disallow-code-generation-from-strings`, `--disable-proto=throw` and
   `--max-old-space-size` are also set.
5. `cwd` is a fresh empty temporary directory, removed after every run. The child writes no files.
   Input arrives only on stdin; it never receives a path to the user's files.

### Protocol

- Frame: 4-byte big-endian header length, UTF-8 JSON header, raw payload.
- Request: `{ v: 1, attempt, source, files: [{ path, size }] }` with the file bytes as payload.
  - The attempt ID is 22 base64url characters.
  - Paths pass `checkZipPath`.
  - At most 96 files and 16 MiB in total.
  - The declared sizes must equal the payload length.
- Response: `{ v: 1, attempt, state, diagnostics, backupBytes, truncated }` with an optional
  native backup as payload. Exact keys are required.
  - `attempt` must equal the request's attempt ID; otherwise the response is stale or foreign
    and is refused.
  - `ready` requires a payload; the other states forbid one.
  - At most 3,000 diagnostics.
  - Diagnostics have closed field sets, a code grammar, the disposition enum and length-capped
    plain-text reasons.
  - The backup is capped at 8 MiB and the whole stdout stream at header + backup cap; the
    process is killed beyond that.
- The host re-reads every returned backup with the product's strict `readBackup` before use.
  An invalid artifact is refused.

### Measured results (`node experiments/imp0l-import-host/probe.ts <tmp>`, Node 24.18.0)

| Scenario | Outcome | Elapsed | Peak cgroup memory | Kill latency |
| --- | --- | ---: | ---: | ---: |
| Synthetic ZIP, real importer | `ready`, 6,995-byte backup, 10 diagnostics | 370 ms | 51 MiB | — |
| Same again (fresh process) | `ready`, identical size | 397 ms | 51 MiB | — |
| 3 MiB single HTML | `input-limit` before spawning | 0 ms | — | — |
| Escape attempts (hostile child) | env keys 0; reads of `/etc/hostname`, the `/home` listing and the owner checkout **denied**; writes to cwd and `/tmp` **denied**; spawn **denied**; `new Function` **denied**; TCP to 1.1.1.1:443 and to the owner's loopback bootstrap **ENETUNREACH** | 120 ms | 30 MiB | — |
| Infinite loop, 2 s deadline | `deadline` (SIGKILL) | 2,015 ms | 33 MiB | 14 ms |
| Buffer allocation, 256 MiB cap | `memory` (kernel cgroup OOM, SIGKILL) | 257 ms | 227 MiB sampled | — |
| JS heap growth, 128 MiB V8 cap | `memory` (V8 heap exhaustion, SIGABRT) | 367 ms | 153 MiB | — |
| 1 MiB chunks to stdout forever | `protocol` (stdout cap, SIGKILL) | 123 ms | 36 MiB | 17 ms |
| Garbage frame / stale attempt ID / extra diagnostic field | `protocol` | ~120–160 ms | ~30 MiB | — |
| Well-formed `ready` with a fake backup | `invalid-artifact` (host `readBackup`) | 144 ms | 33 MiB | — |
| `process.abort()` | `crashed` | 249 ms | 32 MiB | — |
| Detached + disowned grandchildren (permission model off for this probe only) | `deadline`; **0 descendants left** | 2,021 ms | 38 MiB | 19 ms |
| Cancel after 500 ms | `cancelled` | 519 ms | 34 MiB | 19 ms |
| Second request while one runs | `busy` (refused, no spawn); first ends `deadline` | 0 ms | — | 17 ms |

Every run removed its temporary directory. The host is the only party that sends SIGKILL in
this design. An unrequested SIGKILL is therefore attributed to the kernel OOM killer, and
`memory.events` is sampled to corroborate it. stderr is never surfaced. Only a bounded
4 KiB prefix is scanned for V8's fixed heap-exhaustion marker.

### Gaps found

- `--allow-fs-read` covers all of `node_modules`. Bundling the child to one file would narrow
  it to that file. Landlock or bubblewrap (both present on this host) can replace the Node
  permission model as a kernel-enforced filesystem boundary.
- The Node permission model is not a network boundary. On Node 24, `fetch` and `net` are
  allowed, so the network namespace is required.
- `systemd-run --user` needs a user systemd instance with the memory controller delegated
  (true here: `cpu memory pids`). Where it is absent, the host must say "memory limit not
  enforced", not claim it.

## macOS and Windows equivalents (not tested here)

| Concern | macOS | Windows |
| --- | --- | --- |
| Hard memory cap | No cgroups. `RLIMIT_AS` and `RLIMIT_DATA` are not usable with V8. Poll the child's `phys_footprint` (`proc_pid_rusage`) and SIGKILL at the cap. This is a soft limit enforced by the host; label it so. | Job Object with `JOB_OBJECT_LIMIT_JOB_MEMORY` / `PROCESS_MEMORY`: hard committed-memory limit. |
| Kill all descendants | Spawn in a new process group and `kill(-pgid, SIGKILL)`. A double fork with `setsid` can escape, so pair it with the sandbox profile below, which denies `process-fork`. | Job Object with `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE` and `ACTIVE_PROCESS_LIMIT = 1`. |
| CPU | `RLIMIT_CPU` plus the host deadline. | `JOB_OBJECT_CPU_RATE_CONTROL` plus the host deadline. |
| No network | Sandbox profile (`sandbox-exec`, deprecated but still shipped) with `(deny network*)`, or an App Sandbox helper without the `network.client` entitlement in a packaged app. | AppContainer or Less-Privileged AppContainer token without `internetClient` / `privateNetworkClientServer` capabilities. |
| Filesystem | Sandbox profile `(deny file-write*)` and read allow-list, plus the Node permission model. | AppContainer (no access outside granted paths) plus the Node permission model. |
| Environment | Explicit empty `env` on spawn (all platforms). | Same. |

The choice depends on the open **packaging** decision (D03). An Electron or Tauri wrapper changes
what is available: for example, Electron's `utilityProcess` with its sandbox needs separate
evaluation.

## Alternatives compared

| Approach | Isolation | Effort | Fidelity risk | Verdict |
| --- | --- | --- | --- | --- |
| **Launcher-hosted isolated process** (this prototype) | Kernel-enforced on Linux: memory, network, tasks, descendants. Host-enforced elsewhere. | One endpoint pair, a supervisor, per-OS adaptor | None: same importer code | **Recommended for IMP-1A** |
| Browser worker with a browser-safe Tailwind v3 subset resolver | Thread; reliable `terminate()`; no memory cap; needs `worker-src 'self'` | Re-implement the bounded utility subset the importer actually uses (no JIT, no `jiti`) | Divergence from Tailwind's real output; needs a corpus diff | Later option, if the launcher must not run import code |
| Tailwind v4 browser build | Same as above | Different config model (`@theme`); Stitch exports are v3 | High for v3 exports | Not now |
| WASM compiler (e.g. Lightning CSS for parsing; no Tailwind v3 JIT exists in WASM) | Linear-memory cap is hard | High | High | Research only |
| `worker_threads` inside the launcher | V8 heap cap only; a crash kills the launcher session | Low | None | Rejected |

## Recommended IMP-1A contract

1. **File selection:** the browser picker only. The launcher receives bytes in a typed, size-capped
   request body and never a path. No general process, filesystem or shell endpoint is
   exposed. The two new typed endpoints are `/api/import/run` and `/api/import/cancel`, both
   session-authenticated like every other endpoint.
2. **Budgets:** pre-read checks in the browser with `checkInputSizes`, the same check again in the
   launcher, protocol caps as above, a 30 s deadline, a 512 MiB cgroup cap, a 256 MiB V8 heap,
   `TasksMax=16` and `CPUQuota=100%`. These are to be tuned with the private corpus; IMP-0's
   five-archive single-process sweep peaked at 531 MB RSS.
3. **Concurrency:** one import per launcher. A new request while one runs is refused, or the UI
   cancels the earlier one first.
4. **Stale results:** the attempt ID binds the request, response and dialog state. Anything
   else is discarded unread.
5. **Images:** the child never decodes images. The browser decodes each candidate raster with
   the existing `prepareImage` and `imagesDecode` before Confirm is enabled.
6. **Diagnostics:** complete within the caps, or the import is refused with an explicit
   budget code.
7. **Recovery:** any kill, crash, timeout or protocol fault yields a typed outcome and no
   candidate. Nothing touches Holochain until the explicit confirmation, which reuses the
   existing idempotent `persistImport`.
8. **Claims:** never claim a hard memory limit on a platform whose adaptor is not implemented.
