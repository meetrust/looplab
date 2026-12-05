import { writeFileSync } from "node:fs";
import { experimentV2JsonSchema } from "../src/schema-v2.ts";

const output = new URL("../../../python/src/looplab/experiment-bundle-v2.schema.json", import.meta.url);
writeFileSync(output, JSON.stringify(experimentV2JsonSchema(), null, 2) + "\n");
console.log(`wrote ${output.pathname}`);
