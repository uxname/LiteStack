// Self-test for rename-project.sh: run it on clones of the submodules and check that the
// template Go module path survives nowhere in backend/ except prose (*.md), and the
// template brand nowhere in the prototype; with --repo-owner, neither the gqlgen-encoded
// module path nor a template repo link in the frontend outside prose. The script
// picks its files by a list of patterns; a build file outside that list (it was
// backend/Dockerfile once) keeps the old path and nothing fails until the image is built.
// A product already renamed has nothing to test here, so it skips.
// Run: node --test scripts/rename-project.test.mjs
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const meta = join(import.meta.dirname, "..");
// `git commit -a` hands the hook a GIT_INDEX_FILE; the clones below must not write to it.
for (const k of Object.keys(process.env)) if (k.startsWith("GIT_")) delete process.env[k];
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8" });

const goMod = join(meta, "backend/go.mod");
const isTemplate = existsSync(goMod) && readFileSync(goMod, "utf8").includes("uxname/liteend-go");

/** A folder with the script and just enough of the submodules for its input checks. */
const stub = (checkedOut, args) => {
  const root = mkdtempSync(join(tmpdir(), "rename-"));
  try {
    mkdirSync(join(root, "scripts"));
    copyFileSync(join(meta, "scripts/rename-project.sh"), join(root, "scripts/rename-project.sh"));
    writeFileSync(join(root, ".gitmodules"), '[submodule "protokit"]\n\tpath = protokit\n');
    for (const d of ["backend", "frontend", "protokit"]) {
      mkdirSync(join(root, d));
      if (checkedOut.includes(d)) sh("git", ["init", "-q"], join(root, d));
    }
    return spawnSync("bash", ["scripts/rename-project.sh", "--name", "acme", ...args], { cwd: root, encoding: "utf8" });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
};

test("a brand or an owner that would break the files is refused before any edit", () => {
  const all = ["backend", "frontend", "protokit"];
  for (const brand of ['A "Co"', "A/B", "C++", "A\\B", "A`B", "{A}", "<A>", "[A]", "A|B", "A$", "A\nB"]) {
    const r = stub(all, ["--display", brand]);
    assert.equal(r.status, 1, brand);
    assert.match(r.stderr, /--display must not contain/);
    assert.equal(r.stdout, "");
  }
  for (const brand of ["Acme Portal", "Bob's & Co.", "Ромашка-24"]) {
    assert.equal(stub(all, ["--display", brand]).status, 0, brand);
  }
  assert.match(stub(all, ["--repo-owner", 'a"b']).stderr, /--repo-owner must be/);
});

test("a submodule that is not checked out stops the rename", () => {
  for (const missing of ["backend", "frontend", "protokit"]) {
    const r = stub(["backend", "frontend", "protokit"].filter((d) => d !== missing), []);
    assert.equal(r.status, 1);
    assert.match(r.stderr, new RegExp(`${missing}/ is not checked out.*git submodule update --init`));
  }
});

test("rename leaves the template module path only in prose", { skip: !isTemplate }, () => {
  const root = mkdtempSync(join(tmpdir(), "rename-"));
  try {
    for (const d of ["backend", "frontend", "protokit"]) {
      if (existsSync(join(meta, d, ".git"))) sh("git", ["clone", "-q", join(meta, d), join(root, d)], root);
    }
    mkdirSync(join(root, "scripts"));
    copyFileSync(join(meta, "scripts/rename-project.sh"), join(root, "scripts/rename-project.sh"));
    // The owner sorts after "vektah": the import order changes, and gofmt must follow.
    const args = ["scripts/rename-project.sh", "--name", "acme-app", "--repo-owner", "zeta"];
    const files = (out, verb) => [...out.matchAll(new RegExp(`^${verb} (\\S+)`, "gm"))].map((m) => m[1]);
    const planned = files(sh("bash", [...args, "--dry-run"], root), "WOULD edit");
    for (const d of ["backend", "frontend"]) assert.equal(sh("git", ["status", "--short"], join(root, d)), "");
    const edited = files(sh("bash", args, root), "edited");
    assert.ok(edited.length > 50, `only ${edited.length} edits`);
    // Not deepEqual: a file with two tokens may be listed in another order.
    assert.deepEqual(new Set(edited), new Set(planned));
    if (spawnSync("gofmt", ["-h"]).error === undefined) {
      assert.equal(sh("gofmt", ["-l", "."], join(root, "backend")), "");
    }
    // git grep exits 1 on no match, which is a pass here
    const left = spawnSync("git", ["grep", "-lF", "uxname/liteend-go"], { cwd: join(root, "backend"), encoding: "utf8" }).stdout.split("\n").filter(Boolean).filter((f) => !f.endsWith(".md"));
    assert.deepEqual(left, []);
    // gqlgen writes the path into generated identifiers too, encoded (/ → ᚋ, - → ᚑ).
    const encoded = spawnSync("git", ["grep", "-lF", "uxnameᚋliteendᚑgo"], { cwd: join(root, "backend"), encoding: "utf8" }).stdout.split("\n").filter(Boolean);
    assert.deepEqual(encoded, []);
    const frontRefs = spawnSync("git", ["grep", "-lF", "uxname/litefront", "--", ".", ":!*.md"], { cwd: join(root, "frontend"), encoding: "utf8" }).stdout.split("\n").filter(Boolean);
    assert.deepEqual(frontRefs, []);
    // One registry, one tag, one proxy network: the two sides must not share a name.
    const names = ["backend", "frontend"].map((d) => {
      const text = readFileSync(join(root, d, "docker-compose.prod.yml"), "utf8");
      return [/image: "\$\{IMAGE_REGISTRY:-\}([^:]+):/.exec(text)[1], /aliases:\n\s+- (\S+)/.exec(text)[1]];
    });
    assert.deepEqual(names, [["acme-app-api", "acme-app-api"], ["acme-app-web", "acme-app-web"]]);
    if (existsSync(join(root, "protokit"))) {
      const brand = spawnSync("git", ["grep", "-lF", "LiteFront", "--", "prototype"], { cwd: join(root, "protokit"), encoding: "utf8" }).stdout.split("\n").filter(Boolean);
      assert.deepEqual(brand, []);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
