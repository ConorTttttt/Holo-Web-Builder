# Containerised static hosting (Milestone 6)

A minimal OCI image serves verified OpenWeb releases. It is suitable for any OCI runtime,
and for Holo's "generalized container hosting" if Holo ever opens it to OpenWeb (ADR 0018).

## 1. Image `openweb-static-host:m6`

- **Definition.** Flake output `packages.<system>.static-host-image` in `flake.nix`,
  built with `dockerTools.buildLayeredImage` from the **pinned nixpkgs** (flake.lock):

  ```bash
  nix build .#static-host-image && docker load < result
  ```

- **Reproducibility.** Rebuilding gives the same image ID, because the creation date is
  fixed at 1970 and all inputs are pinned. Measured IDs: milestone report §8.
- **Contents:**
  - Caddy 2.11.4;
  - busybox, used only by the health check (`wget`);
  - `/tmp`, `/srv/sites` and `/etc/openweb`.

  It contains **no** OpenWeb Studio, editor, Holochain, keys, project data or
  credentials.
- **Runtime settings:**
  - `User 65532:65532`;
  - entrypoint `caddy run --config /etc/openweb/caddy.json`;
  - `HOME`/`XDG_*` point to `/tmp`;
  - health check `wget http://127.0.0.1:8079/` (a loopback-only listener inside the
    container).

## 2. Run configuration

```bash
docker run -d --name <name> --network <isolated network> \
  --read-only --tmpfs /tmp:rw,size=16m,mode=1777 \
  --user 65532:65532 --cap-drop ALL --security-opt no-new-privileges \
  --memory 128m --cpus 0.5 --pids-limit 64 \
  -v <host>/sites:/srv/sites:ro \
  -v <caddy.json>:/etc/openweb/caddy.json:ro \
  openweb-static-host:m6
```

- **Content is read-only twice:** through the mount, and through file modes 0444/0555.
  Only `sites/` is mounted; records, logs, staging and locks stay on the host.
- **Deploy and roll back on the host** with `openweb-host deploy|rollback`, which swaps
  the `active` symlink. The container needs no restart: Caddy resolves `active` per
  request. No upload endpoint exists in the container.
- **Several websites:** one listener per website label in `caddy.json` (`:8080`, `:8081`,
  …). One container can serve many websites. One hosting publishing peer serves any
  number of websites, because evidence is per release. **No conductor per website.**

## 3. Caddy configuration (generated, `scripts/hosting/caddy.ts`)

- **Off:**
  - the admin API (`admin.disabled: true`), with config persistence off;
  - automatic HTTPS / ACME;
  - access logs (visitor addresses are not collected).
- **Per website:**
  - `405` for methods other than GET/HEAD;
  - `404` for any path segment starting with `.`;
  - `file_server` rooted at `/srv/sites/<label>/active`, with `index.html` and no
    `browse`.
- **Headers:**
  - `Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self';
    base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
  - `X-Content-Type-Options: nosniff`;
  - `Referrer-Policy: no-referrer`;
  - `X-Frame-Options: DENY`;
  - CORP and COOP `same-origin`;
  - a restrictive `Permissions-Policy`.
- **Cache:**
  - `no-cache` for HTML, CSS and the manifest;
  - `public, max-age=31536000, immutable` for `assets/*`, which are content-addressed.

## 4. Lifecycle evidence

These are tested in `ui/tests/e2e/hosting.spec.ts` and `scripts/hosting/caddy.test.ts`:
- health status;
- restart recovery: the same active release, and the same address on the lab network;
- a stopped host reported as **Host unreachable** while a second host keeps serving;
- the security profile read back from `docker inspect`;
- no write access to `/srv/sites`.

## 5. Not provided (by design)

- TLS and domains. Public deployment is not approved.
- Upload endpoints.
- Any write path from the container to storage.
- Logs of visitors.
- An automatic failover router: two hosts are two independent copies, not a distributed
  availability service.
