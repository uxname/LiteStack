// The checker on a copy of the two sides in a temp folder: the copy must be green, each
// deliberate break red. Needs the frontend's dependencies, like the checker itself.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const root = join(import.meta.dirname, "..");
const script = join(import.meta.dirname, "check-graphql-schema.mjs");
const installed = existsSync(join(root, "frontend/node_modules/@graphql-codegen/cli"));
const temps = [];
after(() => temps.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const copy = () => {
  const dir = mkdtempSync(join(tmpdir(), "graphql-check-"));
  temps.push(dir);
  mkdirSync(join(dir, "frontend"));
  for (const path of ["backend/internal/graph", "frontend/codegen.yml", "frontend/package.json", "frontend/src/graphql", "frontend/src/generated"]) {
    cpSync(join(root, path), join(dir, path), { recursive: true });
  }
  symlinkSync(join(root, "frontend/node_modules"), join(dir, "frontend/node_modules"));
  return dir;
};
const edit = (dir, path, from, to) => {
  const text = readFileSync(join(dir, path), "utf8");
  assert.match(text, from);
  writeFileSync(join(dir, path), text.replace(from, to));
};
const run = (dir, ...flags) => spawnSync(process.execPath, [script, ...flags, dir], { encoding: "utf8" });
const generated = (dir) => ["schema.graphql", "graphql.ts"].map((f) => readFileSync(join(dir, "frontend/src/generated", f), "utf8"));

test("an untouched copy is green and stays untouched", { skip: !installed }, () => {
  const dir = copy();
  const before = generated(dir);
  for (const flags of [[], ["--write"]]) {
    const result = run(dir, ...flags);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(generated(dir), before);
  }
});

test("--write restores missing files byte for byte", { skip: !installed }, () => {
  const dir = copy();
  const before = generated(dir);
  rmSync(join(dir, "frontend/src/generated"), { recursive: true });
  const result = run(dir, "--write");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(generated(dir), before);
});

test("--write brings a stale copy up to date", { skip: !installed }, () => {
  const dir = copy();
  edit(dir, "backend/internal/graph/schema.graphqls", /type Query \{/, "type Query {\n  added: Boolean");
  assert.equal(run(dir, "--write").status, 0);
  assert.match(generated(dir)[0], /added: Boolean/);
  assert.equal(run(dir).status, 0);
});

test("a field the frontend queries leaves the backend", { skip: !installed }, () => {
  const dir = copy();
  edit(dir, "backend/internal/graph/schema.graphqls", /\n {2}"[^\n]*"\n {2}displayName: String\n/, "\n");
  const result = run(dir);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /displayName/);
});

test("a backend field nobody queries is not in the frontend's copy", { skip: !installed }, () => {
  const dir = copy();
  edit(dir, "backend/internal/graph/schema.graphqls", /type Query \{/, "type Query {\n  added: Boolean");
  const result = run(dir);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /schema\.graphql/);
});

test("skips when a side is missing", () => {
  const dir = mkdtempSync(join(tmpdir(), "graphql-check-"));
  temps.push(dir);
  const result = run(dir);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /skipped/);
  assert.equal(run(dir, "--write").status, 1);
});
