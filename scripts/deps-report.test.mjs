// Self-test for the pure helpers of deps-report.mjs: version parsing and comparing, the
// "newer tag of the same family" rule, and the floor-versus-security-release rule.
// Run: node --test scripts/deps-report.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, floorStatus, lineListed, newerTags, parseTag, parseVersion, verdict } from "./deps-report.mjs";

test("parseVersion reads the number out of every spelling the report meets", () => {
  assert.deepEqual(parseVersion("v26.15.1"), [26, 15, 1]);
  assert.deepEqual(parseVersion("go1.27.5"), [1, 27, 5]);
  assert.deepEqual(parseVersion(">=26.15.1"), [26, 15, 1]);
  assert.equal(parseVersion("nonroot"), null);
});

test("compare orders numerically, not as text", () => {
  assert.ok(compare([8, 12], [8, 8]) > 0);
  assert.ok(compare([8, 8], [8, 10]) < 0);
  assert.equal(compare([1, 27], [1, 27, 0]), 0);
});

test("parseTag keeps the prefix and the suffix that define a family", () => {
  assert.deepEqual(parseTag("18.6-alpine"), { prefix: "", nums: [18, 6], suffix: "alpine" });
  assert.deepEqual(parseTag("v2.5.0"), { prefix: "v", nums: [2, 5, 0], suffix: "" });
  assert.equal(parseTag("nonroot"), null);
});

test("newerTags stays inside the family and splits same major from later major", () => {
  const tags = ["18.6-alpine", "18.7-alpine", "18.10-alpine", "19.0-alpine", "18.9", "17.9-alpine", "18.8-slim", "latest"];
  assert.deepEqual(newerTags("18.6-alpine", tags), { sameMajor: "18.10-alpine", laterMajor: "19.0-alpine" });
  assert.deepEqual(newerTags("19.0-alpine", tags), { sameMajor: null, laterMajor: null });
  assert.deepEqual(newerTags("nonroot", tags), { sameMajor: null, laterMajor: null });
  // a floating tag (one segment) is compared with one-segment tags only
  assert.deepEqual(newerTags("2-alpine", ["2-alpine", "3-alpine", "2.9-alpine"]), { sameMajor: null, laterMajor: "3-alpine" });
});

test("floorStatus is behind only for a newer SECURITY release", () => {
  const rel = (v, security = false) => ({ version: v, security });
  const releases = [rel([26, 15, 1]), rel([26, 15, 0], true), rel([26, 14, 0]), rel([26, 13, 1], true), rel([26, 12, 1])];
  assert.deepEqual(floorStatus([26, 12, 1], releases), { behindSecurity: true, newestSecurity: [26, 15, 0], latest: [26, 15, 1] });
  assert.deepEqual(floorStatus([26, 15, 0], releases), { behindSecurity: false, newestSecurity: null, latest: [26, 15, 1] });
  assert.deepEqual(floorStatus([26, 15, 1], releases), { behindSecurity: false, newestSecurity: null, latest: null });
});

test("verdict never calls a report clean when a check did not run", () => {
  assert.equal(verdict(0, 0), "Nothing needs action.");
  assert.match(verdict(0, 2), /^Incomplete: 2/);
  assert.match(verdict(1, 2), /^Needs action: 1\nIncomplete: 2/);
  assert.match(verdict(0, 0, 1), /^Nothing needs action\.\nLook up by hand: 1/);
});

test("lineListed is false for a Go line go.dev no longer lists", () => {
  assert.equal(lineListed([1, 27, 5], [[1, 28, 0], [1, 27, 6]]), true);
  assert.equal(lineListed([1, 24, 0], [[1, 28, 0], [1, 27, 6]]), false);
});
