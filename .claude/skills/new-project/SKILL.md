---
name: new-project
description: Create a new product (backend + frontend pair, with the prototype) from the LiteStack templates — a meta-repo with submodules in DERIVED mode, repointed at the team's own repos, renamed, installed and running. Use when the user wants to start a new project or app from LiteStack.
---

The deliverable is a meta-repo with `backend/`, `frontend/` and `protokit/` submodules
pointing at the **team's own** repos (DERIVED mode), renamed off the template identity and running. The
mechanics are written down already — [`.agents/DERIVE.md`](../../../.agents/DERIVE.md) for
repointing and renaming, [`docs/ENV-CONTRACT.md`](../../../docs/ENV-CONTRACT.md) for the env
pairs. This skill covers only the parts that need a human.

## Ask first

- **Project name** (machine): lowercase `[a-z0-9-]`, e.g. `acme-portal` — it becomes the npm
  package name, the theme store key and the Docker names (`<name>-api`, `<name>-web`).
- **Display brand** (optional; default = Title-Cased name).
- **Git host + owner** for the four repos, and the **target directory**.

## Then, in order

1. **Create four empty remote repos** (meta, backend, frontend, prototype) on the team's host — via
   `gh`/`glab`, or ask the user for the URLs. Push nothing yet.
2. **Scaffold**: `git clone --recurse-submodules https://github.com/uxname/LiteStack <dir>`.
   Keep the history: do not run `rm -rf .git` or `git init`. The submodules store their
   data in `.git/modules`, so deleting `.git` leaves the submodules broken. A
   derived project is a copy of the templates with their history
   (`.agents/DERIVE.md`: "fork / push copies").
3. **Repoint** at the four URLs, per `.agents/DERIVE.md`:
   ```bash
   cd <dir>
   git remote set-url origin <meta-url>
   git config -f .gitmodules submodule.liteend-go.url <backend-url>
   git config -f .gitmodules submodule.litefront.url  <frontend-url>
   git config -f .gitmodules submodule.protokit.url   <prototype-url>
   git submodule sync        # also rewrites `origin` inside every submodule
   git add .gitmodules && git commit -m "chore(submodules): point at own repos"
   ```
   The clone leaves the submodules on a detached HEAD, so give each a branch before the
   first commit: `git -C backend switch -C main`, same for `frontend` and `protokit` —
   all four repos use `main`. Capital `-C` moves the `main` the clone made to the commit
   the meta-repo records; it is safe only here, before any work of your own.
   When `.gitmodules` no longer points at `uxname/*`, the project is in DERIVED mode
   (`.agents/OPERATING-MODE.md`) and nothing will ever push to the templates again.
   Done when every submodule URL and all four `origin` remotes point at the team's
   repos (`git remote -v`, then `git -C <submodule> remote -v` for each) — a real
   product left on `uxname/*` pushes into the public templates.
4. **Rename**:
   `scripts/rename-project.sh --name <name> --display "<Brand>" --repo-owner <owner>` —
   before installing, because it rewrites the Go module path and package names.
5. **Install and verify**: `scripts/setup.sh` — one command; it checks the toolchain, writes
   both `.env` files and runs `scripts/doctor.sh`. Fix any contract mismatch it reports;
   these fail silently at runtime otherwise. Then the `lint:fix` of `.agents/DERIVE.md`,
   step 5.
6. **Run it**: `cd backend && task start:dev`, `cd frontend && npm run start:dev`. It worked
   when `http://localhost:3000` and `http://localhost:4000/readyz` both answer.
7. **Drop the template-only text**: `.agents/DERIVE.md`, step 6 — this skill deletes itself
   there, so read step 8 and the hand-off below first.
8. **Commit and push** with the meta **`/commit`** skill. Confirm with the user first — this
   is the project's first push. Submodules go first, the meta repo last: its commit points at
   submodule commits that must already exist on their remotes.

## What to say at hand-off

Local dev runs with `OIDC_MOCK_ENABLED=true` against a shared public dev Logto tenant. Real
auth means `OIDC_MOCK_ENABLED=false` and the backend's `OIDC_ISSUER`/`OIDC_JWKS_URI`/
`OIDC_AUDIENCE` matching the frontend's `VITE_OIDC_AUTHORITY`/`VITE_OIDC_API_RESOURCE` —
same tenant, same API resource. Tell the user, before production:

- run your own identity server instead of the shared tenant, and back it up;
- keep the backups on another machine, and restore them once.

Both are in [`docs/DEPLOY.md`](../../../docs/DEPLOY.md): "Identity server" and "Backups".

