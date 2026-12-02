# IMP-0L isolated import process (research prototype)

Not product code. Nothing imports this directory. It demonstrates a launcher-hosted,
short-lived import process. See [docs/importing/execution-boundary.md](../../docs/importing/execution-boundary.md).

```sh
nix develop -c node experiments/imp0l-import-host/probe.ts <empty-tmp-dir> [archive.zip member.html]
nix develop -c npx tsc -p experiments/imp0l-import-host/tsconfig.json
```

Linux with a user systemd instance (memory controller delegated) and unprivileged user
namespaces is required. The probe starts only its own transient `owimport-*.scope` units and
kills them; it contacts no network and writes only a temporary empty directory, which it removes.
