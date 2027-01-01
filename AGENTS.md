# AGENTS.md — LiteStack (meta-repo)

LiteStack is a full-stack boilerplate: git submodules `backend/` (liteend-go),
`frontend/` (litefront) and, until a product removes it, `protokit/` (a clickable
prototype), plus this thin layer that only **coordinates** them.
Application code always lives in a submodule: a resolver, a component or a migration at
this root means you are in the wrong folder.

## Every task

1. **Lessons first.** If `docs/retro/` holds dated files, read their "Rule" lines before
   touching code ([how](./docs/retro/README.md)).
2. **Go to the box that owns the change** (table below) and read that sub-project's
   `AGENTS.md`; it routes on to its `.agents/*.md`. Inside a sub-project, its rules win
   over this file.
3. **Write to the standard.** Code, tests, log lines and commit messages follow
   [.agents/CODING_STANDARDS.md](./.agents/CODING_STANDARDS.md). Everything committed is
   English, whatever language the chat is in.
4. **A structural decision gets an ADR the same session**, before the code lands —
   criteria in [docs/adr/README.md](./docs/adr/README.md). Before changing an area, read
   the ADRs that cover it.
5. **Done means the gate is green by exit status**, never by the tail of its output:
   what each sub-project's `AGENTS.md` calls done, and the hook in
   [lefthook.yml](./lefthook.yml) here. When you commit or push, the hooks are that run: do
   not run the same gate by hand first. There is no CI
   ([ADR-0001](./docs/adr/0001-no-ci-gates-live-in-git-hooks.md)): the hooks are the only
   gate, so every commit and push runs them in full — `--no-verify` skips the whole
   guarantee.

## Where to go

| Your task | Go to |
|---|---|
| API, database, business logic, jobs, server-side GraphQL | [backend/AGENTS.md](./backend/AGENTS.md) |
| UI, routing, client state, styling, GraphQL the browser sends | [frontend/AGENTS.md](./frontend/AGENTS.md) |
| The **prototype**: a screen or a path on the simulated server | `protokit/AGENTS.md`, then `protokit/skill/SKILL.md` (not an installed copy); removing it: [.agents/OPERATING-MODE.md](./.agents/OPERATING-MODE.md) |
| A feature on both sides | the [`full-stack-feature` skill](./.agents/skills/full-stack-feature/SKILL.md): it owns the order |
| A back ↔ front **seam** (codegen, auth audience, CORS + WebSockets, `requestId`), or who owns a shared value | [.agents/CROSS-PROJECT.md](./.agents/CROSS-PROJECT.md) |
| An **env var** both sides must agree on | [docs/ENV-CONTRACT.md](./docs/ENV-CONTRACT.md) |
| **Commit or push**: template vs derived mode decides the remote | the [`commit` skill](./.agents/skills/commit/SKILL.md); rules in [.agents/OPERATING-MODE.md](./.agents/OPERATING-MODE.md) |
| **Derive** a real product from the template | the [`new-project` skill](./.agents/skills/new-project/SKILL.md); the mechanics: [.agents/DERIVE.md](./.agents/DERIVE.md) |
| Work was redone or an assumption proved wrong: **write a retrospective** | the [`retro` skill](./.agents/skills/retro/SKILL.md) |
| A change to boundaries, protocols or components — the **architecture model** moves in the same change | `docs/architecture/likec4/` ([ADR-0003](./docs/adr/0003-living-likec4-model.md)) |
| **Update dependencies** | [ADR-0012](./docs/adr/0012-dependency-updates-are-manual.md); start with `node scripts/deps-report.mjs` |
| **Deploy**: local Docker, Dokploy, registry images | [docs/DEPLOY.md](./docs/DEPLOY.md) |
| **Observability**: errors, logs, metrics, traces, analytics, alerts — deploy, connect, read its data | [docs/observability/](./docs/observability/README.md) |
| **First-time setup** of a clone, toolchain | [README.md](./README.md) → "Getting started" |
| **See** what the frontend does at runtime (you have no browser) | [frontend/.agents/OBSERVABILITY.md](./frontend/.agents/OBSERVABILITY.md) |
| **Triage** a failure from the logs | [backend/docs/DEBUGGING.md](./backend/docs/DEBUGGING.md), then the row above |
| **Team process**, or adding agent guidance or a skill | [docs/TEAM.md](./docs/TEAM.md) |

## Guardrail

After subagents run, the git index is untrusted: they stage and delete things.
`git status` in the meta and every submodule, `git reset` what you did not stage, then
stage deliberately.

## Talking to the user

Explain as to a junior developer: short sentences, jargon defined on first use, concrete
steps. Each decision gets one plain line — what you did and why.
