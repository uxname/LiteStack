// The agent deny rules exist once per tool and once per repo; this fails when copies drift.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");
const read = (path) => readFileSync(join(root, path), "utf8");
// A product may remove the prototype, and a submodule may not be checked out.
const inRepos = (repos, file) =>
  repos.filter((repo) => existsSync(join(root, repo, ".git"))).map((repo) => join(repo, file));

test("OpenCode denies what Claude Code denies", () => {
  const claude = JSON.parse(read(".claude/settings.json")).permissions.deny;
  const opencode = JSON.parse(read("opencode.json")).permission.bash;
  assert.deepEqual(
    Object.entries(opencode),
    claude.map((rule) => [rule.slice("Bash(".length, -1), "deny"]),
  );
});

test("submodule copies match the meta files", () => {
  // frontend/.claude/settings.json also holds the frontend's own settings: compare the list.
  const deny = (path) => JSON.parse(read(path)).permissions.deny;
  for (const copy of inRepos(["frontend"], ".claude/settings.json")) {
    assert.deepEqual(deny(copy), deny(".claude/settings.json"), copy);
  }
  const copies = [
    [".claude/settings.json", ["backend", "protokit"]],
    [".codex/rules/git-gates.rules", ["backend", "frontend", "protokit"]],
  ];
  for (const [file, repos] of copies) {
    for (const copy of inRepos(repos, file)) assert.equal(read(copy), read(file), copy);
  }
});
