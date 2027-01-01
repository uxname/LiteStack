# ADR 0014: the meta hook checks the frontend against the backend's GraphQL schema

- **Date:** 2026-12-26
- **Status:** accepted

Note (2027-01-01): the same script writes the generated files with `--write`, so the
regeneration named under Consequences needs no running backend.

## Context

The frontend commits files generated from the backend's schema. `npm run gen` is run by
hand against a running backend, the backend's hooks do not know the frontend, and the
frontend's tests mock GraphQL answers. A field removed in the backend left every gate
green and broke the page for users (audit finding ARCH-5, 2026-12-26). The template's
scope (ADR-0011) says tightening the checks is not pursued; the owner asked for this one.

## Decision

The meta `pre-commit` runs `scripts/check-graphql-schema.mjs`: the frontend's codegen
config, run in memory against `backend/internal/graph/*.graphqls`, must accept every
operation and produce the committed files. This is an exception to that scope line for
this one check. The check skips when a side or the frontend's dependencies are missing.

## Alternatives

- **Leave it to `npm run gen`** — lost: nothing fails when nobody runs it.
- **Compare the two schema files only** — lost: misses stale `graphql.ts` and a broken
  operation.
- **A check in a submodule's hook** — lost: a submodule used on its own has no other side.

## Consequences

- A schema change needs the frontend regenerated before the meta can commit.
- It reads the submodules' working trees, not the commits the pointers record.
- `schema.graphql` is compared by types and descriptions, not byte for byte: the committed
  one comes from introspection.
