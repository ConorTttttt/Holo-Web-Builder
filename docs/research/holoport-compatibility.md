# HoloPort / Holo Node compatibility (Milestone 6 research)

_No physical HoloPort was available (owner decision, M6 §4). Nothing in this document was
tested on hardware. Researched 1 December 2026._

## 1. What runs on a HoloPort today

- **Operating system.** Holo's current OS for HoloPorts and spare PCs is **Holo Node OS**
  (`Holo-Host/holo-node-iso`, latest release **v1.6.2**, 2026-07-09):
  - Fedora CoreOS, configured by Butane/Ignition;
  - password log-in disabled; SSH keys only;
  - the `holo` user may use `sudo` only for `systemctl`, `podman` and `journalctl`;
  - automatic OS updates, and nightly container image refreshes.
- **Node Manager.** On first boot the ISO downloads **Node Manager** (`Holo-Host/node-manager`,
  v6.2.6, 2026-11-23). It is a static Rust binary:
  - it serves an onboarding and management UI over plain HTTP on port 80;
  - it updates itself hourly from GitHub releases.
- **Hardware modes.** The operator chooses one:
  - *Edge Node*: runs the EdgeNode container through a Podman Quadlet
    (`/etc/containers/systemd/edgenode.container`, data in `/var/lib/edgenode/`);
  - *Wind Tunnel*: a Nomad client for Holochain performance testing.
- **Which image.** `node-manager/src/main.rs` (`resolve_edgenode_image`) uses
  `ghcr.io/holo-host/edgenode:latest` on amd64. On 2026-12-01 that is index
  `sha256:bd6336f1…`, built 2026-04-23, with **Holochain 0.6.1-rc.3**.
- **Older line.** The earlier HolOS (buildroot ISO, `edgenode/holos/`, v0.0.x releases)
  appears superseded by Holo Node OS (roadmap Q1 2026 "Holo Node OS Image (Fedora CoreOS
  based)").

## 2. Consequences for OpenWeb

1. **A HoloPort in Edge Node mode runs the same image as test E1 of this milestone.** That
   image's conductor is 0.6.1-rc.3. Measured in E1:
   - `install_happ` **installs and enables** OpenWeb's 0.7.1 publishing hApp;
   - but it derives a **different DNA hash** for the same bundle and seed, so it is a
     separate network;
   - and the hdk 0.7.1 WASM **does not load**: `unknown import`
     `env.__hc__get_init_properties_1`.

   It cannot act as an OpenWeb publishing peer. See `docs/hosting/edgenode-deployment.md`
   §4.
2. Once Holo publishes a 0.7.x EdgeNode image (the official recipe already exists:
   `main` = 0.7.0, PR #152 = 0.7.1), a HoloPort could act as an always-on OpenWeb
   **publishing peer**. Tests E2/E3 used locally built images from those exact recipes.
3. **Serving the static website from a HoloPort** would use the **OCI static host**
   (`static-host-image`) as an additional Podman container. Nothing found indicates that
   Node Manager or Holo Node OS supports operator-added containers:
   - the `holo` user's `podman` sudo rule would allow it technically;
   - Node Manager manages only the edgenode and wind-tunnel units;
   - nightly refreshes and self-updates might interfere.

   Unverified.
4. **Public reachability.** HoloPorts sit behind home routers. Public HTTP(S) needs port
   forwarding, a tunnel or Holo's gateway. No supported option for static sites exists
   (`holo-static-hosting.md`).

## 3. What a hardware validation would need

| Step | Needs |
|---|---|
| Install Holo Node OS v1.6.2+ on a HoloPort or HoloPort+ | the hardware, a USB stick, a wired network, an SSH key |
| Edge Node mode with an OpenWeb publishing peer | **a 0.7.x EdgeNode image published by Holo** (or owner approval to load a locally built image onto the device) |
| Run the publishing peer on an **isolated** synthetic network | a project-owned bootstrap/relay reachable from the device on the LAN, and a firewall rule or VLAN so the device has no route out. The device auto-updates and pulls images, so strict isolation conflicts with its normal operation. **Needs an owner decision** |
| Static host container | the owner's approval to run an extra Podman container on the device, and confirmation that Node Manager tolerates it |
| Evidence to collect | conductor binary hash, image digests, release retrieval, hosted-content verification from another LAN machine, reboot recovery, power-loss recovery, resource use |

**Status: physical HoloPort compatibility is unverified because no hardware was
available.**
