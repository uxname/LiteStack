# ADR 0012: dependency updates are manual; GitHub only alerts

- **Date:** 2026-11-01
- **Status:** accepted

Note (2026-12-26): the `overrides` of `frontend/` changed. `glob` is 15, which `rimraf`
asks for. New: `domutils` 4 (dev-only, under `svgo`: GHSA-42h4-gpjh-8xhf) and
`@steiger/toolkit` → the project's own `vitest`, because it allows only vitest 1–3 and a
rebuilt lock file otherwise gains a second, vulnerable one. A sweep also moves the Scalar
bundle pinned in `backend/internal/devtools/devtools.go`; `deps-report.mjs` prints it.

Note (2027-01-01): installs now skip versions younger than a few days, including urgent
fixes; how to bypass that on purpose is in [ADR-0015](./0015-npm-install-hardening.md).

## Context

`renovate.json` sat in the meta-repo, `backend/` and `frontend/` (ADR-0007 says
"dependency updates run through `renovate.json`"), but the Renovate app was never
installed: by November 2026 every repo had drifted — 36 outdated npm packages in
`frontend/`, ~230 Go modules, Docker digests months old — and the Node 24 the hooks ran
on missed the October 2026 security release. There is no CI (ADR-0001) and template
changes go straight to `main`, so a bot's pull requests would each have to be checked
out and gated by hand anyway. Every Docker image is pinned by digest, which only a bot
or a person ever moves.

## Decision

Nobody bumps dependencies automatically. A person (or an agent) updates them on purpose:
`task update` in `backend/`, `npm run update` or `npx ncu -u <pkg>` in `frontend/` (holds
with their reason live in `frontend/.ncurc.yml`), the same `ncu` in
`protokit/prototype/`, and every `image:` / `FROM` digest refreshed with
`docker buildx imagetools inspect <image>:<tag>` (the multi-arch index digest, never a
single-platform one). GitHub Dependabot **alerts** — notifications only, no pull
requests — are on in all four repos and say when that is urgent. Node is enforced by
`devEngines` (`onFail: error`) in each `package.json`, so `npm install` and every
`npm run`, the hooks included, refuse a Node older than the floor.

## Alternatives

- **Install the Renovate app.** It opens PRs, but with no CI each PR is a manual checkout
  plus a full local gate — the same work as a manual sweep, spread over dozens of PRs.
- **Drop the digests and pin tags only.** Rebuilds would pick up base-image patches by
  themselves, but two builds of one commit could differ and a re-pushed tag would go
  unnoticed.
- **Nothing instead of Renovate.** Leaves no signal at all; the October 2026 Node CVEs were
  found by accident.

## Consequences

- Freshness costs a deliberate sweep; Dependabot alerts cover npm and Go lockfiles but
  not Node itself or Docker images — watch the Node security releases page and refresh
  digests on every sweep.
- Raising the Node floor means editing `devEngines`, `engines`, the Dockerfiles and
  `scripts/setup.sh` together.
- The sentence about Renovate in ADR-0007 no longer holds; this record replaces it.
- Three snags the first sweep (21 December 2026) hit, so the next one does not:
  - `task update` fails `task arch` when `go get -u` lifts `oss.terrastruct.com/d2`
    past what `go-arch-lint` builds against (d2 0.7 vs the 0.5 API); `go.mod` holds
    `d2` and `util-go` at the older pair — put it back after an update.
  - `task tidy:check` compares `go.mod` with the git index, so it fails on any
    unstaged bump: `git add go.mod go.sum` before `task check`.
  - `protokit/prototype` and the meta root have no `npm-check-updates` of their own,
    and `npx ncu` there runs an unrelated package of that name. Use the one in
    `frontend/` (`frontend/node_modules/.bin/ncu --packageFile package.json -u`) or
    `npx npm-check-updates`.
- Temporary `overrides` (a `package.json` cannot hold a comment, so the reason is here).
  `frontend/` forces `tar` 8, `minimatch` 11, `glob` 14 and `css-what` 8, and
  `protokit/prototype` forces `minimatch` 11: dev-only chains whose parents (nitropack's
  node-pre-gyp, graphql-config, svgo) still ask for the older, vulnerable
  majors. After an update, try removing each one and run `npm audit`; keep only what the
  audit still needs.
- `node scripts/deps-report.mjs` (read-only; `--quick` skips govulncheck) prints all of
  this before and after a sweep and exits 1 while something needs action.
- Every sweep also checks the two floors, which no scanner watches. Node: the releases
  list on nodejs.org (a release marked security means raise `devEngines`, `engines`, the
  setup script and the READMEs). Go: `task vuln` runs on the *installed* toolchain, so a
  clean result says nothing about the `go` line in `go.mod`; run
  `GOTOOLCHAIN=go<floor> go tool golang.org/x/vuln/cmd/govulncheck ./...` once, and
  compare the floor with the newest patch on go.dev/dl. The first sweep found both floors
  behind (Go 1.27.3 had three `net/http` findings fixed in 1.27.5; Node 26.12.1 missed
  26.15.0). Image tags need the same look: refreshing a digest keeps an old tag.
