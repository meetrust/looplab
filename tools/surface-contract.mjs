import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { verifyRaw } from "./surface-raw-assertions.mjs";
import { installSurfaceEngine, runSurfaceEngine } from "./surface-runtime.mjs";

const issueKey = (issue) => (typeof issue === "string" ? issue : `${issue.ruleId}:${issue.verdict}:${issue.a ?? "-"}->${issue.b ?? "-"}`);
const reasonsByLabel = (items) => Object.fromEntries(items.map(({ label, reason }) => [label, reason]));

// Keep hand-authored expectations independent of the fully normalized Golden.
function checkExpectation(expected, actual) {
  assert.equal(actual.status, expected.status, "Status");
  for (const key of ["statusReason", "mode"]) {
    if (key in expected) assert.equal(actual[key], expected[key], key);
  }
  if ("issues" in expected) {
    assert.deepEqual((actual.issues ?? []).map(issueKey).sort(), [...expected.issues].sort(), "Issue keys");
  }
  if ("surfaces" in expected) {
    assert.deepEqual((actual.surfaces ?? []).map((s) => s.label).sort(), [...expected.surfaces].sort(), "Surface labels");
  }
  if ("excluded" in expected) {
    const reasons = reasonsByLabel(actual.excluded ?? []);
    for (const [label, reason] of Object.entries(expected.excluded)) assert.equal(reasons[label], reason, label);
  }
  if ("unclassified" in expected) assert.deepEqual(reasonsByLabel(actual.unclassified ?? []), expected.unclassified);
  if ("diagnostics" in expected) {
    const actualDiagnostics = new Set((actual.diagnostics ?? []).map((d) => `${d.ruleId}:${d.verdict}:${d.label}`));
    for (const key of expected.diagnostics) assert.ok(actualDiagnostics.has(key), `Missing diagnostic: ${key}`);
  }
  if ("scopes" in expected) {
    assert.equal((actual.scopes ?? []).length, expected.scopes.length, "Nested scope count");
    expected.scopes.forEach((scope, i) => checkExpectation(scope, actual.scopes[i]));
  }
}

function html(styles, fixture) {
  const theme = fixture.theme ? ` data-theme="${fixture.theme}"` : "";
  return `<!doctype html><html${theme}><head><meta charset="utf-8"><style>${styles[fixture.style]}</style></head><body><main>${fixture.html}</main></body></html>`;
}

function saveReport(path, record) {
  if (path) writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
}

export async function runSurfaceContract({ lock, manifest, fixtures, golden }, browserName, out, rawOut) {
  const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
  const playwright = require("@playwright/test");
  assert.ok(["chromium", "firefox", "webkit"].includes(browserName), `Unsupported browser: ${browserName}`);
  const launch = browserName === "chromium" && process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {};
  const browser = await playwright[browserName].launch(launch);
  const metadata = {
    source: lock.source,
    engineSha256: manifest.files["engine.js"],
    browser: `${browserName} ${browser.version()}`,
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    playwright: require("@playwright/test/package.json").version,
  };
  const report = {
    ...metadata,
    cases: {},
    caseChecks: {},
    judge: [],
    declaredJudge: [],
    colors: [],
    failures: [],
  };
  const rawReport = { ...metadata, cases: {}, fallbackCases: {} };
  const contexts = new Map();
  const capture = async (id, check, run) => {
    try {
      await run();
      return true;
    } catch (error) {
      report.failures.push({ id, check, error: String(error.stack ?? error) });
      console.error(`FAIL ${id} (${check}) ${String(error)}`);
      return false;
    }
  };

  try {
    for (const fixture of fixtures.cases) {
      const { id, dpr = 1 } = fixture;
      const checks = { scan: false, manual: false, golden: false, raw: false, visibilityFallback: null };
      report.caseChecks[id] = checks;
      let page;
      try {
        checks.scan = await capture(id, "scan", async () => {
          if (!contexts.has(dpr)) contexts.set(dpr, await browser.newContext({ deviceScaleFactor: dpr }));
          page = await contexts.get(dpr).newPage();
          await page.setViewportSize(fixture.viewport);
          await page.setContent(html(fixtures.styles, fixture));
          const actualDpr = await page.evaluate(() => window.devicePixelRatio);
          assert.equal(actualDpr, dpr, "Fixture device pixel ratio");
          const { raw, normalized } = await runSurfaceEngine(page, fixture.options, { normalize: true });
          assert.ok(normalized, "Shared adapter did not normalize the fixture");
          assert.equal(raw.mode, fixture.options.mode ?? "strict", "Scan mode");
          report.cases[id] = normalized;
          rawReport.cases[id] = raw;
        });
        if (!checks.scan) continue;
        const normalized = report.cases[id];
        const raw = rawReport.cases[id];
        checks.manual = await capture(id, "hand-authored expectation", () => checkExpectation(fixture.expect, normalized));
        checks.golden = await capture(id, "normalized Golden", () => assert.deepEqual(normalized, golden[id]));
        checks.raw = await capture(id, "raw schema and evidence", async () => {
          const errors = await verifyRaw(page, fixture, raw);
          assert.deepEqual(errors, [], errors.join("\n"));
        });
        if (fixture.fallbackToo) {
          checks.visibilityFallback = await capture(id, "visibility fallback", async () => {
            const alternate = await runSurfaceEngine(page, fixture.options, { normalize: true, forceVisibilityFallback: true });
            rawReport.fallbackCases[id] = alternate.raw;
            assert.equal(alternate.raw.options.forceVisibilityFallback, true, "Compatibility path was not selected");
            assert.deepEqual(alternate.normalized, normalized, "Visibility fallback changes the normalized result");
            const errors = await verifyRaw(page, fixture, alternate.raw);
            assert.deepEqual(errors, [], errors.join("\n"));
          });
        }
        if (Object.values(checks).every((check) => check !== false)) {
          console.log(`PASS contract ${id} (${raw.mode}/${raw.status})`);
        }
      } finally {
        if (page) await page.close();
      }
    }

    const page = await browser.newPage();
    await page.setContent("<main></main>");
    await installSurfaceEngine(page);
    for (const [index, row] of fixtures.judge.entries()) {
      await capture(`judge:${index}`, "ordinary threshold", async () => {
        const { gap, relation, axis, focusable } = row;
        const actual = await page.evaluate((input) => globalThis.TightSurfaceSurfaceEngine.judge(input), {
          gap,
          relation,
          axis,
          focusable,
        });
        report.judge.push({ ...row, got: actual.verdict });
        assert.equal(actual.verdict, row.verdict);
      });
    }
    for (const [index, row] of fixtures.declaredJudge.entries()) {
      await capture(`declaredJudge:${index}`, "declared threshold", async () => {
        const { gap, target, floor } = row;
        const actual = await page.evaluate((input) => globalThis.TightSurfaceSurfaceEngine.judgeDeclaredGap(input), { gap, target, floor });
        report.declaredJudge.push({ ...row, got: actual });
        assert.equal(actual.verdict, row.verdict);
      });
    }
    for (const [index, row] of fixtures.colors.entries()) {
      await capture(`color:${index}`, "color alpha", async () => {
        const actual = await page.evaluate((color) => globalThis.TightSurfaceSurfaceEngine.colorAlpha(color), row.color);
        report.colors.push({ ...row, got: actual });
        if (row.alpha === null) assert.equal(actual, null);
        else assert.ok(typeof actual === "number" && Math.abs(actual - row.alpha) <= 0.01, `Alpha ${actual} != ${row.alpha}`);
      });
    }
  } finally {
    await browser.close();
    saveReport(out, report);
    saveReport(rawOut, rawReport);
  }

  const passedFixtures = Object.values(report.caseChecks).filter((checks) =>
    Object.values(checks).every((check) => check !== false),
  ).length;
  console.log(
    `${report.browser} | ${passedFixtures}/${Object.keys(report.caseChecks).length} pages | ${report.judge.length} ordinary thresholds | ${report.declaredJudge.length} declared thresholds | ${report.colors.length} colors | ${Object.keys(rawReport.fallbackCases).length} compatibility scans | ${report.failures.length} failures`,
  );
  if (report.failures.length) process.exitCode = 1;
  return report;
}
