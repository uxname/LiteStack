---
name: full-stack-feature
description: Order a feature that needs changes in both backend/ and frontend/ — e.g. a new GraphQL field shown in the UI. Builds the prototype while there is one, then the backend, regenerates the frontend types, and builds the UI.
---

The user wants a feature touching **both** sides. This skill only decides the order; the
work itself follows each sub-project's own `AGENTS.md` and the `.agents/*.md` it routes to.

Why the backend comes before the frontend: [`.agents/CROSS-PROJECT.md`](../../../.agents/CROSS-PROJECT.md)
→ "The four seams", seam 1.

## The order

1. **Prototype**, while `protokit/` exists: the screen and the path. Read `protokit/AGENTS.md`,
   then `protokit/skill/SKILL.md` — those files, not an installed `protokit` skill.
2. **Backend.** `cd backend`, read `backend/AGENTS.md`, do the work until it is done as that
   file defines. Schema change → edit `internal/graph/schema.graphqls` → `task gen` →
   resolver → `git add` the generated files (the gate compares them with the index).
3. **Sync the contract** only if the schema changed: at the meta root,
   `node scripts/check-graphql-schema.mjs --write`. No running backend needed; it needs the
   frontend's dependencies installed. An operation the new schema rejects is reported here.
4. **Bring the backend up** when you want to try the UI against it: `task start:dev` in
   `backend/`, in the background — it keeps running. Ready when
   `http://localhost:4000/readyz` answers 200.
5. **Frontend.** Read `frontend/AGENTS.md`, follow its routing table, build the UI from
   `@generated/*`, done as that file defines. A change to a shared component goes into both
   copies while the prototype exists: `frontend/src/shared/ui` and `protokit/prototype/src/ui`.
6. **Commit** with the meta **`commit`** skill — submodules first, then the pointers.

