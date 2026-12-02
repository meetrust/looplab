import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";
import { blobs, engineSha256, manifestSha256, source, versions } from "./surface-source.mjs";

const vendor = new URL("./surface/", import.meta.url);
const files = Object.keys(blobs);
const lock = { schemaVersion: 2, source, versions, manifestSha256, engineSha256, blobs };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const gitBlob = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

export function parseContractJson(bytes, name) {
  const input = bytes.toString("utf8");
  const parsed = JSON.parse(input);
  const tokens = input.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]|[^\s"{}\[\]:,]+/g);
  const stack = [];
  let previous;
  for (const [token] of tokens) {
    if (token === "{") stack.push(new Set());
    else if (token === "[") stack.push(null);
    else if (token === "}" || token === "]") stack.pop();
    else if (token === ":") {
      const key = JSON.parse(previous);
      const keys = stack.at(-1);
      assert.ok(!keys.has(key), `${name}: duplicate JSON key ${key}`);
      keys.add(key);
    }
    previous = token;
  }
  return parsed;
}

export function checkFixtureIds(fixtures, golden) {
  const ids = fixtures.cases.map(({ id }) => id);
  assert.ok(ids.every((id) => typeof id === "string" && id.length), "Invalid fixture ID");
  assert.equal(new Set(ids).size, ids.length, "Duplicate fixture ID");
  assert.deepEqual(Object.keys(golden).sort(), [...ids].sort(), "Golden fixture IDs differ");
}

function checkBytes(read) {
  const manifestBytes = read("manifest.json");
  const manifest = parseContractJson(manifestBytes, "manifest.json");
  const { files: hashes, ...manifestVersions } = manifest;
  assert.deepEqual(manifestVersions, versions, "Upstream manifest versions differ");
  assert.equal(sha256(manifestBytes), manifestSha256, "Manifest SHA-256 mismatch");
  assert.deepEqual(Object.keys(hashes).sort(), files.filter((n) => n !== "manifest.json").sort());
  assert.equal(hashes["engine.js"], engineSha256, "Pinned engine SHA-256 mismatch");
  const fixtures = parseContractJson(read("fixtures.json"), "fixtures.json");
  const golden = parseContractJson(read("golden.json"), "golden.json");
  assert.equal(fixtures.schemaVersion, versions.schemaVersion, "Fixture schema differs");
  assert.equal(fixtures.fixtureSetVersion, versions.fixtureSetVersion, "Fixture version differs");
  checkFixtureIds(fixtures, golden);
  for (const name of files) {
    const bytes = read(name);
    assert.equal(gitBlob(bytes), blobs[name], `Pinned upstream blob mismatch: ${name}`);
    if (name !== "manifest.json") assert.equal(sha256(bytes), hashes[name], `SHA-256 mismatch: ${name}`);
  }
  const global = {};
  assert.equal(runInNewContext(read("engine.js").toString("utf8"), global), versions.engineVersion);
  const api = global.TightSurfaceSurfaceEngine;
  for (const key of ["schemaVersion", "engineVersion", "ruleSetVersion"]) assert.equal(api[key], versions[key], `Runtime API ${key}`);
  return { lock, manifest, fixtures, golden };
}

export function checkVendoredSource(dir = vendor) {
  const read = (file) => readFileSync(new URL(file, dir));
  assert.deepEqual(parseContractJson(read("lock.json"), "lock.json"), lock, "Pinned source lock differs");
  return checkBytes(read);
}

function update(upstream, commit) {
  assert.equal(commit, source.commit, "Update requires the exact approved source commit");
  const git = (...args) => execFileSync("git", ["-C", upstream, ...args], { maxBuffer: 8 * 1024 * 1024 });
  assert.equal(git("rev-parse", "--verify", `${commit}^{commit}`).toString().trim(), source.commit);
  const pkg = parseContractJson(git("show", `${commit}:package.json`), "upstream package.json");
  assert.equal(pkg.name, "tight-surface");
  assert.equal(pkg.version, source.npmVersion);
  const contents = new Map();
  for (const name of files) {
    const entry = `${commit}:${source.path}/${name}`;
    assert.equal(git("rev-parse", "--verify", entry).toString().trim(), blobs[name], entry);
    contents.set(name, git("cat-file", "blob", entry));
  }
  checkBytes((name) => contents.get(name));
  contents.set("lock.json", Buffer.from(`${JSON.stringify(lock, null, 2)}\n`));
  for (const [name, bytes] of contents) {
    const temporary = new URL(`${name}.${process.pid}.tmp`, vendor);
    writeFileSync(temporary, bytes, { flag: "wx" });
    renameSync(temporary, new URL(name, vendor));
  }
  checkVendoredSource();
  console.log(`Updated ${files.length} upstream blobs from ${source.commit} (${source.npmVersion})`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [command = "check", ...args] = process.argv.slice(2);
  if (command === "check" && !args.length) {
    const { fixtures } = checkVendoredSource();
    console.log(`Integrity OK: ${source.commit} (${source.npmVersion}), ${files.length} upstream blobs, ${fixtures.cases.length} fixture IDs`);
  } else if (command === "update" && args.length === 4 && args[0] === "--from" && args[2] === "--commit") {
    update(args[1], args[3]);
  } else if (command === "test") {
    const options = new Map();
    while (args.length) {
      const [key, value] = args.splice(0, 2);
      if (!["--browser", "--out", "--raw-out"].includes(key) || !value || options.has(key)) {
        throw new Error(`Unknown, repeated or incomplete option: ${key}`);
      }
      options.set(key, value);
    }
    const { runSurfaceContract } = await import("./surface-contract.mjs");
    await runSurfaceContract(checkVendoredSource(), options.get("--browser") ?? "chromium", options.get("--out"), options.get("--raw-out"));
  } else {
    throw new Error("Usage: node tools/surface-engine.mjs check | update --from PATH --commit SHA | test [--browser NAME] [--out FILE] [--raw-out FILE]");
  }
}
