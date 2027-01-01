# ADR 0017: the template's scope, and the optional prototype

- **Date:** 2027-01-01
- **Status:** accepted; the current home of what still stood in [ADR-0011](./0011-requirements-in-docc-bind-prototype-and-code.md)

## Context

Two rules outlived the ADR that held them. ADR-0011 is superseded by
[ADR-0013](./0013-docc-is-removed.md), yet the guides still sent readers there for the
template's scope and for what the prototype is, past a long description of removed tooling.
On the same day the template gained roles and permissions, lists, scheduled jobs and a
client for external services, because every product derived from it had built them again.

## Decision

**Goals**, heaviest first: a fast start for a new product; one standard stack across
projects; best practices carried from project to project; a passive showcase.

**A part belongs in the template** when products of different kinds need it and keep
rebuilding it. What only some need is a recipe or stays out.

**Left out on purpose:**

- **No active showcase**: no demo deployments, marketing or presentation material. The
  prototype is not deployed either.
- **No organisations or teams**, and no hooks "for later". A person has roles
  (backend ADR-0008); a product that needs tenants adds them itself.
- **No success metrics inside the template.**
- **Signed links are not bound to a user or an IP**: a short lifetime is the defence.
- **No fault tolerance**: no sharding, several regions, CDN or load-testing rig.
  Orchestration is the deploy target's (meta ADR-0005).
- **No sync with derived products**, in either direction: a product is a one-time snapshot
  (`.agents/OPERATING-MODE.md`). The owner confirmed it on 2027-01-01, knowing that fixes
  made on one side do not reach the other.

**The prototype** (`protokit/`) is an optional submodule, there while it pays for itself.
`git submodule deinit -f protokit && git rm protokit` and a meta commit remove it, and
everything else keeps working: scripts skip it when it is absent, and the LikeC4 model does
not include it, because it is a development tool and not part of the running system.

## Alternatives

- **Leave the rules in ADR-0011.** Every reader of the scope reads about docc first.
- **Move the scope into `AGENTS.md`.** It is a decision with reasons, not a daily rule.

## Consequences

- A request outside the scope is answered with this record, and changing it takes a new one.
- Parts added to the template raise its size for products that do not need them; they delete
  what they do not use.
