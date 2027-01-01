# ADR 0015: npm installs wait for new releases and run only listed install scripts

- **Date:** 2027-01-01
- **Status:** accepted

## Context

On 2026-05-11 malicious versions of 42 `@tanstack/*` packages, some used by `frontend/`,
were published to the npm registry through the project's own trusted publishing. Installing
one ran a payload that stole GitHub and npm tokens and SSH keys
([GHSA-g7cv-rxg3-hmpx](https://github.com/TanStack/router/security/advisories/GHSA-g7cv-rxg3-hmpx),
published 2026-05-12). It ran from the `prepare` script of an added git dependency. People
and agents install here on machines that hold such secrets, and there is no CI (ADR-0001).

## Decision

A `package.json` project commits an `.npmrc` with `min-release-age=3` (days) and
`strict-allow-scripts=true`, and an `allowScripts` list in `package.json` that names every dependency with an install script:
`true` only when the project breaks without it, `false` otherwise.

## Alternatives

- **`ignore-scripts=true`** — lost: it also turns off the project's own `prepare`, which
  installs the git hooks.
- **Sandbox every install** — lost: heavy for a template, and the installed code still runs
  later in builds and tests.
- **Lock file only** — lost: it protects `npm ci`, not the moment a dependency is added or
  updated.

## Consequences

- A bad release that is caught within three days is never installed. One that stays
  unnoticed longer is.
- An urgent security fix waits too: `npm audit fix` keeps the vulnerable version and exits
  non-zero. To take it on purpose, after reading what changed, name the package:
  `npm install <pkg>@<version> --min-release-age-exclude=<pkg>`
  (`--min-release-age=0` lifts the delay for the whole command). Do not lower the committed
  value.
- A dependency sweep (ADR-0012) may offer a version younger than the delay; npm refuses it.
- An install script the list does not cover fails the install: read the script, then list the
  package. `npm approve-scripts --allow-scripts-pending` shows what is uncovered.
- An npm older than 11.18 ignores `strict-allow-scripts`, one older than 11.10 ignores
  `min-release-age` too; `frontend/` refuses an npm older than 11.18.
- The meta-repo, `frontend/` and `protokit/prototype/` each carry their own two files.
