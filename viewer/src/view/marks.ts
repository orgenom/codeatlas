// Marks: the small things drawn on stations and belts that put the atlas's
// own content into the scene. Each stands for one piece of data and says so
// with its ref:
//
//   pip    one note, on the thing it explains, coloured by aspect; where it sits is the part-marks
//          knob's (view/partMarks.ts): today the front edge of the roof
//   crate  one flow that uses a belt: a short train parked on it, facing the way
//          the flow goes, one car per step of the flow (up to 6), the lead car lit
//   gate   a step that only happens under a condition, on the belt it arrives
//          by: a boom barrier down across the belt
//   port   one end of a belt, sized by how many links it carries
//   hatch  the door in the station's wall the belt's goods come out of
//   load   traffic on a belt (a pipe whose `flow` is set; a circuit's traces carry none): the way they face
//          is the flow; they move only at a rate something gave (`flow_speed`), else they stand still
//
// With no live data nothing here moves for ever: the owner's rule is that only short one-shot motion may play then.
//   spark  a publish on a boundary-jumping belt (an arc with a `rate`)
//
// They are worked out here as plain data so they can be tested without a
// browser. The scene draws them all as copies of one shape in a single call.
import type { World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import type { Bundle } from "./edges";
import { nearestVisible, type Visible } from "./visible";
import { notePlaces, PART_MARK } from "./partMarks";

export interface FrameMark {
  ref: DataRef;
  /** A label for tests and readers. Every mark is drawn as a small box; a plugin's layer may name its own. */
  kind: "pip" | "mast" | "crate" | "gate" | "port" | "hatch" | "lamp" | "switch" | "load" | "spark" | (string & {});
  color: string;
  size: Vec3;
  /**
   * Where it sits: on a station, offset from its centre, or along a belt from
   * 0 to 1, `side` across it (+ is to the right going along the belt).
   */
  on:
    | { node: string; offset: Vec3 }
    | { edge: string; t: number; lift: number; side?: number; travel?: { reversed: boolean; speed: number } };
  /** The unit shape it is a copy of (scene/marksLayer.ts). A centred box unless said. */
  form?: "box" | "post" | "arm";
  /** Turned about x, y and z, in radians. On a belt, z runs along the belt and x across it. */
  turn?: Vec3;
  /** Lifts and drops over and over, like a boom barrier; the value keeps neighbours out of step. */
  swing?: number;
  /** Drawn only when the camera is nearer than this, so the far view stays calm. */
  reach: number;
  /** Its owner is outside the focus. */
  glass: boolean;
}

/** One colour per aspect, as theme tokens. The panel uses the same ones. */
export const ASPECT_TOKENS: Record<string, string> = {
  why: "accent-1",
  how: "accent-3",
  when: "accent-6",
  rule: "warn",
  risk: "bad",
  history: "muted",
};

/**
 * Link shapes that carry no belt furniture (ports, hatches, crates): a
 * circuit's trace ends on its own legs.
 * A layout plugin adds its own link shape here.
 */
export const BARE_BELTS = new Set<string>(["trace"]);

export const REACH = { pip: 46, gate: 90, port: 70, hatch: 70, crate: Infinity, load: 60, spark: 120 };

/** A train car: a little longer than it is wide, so the train reads as one thing going one way. */
const CAR: Vec3 = [0.13, 0.11, 0.16];
const CAR_GAP = 0.04;
/** Most cars in a train: past this a flow is simply long. */
const MOST_CARS = 6;
/** Half a belt's width for each connector, at width 1, as connectorKit draws it on a factory floor. */
const HALF_WIDTH: Record<string, number> = { line: 0.04, arc: 0.054, pipe: 0.1 };

interface Station {
  id: string;
  size: Vec3;
  glass: boolean;
}

interface Belt {
  key: string;
  glass: boolean;
  color: string;
  bundle: number;
  /** Length of its route, when it has one, so a train's cars keep their spacing on any belt. */
  length?: number;
  /** The connector shape and its params, for the marks that depend on them (loads, sparks). */
  shape?: string;
  params?: Record<string, string | number | boolean>;
}

const LOAD = 0.1;
/** Most loads or sparks on one belt: past this the rate shows as speed only. */
const MOST_TRAFFIC = 6;

export interface MarkInput {
  world: World;
  visible: Visible;
  stations: Station[];
  belts: Belt[];
  bundles: Bundle[];
  /** The flow being played, whose crates are lit. */
  flow: string | null;
}

/** The flows that use each drawn belt, with the first step of each that does. */
export function flowsOnBelts(world: World, bundles: Bundle[], visible: Visible): Map<string, { flow: string; step: number; reversed: boolean; condition: boolean }[]> {
  const out = new Map<string, { flow: string; step: number; reversed: boolean; condition: boolean }[]>();
  // Only the links a flow runs along are looked up. A map with no flows, or a huge one with a few, skips the rest.
  const used = world.keep("flow-links", () => {
    const via = new Set<number>();
    for (const flow of world.flows) for (const step of flow.steps) if (step.via != null) via.add(step.via);
    return via;
  });
  if (!used.size) return out;
  const byRel = new Map<number, string>();
  for (const bundle of bundles) for (const rel of bundle.rels) if (used.has(rel)) byRel.set(rel, bundle.key);
  const bundleOf = new Map(bundles.map((b) => [b.key, b]));
  for (const flow of world.flows) {
    flow.steps.forEach((step, i) => {
      const key = step.via != null ? byRel.get(step.via) : undefined;
      if (!key) return;
      const at = nearestVisible(world, visible, step.at);
      const list = out.get(key) ?? [];
      out.set(key, list);
      // The step ends at `at`. If that is the belt's own start, the flow runs against the belt.
      list.push({ flow: flow.id, step: i + 1, reversed: bundleOf.get(key)!.a === at, condition: Boolean(step.raw.condition) });
    });
  }
  return out;
}

// --- marks kept from one frame to the next ----------------------------------
//
// A big map has a quarter of a million marks and a click changes none of them
// but whether their owner is in focus. So each owner's marks are kept, and
// handed out again as the same objects while what they were made from is the
// same. Only `glass` is set again. The scene sees the same objects and keeps
// what it worked out for them (scene/marksLayer.ts).

interface KeptStation {
  size: Vec3;
  notes: unknown;
  /** The part-marks choices the tiles were placed by. */
  style: string;
  glass: boolean;
  marks: FrameMark[];
}
interface KeptBelt {
  color: string;
  bundle: number;
  length: number | undefined;
  shape: string | undefined;
  params: unknown;
  uses: string;
  flow: string | null;
  glass: boolean;
  marks: FrameMark[];
}
interface Kept {
  theme: unknown;
  stations: Map<string, KeptStation>;
  belts: Map<string, KeptBelt>;
}
const keptByWorld = new WeakMap<World, Kept>();

export function composeMarks(input: MarkInput): FrameMark[] {
  const { world, stations, belts } = input;
  const tokens = world.theme.tokens;
  const ink = tokens.ink ?? "#ffffff";
  const marks: FrameMark[] = [];
  const before = keptByWorld.get(world);
  const old = before && before.theme === world.theme ? before : null;
  const kept: Kept = { theme: world.theme, stations: new Map(), belts: new Map() };
  keptByWorld.set(world, kept);

  // Pips: one tile per note, placed by the part-marks knob (today: rows along the front edge of the roof).
  const style = `${PART_MARK.notes}:${PART_MARK.near}`;
  for (const station of stations) {
    const notes = world.entities.get(station.id)?.raw.notes ?? [];
    if (!notes.length) continue;
    const was = old?.stations.get(station.id);
    if (was && was.size === station.size && was.notes === notes && was.style === style) {
      if (was.glass !== station.glass) {
        was.glass = station.glass;
        for (const mark of was.marks) mark.glass = station.glass;
      }
      for (const mark of was.marks) marks.push(mark);
      kept.stations.set(station.id, was);
      continue;
    }
    const from = marks.length;
    const frameInk = mixHex(tokens.muted ?? "#888888", ink, 0.4);
    for (const place of notePlaces(PART_MARK.notes, notes.map((n) => n.aspect), station.size)) {
      marks.push({
        ref: { type: "entity", id: station.id, part: "pip", index: place.index },
        // A mast's pole carries the first note's ref (a click reads it) but is not a note tile itself.
        kind: place.frame ? "mast" : "pip",
        color: place.frame ? frameInk : (tokens[ASPECT_TOKENS[notes[place.index]!.aspect ?? ""] ?? "ink"] ?? ink),
        size: place.size,
        ...(place.form ? { form: place.form } : {}),
        on: { node: station.id, offset: place.offset },
        reach: REACH.pip * PART_MARK.near,
        glass: station.glass,
      });
    }
    kept.stations.set(station.id, { size: station.size, notes, style, glass: station.glass, marks: marks.slice(from) });
  }

  const uses = flowsOnBelts(world, input.bundles, input.visible);
  for (const belt of belts) {
    const users = uses.get(belt.key);
    const usesKey = users ? users.map((u) => `${u.flow}:${u.step}:${u.reversed ? 1 : 0}${u.condition ? 1 : 0}`).join() : "";
    // Which flow plays only matters to a belt a flow runs on.
    const playing = users ? input.flow : null;
    const was = old?.belts.get(belt.key);
    if (was && was.color === belt.color && was.bundle === belt.bundle && was.length === belt.length && was.shape === belt.shape && was.params === belt.params && was.uses === usesKey && was.flow === playing) {
      if (was.glass !== belt.glass) {
        was.glass = belt.glass;
        // A crate of the flow being played stays lit on a glass belt.
        for (const mark of was.marks) mark.glass = belt.glass && !(mark.kind === "crate" && mark.ref.flow === input.flow);
      }
      for (const mark of was.marks) marks.push(mark);
      kept.belts.set(belt.key, was);
      continue;
    }
    const from = marks.length;
    const half = (HALF_WIDTH[belt.shape ?? ""] ?? 0.06) * Number(belt.params?.width ?? 1) * belt.bundle;
    // Ports: where the belt leaves one station and enters the other. Where it
    // leaves, a hatch in the station's wall is the door the goods come out of.
    const port = 0.15 * belt.bundle;
    // A trace has no door to come out of: it ends on a leg in its own colour, which the trace draws (circuit/trace.ts).
    // A belt that draws its own ends (`ends: "own"`, the factory's rollers) gets no port or hatch either, but keeps its goods.
    for (const end of BARE_BELTS.has(belt.shape ?? "") || belt.params?.ends === "own" ? [] : (["a", "b"] as const)) {
      const out = end === "a";
      const color = out ? mixHex(belt.color, ink, 0.55) : mixHex(belt.color, "#000000", 0.35);
      const t = out ? 0 : 1;
      marks.push({
        ref: { type: "edge", id: belt.key, part: "port", end },
        kind: "port",
        color,
        size: [port, 0.07, port],
        on: { edge: belt.key, t, lift: 0.02 },
        reach: REACH.port,
        glass: belt.glass,
      });
      // The hatch the goods come out by: a dark door in the wall, framed in the port's colour.
      if (!out) continue;
      const door = Math.max(0.16, half * 2 + 0.06);
      const tall = Math.max(0.2, door * 0.9);
      marks.push({
        ref: { type: "edge", id: belt.key, part: "port", end },
        kind: "hatch",
        color: mixHex(belt.color, "#000000", 0.55),
        size: [door, tall, 0.02],
        on: { edge: belt.key, t, lift: tall / 2 - 0.01 },
        reach: REACH.hatch,
        glass: belt.glass,
      });
    }

    const steps = uses.get(belt.key) ?? [];
    // Crates: one per flow, however many of its steps cross this belt.
    const perFlow = new Map<string, (typeof steps)[number]>();
    for (const step of steps) if (!perFlow.has(step.flow)) perFlow.set(step.flow, step);
    let slot = 0;
    const length = Math.max(0.5, belt.length ?? 3);
    for (const use of perFlow.values()) {
      const lit = input.flow === use.flow;
      // The flow being read has no train: its step travels as a comet (live/beads.ts), the one thing that moves.
      // On a board the other flows have none either: what moves there is live traffic alone.
      // A belt may ask for no trains (`goods: "none"`) or one tote per flow (`goods: "tote"`).
      const goods = belt.params?.goods;
      if (lit || BARE_BELTS.has(belt.shape ?? "") || goods === "none") continue;
      const head = (slot++ + 0.5) / perFlow.size;
      const cars = goods === "tote" ? 1 : Math.max(1, Math.min(MOST_CARS, world.flows.find((f) => f.id === use.flow)?.steps.length ?? 1));
      const body = mixHex(belt.color, ink, 0.45);
      const lead = mixHex(belt.color, ink, 0.8);
      for (let car = 0; car < cars; car++) {
        marks.push({
          ref: { type: "edge", id: belt.key, part: "crate", flow: use.flow, index: use.step },
          kind: "crate",
          color: car === 0 ? lead : body,
          size: CAR,
          // Each car trails the one in front by its own length and a small gap, whatever the belt's length.
          on: { edge: belt.key, t: head - (car * (CAR[2] + CAR_GAP)) / length, lift: CAR[1] / 2 + 0.03, travel: { reversed: use.reversed, speed: 0 } },
          reach: REACH.crate,
          glass: belt.glass,
        });
      }
    }
    // Loads: a live belt's traffic. More and faster as the call rate rises.
    const params = belt.params ?? {};
    const flow = String(params.flow ?? "none");
    // A trace carries no stand-in traffic: on a board, movement means real calls (live/beads.ts).
    if (belt.shape === "pipe" && (flow === "forward" || flow === "both")) {
      // Loads move only at a rate something gave (`flow_speed`); otherwise they stand on the belt, pointing the way.
      const given = Number(params.flow_speed);
      const rate = Number.isFinite(given) && given > 0 ? given : 0;
      const count = Math.max(1, Math.min(MOST_TRAFFIC, Math.round(Math.max(1, rate) * 2)));
      for (let i = 0; i < count; i++) {
        const back = flow === "both" && i % 2 === 1;
        marks.push({
          ref: { type: "edge", id: belt.key, part: "load" },
          kind: "load",
          color: mixHex(belt.color, ink, 0.12),
          size: [LOAD, LOAD * 0.5, LOAD],
          on: { edge: belt.key, t: (i + 0.25) / count, lift: 0.075, travel: { reversed: back, speed: rate } },
          reach: REACH.load,
          glass: belt.glass,
        });
      }
    }
    // Sparks: each publish across a boundary, at the publish rate.
    const publish = Number(params.rate ?? 0);
    if (belt.shape === "arc" && publish > 0) {
      const count = Math.max(1, Math.min(MOST_TRAFFIC, Math.round(publish * 2)));
      for (let i = 0; i < count; i++) {
        marks.push({
          ref: { type: "edge", id: belt.key, part: "spark" },
          kind: "spark",
          color: mixHex(tokens.warn ?? "#ffc857", "#ffffff", 0.35),
          size: [0.07, 0.07, 0.07],
          on: { edge: belt.key, t: i / count, lift: 0.09, travel: { reversed: false, speed: 1.6 + publish * 0.4 } },
          reach: REACH.spark,
          glass: belt.glass,
        });
      }
    }

    // Gates: a post on the belt for each step that only happens sometimes.
    const gated = steps.filter((s) => s.condition);
    // Gates: a boom barrier across the belt for each step that only happens
    // sometimes. Its post stands beside the belt; the striped arm lifts and drops.
    gated.forEach((use, i) => {
      const ref: DataRef = { type: "step", id: use.flow, part: "gate", index: use.step, flow: use.flow };
      const t = 0.5 + (i - (gated.length - 1) / 2) * 0.08;
      const post = half + 0.06;
      const tall = 0.3;
      marks.push({
        ref,
        kind: "gate",
        color: tokens.warn ?? "#ffc857",
        size: [0.06, tall, 0.06],
        form: "post",
        on: { edge: belt.key, t, lift: -0.02, side: post },
        reach: REACH.gate,
        glass: belt.glass,
      });
      marks.push({
        ref,
        kind: "gate",
        color: mixHex(tokens.warn ?? "#ffc857", ink, 0.35),
        size: [post * 2 + 0.06, 0.035, 0.035],
        form: "arm",
        // The arm reaches back across the belt from the top of its post.
        // Down across the belt: nothing says how often the step happens, so the boom does not swing.
        turn: [0, Math.PI, 0],
        on: { edge: belt.key, t, lift: tall - 0.04, side: post },
        reach: REACH.gate,
        glass: belt.glass,
      });
    });
    kept.belts.set(belt.key, { color: belt.color, bundle: belt.bundle, length: belt.length, shape: belt.shape, params: belt.params, uses: usesKey, flow: playing, glass: belt.glass, marks: marks.slice(from) });
  }
  return marks;
}
