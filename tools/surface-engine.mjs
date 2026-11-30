import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const vendor = new URL("./surface/", import.meta.url);
const files = ["README.md", "engine.js", "fixtures.json", "golden.json", "manifest.json"];
const read = (name) => readFileSync(new URL(name, vendor));
const json = (name) => JSON.parse(read(name).toString("utf8"));
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const gitBlob = (bytes) =>
  createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex");

/** Offline integrity check: the lock records immutable upstream blob IDs as well as SHA-256. */
export function verify() {
  const lock = json("lock.json");
  assert.equal(lock.schemaVersion, 1);
  assert.equal(lock.source.repository, "meetrust/tight-surface");
  assert.match(lock.source.commit, /^[a-f0-9]{40}$/);
  assert.equal(lock.source.path, "tools/surface");
  assert.deepEqual(Object.keys(lock.blobs).sort(), [...files].sort());
  const manifest = json("manifest.json");
  assert.deepEqual(manifest, lock.manifest, "Upstream manifest changed");
  assert.deepEqual(Object.keys(manifest.files).sort(), files.filter((n) => n !== "manifest.json").sort());
  for (const name of files) {
    const bytes = read(name);
    assert.equal(gitBlob(bytes), lock.blobs[name], "Pinned upstream blob mismatch: " + name);
    if (name !== "manifest.json") {
      assert.equal(sha256(bytes), manifest.files[name], "SHA-256 mismatch: " + name);
    }
  }
  const fixture = json("fixtures.json");
  assert.equal(fixture.schemaVersion, manifest.schemaVersion);
  assert.equal(fixture.fixtureSetVersion, manifest.fixtureSetVersion);
  const ids = fixture.cases.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, "Duplicate fixture ID");
  assert.deepEqual(Object.keys(json("golden.json")).sort(), [...ids].sort(), "Golden fixture IDs differ");
  console.log("Pinned candidate:", lock.source.commit, "engine", manifest.engineVersion, "rules", manifest.ruleSetVersion);
  console.log("Integrity OK:", files.length, "upstream blobs,", ids.length, "fixture IDs");
  return lock;
}

export async function install(page) {
  const version = await page.evaluate(read("engine.js").toString("utf8"));
  assert.equal(version, json("manifest.json").engineVersion);
}

export async function scan(page, options) {
  assert.ok(options && typeof options === "object", "Explicit scan options required");
  await install(page);
  return page.evaluate((o) => globalThis.TightSurfaceSurfaceEngine.scan(o), options);
}

export async function normalize(page, result) {
  return page.evaluate((r) => globalThis.TightSurfaceSurfaceEngine.normalize(r), result);
}

const issueKey = (i) =>
  typeof i === "string" ? i : [i.ruleId, i.verdict, (i.a ?? "-") + "->" + (i.b ?? "-")].join(":");
const byLabel = (items) => Object.fromEntries(items.map((e) => [e.label, e.reason]));
function checkExpectation(expect, norm) {
  assert.equal(norm.status, expect.status);
  for (const key of ["statusReason", "mode"]) {
    if (key in expect) assert.equal(norm[key], expect[key], key);
  }
  if ("issues" in expect) {
    assert.deepEqual((norm.issues ?? []).map(issueKey).sort(), [...expect.issues].sort(), "Issue keys");
  }
  if ("surfaces" in expect) {
    assert.deepEqual((norm.surfaces ?? []).map((s) => s.label).sort(), [...expect.surfaces].sort(), "Surface labels");
  }
  if ("excluded" in expect) {
    const got = byLabel(norm.excluded ?? []);
    for (const [label, reason] of Object.entries(expect.excluded)) assert.equal(got[label], reason, label);
  }
  if ("unclassified" in expect) assert.deepEqual(byLabel(norm.unclassified ?? []), expect.unclassified);
  if ("diagnostics" in expect) {
    const got = new Set((norm.diagnostics ?? []).map((d) => [d.ruleId, d.verdict, d.label].join(":")));
    for (const key of expect.diagnostics) assert.ok(got.has(key), "Missing diagnostic: " + key);
  }
  if ("scopes" in expect) {
    assert.equal((norm.scopes ?? []).length, expect.scopes.length);
    expect.scopes.forEach((s, i) => checkExpectation(s, norm.scopes[i]));
  }
}

function html(fx, c) {
  return '<!doctype html><html' + (c.theme ? ' data-theme="' + c.theme + '"' : '') +
    '><head><meta charset="utf-8"><style>' + fx.styles[c.style] +
    '</style></head><body><main>' + c.html + '</main></body></html>';
}

async function run(browserName, out) {
  const lock = verify();
  const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const playwright = require("@playwright/test");
  const browserType = playwright[browserName];
  assert.ok(["chromium", "firefox", "webkit"].includes(browserName) && browserType, "Unsupported browser");
  const launch = browserName === "chromium" && process.env.PW_CHROMIUM_PATH
    ? { executablePath: process.env.PW_CHROMIUM_PATH } : {};
  const browser = await browserType.launch(launch);
  const fx = json("fixtures.json");
  const golden = json("golden.json");
  const report = { source: lock.source, engineSha256: lock.manifest.files["engine.js"], browser: browserName + " " + browser.version(),
    node: process.version, cases: {}, judge: [], colors: [], failures: [] };
  const contexts = new Map();
  const fail = (id, error) => {
    report.failures.push({ id, error: String(error.stack ?? error) });
    console.error("FAIL", id, String(error));
  };
  try {
    for (const c of fx.cases) {
      let page;
      try {
        const dpr = c.dpr ?? 1;
        if (!contexts.has(dpr)) contexts.set(dpr, await browser.newContext({ deviceScaleFactor: dpr }));
        page = await contexts.get(dpr).newPage();
        await page.setViewportSize(c.viewport);
        await page.setContent(html(fx, c));
        const norm = await normalize(page, await scan(page, c.options));
        report.cases[c.id] = norm;
        checkExpectation(c.expect, norm);
        assert.deepEqual(norm, golden[c.id], "Normalized result differs from pinned golden");
        if (c.fallbackToo) {
          const fallback = await normalize(page, await scan(page, { ...c.options, forceVisibilityFallback: true }));
          assert.deepEqual(fallback, norm, "Visibility fallback changes result");
        }
        console.log("PASS", c.id);
      } catch (error) {
        fail(c.id, error);
      } finally {
        if (page) await page.close();
      }
    }
    const page = await browser.newPage();
    await page.setContent("<main></main>");
    await install(page);
    for (const [i, row] of fx.judge.entries()) {
      try {
        const { gap, relation, axis, focusable } = row;
        const got = await page.evaluate((c) => globalThis.TightSurfaceSurfaceEngine.judge(c), { gap, relation, axis, focusable });
        report.judge.push({ ...row, got: got.verdict });
        assert.equal(got.verdict, row.verdict);
      } catch (error) {
        fail("judge:" + i, error);
      }
    }
    for (const [i, row] of fx.colors.entries()) {
      try {
        const got = await page.evaluate((c) => globalThis.TightSurfaceSurfaceEngine.colorAlpha(c), row.color);
        report.colors.push({ ...row, got });
        assert.ok((got === null && row.alpha === null) ||
          (typeof got === "number" && typeof row.alpha === "number" && Math.abs(got - row.alpha) <= 0.01));
      } catch (error) {
        fail("color:" + i, error);
      }
    }
  } finally {
    await browser.close();
    if (out) writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
  }
  console.log(report.browser, "|", fx.cases.length, "pages |", fx.judge.length, "thresholds |", fx.colors.length, "colors |", report.failures.length, "failures");
  if (report.failures.length) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fileURLToPath(new URL("file://" + process.argv[1]))) {
  const [command = "check", ...args] = process.argv.slice(2);
  if (command === "check" && !args.length) verify();
  else if (command === "test") {
    let browser = "chromium";
    let out;
    while (args.length) {
      const key = args.shift();
      if (key === "--browser" && args.length) browser = args.shift();
      else if (key === "--out" && args.length) out = args.shift();
      else throw new Error("Unknown or incomplete option: " + key);
    }
    await run(browser, out);
  } else throw new Error("Usage: node tools/surface-engine.mjs check | test [--browser chromium|webkit|firefox] [--out FILE]");
}
