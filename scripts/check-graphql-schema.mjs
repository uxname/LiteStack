#!/usr/bin/env node
//
// check-graphql-schema.mjs — fail when what the frontend committed from the GraphQL
// schema no longer matches the backend's schema (docs/adr/0014-meta-hook-compares-graphql-schema.md).
//
// Runs the frontend's own codegen config against the backend's *.graphqls, in memory:
// nothing is written and no backend has to run. Fails on
//   - an operation in the frontend that the backend schema rejects;
//   - a generated file (types, schema.graphql) that `npm run gen` would now change.
// Skips when either side, or the frontend's installed dependencies, are missing.
// With --write it writes those generated files instead (no running backend), and a
// missing side is an error.
//
// Usage: node scripts/check-graphql-schema.mjs [--write] [root]   (root defaults to the meta-repo)
//
import { existsSync, globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const writing = args.includes("--write");
const root = resolve(args.find((a) => a !== "--write") ?? join(import.meta.dirname, ".."));
const frontend = join(root, "frontend");
const sdl = globSync("backend/internal/graph/*.graphqls", { cwd: root }).map((f) => join(root, f));
const config = join(frontend, "codegen.yml");
const require = createRequire(join(frontend, "package.json"));
const load = async (name) => import(pathToFileURL(require.resolve(name)));

const skip = (why) => {
  console.log(`check-graphql-schema: ${why} — ${writing ? "nothing written" : "skipped"}`);
  process.exit(writing ? 1 : 0);
};
if (sdl.length === 0) skip("no backend schema");
if (!existsSync(config)) skip("no frontend codegen.yml");
for (const dep of ["@graphql-codegen/cli", "graphql"]) {
  try {
    require.resolve(dep);
  } catch {
    skip(`frontend dependencies not installed (${dep})`);
  }
}

const { generate, loadContext } = await load("@graphql-codegen/cli");
const { buildSchema, lexicographicSortSchema, printSchema } = await load("graphql");

// The committed schema.graphql comes from introspection, this side from source files:
// order and directive definitions differ, the types must not.
const types = (text) =>
  printSchema(lexicographicSortSchema(buildSchema(text))).replace(
    /^(?:"""(?:(?!""")[\s\S])*"""\n|"(?:[^"\\\n]|\\.)*"\n)?directive @[^\n(]+(?:\([\s\S]*?\n\))?[^\n]*\n\n?/gm,
    "",
  );

// gqlgen serves @defer without declaring it in the *.graphqls, and introspection (so
// `npm run gen`) writes it into schema.graphql: declare it so both produce the same file.
const defer = `
"""
Directs the executor to defer this fragment when the \`if\` argument is true or undefined.
"""
directive @defer(
  """Deferred when true or undefined."""
  if: Boolean = true
  """Unique name"""
  label: String
) on FRAGMENT_SPREAD | INLINE_FRAGMENT
`;

process.chdir(frontend); // codegen resolves documents, outputs and plugins from here
const context = await loadContext(config);
context.updateConfig({ schema: [...sdl, defer], silent: true });
let files;
try {
  files = await generate(context, false);
} catch (error) {
  const details = (error.errors ?? [error]).map((e) => e.message).join("\n");
  console.error(`check-graphql-schema: the frontend does not fit the backend schema\n${details}`);
  process.exit(1);
}

const stale = files.filter(({ filename, content }) => {
  if (!existsSync(filename)) return true;
  const committed = readFileSync(filename, "utf8");
  return filename.endsWith(".graphql")
    ? types(committed) !== types(content)
    : committed.trimEnd() !== content.trimEnd();
});
if (writing) {
  // Only what the check rejects: an up-to-date file keeps its bytes.
  for (const { filename, content } of stale) {
    mkdirSync(dirname(filename), { recursive: true });
    writeFileSync(filename, content);
  }
  console.log(`check-graphql-schema: wrote ${stale.map((f) => `frontend/${f.filename}`).join(", ") || "nothing, all up to date"}`);
  process.exit(0);
}
if (stale.length > 0) {
  console.error(
    `check-graphql-schema: out of date against the backend schema: ${stale.map((f) => `frontend/${f.filename}`).join(", ")}\n` +
      "Run `node scripts/check-graphql-schema.mjs --write` at the meta root.",
  );
  process.exit(1);
}
console.log(`check-graphql-schema: ${files.length} generated files match the backend schema`);
