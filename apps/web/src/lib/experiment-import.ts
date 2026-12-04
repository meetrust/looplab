import { type ExperimentBundle, parseExperimentBundle } from "@looplab/core/schema";
import { type ExperimentBundleV2, MAX_BUNDLE_BYTES, parseExperimentBundleV2 } from "@looplab/core/schema-v2";

export { MAX_BUNDLE_BYTES };

export type ImportResult =
  | { ok: true; version: 1; data: ExperimentBundle }
  | { ok: true; version: 2; data: ExperimentBundleV2 }
  | { ok: false; errors: string[] };

const MAX_DEPTH = 32;
const MAX_NODES = 1_000_000;
const MAX_ARRAY = 10_000;
const MAX_FIELDS = 64;
const MAX_LEGACY_ERRORS = 12;

function guardLegacyRaw(raw: string, input: unknown): void {
  const keys: (Set<string> | null)[] = [];
  let previous = "";
  for (const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:]/gsu)) {
    if (token === "{" || token === "[") {
      keys.push(token === "{" ? new Set() : null);
      if (keys.length > MAX_DEPTH) throw new RangeError("JSON 深度超限");
    } else if (token === "}" || token === "]") {
      keys.pop();
    } else if (token === ":" && previous.startsWith('"')) {
      const objectKeys = keys.at(-1);
      const key: string = JSON.parse(previous);
      if (objectKeys?.has(key)) throw new SyntaxError("重复 JSON 键");
      objectKeys?.add(key);
      if (objectKeys && objectKeys.size > MAX_FIELDS) throw new RangeError("JSON 对象字段数超限");
    }
    previous = token;
  }
  const pending = [input];
  let visited = 0;
  while (pending.length) {
    const value = pending.pop();
    if (++visited > MAX_NODES) throw new RangeError("JSON 节点数超限");
    if (typeof value === "number" && (!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value)))) {
      throw new RangeError("数值非有限或超出安全整数范围");
    }
    if (!value || typeof value !== "object") continue;
    const children: unknown[] = Object.values(value);
    if ((Array.isArray(value) && children.length > MAX_ARRAY) || visited + pending.length + children.length > MAX_NODES) {
      throw new RangeError("JSON 结构超限");
    }
    for (const child of children) pending.push(child);
  }
}

function legacyRoutingErrors(runs: ExperimentBundle["runs"]): string[] {
  const errors: string[] = [];
  for (const [index, { routing, config }] of runs.entries()) {
    if (errors.length === MAX_LEGACY_ERRORS) break;
    if (!routing) continue;
    const path = `runs.${index}.routing.load`;
    if (routing.load.length !== routing.layers.length) {
      errors.push(`${path}：路由负载行数必须与路由层数一致。`);
      continue;
    }
    const row = routing.load.findIndex((values) => values.length !== config.E);
    if (row !== -1) errors.push(`${path}.${row}：负载行必须包含 ${config.E} 个专家的份额。`);
  }
  return errors;
}

export function importExperimentJson(raw: string): ImportResult {
  try {
    if (raw.length > MAX_BUNDLE_BYTES || new TextEncoder().encode(raw).length > MAX_BUNDLE_BYTES) {
      return { ok: false, errors: ["JSON 文件大小超过 16 MiB"] };
    }
    let input: unknown;
    try {
      input = JSON.parse(raw);
    } catch {
      return { ok: false, errors: ["不是合法的 JSON"] };
    }
    if (input && typeof input === "object" && "schemaVersion" in input && input.schemaVersion === 2) {
      const result = parseExperimentBundleV2(raw);
      return result.ok ? { ok: true, version: 2, data: result.data } : result;
    }
    guardLegacyRaw(raw, input);
    const result = parseExperimentBundle(input);
    if (!result.ok) return result;
    const ids = new Set(result.data.runs.map((run) => run.id));
    if (ids.size !== result.data.runs.length) return { ok: false, errors: ["V1 Run ID 重复"] };
    const errors = legacyRoutingErrors(result.data.runs);
    if (errors.length) return { ok: false, errors };
    return { ok: true, version: 1, data: result.data };
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : "无法读取 JSON"] };
  }
}
