// 导出实验数据 JSON Schema 到 fixtures/schema/（Python 端校验同一份文件）
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { experimentJsonSchema } from "../src/schema.ts";

const out = resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/schema/experiment-bundle.schema.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(experimentJsonSchema(), null, 2) + "\n");
console.log(`wrote ${out}`);
