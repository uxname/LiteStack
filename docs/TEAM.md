# Team guide — working on LiteStack-derived projects

How a team creates and evolves a product built from LiteStack. Read this with the root
`AGENTS.md` and `.agents/OPERATING-MODE.md` (operating modes, git topology) — this doc
covers the team process layered on top.

## Repo model: one shared meta per product (recommended)

A derived product is a **meta-repo and its submodules**, all owned by the team: backend,
frontend and, until you remove it, the prototype.

- **One shared meta-repo per product** — everyone clones the same meta. This is the default.
  Do **not** have each developer fork their own meta; the submodule pointers are shared state
  and per-dev forks make them diverge.
- Developers clone with `--recurse-submodules`, then run `scripts/setup.sh`.
- Work happens on `main` in each repo; the pre-commit and pre-push hooks are the
  guarantee, not review. In a derived product's team branches and pull requests are a
  **recommendation** — nothing in the tooling assumes them.

Forking is only for the **templates** themselves (`uxname/*`): a boilerplate improvement
goes to the template's `main`, then the pointer moves. An outside contributor without
push rights opens a pull request instead.

## Creating the product

Use the **`new-project`** skill (it drives `scripts/rename-project.sh`, `setup.sh`, `doctor.sh`).
It produces the meta+submodules shape in DERIVED mode, repointed at the team's repos. See the
skill and [`../.agents/DERIVE.md`](../.agents/DERIVE.md).

## A cross-repo change, in order

A change that touches a submodule is two commits in two repositories: commit and
**push** in the submodule, then bump that pointer in the meta-repo. **Never** point
the meta at a submodule commit that is not pushed — on someone else's clone the
change simply is not there. The meta **`commit`** skill does this ordering for you, and
`scripts/setup.sh` sets `push.recurseSubmodules=check`, so git refuses such a push.

## Quality gates (no CI)

There is **no CI service** — the repos may live on any host (GitLab,
Gitea, Drone, …), so the entire quality guarantee lives in lefthook git hooks. In the
submodules, fast checks run on `pre-commit` and the slow, full gate on `pre-push` (the last
line before code leaves the machine); the meta-repo has a small `pre-commit` of its own for
the artefacts it owns.

| Repo | pre-commit | pre-push |
|---|---|---|
| **backend** (Go) | `task check` (codegen-freshness, tidy, compose files, lint, arch, deadcode, secrets on the staged diff; **no tests**) | `task test:cov` (unit + integration via testcontainers + coverage floors; needs Docker), `task secrets:history` (gitleaks over history), `task vuln` (govulncheck — the only gate that needs the network) |
| **frontend** (npm) | `npm run verify:commit` (`check` + gitleaks `secrets`) | `npm run verify:push` (`verify:commit` + gitleaks over history + `test:cov` + Playwright E2E + Storybook build + `stories:check`; the slow parts run side by side) |
| **meta** (npm) | `npm run likec4:validate` (the architecture model, [ADR-0003](./adr/0003-living-likec4-model.md)), `node scripts/check-agent-docs.mjs` (links, command names and skill symlinks in the agent docs of every repo, [ADR-0010](./adr/0010-agent-docs-are-checked-mechanically.md)), `node scripts/check-graphql-schema.mjs` (the frontend's generated files against the backend's schema, [ADR-0014](./adr/0014-meta-hook-compares-graphql-schema.md)), `node --test scripts/agent-deny.test.mjs` (the agents' deny rules and their copies), `npm run secrets` (gitleaks on the staged diff) and, when a script in `scripts/` changes, its own test | — (nothing slow to run) |
| **protokit** (npm), while the product keeps it | `npm run check` in `prototype/`, `docker compose config` when a Docker file changes, gitleaks on the staged diff | `npm run test:e2e` in `prototype/`, gitleaks over history |

Without gitleaks installed every secrets scan is skipped with a message; `scripts/doctor.sh`
warns about it. The stand's config is checked by hand, not on commit: `npm run scale:validate`.

Hooks are thin — they just call those npm/task scripts, so you can run the exact same gate by
hand. `--no-verify` skips them and nothing else will catch it, so don't. The agents are also
denied `--no-verify`, `commit -n`, `LEFTHOOK=0`, hook-path overrides and force pushes:
`.claude/settings.json`, `opencode.json`, `.codex/rules/` (Codex: trusted projects, flags in
usual positions only). This stops the usual command form, not a determined one (`bash -c`,
a script, a person's own shell). Frontend E2E tests are
hermetic (mock auth + stubbed GraphQL), so they need no live backend.

## Several agents at once

Two agents in one working tree stage and overwrite each other's files, and two copies of a
stack on one machine fight over containers, volumes and ports. So each agent gets:

1. **Its own clone** — `git clone --recurse-submodules <url> <dir>`, then `scripts/setup.sh`.
2. **Its own Compose project name** — export `COMPOSE_PROJECT_NAME`, a different one per
   clone **and per side** (for example `a2-backend`, `a2-frontend`). The compose files set a
   fixed `name:`, so without it two clones share containers and database volumes.
3. **Its own image tag and ports**, set before starting anything. The backend's variables
   and what moves with them are listed at the top of `backend/.env.example`
   (`IMAGE_TAG`, the database, Redis, object store and dashboard ports). On top of those:
   `PROTOTYPE_PORT` and the prototype's `E2E_PORT`, and the frontend's variables, listed in
   [its QUALITY-GATES.md](../frontend/.agents/QUALITY-GATES.md#several-checkouts-side-by-side).
4. **Addresses that follow the ports** — every URL that names a changed port (the API URL
   the frontend calls, the backend's allowed origin, the storage links):
   [ENV-CONTRACT.md](./ENV-CONTRACT.md) lists the pairs.

Pushes still go one at a time (the `commit` skill).

## Agent tooling — Claude Code, Codex and OpenCode

All three agents are first-class, and the instruction layout is deliberately chosen so none
has an advantage.

**Instructions, not skills, carry the workflows.** Each project has one entry point —
`AGENTS.md` — that holds the non-negotiable rules plus a routing table into topic files
under its own `.agents/` directory (`ARCHITECTURE.md`, `TESTING.md`, `QUALITY-GATES.md`, …).
Every agent reads plain files, so this works identically everywhere, and an agent loads
only the file its task needs instead of one long document. A rule that must always hold
goes into a git hook, an npm script or a Taskfile, which all three share.

Skills are reserved for **genuinely cross-project orchestration**: `full-stack-feature`,
`commit`, `retro`, `new-project`. The one real copy lives in `.agents/skills/`, which Codex
and OpenCode read. Claude Code reads only `.claude/skills/`, so each skill has a relative
symlink there (`.claude/skills/<name>` → `../../.agents/skills/<name>`); the meta
`pre-commit` fails when one is missing. Every skill also has a row in the root `AGENTS.md`,
because a tool may list skills by name only.

On Windows, git checks a symlink out as a plain text file unless Developer Mode is on and
`git config core.symlinks true` is set before the checkout (or the repo is cloned inside
WSL). Without that Claude Code finds no project skill; Codex and OpenCode are not affected.

`backend/` and `frontend/` ship no skills — a one-sided workflow belongs in that
submodule's `.agents/` file, so there is exactly one place per topic and nothing to keep in
sync. The prototype's skill, `protokit/skill/SKILL.md`, is read as a file: protokit is also
used on its own, and a copy here would go stale.

Consequences for contributors:
- Adding guidance? Put it in the right `.agents/*.md` and, if a new topic, add one row to
  that project's `AGENTS.md` routing table. Don't grow `AGENTS.md` itself.
- **Every shared value has one owner file** — every other file, of any type, points at
  it. The owner table is in [`../.agents/CROSS-PROJECT.md`](../.agents/CROSS-PROJECT.md).
  Every copied value in this repo has drifted at least once.
- The repo `CLAUDE.md` is only a pointer to `AGENTS.md` — do not put unique guidance there.

## Onboarding a new developer (checklist)

1. `git clone --recurse-submodules <meta-repo-url> && cd <dir>`
2. `scripts/setup.sh` — one command: toolchain, submodules, both `.env` files, contract check.
3. Both pages answer: `http://localhost:3000` and `http://localhost:4000/readyz`.
