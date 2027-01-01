---
name: commit
description: Commit changes across the LiteStack meta-repo and its submodules. Use when the user asks to commit or push from the LiteStack root. It commits inside each changed submodule first, then records the updated submodule pointers in the meta-repo, and pushes according to the operating mode (template vs derived).
---

The user wants to commit work done across LiteStack. Because `backend/`, `frontend/` and
`protokit/` (while the product keeps the prototype) are **separate git repositories**
(submodules), a meta-level commit is a few ordered steps,
not one `git commit`. Get the order right or the meta-repo will point at commits that were
never pushed.

## Step 0: Write a retrospective — only if the session earned one

Run the **`retro` skill** only if work was redone or an assumption proved wrong. A test
seen red on purpose, or a command fixed on the next try, is not that. The skill decides
whether there is a file to stage in Step 4.

## Step 1: Detect the operating mode

Read root `.agents/OPERATING-MODE.md`. In short:

```bash
git config -f .gitmodules submodule.liteend-go.url
git config -f .gitmodules submodule.litefront.url
```

- URLs point at canonical `uxname/*` → **TEMPLATE mode** (push submodules to upstream).
- URLs point at your own repos → **DERIVED mode** (push submodules to your repos — every
  push goes to the team's remotes; the `uxname/*` upstreams receive only template work).

If you are unsure which mode applies or whether you should push, ask the user in plain
language before pushing.

## Step 2: See what changed and where

```bash
git status                  # at meta root: shows which submodules are dirty + meta files
git submodule status
```

## Step 3: Commit inside each changed submodule

For **each** submodule that has changes (`protokit`, `backend`, `frontend`, in that
order).

```bash
cd <submodule>
git branch --show-current      # must print main (or your branch); empty → see below
git status                     # review what is there before staging
git add <file>...              # stage by name, as in Step 4, generated files included
# Stage first: the backend's hook compares generated code and go.mod with the index.
git commit                     # conventional commits; the pre-commit hook runs the gate
git push                       # the pre-push hook runs the slow gate; remote per the detected mode
cd ..
```

**No branch** (a detached HEAD, which `git submodule update` leaves behind): a commit made
there belongs to no branch and `git push` refuses it. Run
`git merge-base --is-ancestor main HEAD && git switch -C main`. If that fails, `main` holds
commits this checkout does not have: stop and ask the user.

Every commit and push runs the hooks in full — they are the only gate, there is no CI
behind them (`--no-verify` is never an option).

**Do not run a gate by hand before `git commit` or `git push`:** the hook runs it, once.
The **exit status** decides, not the tail of the output: a `git push | tail` reports success
even when the hook failed. The exit status of `git commit` and `git push` is the proof.

The agent's own rules refuse commands that skip the hooks or force a push. They match text, so a
commit message that only mentions such a flag is refused too: reword it. Never look for a way
around a refusal of the command itself; ask the user.

**Push one at a time:** backend, then frontend, then the meta-repo (protokit, when it
changed, before backend). Wait for each push to exit: parallel pushes run the test suites
side by side and make backend timing tests flaky.

## Step 4: Record the updated pointers in the meta-repo

```bash
git status                     # review — never stage secrets (.env, credentials)
git add <changed submodule>... # stage the new submodule commit pointers
git add <file>...              # stage changed meta files by name (AGENTS.md, docs/retro/, etc.)
```

Stage by name, not `git add -A`: after subagents run, the index may hold changes nobody
asked for (root `AGENTS.md` → Guardrail).

## Step 5: Commit the meta-repo

Format: [`.agents/CODING_STANDARDS.md` → Commit messages](../../../.agents/CODING_STANDARDS.md).
Example:

```
chore(submodules): bump backend + frontend for user-avatar feature
```

```bash
git commit -m "<your message>"
```

## Step 6: Push the meta-repo (if it has a remote)

```bash
git push
```

In TEMPLATE mode push to the canonical meta repo (needs access). In DERIVED mode push to
your own meta repo. If there is no remote yet, say so and stop.

