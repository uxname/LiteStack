# Deriving a new project from LiteStack

To start a real product (switching to DERIVED mode), use the **`new-project` skill** —
it drives the whole flow on top of the tested `scripts/*.sh` backbone: scaffold →
repoint → rename → install → wire env → drop the template-only text → first commit.

The mechanical core, if you do it by hand:

1. **Create your own repos** for the meta, backend, frontend and prototype on any git
   host (fork or push copies of the `uxname/*` templates). **Create all four as private
   repositories.**
   A derived product is your own code, not a template; making a repo public is a separate,
   deliberate decision you take later, not the default. You may keep the template as an
   `upstream` remote, but note we do not chase upstream changes.
2. **Re-point the submodules:**
   ```bash
   git config -f .gitmodules submodule.liteend-go.url <your-backend-repo-url>
   git config -f .gitmodules submodule.litefront.url  <your-frontend-repo-url>
   git config -f .gitmodules submodule.protokit.url   <your-prototype-repo-url>
   git submodule sync
   ```
3. **Set the meta-repo `origin`** to your meta repo and push.
4. **Rename the template identity:**
   ```bash
   scripts/rename-project.sh --name <name> --display "<Brand>" --repo-owner <owner> --dry-run
   scripts/rename-project.sh --name <name> --display "<Brand>" --repo-owner <owner>
   ```
   Always run `--dry-run` first and read it. After renaming, run both projects' gates
   **including the E2E suite**: a home-page test asserts the brand, and it runs only in
   `verify:push`.
5. **Install and wire env:** `scripts/setup.sh` — it copies each submodule's
   `.env.example` → `.env` (keeping existing ones) and runs `scripts/doctor.sh`; fill in
   the values until doctor passes — see [../docs/ENV-CONTRACT.md](../docs/ENV-CONTRACT.md).
   Then `npm run lint:fix` in `frontend/` and `protokit/prototype/`: a long name pushes a
   line over Biome's width and the first commit's gate would fail.
6. **Drop the template-only text**, so agents work on your product and not on a
   boilerplate:
   - `AGENTS.md`: the product's name in the title, and one sentence on what it is and does in
     place of "LiteStack is a full-stack boilerplate"; delete the "Derive" row.
   - `README.md`: the same for the title and TL;DR; delete "Two ways to use it" and
     "Deriving a new project".
   - `docs/TEAM.md`: delete "Creating the product", the paragraph "Forking is only for the
     templates", and `new-project` from the skill list.
   - Last, once step 5 is green: delete `.agents/skills/new-project/`, its symlink
     `.claude/skills/new-project` and this file.

   Done when `node scripts/check-agent-docs.mjs` exits 0 and
   `git grep -nE 'DERIVE\.md|new-project'` finds nothing outside `docs/adr/`.
7. From here every commit and push targets **your** repos (see
   [OPERATING-MODE.md](./OPERATING-MODE.md)).

## What the rename covers, and what it can't

It renames the machine identity: the frontend package name and lock, the theme
`localStorage` key, and the Docker names — `<name>-api` for the backend's image, network
and proxy alias, `<name>-web` for the frontend's, because both sides share one registry,
tag and proxy network. Then every frontend file carrying the brand word, the prototype's brand
(`protokit/prototype`, while it exists), and, with `--repo-owner`, the demo repo
references and the backend Go module path across `go.mod`, every backend `*.go` and
`*.yml`, and the `Dockerfile` (its `-ldflags -X` stamps the version and build time).
`scripts/rename-project.test.mjs` fails if any other backend file keeps the old path.

It does **not** touch the backend's own brand strings, which are UI text:
`internal/version/version.go` (`AppName`), the dev launcher and API reference pages in
`internal/devtools/`, and the GraphQL playground title in `internal/graph/handler.go`.
Rename those by hand if the backend dev surfaces are user-visible in your product. Nor
your own code or README prose.

Three substitutions are anchored (machine name, brand word, repo owner), so grep once
more when you are done — it is cheap insurance:

```bash
grep -rn 'LiteFront\|litefront\|liteend' frontend backend \
  --exclude-dir={node_modules,.output,.nitro,dist,generated}
```