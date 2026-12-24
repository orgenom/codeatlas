// Export the viewer's tuner rows (viewer/src/tuner/rows.ts) as JSON for capture.mjs:
//   cd viewer && npx vite-node scripts/smart-tuner/rows-export.ts <out>/rows.json
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
const R = process.env.ROWS ?? fileURLToPath(new URL("../../src/tuner/rows.ts", import.meta.url));
const mod = await import(R);
const sets = mod.KNOB_SETS.map((s: any) => ({ name: s.name, label: s.label, about: s.about, file: s.file, constName: s.constName, layouts: s.layouts, apply: s.apply, probe: s.probe, shows: s.shows, builders: s.builders, picked: s.picked, rows: s.rows.map((r: any) => ({ ...r, options: mod.optionsOf(mod.ROWS.find((row: any) => row.id === `${s.name}.${r.field}`)) })) }));
writeFileSync(process.argv[2] ?? "rows.json", JSON.stringify(sets, null, 1));
console.log(sets.length, sets.reduce((n: number, s: any) => n + s.rows.length, 0));
