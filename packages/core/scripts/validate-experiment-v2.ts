import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { MAX_BUNDLE_BYTES, parseExperimentBundleV2 } from "../src/schema-v2.ts";

function readBundle(path: string): string {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_BUNDLE_BYTES) throw new RangeError("expected a regular file within the bundle byte limit");
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const read = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (read === 0) break;
      offset += read;
    }
    if (offset !== stat.size) throw new RangeError("bundle size changed while reading");
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, offset));
  } finally {
    closeSync(fd);
  }
}

const [path, ...extra] = process.argv.slice(2);
if (!path || extra.length) {
  console.error("usage: node --experimental-strip-types packages/core/scripts/validate-experiment-v2.ts BUNDLE.json");
  process.exitCode = 2;
} else {
  try {
    const result = parseExperimentBundleV2(readBundle(path));
    if (result.ok) {
      const { data, trust } = result;
      console.log(
        JSON.stringify({
          schemaVersion: data.schemaVersion,
          bundleId: data.bundleId,
          trust,
          comparison: data.comparison.status,
          runs: data.runs.map(({ id, status }) => ({ id, status })),
        }),
      );
    } else {
      console.error(result.errors.join("\n"));
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "cannot read bundle");
    process.exitCode = 1;
  }
}
