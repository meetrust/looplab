import assert from "node:assert/strict";
import { mkdtempSync, cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { checkFixtureIds, checkVendoredSource, parseContractJson } from "./surface-engine.mjs";

const original = new URL("./surface/", import.meta.url);
const mutations = [
  ["engine byte", "engine.js", (s) => `${s} `, /blob mismatch: engine.js/],
  ["fixture expectation", "fixtures.json", (s) => s.replace('"status": "pass"', '"status": "fail"'), /blob mismatch: fixtures.json/],
  ["golden result", "golden.json", (s) => s.replace('"status": "pass"', '"status": "fail"'), /blob mismatch: golden.json/],
  ["manifest bytes", "manifest.json", (s) => `${s} `, /Manifest SHA-256 mismatch/],
  ["manifest version", "manifest.json", (s) => s.replace('"1.1.0"', '"1.1.1"'), /manifest versions differ/],
  ["fixture version", "fixtures.json", (s) => s.replace('"fixtureSetVersion": "3"', '"fixtureSetVersion": "4"'), /Fixture version differs/],
  ["source status", "lock.json", (s) => s.replace('"released"', '"candidate"'), /source lock differs/],
  ["source commit", "lock.json", (s) => s.replace(/[a-f0-9]{40}/, "1".repeat(40)), /source lock differs/],
  ["upstream contract documentation", "CANDIDATE.md", (s) => `${s} `, /blob mismatch: CANDIDATE.md/],
];

for (const [label, file, mutate, reason] of mutations) {
  test(`offline source integrity rejects ${label}`, () => {
    const tmp = mkdtempSync(join(tmpdir(), "looplab-surface-"));
    const url = pathToFileURL(`${tmp}/`);
    try {
      cpSync(original, url, { recursive: true });
      const target = new URL(file, url);
      const before = readFileSync(target, "utf8");
      const after = mutate(before);
      assert.notEqual(after, before);
      writeFileSync(target, after);
      assert.throws(() => checkVendoredSource(url), reason);
    } finally {
      rmSync(tmp, { recursive: true });
    }
  });
}

test("duplicate keys, including escaped equivalent keys, are rejected at every depth", () => {
  assert.throws(() => parseContractJson('{"cases":[{"id":"a","\\u0069d":"b"}]}', "fixture"), /duplicate JSON key id/);
  assert.deepEqual(parseContractJson('{"cases":[{"id":"a"},{"id":"b"}]}', "fixture"), { cases: [{ id: "a" }, { id: "b" }] });
});

test("duplicate fixture IDs and missing or surplus Golden IDs are rejected", () => {
  assert.throws(() => checkFixtureIds({ cases: [{ id: "a" }, { id: "a" }] }, { a: {} }), /Duplicate fixture ID/);
  assert.throws(() => checkFixtureIds({ cases: [{ id: "a" }] }, {}), /Golden fixture IDs differ/);
  assert.throws(() => checkFixtureIds({ cases: [{ id: "a" }] }, { a: {}, b: {} }), /Golden fixture IDs differ/);
});
