// Write a synthetic atlas of about N modules, for scripts/perf.mjs and the like.
//   npm run bench:atlas -- 500 /tmp/synth-500.atlas.json
import { writeFileSync } from "node:fs";
import { synthAtlas } from "./synth";

const [count = "460", out = `synth-${count}.atlas.json`] = process.argv.slice(2);
writeFileSync(out, JSON.stringify(synthAtlas(Number(count)), null, 1));
console.log(`wrote ${out}`);
