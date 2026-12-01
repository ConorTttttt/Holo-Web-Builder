# CI plan (GitHub Actions) — proposal, nothing enabled beyond the existing template

**Existing:** `.github/workflows/test.yaml` (scaffold) runs `nix develop -c npm run test` on
`ubuntu-latest` for pushes/PRs to `main`, using the public Cachix cache. It has not been
proven for this repo (needs the pinned flake, Sweettest, WASM builds: long and heavy on a
standard 2-core/7 GB hosted runner). Treat it as unverified.

| Check | Where | Notes |
|---|---|---|
| Credential scan (gitleaks, full history) | **GitHub**, every PR | cheap, add first |
| `npm run typecheck`, `test:unit` (vitest) | **GitHub** | needs node 24; cheap |
| `cargo fmt --check`, clippy | GitHub (nix) | moderate |
| Archive/import security tests | GitHub (vitest subset) | cheap |
| Dependency report (`cargo audit`, `npm audit`) | GitHub, scheduled, report only | advisory DB online is fine |
| Sweettest + `build:happ` | **Local first**; GitHub optional/manual | heavy; free-tier minutes and runner RAM may not suffice |
| Playwright e2e, conductor smoke, hosting lab (Docker), offline `unshare` proofs | **Local only** | need system Chrome, Docker, user namespaces |

Rules: keep the repo private (private-repo Actions minutes are limited on free plans; no paid
runners without approval). Report in each PR which checks ran on GitHub vs locally.
**Branch protection for `main`:** require PR, one review, passing credential-scan and
typecheck checks, no force-push, no deletion. Availability on a private repo depends on the
GitHub plan; verify in Settings → Branches before relying on it.
