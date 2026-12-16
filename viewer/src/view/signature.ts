// A short fingerprint of what a frame draws, for the tuner page: two frames with the same signature put the
// same shapes, with the same params, in the same places, with the same routes. The tuner composes a frame per
// option of a row (`debug().probe()`) and compares signatures, so a row whose options all draw alike on this
// map is tagged "same here" without drawing anything.
//
// It covers the frame only. A knob a shape's builder reads while it builds (a trace's lane width, say) leaves
// the frame alone; the tuner's row registry says which shapes such a knob reaches (tuner/rows.ts `builders`).
import type { Frame } from "./compose";

/** Places are rounded to this many decimals, so a float's last digit does not count as a change. */
const PLACES = 3;

const round = (v: number) => (Number.isFinite(v) ? +v.toFixed(PLACES) : v);
const vec = (v: readonly number[]) => v.map(round).join(",");

/** Two 32-bit FNV-1a hashes of different seeds, as one hex string: collisions are not a worry at map sizes. */
export class Hasher {
  private a = 0x811c9dc5;
  private b = 0x01000193 ^ 0x5bd1e995;

  add(text: string): this {
    let { a, b } = this;
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      a = Math.imul(a ^ c, 0x01000193);
      b = Math.imul(b ^ c, 0x0100019d);
    }
    // A separator, so ["ab", "c"] and ["a", "bc"] differ.
    this.a = Math.imul(a ^ 0x1f, 0x01000193);
    this.b = Math.imul(b ^ 0x1f, 0x0100019d);
    return this;
  }

  hex(): string {
    return (this.a >>> 0).toString(16).padStart(8, "0") + (this.b >>> 0).toString(16).padStart(8, "0");
  }
}

/** Params as a stable string: keys sorted, numbers rounded. */
function params(p: Record<string, unknown>): string {
  return Object.keys(p)
    .sort()
    .map((k) => {
      const v = p[k];
      return `${k}=${typeof v === "number" ? round(v) : typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`;
    })
    .join(";");
}

/** What else the frame draws (prints, rungs, x-ray floors): kind, key and the rest of its fields. */
function extra(e: Record<string, unknown>): string {
  return Object.keys(e)
    .filter((k) => k !== "ref")
    .sort()
    .map((k) => {
      const v = e[k];
      if (typeof v === "number") return `${k}=${round(v)}`;
      if (Array.isArray(v) && v.every((x) => typeof x === "number")) return `${k}=${vec(v as number[])}`;
      return `${k}=${typeof v === "object" && v !== null ? JSON.stringify(v) : String(v)}`;
    })
    .join(";");
}

/** A mark as a stable string: kind, colour, size, where it sits, its form, turn and swing, and how near it shows. */
function mark(m: Frame["marks"][number]): string {
  const on = "node" in m.on ? `${m.on.node}@${vec(m.on.offset)}` : `${m.on.edge}~${round(m.on.t)},${round(m.on.lift)},${round(m.on.side ?? 0)}${m.on.travel ? `>${m.on.travel.reversed ? "-" : "+"}${round(m.on.travel.speed)}` : ""}`;
  return `${m.kind}|${m.color}|${vec(m.size)}|${on}|${m.form ?? "box"}|${m.turn ? vec(m.turn) : ""}|${m.swing ?? ""}|${round(m.reach)}|${m.glass ? 1 : 0}`;
}

export interface SignatureParts {
  /** The whole fingerprint. */
  all: string;
  /** Looks only (shape and params), without places: a change here is a change of what things are drawn as. */
  looks: string;
  /** How many parts, areas, links with a route and other drawn things the frame has. */
  counts: { nodes: number; enclosures: number; routes: number; extras: number };
  /** Every shape name drawn, for the knobs a builder reads. */
  shapes: string[];
}

/** The fingerprint of a frame. */
export function frameSignature(frame: Pick<Frame, "nodes" | "enclosures" | "edges" | "extras" | "marks" | "starts">): SignatureParts {
  const all = new Hasher();
  const looks = new Hasher();
  const shapes = new Set<string>();
  let routes = 0;
  for (const n of frame.nodes) {
    shapes.add(n.look.shape);
    const look = `${n.id}|${n.look.shape}|${params(n.look.params)}`;
    looks.add(look);
    all.add(`n|${look}|${vec(n.center)}|${vec(n.size)}|${n.glass ? 1 : 0}`);
  }
  for (const e of frame.enclosures) {
    shapes.add(e.look.shape);
    const look = `${e.key}|${e.look.shape}|${params(e.look.params)}`;
    looks.add(look);
    all.add(`e|${look}|${vec(e.center)}|${vec(e.size)}|${e.depth ?? ""}|${e.terrace ?? ""}`);
  }
  for (const edge of frame.edges) {
    shapes.add(edge.look.shape);
    const look = `${edge.key}|${edge.look.shape}|${params(edge.look.params)}|${round(edge.bundle)}`;
    looks.add(look);
    if (edge.path) routes++;
    all.add(`l|${look}|${edge.path ? edge.path.map(vec).join("/") : "-"}`);
  }
  for (const e of frame.extras) all.add(`x|${extra(e as unknown as Record<string, unknown>)}`);
  // Marks by where they sit and what they look like, not only how many: moving notes off a part's front, a
  // lever to its foot or lamps onto the board behind it changes no count (view/partMarks.ts).
  for (const m of frame.marks) all.add(`k|${mark(m)}`);
  all.add(`m|${frame.marks.length}|s|${frame.starts.map((s) => `${s.id}${s.primary ? "+" : ""}`).join(",")}`);
  return {
    all: all.hex(),
    looks: looks.hex(),
    counts: { nodes: frame.nodes.length, enclosures: frame.enclosures.length, routes, extras: frame.extras.length },
    shapes: [...shapes].sort(),
  };
}
