# Website import isolation: threat model and controls (IMP-1A)

**Status:** implemented for Linux in the development launcher and switched **off** by default
(`--site-import`). It is fail closed: if any control is missing or its self-test fails, website
import is unavailable and nothing falls back. macOS and Windows: not enabled (see the end of
this page). The design evidence is in
[execution-boundary.md](../importing/execution-boundary.md).

## Assets and attacker

**Protected assets:**

- the owner's identity, keystore and conductor databases;
- capability secrets and session tokens;
- every other file on the computer;
- the owner's other websites and unsaved work;
- the loopback services (conductor, bootstrap, Caddy);
- network reputation (no traffic is sent anywhere);
- the integrity of what gets saved.

**The attacker controls** every byte of the selected files: markup, CSS, Tailwind
configuration, YAML/Markdown tokens, ZIP structure, embedded images, file names and sizes.
Their goals are:

- code execution and data theft;
- reaching the network or loopback services;
- denial of service against the launcher;
- persisting malformed or misleading data;
- tricking the person into believing an import is faithful.

## Data flow

1. **Browser:** the person picks files. The pre-check (count, extension, per-file and total size,
   path grammar, `.openweb` refused) runs **before** any byte is read.
2. **Browser to launcher:** `POST /api/import/run`.
   - The session bearer token **and** `Content-Length` are checked **before** the body is read
     (the cap is ≈ 22 MiB base64).
   - Strict body: exact keys, path grammar, strict base64, a declared-size total of 16 MiB or less.
   - Typed operations only: `inspect` or `convert`. There is no path, process, shell or
     filesystem parameter.
3. **Launcher to child:** one framed request on stdin, with an attempt id.
4. **Child to launcher:** one framed response on stdout.
   - Exact-key header with closed enums and length caps.
   - The attempt and operation must match.
   - The output is capped at header 512 KiB plus backup 8 MiB; anything more and the scope is killed.
   - A `ready` backup is re-read with the strict `readBackup` (structure, checksums, project
     validation, image sniffing) before anyone sees it.
5. **Launcher to browser:** the summary DTO and the backup as base64. The browser:
   - validates the reply again (`checkResponse`) and ignores any other attempt (stale);
   - re-reads the backup;
   - generates the static output;
   - decodes every image for real;
   - shows only **generated** output, in a `sandbox=""` frame.
6. **Confirm:** the existing `put_asset` + `create_site` (idempotent `siteId`/`opId`). Nothing
   reaches Holochain earlier.

## Process isolation (each layer tested on its own)

| Control | Mechanism | Test (`scripts/launcher/import/host.test.ts`, startup self-test) |
| --- | --- | --- |
| No host filesystem | bubblewrap mount namespace with only the Node runtime's Nix closure (52 store paths, read-only) and the one bundled child file. `/home`, `/mnt`, `/etc`, `/root`, `/var`, `/run`, `/usr` and `/bin` do not exist inside. | Kernel layer with the permission model **off**: all absent. |
| Second filesystem layer | Node `--permission --allow-fs-read=/app/import-child.mjs`: no other reads, no writes. | `write /tmp` denied, reads denied. |
| No network | bwrap `--unshare-all` (new network namespace; its private loopback is empty). | External `ENETUNREACH`; a real listener on the **host** loopback is not reachable. |
| No credentials or environment | bwrap `--clearenv` (only `PWD=/tmp`), `--cap-drop ALL`, `--new-session`, separate user, PID, IPC, UTS and cgroup namespaces. | `env` has 0 other keys. |
| No code loading or processes | Node permission model (no `child_process`, workers or addons), `--disallow-code-generation-from-strings`; no `/bin/sh` exists. | spawn denied, `new Function` denied, shell `ENOENT`. |
| Memory (hard) | cgroup v2 `MemoryMax=512M`, `MemorySwapMax=0`, `OOMPolicy=kill`; V8 `--max-old-space-size=256`. | Kernel OOM → `IMPORT_MEMORY`; V8 abort → `IMPORT_MEMORY`. Stable over four consecutive runs. |
| CPU | `CPUQuota=100%`; host deadline of 30 s. | Endless loop → `IMPORT_DEADLINE` (kill in < 6 s at a 1.5 s deadline). |
| Process count | `TasksMax=16`. | Fork bomb with the permission model disabled: peak below 16 tasks. |
| Descendant termination | `systemctl --user kill --signal=SIGKILL <scope>` (the whole cgroup), bwrap `--die-with-parent`, PID namespace. | No descendant left after the deadline. |
| Cleanup | `--collect` and `reset-failed` on every scope; no files are written (tmpfs only). | No failed `owimport-*` units, no sandbox processes left. |
| Concurrency | One import per launcher; a second request gets `IMPORT_BUSY`. | Second request refused while one runs. |
| Cancellation | `/api/import/cancel {attempt}` kills the scope; only the matching attempt can cancel. | `IMPORT_CANCELLED`; a foreign attempt id cannot cancel. |
| Stale results | Random 22-character attempt per call, checked by the host and the browser. | A late reply after Cancel is ignored (Gate B test 4). |
| Integrity of the child | A digest at build time is verified at startup **and** before every run. | Changed bundle → `IMPORT_UNAVAILABLE`. |
| Crash recovery | Crash, abort, garbage, flood, stale, smuggled fields and a fake backup each give a typed outcome with no candidate. | All refused (`IMPORT_FAILED`). |
| Error hygiene | stderr is never logged or returned. Only a 4 KiB prefix is scanned for V8's fixed heap marker. Errors come from the fixed catalogue. | — |

## What this does not cover (residual risk)

- **Kernel and bubblewrap vulnerabilities** (sandbox escape) are out of scope. The trusted
  computing base is the Linux kernel, systemd's user manager, bubblewrap and the pinned Node
  runtime.
- **Correctness bugs in the converter** that produce a *valid* but misleading project are
  mitigated by review, not isolation. The review always shows generated output, losses and
  required acknowledgements, and never claims fidelity.
- **The browser decodes images.** This uses the existing native image limits (1 MiB, 8,192 px,
  32 Mi pixels, 500 frames, sniffing) and runs in the browser's own sandbox.
- **`--disable-proto=throw` is not used**: a bundled dependency on the Tailwind path needs
  `__proto__`. The importer's own parsers refuse `__proto__`, `prototype` and `constructor` keys.
- **The development launcher is not the production desktop architecture** (ADR 0007).
  Packaging (D03) must re-establish these controls.

## Platforms

| Platform | State | Needed before enabling |
| --- | --- | --- |
| Linux with a user systemd (cpu, memory and pids delegated), bubblewrap and a Nix-store Node | **Available** (self-test passes on this host) | — |
| Linux without one of the above | **Unavailable** (named reason) | Install or enable the missing control. There is no fallback. |
| macOS | **Not enabled** | A sandbox profile (deny network, file writes and process creation; read only the bundle), process group kill, `RLIMIT_CPU`, a memory watchdog clearly labelled "not a hard limit", and the same self-test. |
| Windows | **Not enabled** | A Job Object (hard memory, `ACTIVE_PROCESS_LIMIT`, `KILL_ON_JOB_CLOSE`, CPU rate), an AppContainer without network capabilities, and the same self-test. |

## IMP-1B: image diagnostics and the isolated optimiser (2 December 2026)

**Same boundary, no new service.** Optimisation is the `optimise` operation of the same child
(protocol v2), run by `runImport` with the same scope (MemoryMax 512 MiB, MemorySwapMax 0,
TasksMax 16, CPUQuota 100 %, 30 s deadline, SIGKILL of the whole scope on deadline, cancel or
protocol violation), the same bubblewrap mounts and the same Node permission flags
(`--permission`, read only the child file, `--disallow-code-generation-from-strings`). WebAssembly
compiles under these flags (measured); nothing was relaxed. The codecs are embedded in the child
file, so the startup digest pin covers them.

| Threat | Control | Evidence |
|---|---|---|
| Optimiser used to read arbitrary data | The request carries only the reviewed files, the selected document, an inert `res_<sha256>` and an optional pinned original digest; the child re-derives the ONE oversized raster of that document from those bytes (no path, URL or other input) | `imp1b-optimisation.test.ts` binding: foreign id, remote (non-oversized) id, wrong pinned digest → `resource_unavailable` |
| Decompression bomb / oversized dimensions | Container check before any decode: ≤ 2 MiB input, ≤ 4096 px per side, ≤ 4,194,304 px; refuses APNG, animated WebP, 16-bit PNG, unknown critical chunks, bad CRC, truncation, trailing data, VP8X/VP8L disagreement | refusals suite (bomb header, 16-bit, APNG, JPEG, CRC, truncation) |
| Proposal over the native cap | Output bounded before decode or reply (`> 1 MiB` → `output_limit`); host and browser re-check | incompressible-noise case |
| False equality claim | Child: exact 8-bit RGBA compare incl. RGB under alpha 0; lossless mode at original size MUST prove it; resized never claims it; guard rejects inconsistent reports. Tests decode independently (reference PNG decoder, libwebp) | proposal suite; `checkOptimiseResponse` negatives |
| Forged / stale / foreign reply | Exact keys, v2 only, attempt + resource + pinned digest binding, lengths, both digests, container facts and native sniff in the launcher (`validateOptimiseReply`) and again in the browser | hostile optimise replies (7 kinds) → `IMPORT_FAILED` |
| Runaway synchronous WASM | Deadline and cancel kill the cgroup scope (no JS timer relied on) | deadline 2.5 s and cancel during a WebP encode; no scope left |
| Diagnostic markup / URL / path leakage | Records carry only generated section labels, alt/aria text through a strict plain-text grammar, inert ids; host and browser validate against the re-read project (exact placeholder coverage) | `imp1b.test.ts` privacy and forged-record cases |
| Proposal substitution / stale approval / shared replacement without consent | Controller binds proposals to revision, resource, target set and digest; approval re-validates bytes with the native path; grouped replacement only for the explicitly confirmed current set | controller suite; live suite |
| Mutation during persistence / duplicate site | Frozen candidate, name, site id and operation id; Escape locked; unknown outcome reconciled before replaying the SAME operation | controller suite; live lost-reply and Escape tests |

Residual: equal RGBA does not prove identical colour-managed rendering (profiles and metadata are
removed and reported); the host does not decode pixels itself (equality is the child's
measurement, cross-checked by the tests' independent decoders); browser-chrome zoom is not
measurable in the headless test browser.
