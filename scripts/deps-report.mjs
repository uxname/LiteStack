#!/usr/bin/env node
//
// deps-report.mjs — what a dependency sweep must look at, in one read-only report
// (docs/adr/0012-dependency-updates-are-manual.md). It changes nothing: no install,
// no update, no commit. Run it before a sweep to see the work, and after it to see
// that nothing is left.
//
// It covers what no scanner covers by itself:
//   - the Node floor against nodejs.org (a newer release marked security = raise it);
//   - the Go floor against go.dev, and govulncheck run ON THE FLOOR toolchain (`task
//     vuln` only sees the installed Go, so a clean `task vuln` says nothing about the
//     `go` line in go.mod);
//   - `npm audit` of every package-lock (all, and production only);
//   - every `image@sha256:` pin in the four repos: is the digest of that tag still
//     current, and is there a newer tag in the same family (Docker Hub images only;
//     another registry's image gets a `HAND` line: look up its support yourself);
//   - the Scalar bundle pinned in backend/internal/devtools, which no lockfile names.
//
// Exit status: 0 when every check ran and nothing needs action; 1 when something does
// (the lines starting `ACT`) or a check could not run (`???`: no network, a registry's
// rate limit). It is a report, not a gate: no hook runs it.
//
// Usage: node scripts/deps-report.mjs [--quick]   (--quick skips govulncheck, the slow part)
//
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// ---- pure helpers (tested in deps-report.test.mjs) ---------------------------------

/** "v26.15.1", "go1.27.5", ">=26.15.1" -> [26, 15, 1]; null when there is no version in it. */
export const parseVersion = (text) => {
  const m = /(\d+(?:\.\d+)+)/.exec(String(text));
  return m ? m[1].split(".").map(Number) : null;
};

export const compare = (a, b) => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
};

/** "v2.5.0" -> {prefix:"v", nums:[2,5,0], suffix:""}; "18.6-alpine" -> suffix "alpine"; "nonroot" -> null. */
export const parseTag = (tag) => {
  const m = /^(v?)(\d+(?:\.\d+)*)(?:-(.+))?$/.exec(tag);
  return m ? { prefix: m[1], nums: m[2].split(".").map(Number), suffix: m[3] ?? "" } : null;
};

/**
 * The newest tag of the same family as `pinned` (same prefix, suffix and number of
 * segments), split in two: within the pinned major, and in a later major.
 */
export const newerTags = (pinned, allTags) => {
  const p = parseTag(pinned);
  const out = { sameMajor: null, laterMajor: null };
  if (!p) return out;
  let bestSame = null;
  let bestLater = null;
  for (const tag of allTags) {
    const t = parseTag(tag);
    if (!t || t.prefix !== p.prefix || t.suffix !== p.suffix || t.nums.length !== p.nums.length) continue;
    if (compare(t.nums, p.nums) <= 0) continue;
    if (t.nums[0] === p.nums[0]) {
      if (!bestSame || compare(t.nums, bestSame.nums) > 0) bestSame = { tag, nums: t.nums };
    } else if (!bestLater || compare(t.nums, bestLater.nums) > 0) bestLater = { tag, nums: t.nums };
  }
  out.sameMajor = bestSame?.tag ?? null;
  out.laterMajor = bestLater?.tag ?? null;
  return out;
};

/**
 * Where a floor stands against the releases of its own line. `releases` are
 * {version: [..], security: bool}. The floor is behind when a release newer than it is
 * marked security; it is merely "not newest" when only plain releases are newer.
 */
export const floorStatus = (floor, releases) => {
  const newer = releases.filter((r) => compare(r.version, floor) > 0);
  const security = newer.filter((r) => r.security).sort((a, b) => compare(b.version, a.version));
  const latest = [...releases].sort((a, b) => compare(b.version, a.version))[0] ?? null;
  return {
    behindSecurity: security.length > 0,
    newestSecurity: security[0]?.version ?? null,
    latest: latest && compare(latest.version, floor) > 0 ? latest.version : null,
  };
};

/** go.dev lists supported lines only: a floor whose line is missing gets no fixes any more. */
export const lineListed = (floor, versions) => versions.some((v) => v[0] === floor[0] && v[1] === floor[1]);

/** The last lines: "nothing needs action" only when every check ran. */
export const verdict = (actions, unchecked, byHand = 0) =>
  [
    actions === 0 ? (unchecked === 0 ? "Nothing needs action." : "") : `Needs action: ${actions}`,
    byHand === 0 ? "" : `Look up by hand: ${byHand} (the lines starting HAND)`,
    unchecked === 0 ? "" : `Incomplete: ${unchecked} check(s) did not run (the lines starting ???)`,
  ]
    .filter(Boolean)
    .join("\n");

// ---- the report --------------------------------------------------------------------

const root = join(import.meta.dirname, "..");
const actions = [];
const act = (text) => {
  actions.push(text);
  console.log(`  ACT  ${text}`);
};
// A check that did not run is not a clean check: it fails the report too.
const unchecked = [];
const skip = (text) => {
  unchecked.push(text);
  console.log(`  ???  ${text}`);
};
// No registry API answers this one: it stays visible, but does not fail the report.
let byHand = 0;
const hand = (text) => {
  byHand++;
  console.log(`  HAND ${text}`);
};
const ok = (text) => console.log(`  ok   ${text}`);
const note = (text) => console.log(`  note ${text}`);
const dotted = (v) => v.join(".");

const getJson = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.json();
};

const run = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });

const checkNode = async () => {
  console.log("\nNode floor");
  const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const floor = parseVersion(pkg.devEngines?.runtime?.version ?? "");
  if (!floor) return skip("no devEngines.runtime.version in package.json");
  const index = await getJson("https://nodejs.org/dist/index.json");
  const releases = index
    .map((r) => ({ version: parseVersion(r.version), security: r.security === true }))
    .filter((r) => r.version?.[0] === floor[0]);
  const s = floorStatus(floor, releases);
  if (s.behindSecurity) {
    act(`Node floor ${dotted(floor)} is behind the security release ${dotted(s.newestSecurity)} (latest ${dotted(s.latest)}): raise devEngines, engines, scripts/setup.sh and the READMEs together`);
  } else ok(`Node floor ${dotted(floor)} covers every security release`);
  if (s.latest && !s.behindSecurity) note(`a newer Node ${dotted(s.latest)} exists (not a security release)`);
};

const checkGo = async (quick) => {
  console.log("\nGo floor");
  const mod = readFileSync(join(root, "backend/go.mod"), "utf8");
  const floor = parseVersion(/^go\s+(\S+)/m.exec(mod)?.[1] ?? "");
  if (!floor) return skip("no go line in backend/go.mod");
  const dl = await getJson("https://go.dev/dl/?mode=json");
  const listed = dl.map((r) => parseVersion(r.version)).filter(Boolean);
  const releases = listed.filter((v) => lineListed(floor, [v])).map((version) => ({ version, security: false }));
  const s = floorStatus(floor, releases);
  if (!lineListed(floor, listed)) act(`Go ${floor.slice(0, 2).join(".")} is no longer supported: raise the go line in backend/go.mod (and scripts/setup.sh, the READMEs)`);
  else if (s.latest) note(`go.dev lists ${dotted(s.latest)}, the floor is ${dotted(floor)}: read the release notes for security fixes`);
  else ok(`Go floor ${dotted(floor)} is the newest patch of its line`);
  if (quick) return note("govulncheck on the floor toolchain skipped (--quick)");
  const r = run("go", ["tool", "golang.org/x/vuln/cmd/govulncheck", "./..."], {
    cwd: join(root, "backend"),
    env: { ...process.env, GOTOOLCHAIN: `go${dotted(floor)}` },
  });
  const text = `${r.stdout}${r.stderr}`;
  if (/No vulnerabilities found/.test(text)) ok(`govulncheck on go${dotted(floor)}: nothing found`);
  else if (/Vulnerability #/.test(text)) {
    const ids = [...new Set(text.match(/GO-\d{4}-\d+/g) ?? [])];
    act(`govulncheck on the floor toolchain go${dotted(floor)} finds ${ids.join(", ")}: raise the go line in backend/go.mod (and scripts/setup.sh, the READMEs)`);
  } else skip(`govulncheck gave no verdict (exit ${r.status}): ${text.trim().split("\n").pop()}`);
};

const checkAudit = () => {
  console.log("\nnpm audit");
  for (const dir of [".", "frontend", "protokit/prototype"]) {
    const cwd = join(root, dir);
    if (!existsSync(join(cwd, "package-lock.json"))) continue;
    const count = (omit) => {
      const r = run("npm", ["audit", "--json", ...(omit ? ["--omit=dev"] : [])], { cwd });
      try {
        return JSON.parse(r.stdout).metadata.vulnerabilities;
      } catch {
        return null;
      }
    };
    const all = count(false);
    const prod = count(true);
    if (!all || !prod) {
      skip(`${dir}: npm audit gave no answer (offline?)`);
      continue;
    }
    const line = `${dir}: ${all.total} in all (${all.critical} critical, ${all.high} high), ${prod.total} in production`;
    if (prod.critical + prod.high > 0) act(`${line}: production dependencies carry critical or high findings`);
    else if (all.critical + all.high > 0) act(`${line}: development tools carry critical or high findings (ADR-0012, overrides)`);
    else if (all.total > 0) note(`${line}; each leftover needs a reason (ADR-0012, overrides)`);
    else ok(line);
  }
};

const gitGrep = (cwd, pattern) => {
  const r = run("git", ["grep", "-I", "-h", "-o", "-E", pattern], { cwd });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git grep in ${cwd}: ${r.error?.message ?? r.stderr.trim()}`);
  return r.stdout.split("\n").filter(Boolean);
};

const hubTags = async (repo, suffix) => {
  const tags = [];
  let url = `https://hub.docker.com/v2/repositories/${repo}/tags?page_size=100&ordering=last_updated${suffix ? `&name=${encodeURIComponent(suffix)}` : ""}`;
  for (let page = 0; url && page < 3; page++) {
    const body = await getJson(url);
    tags.push(...body.results.map((t) => t.name));
    url = body.next;
  }
  return tags;
};

const checkImages = async () => {
  console.log("\nImage pins");
  if (run("docker", ["--version"]).status !== 0) return skip("docker is not installed: digests not checked");
  const pin = "([a-z0-9][a-z0-9._/-]*:[A-Za-z0-9._-]+)@(sha256:[0-9a-f]{64})";
  const pins = new Map();
  for (const dir of [".", "backend", "frontend", "protokit"]) {
    if (!existsSync(join(root, dir))) continue; // a product may have removed the prototype
    if (!existsSync(join(root, dir, ".git"))) {
      skip(`${dir}: submodule not checked out, its images not checked`);
      continue;
    }
    for (const hit of gitGrep(join(root, dir), pin)) {
      const [image, digest] = hit.split("@");
      pins.set(`${image}@${digest}`, { image, digest });
    }
  }
  for (const { image, digest } of [...pins.values()].sort((a, b) => a.image.localeCompare(b.image))) {
    const cur = run("docker", ["buildx", "imagetools", "inspect", image, "--format", "{{.Manifest.Digest}}"]);
    const now = cur.stdout.trim().split("\n").pop();
    if (cur.status !== 0 || !/^sha256:/.test(now)) {
      skip(`${image}: cannot read the registry (${cur.stderr.trim().split("\n").pop().slice(0, 160)})`);
      continue;
    }
    if (now !== digest) {
      act(`${image}: the tag moved, pinned ${digest.slice(0, 19)}…, now ${now.slice(0, 19)}…`);
      continue;
    }
    const [name, tag] = image.split(":");
    const first = name.split("/")[0];
    if (name.includes("/") && (first.includes(".") || first.includes(":"))) {
      hand(`${image}: digest current, but not on Docker Hub: check that the tag is still supported`);
      continue;
    }
    try {
      const p = parseTag(tag);
      if (!p) {
        ok(`${image}: digest current (no version in the tag to compare)`);
        continue;
      }
      const newer = newerTags(tag, await hubTags(name.includes("/") ? name : `library/${name}`, p.suffix));
      if (newer.sameMajor) act(`${image}: a newer tag in the same line exists: ${newer.sameMajor}`);
      else ok(`${image}: current`);
      if (newer.laterMajor) note(`${image}: a later major exists: ${newer.laterMajor}`);
    } catch (e) {
      skip(`${image}: newer tags not checked (${e.message})`);
    }
  }
};

const checkScalar = async () => {
  console.log("\nScalar bundle (/docs)");
  const file = "backend/internal/devtools/devtools.go";
  const pinned = /scalarVersion\s*=\s*"([^"]+)"/.exec(readFileSync(join(root, file), "utf8"))?.[1];
  if (!pinned) return skip(`no scalarVersion in ${file}`);
  const { version } = await getJson("https://registry.npmjs.org/@scalar/api-reference/latest");
  if (version === pinned) ok(`Scalar ${pinned} is the latest`);
  else note(`Scalar ${version} exists, pinned ${pinned}: move scalarVersion and scalarSRI together in ${file}`);
};

const main = async () => {
  const quick = process.argv.includes("--quick");
  const step = async (fn) => {
    try {
      await fn();
    } catch (e) {
      skip(`a check failed to run: ${e.message}`);
    }
  };
  await step(checkNode);
  await step(() => checkGo(quick));
  checkAudit();
  await step(checkImages);
  await step(checkScalar);
  console.log(`\n${verdict(actions.length, unchecked.length, byHand)}`);
  process.exit(actions.length + unchecked.length === 0 ? 0 : 1);
};

if (import.meta.main) await main();
