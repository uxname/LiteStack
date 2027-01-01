# ADR 0013: docc is removed from the template

- **Date:** 2026-12-21
- **Status:** accepted; the rules of ADR-0011 that stand are in [ADR-0017](./0017-template-scope-and-the-optional-prototype.md)

## Context

docc kept the product's requirements as JSON in `docs/src` and bound the prototype and the
code to them with `docc:` tags (ADR-0011). Hooks in all four repos ran `docc check`, and
`scripts/setup.sh` required the tool. The team has moved to ws, which keeps requirements,
specs and their tags in `work/`. Two systems doing the same job cost twice: two sets of
tags in the code, two hooks, two places to look for what the product must do.

## Decision

docc is removed from all four repos. `docc.json`, `docs/src`, `docs/schemas`, the `docc:`
tags in backend, frontend and protokit, the docc hooks, the setup check and the protokit
documentation mode are deleted. Requirements are written with ws; this template does not
keep any yet. The protokit submodule stays as a clickable prototype only.

## Alternatives

- **Keep docc next to ws** — lost: two tag systems and two sets of hooks for one job.
- **Migrate the seven documents into ws first** — lost: on its first request ws writes its
  own description of the existing behaviour from the code, so a migrated copy would be
  replaced at once.

## Consequences

- The deleted documents and tags stay in git history.
- protokit lost its documentation mode: a screen is no longer bound to a paragraph.
- The `DOC*` diagnostics no longer exist; nothing checks that a requirement has code.
- ADR-0011 is superseded; its protokit submodule rules and the template's scope carried
  over from ADR-0007 stand.
