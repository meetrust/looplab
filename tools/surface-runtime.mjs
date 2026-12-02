import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { engineSha256, versions } from "./surface-source.mjs";

export { engineSha256 };
export const surfaceEnginePath = fileURLToPath(new URL("./surface/engine.js", import.meta.url));
const bytes = readFileSync(surfaceEnginePath);
assert.equal(createHash("sha256").update(bytes).digest("hex"), engineSha256, "Browser engine SHA-256 differs");
const engine = bytes.toString("utf8");
const runtimeVersions = {
  schemaVersion: versions.schemaVersion,
  engineVersion: versions.engineVersion,
  ruleSetVersion: versions.ruleSetVersion,
};

export async function installSurfaceEngine(page) {
  assert.equal(await page.evaluate(engine), versions.engineVersion, "Engine installation version differs");
  const api = await page.evaluate(() => {
    const { schemaVersion, engineVersion, ruleSetVersion } = globalThis.TightSurfaceSurfaceEngine;
    return { schemaVersion, engineVersion, ruleSetVersion };
  });
  assert.deepEqual(api, runtimeVersions, "Browser API versions differ");
}

export async function runSurfaceEngine(page, options, { normalize = false, forceVisibilityFallback = false } = {}) {
  assert.ok(options && typeof options === "object", "Explicit scan options required");
  await installSurfaceEngine(page);
  const output = await page.evaluate(({ opts, normalize }) => {
    const api = globalThis.TightSurfaceSurfaceEngine;
    const raw = api.scan(opts);
    return { raw, normalized: normalize ? api.normalize(raw) : null };
  }, { opts: forceVisibilityFallback ? { ...options, forceVisibilityFallback: true } : options, normalize });
  for (const [key, version] of Object.entries(runtimeVersions)) {
    assert.equal(output.raw[key], version, `Actual scan ${key} differs`);
  }
  return output;
}
