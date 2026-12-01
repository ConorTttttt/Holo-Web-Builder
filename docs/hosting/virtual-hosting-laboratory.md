# Virtual hosting laboratory (Milestone 6)

The laboratory stands in for HoloPorts and hosting providers on the existing Ubuntu
development machine. It uses no physical HoloPort, no public network, no `sudo` and no
system change. It runs only synthetic data.

## 1. Inspected host prerequisites (1 December 2026)

| Item | Found | Used |
|---|---|---|
| OS / CPU / RAM / disk | Ubuntu 26.04.1, 12 cores, 30 GiB RAM, 628 GB free on `/mnt/holochain` | — |
| Docker | 29.1.3, **rootful** system daemon (the account is in the `docker` group); AppArmor and seccomp profiles active; no `buildx` plugin (legacy builder) | yes, project-labelled objects only |
| Rootless Docker / Podman | not installed (installing would need `sudo`/system packages) | no: §5 |
| QEMU/KVM | `/dev/kvm` present | not needed |
| Network namespaces | `unshare --user --map-root-user --net` (ADR 0006) | offline test runs |
| Caddy | system `/usr/bin/caddy` 2.6.2 **running as a system service**, not touched. Pinned nixpkgs Caddy **2.11.4** added to the dev shell | 2.11.4 only |
| Pre-existing containers / lab networks | none | — |

## 2. Components

```
                         this machine (host network namespace)
 ┌───────────────────────────────────────────────────────────────────────────────┐
 │ OpenWeb launcher A (UI + 0.7.1 conductor) ─┐                                   │
 │ hosting publishing peer (0.7.1, own agent) ┼─ bootstrap+relay  ── 172.30.N.1   │
 │ verifier / openweb-host CLI ───────────────┘  (kitsune2-bootstrap-srv,         │
 │ Chrome (sandboxed) visitor                      project-owned)                 │
 │                                   Docker bridge owlab-<id> (--internal)        │
 │      ┌──────────────┬───────────────┬────────────┴──┬─────────────────┐        │
 │  owlab-<id>-host-a  owlab-<id>-host-b  owlab-<id>-edge-e3/e2/e1   anchor      │
 │  static host (OCI)  static host (OCI)  Holo Edge Node (official)  (bridge up)  │
 │  Caddy :8080, ro    Caddy :8080, ro    conductor, own agent                    │
 │  <host-a>/sites     <host-b>/sites     named volume /data                      │
 └───────────────────────────────────────────────────────────────────────────────┘
   no route off the machine from any container; no published ports
```

- **Authoring environment.** The existing launcher, with
  `--publishing-network <synthetic seed> --bootstrap-url http://<gateway>:<port> --lab-bridge`.
- **Independent publishing peer** (`scripts/hosting/publishing-peer.ts`). It has:
  - its own conductor, keystore and agent;
  - only `openweb_publishing.happ`;
  - a read-only grant (`get_release`, `site_info`, `site_history`), revoked on stop.
- **Official Edge Node** (`scripts/hosting/lab/edgenode.ts`). It runs the published image
  and the two official recipes. Default configuration is never used: see
  `edgenode-deployment.md` §3.
- **Static hosts** (`scripts/hosting/lab/static-host.ts`). Each is a `static-host-image`
  container with:
  - a read-only root filesystem, uid 65532, all capabilities dropped,
    `no-new-privileges`;
  - 128 MiB memory, 0.5 CPU, 64 PIDs;
  - only `<host>/sites` mounted, read-only.
- **Deployment storage:** `.dev/t/m6-<id>/host-*` (`release-store.ts` layout).
- **Bootstrap and relay:** `kitsune2-bootstrap-srv` from the pinned Holonix, bound **only**
  to the lab bridge gateway.
- **Verification client:** `openweb-host verify-served` / `hosted-verify.ts`.
- **Browser:** system Chrome, sandbox on (ADR 0009), with a request guard that aborts any
  request to a non-lab host.

## 3. Network isolation

- **No route out.**
  - `docker network create --internal` installs no NAT or forwarding off the machine. DNS
    fails inside containers.
  - Tested in every run: `wget http://1.1.1.1/` from a static host fails.
  - The probe before implementation showed a container reaching a host service on the
    gateway, while `curl 1.1.1.1` failed immediately and `github.com` did not resolve.
- **The gateway (`172.30.N.1/24`)** is an address of a host-local bridge interface. It
  is reachable from this machine and its lab containers.
  - Other LAN machines could reach it only if they routed `172.30.N.0/24` via this host,
    with IP forwarding enabled.
  - The bootstrap/relay binds to that address, never to `0.0.0.0`.
- **`--lab-bridge`** (launcher) and `allowLabBridge` (`dev-runtime.ts`) accept a non-loopback
  bootstrap only if:
  - the address is in 172.16.0.0/12;
  - it is assigned to a local `br-*` interface that is up;
  - the launcher is on a synthetic test network seed.

  Plaintext relay is enabled only for loopback or such an address.
- **Known limitation (unchanged).** The 0.7.x conductor's iroh endpoint binds UDP on all
  interfaces (CLAUDE.md "Known limitations"). Host-side conductors therefore have a UDP
  socket on the LAN interface too. For strict isolation, the hosting Vitest suites also
  run in a network namespace. The Docker-based end-to-end run needs the host namespace,
  because the Docker daemon is not reachable from a user namespace.

## 4. Lifecycle

**Launch** (all project-owned; inside `nix develop`):

```bash
nix build .#static-host-image && docker load < result          # once (reproducible image)
docker images openweb-lab/edgenode                              # official recipes (§ edgenode-deployment.md §2)
cd ui && npx playwright test --project=hosting                  # the whole lab, end to end
```

The spec creates and removes everything:
- the network, anchor, Edge Node and static-host containers;
- the named volumes;
- the bootstrap, launcher, peer and Caddy processes.

**Manual use:**
```bash
node scripts/openweb-host.ts observe --peer-dir .dev/t/peer1 --bootstrap-url http://<gw>:<port> \
     --network-seed openweb-publishing-test-<hex> --release <hash> --out ev.json --lab-bridge
node scripts/openweb-host.ts deploy --host-root .dev/t/hostA --label bakery --package site.zip \
     --evidence ev.json --network <dna> --site <hash> --publisher <key> --release <hash>
node scripts/openweb-host.ts serve --host-root .dev/t/hostA --site bakery=18080     # loopback Caddy
node scripts/openweb-host.ts verify-served --origin http://127.0.0.1:18080 --evidence ev.json \
     --network <dna> --site <hash> --publisher <key>
```

**Shutdown and cleanup:**
- `teardownLab(<id>)` removes only objects labelled `openweb.lab=<id>`.
- Afterwards, `docker ps -a --filter label=openweb.lab`,
  `docker network ls --filter label=openweb.lab`,
  `docker volume ls --filter label=openweb.lab` and `pgrep -af 'openweb-studio/[.]dev'`
  must all be empty. The verify script checks this.

## 5. Rootless containers

- **Not available without installation.** Rootless Docker needs `dockerd-rootless`,
  `rootlesskit` and `slirp4netns`; Podman is not installed. Installing either needs
  system packages, so it was **not** done.
- **Mitigation applied instead:** every lab container runs as **non-root inside**, except
  the Edge Node, whose s6 init needs root to `chown /data`. All run with
  `no-new-privileges`, resource limits and no published ports.
- **On a Holo Node,** the Edge Node runs under Podman (Quadlet), managed by systemd.

## 6. Resource bounds

| Container | Memory | CPU | PIDs |
|---|---|---|---|
| static host | 128 MiB | 0.5 | 64 |
| Edge Node | 1 GiB | 1 | 512 |
| anchor | 16 MiB | — | — |

**Measured values** (`docker stats`, conductor RSS, disk) are in the milestone report §15.
