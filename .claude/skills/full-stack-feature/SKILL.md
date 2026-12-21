---
name: full-stack-feature
description: Order a feature that needs changes in both backend/ and frontend/ — e.g. a new GraphQL field shown in the UI. Builds the prototype while there is one, then the backend, regenerates the frontend types, and builds the UI.
---

The user wants a feature touching **both** sides. This skill only decides the order; the
work itself follows each sub-project's own `AGENTS.md` and the `.agents/*.md` it routes to.

Why backend first, and the full ordering rule: [`.agents/CROSS-PROJECT.md`](../../../.agents/CROSS-PROJECT.md)
→ "The four seams", seam 1.

## The order

1. **Prototype**, while `protokit/` exists: the screen and the path with the `protokit`
   skill. Skip it when the product has removed the prototype.
2. **Backend.** `cd backend`, read `backend/AGENTS.md`, do the work, `task check` green.
   Schema change → edit `internal/graph/schema.graphqls` → `task gen` → resolver.
3. **Bring it up** so the schema is live: `task start:dev` (Docker db+redis+object store,
   migrations at startup, GraphQL on `localhost:4000/graphql`).
4. **Sync the contract** only if the schema changed: `cd ../frontend && npm run gen`.
   A failure here almost always means the backend is not up.
5. **Frontend.** Read `frontend/AGENTS.md`, follow its routing table, build the UI from
   `@generated/*`, `npm run check` green.
6. **Commit** with the meta **`/commit`** skill — submodules first, then the pointers.

