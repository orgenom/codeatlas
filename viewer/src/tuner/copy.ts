// What "Copy picks" puts on the clipboard. The usual copy is only what differs from what ships, grouped by knob
// set with the file and the object it is pasted into, written as the object's own fields so a line can be pasted
// straight in. "Copy all" writes every row of every set; the JSON form is for scripts.
import { KNOB_SETS, ROWS, same, type KnobSet, type Row, type Value } from "./rows";

const literal = (value: unknown): string => (typeof value === "string" ? JSON.stringify(value) : String(value));

function block(set: KnobSet, rows: Row[], value: (row: Row) => unknown): string {
  const lines = [`// ${set.label}: ${set.file} (${set.constName}, the "${set.name}" knobs)`];
  for (const row of rows) {
    const now = value(row);
    lines.push(`  ${row.field}: ${literal(now)},${same(now, row.picked) ? "" : ` // ships as ${literal(row.picked)}`}`);
  }
  return lines.join("\n");
}

/** The rows whose value differs from the shipped pick, by knob set, in the table's order. */
export function changedBySet(value: (row: Row) => unknown, rows: Row[] = ROWS): Map<KnobSet, Row[]> {
  const out = new Map<KnobSet, Row[]>();
  for (const row of rows) {
    if (same(value(row), row.picked)) continue;
    const list = out.get(row.set) ?? [];
    list.push(row);
    out.set(row.set, list);
  }
  return out;
}

/** Only what differs from the shipped picks. Empty when nothing does. */
export function copyChanged(value: (row: Row) => unknown, rows: Row[] = ROWS): string {
  const changed = changedBySet(value, rows);
  if (!changed.size) return "";
  return [...changed].map(([set, list]) => block(set, list, value)).join("\n\n") + "\n";
}

/** Every row of every set, changed or not. */
export function copyAll(value: (row: Row) => unknown, rows: Row[] = ROWS): string {
  return KNOB_SETS.map((set) => {
    const list = rows.filter((row) => row.set === set);
    return list.length ? block(set, list, value) : "";
  })
    .filter(Boolean)
    .join("\n\n") + "\n";
}

/** Every row's value as JSON, by knob name and field. */
export function copyJson(value: (row: Row) => unknown, rows: Row[] = ROWS): string {
  const out: Record<string, Record<string, Value>> = {};
  for (const row of rows) (out[row.knob] ??= {})[row.field] = value(row) as Value;
  return JSON.stringify(out, null, 2);
}
