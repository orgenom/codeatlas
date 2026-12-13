// The sky skin: what each thing in the atlas becomes in the Constellation layout.
//
// It maps the shape the atlas's style rules chose, as the circuit skin does,
// so an atlas that deliberately draws something another way keeps its meaning:
//
//   block, pebble -> star          drum, shelf -> planet (ringed)
//   gate          -> portal        orb         -> fargalaxy
//   figure        -> station       beacon      -> nova
//   hub           -> blackhole     tablet      -> moon
//   a closed container             -> cluster, one small star per thing inside
//   a part most of the map uses    -> beacon (its links are not drawn: view/rails.ts)
//   an open container              -> nebula, in its top area's hue
//   the frame (lone root at top)   -> galaxy, the disc everything sits on
//   line, arc, pipe                -> starstream
//
// Colour is a star chart's temperature by kind (endpoints blue-white, code
// white to pale yellow, datastores orange, outside services red, people cyan).
// A colour a lens or a facet set is kept. Size and brightness (`mag`) come from
// how big the atlas says the part is, against the rest of the map.
import type { EntityNode, World } from "../atlas/world";
import { hash } from "../layout/random";
import type { EntityLook, Look } from "../style/looks";
import type { Skin } from "../style/skins";
import { mixHex } from "../style/themes";
import { shapes, type NodeShape } from "../shapes/types";
import { railsOf } from "../view/rails";

const BODY: Record<string, string> = {
  block: "star",
  pebble: "star",
  drum: "planet",
  shelf: "planet",
  gate: "portal",
  orb: "fargalaxy",
  figure: "station",
  beacon: "nova",
  hub: "blackhole",
  tablet: "moon",
};

/** A star chart's colours, by the shape the atlas gave (which says the kind). */
const TEMPERATURE: Record<string, string> = {
  gate: "#b8d4ff",
  drum: "#ffad5e",
  shelf: "#ffc27a",
  orb: "#ff7a6a",
  figure: "#7ee8f0",
  tablet: "#d9dde6",
  hub: "#f4f1ff",
  beacon: "#fff6e8",
};
/** Code: white to pale yellow, a little different per part, so a cluster of stars is not one flat colour. */
const CODE = ["#fff4dc", "#fff8ec", "#ffefcf", "#f7f3ff", "#ffe9c2"];

/** One hue per top area, in turn. */
const HUES = [0.58, 0.08, 0.78, 0.33, 0.95, 0.13, 0.5, 0.68, 0.0, 0.25, 0.86, 0.43];

const unit = (text: string) => hash(text) / 4294967296;

function hsl(h: number, s: number, l: number): string {
  h = ((h % 1) + 1) % 1;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return `#${[f(0), f(8), f(4)].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

interface Sky {
  stamp: string;
  /** The lone containers that wrap the map, outermost first. The last is the galaxy. */
  frames: string[];
  /** Each top area's hue. */
  hue: Map<string, number>;
  /** Smallest and largest log size of a part, for brightness. */
  lo: number;
  hi: number;
}
const skies = new WeakMap<World, Sky>();

function skyOf(world: World): Sky {
  const stamp = `${world.revision}|${world.entities.size}`;
  const kept = skies.get(world);
  if (kept?.stamp === stamp) return kept;
  const frames: string[] = [];
  let tops: readonly string[] = world.roots;
  while (tops.length === 1 && world.entities.get(tops[0]!)!.children.length) {
    frames.push(tops[0]!);
    tops = world.entities.get(tops[0]!)!.children;
  }
  const hue = new Map(tops.map((id, k) => [id, HUES[k % HUES.length]! + Math.floor(k / HUES.length) * 0.04]));
  let [lo, hi] = [Infinity, -Infinity];
  for (const entity of world.entities.values()) {
    if (entity.children.length) continue;
    const v = volumeOf(entity.look);
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const sky = { stamp, frames, hue, lo, hi };
  skies.set(world, sky);
  return sky;
}

function volumeOf(look: Look): number {
  const shape = shapes.get(look.shape) as NodeShape | undefined;
  if (shape?.category !== "node") return 0;
  const [w, h, d] = shape.bounds(look.params);
  return Math.log(1 + w * h * d);
}

/** The top area a thing is in (itself when it is one). */
function areaOf(entity: EntityNode, world: World, sky: Sky): string | null {
  for (let at: string | null = entity.id; at; at = world.entities.get(at)?.parent ?? null) if (sky.hue.has(at)) return at;
  return null;
}

/** An area's hue as a colour, lighter for a nebula. */
export function areaColor(entity: EntityNode, world: World): string {
  const sky = skyOf(world);
  const area = areaOf(entity, world, sky);
  return area ? hsl(sky.hue.get(area)!, 0.7, 0.6) : "#8fb4ff";
}

function countInside(entity: EntityNode, world: World): number {
  let n = 0;
  const walk = (id: string) => {
    for (const child of world.entities.get(id)!.children) {
      n++;
      walk(child);
    }
  };
  walk(entity.id);
  return n;
}

export const skySkin: Skin = {
  entity(look, entity, world): EntityLook {
    const sky = skyOf(world);
    const label = look.expanded.params.label ?? "always";
    const frame = sky.frames.includes(entity.id);
    const expanded: Look = frame
      ? { shape: "galaxy", requested: null, params: { color: "#ffd9a0", label: "never", padding: 0.6 } }
      : { shape: "nebula", requested: null, params: { color: areaColor(entity, world), label, padding: 0.3, seed: +unit(entity.id).toFixed(3) } };
    // A colour a lens or a facet set is kept; the atlas's own colour gives way to the chart's.
    const own = look.params.color === entity.look.params.color;
    const color = (fallback: string) => (own ? fallback : String(look.params.color ?? fallback));

    if (entity.children.length) {
      const count = countInside(entity, world);
      return { shape: "cluster", requested: look.requested, params: { ...look.params, color: color(mixHex(areaColor(entity, world), "#fff3dd", 0.45)), count: Math.min(120, count), seed: +unit(entity.id).toFixed(3) }, expanded };
    }
    const body = BODY[look.shape];
    if (!body) return { ...look, expanded };
    const v = volumeOf(entity.look);
    const mag = sky.hi > sky.lo ? +((v - sky.lo) / (sky.hi - sky.lo)).toFixed(2) : 0.5;
    const tone = TEMPERATURE[look.shape] ?? CODE[hash(entity.id) % CODE.length]!;
    const params: Look["params"] = { ...look.params, color: color(tone), mag, phase: +(Math.floor(unit(entity.id) * 8) / 8).toFixed(3) };
    // Something a large share of the map links to is a beacon: no wires to it, a corona instead.
    const users = railsOf(world).get(entity.id);
    if (users != null) return { shape: "beacon-star", requested: look.requested, params: { ...params, users }, expanded };
    return { shape: body, requested: look.requested, params, expanded };
  },

  edge(look): Look {
    if (!["line", "arc", "pipe"].includes(look.shape)) return look;
    // `was` keeps the factory shape, so marks (live traffic) still know a pipe from a line.
    return { shape: "starstream", requested: look.requested, params: { ...look.params, color: mixHex(String(look.params.color ?? "#a9bce8"), "#a9bce8", 0.6), was: look.shape } };
  },
};
