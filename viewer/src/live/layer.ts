// What live data draws through the frame: things that change every couple of
// seconds, not every frame. Requests in flight and log sparks move every frame
// and are drawn by the overlay in beads.ts instead.
//
//   belt glow  a belt carrying live calls brightens with its traffic, and turns
//              red when more of its calls fail than the error threshold allows.
//              On a circuit the copper itself warms: dull where nothing has
//              passed in the window, brighter and hotter with the call rate
//   stand-ins  flow trains and the styled pulses on a belt step aside while live
//              is on, so that everything that moves is a real call. They come
//              back when a flow is played
//   meter      a bar on the floor in front of a station: its share of the
//              busiest station's traffic, green or red by its error share
//   ring       a red frame around the base of a station whose calls fail
//   issue      a red tile on the back of the roof per open error group
//   tank       beside anything with a level (disk used over its limit), a glass
//              column filled to that level
//   drift      a dashed arc between two things the code calls between but the
//              map has no link for
//
// One layer, "live", switched like the others. It is only offered while there
// is live data. A second switch, "realtime", makes the Time view rise by real
// time from recent traces instead of by order.
import type { World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import { RISE, riseTiming, type RiseStep } from "../structures/rise";
import { COPPER } from "../circuit/kit";
import { mixHex } from "../style/themes";
import { facets } from "../view/facets";
import { lookFeeds } from "../view/feeds";
import { layers, type FrameExtra, type LayerContext, type LayerOutput } from "../view/layers";
import type { FrameMark } from "../view/marks";
import { band, heatStep, onBelts, realLevels, rolled, stepTimes } from "./model";
import { live } from "./store";

const ISSUE = 0.15;
/** Copper carrying the most traffic on the map: lighter and yellower, as if hot. */
const HOT_COPPER = "#ffb84d";
/** Marks that stand in for traffic from the atlas alone: a train per recorded flow, pulses at a styled rate. */
const STAND_INS = ["crate", "load"];
const MAX_ISSUES = 5;

function compose(ctx: LayerContext): LayerOutput {
  const state = live.shown;
  if (!state) return {};
  const { world, boxes, tokens } = ctx;
  const w = live.window;
  const threshold = state.error_threshold ?? 0.01;
  const bad = tokens.bad ?? "#ff5c5c";
  const warn = tokens.warn ?? "#ffc857";
  const good = tokens.good ?? "#5ad19a";
  const glow = tokens["accent-1"] ?? "#6ea8fe";
  const glassOf = (glass: boolean, id: string) => glass && !(ctx.solid?.has(id) ?? false);
  const extras: FrameExtra[] = [];
  const marks: FrameMark[] = [];

  // Stations: meters, rings, issues, tanks.
  const numbers = new Map<string, ReturnType<typeof rolled>>();
  for (const [id, box] of boxes) if (box.station) numbers.set(id, rolled(world, state, id, w));
  // An open container is drawn as a floor, not a station: it keeps only its own level, as a tank at its edge.
  for (const [id, box] of boxes) {
    const level = state.entities[id]?.level;
    if (box.station || level == null) continue;
    extras.push(...tank(id, box, level, glassOf(box.glass, id), tokens));
  }
  const busiest = Math.max(0, ...[...numbers.values()].map((n) => n?.rate ?? 0));
  for (const [id, n] of numbers) {
    const box = boxes.get(id)!;
    const [x, y, z] = box.center;
    const [sw, sh, sd] = box.size;
    const glass = glassOf(box.glass, id);
    const opacity = glass ? 0.25 : 1;
    if (n && n.count > 0) {
      const share = busiest > 0 ? Math.log1p(n.rate) / Math.log1p(busiest) : 0;
      const hot = n.errors > threshold;
      const length = Math.max(0.06, sw * share);
      extras.push({
        kind: "box",
        key: `live:meter:${id}`,
        ref: { type: "entity", id, part: "meter" },
        center: [x - sw / 2 + length / 2, y - sh / 2 + 0.03, z + sd / 2 + 0.12],
        size: [length, 0.05, 0.08],
        color: hot ? bad : good,
        opacity,
      });
      if (hot) {
        // The frame thickens with the share that fails: 0.04 at the threshold, 0.12 when everything does.
        const t = 0.04 + 0.08 * Math.min(1, n.errors);
        const base = y - sh / 2 + t / 2;
        const sides: [string, Vec3, Vec3][] = [
          ["front", [x, base, z + sd / 2 + t / 2 + 0.02], [sw + 2 * t + 0.04, t, t]],
          ["back", [x, base, z - sd / 2 - t / 2 - 0.02], [sw + 2 * t + 0.04, t, t]],
          ["left", [x - sw / 2 - t / 2 - 0.02, base, z], [t, t, sd + 0.04]],
          ["right", [x + sw / 2 + t / 2 + 0.02, base, z], [t, t, sd + 0.04]],
        ];
        for (const [side, center, size] of sides) {
          extras.push({ kind: "box", key: `live:ring:${id}:${side}`, ref: { type: "entity", id, part: "ring" }, center, size, color: bad, opacity });
        }
      }
    }
    // Open error groups on the back of the roof.
    const inside = new Set([id, ...world.descendants(id)]);
    const issues = state.issues.map((issue, index) => ({ issue, index })).filter(({ issue }) => issue.entity && inside.has(issue.entity));
    issues.slice(0, MAX_ISSUES).forEach(({ index }, slot) => {
      marks.push({
        ref: { type: "entity", id, part: "issue", index },
        kind: "pip",
        color: bad,
        size: [ISSUE, 0.1, ISSUE],
        on: { node: id, offset: [sw / 2 - ISSUE / 2 - 0.04 - slot * (ISSUE + 0.05), sh / 2 + 0.05, -sd / 2 + ISSUE / 2 + 0.04] },
        reach: 90,
        glass,
      });
    });
    // A level: the entity's own, or the fullest thing inside a closed box.
    let level: number | null = null;
    for (const member of inside) {
      const l = state.entities[member]?.level;
      if (l != null) level = Math.max(level ?? 0, l);
    }
    // A drum draws the level in its own tank (the live look feed below sets it).
    if (level != null && !OWN_GAUGE.drum(ctx.lookOf?.(id).shape)) extras.push(...tank(id, box, level, glass, tokens));
  }

  // Belts: glow with traffic, red with failures. Colours move in steps so a belt is only rebuilt when its traffic really changes.
  const { belts, drift } = onBelts(world, ctx.visible, ctx.bundles, state, w);
  const edges = new Map<string, string>();
  const maxBelt = Math.max(0, ...[...belts.values()].map((b) => b.rate));
  const circuit = ctx.state.strategy === "circuit";
  const bundleOf = new Map(ctx.bundles.map((b) => [b.key, b]));
  for (const t of belts.values()) {
    const base = String(bundleOf.get(t.key)?.look.params.color ?? tokens.muted ?? "#888888");
    const failing = t.rate > 0 && t.errors / t.rate > threshold;
    const step = heatStep(t.rate, maxBelt);
    if (circuit) {
      // Copper warms with the calls it carried in the window. A link nothing used keeps its plain copper.
      if (failing) edges.set(t.key, mixHex(COPPER, bad, 0.8));
      else if (step > 0) edges.set(t.key, mixHex(COPPER, HOT_COPPER, 0.1 + 0.13 * step));
    } else edges.set(t.key, failing ? mixHex(base, bad, 0.85) : mixHex(base, glow, 0.2 + 0.15 * step));
  }

  // Drift: the code calls across a gap the map does not draw.
  for (const d of drift) {
    const a = boxes.get(d.a);
    const b = boxes.get(d.b);
    if (!a || !b) continue;
    const top = (box: typeof a): Vec3 => [box.center[0], box.center[1] + box.size[1] / 2 + 0.05, box.center[2]];
    const [pa, pb] = [top(a), top(b)];
    const lift = 0.6 + 0.15 * Math.hypot(pb[0] - pa[0], pb[2] - pa[2]);
    const mid: Vec3 = [(pa[0] + pb[0]) / 2, Math.max(pa[1], pb[1]) + lift, (pa[2] + pb[2]) / 2];
    extras.push({
      kind: "tube",
      key: `live:drift:${d.a}|${d.b}`,
      ref: { type: "live", id: `${d.a}|${d.b}`, part: "drift" },
      points: [pa, mid, pb],
      radius: 0.035,
      color: d.rate > 0 && d.errors / d.rate > threshold ? bad : warn,
      opacity: 0.9,
      dash: true,
    });
  }
  // While single calls are drawn, the stand-ins for traffic step aside. A flow being played keeps its train.
  const mutes = live.status === "snapshot" || ctx.state.flow || !ctx.state.motion ? [] : STAND_INS;
  return { extras, marks, edges, mutes };
}

/**
 * A glass column beside a box, filled to its level. Yellow from 75%, red from 90%.
 * An open container stands it on its floor, near the front corner, a fixed height.
 */
function tank(id: string, box: { center: Vec3; size: Vec3; station: boolean }, level: number, glass: boolean, tokens: Record<string, string>): FrameExtra[] {
  const [x, y, z] = box.center;
  const [sw, sh, sd] = box.size;
  const tall = box.station ? sh : 1.2;
  const tw = Math.min(0.3, Math.max(0.16, sd * 0.25));
  const cx = box.station ? x + sw / 2 + tw / 2 + 0.12 : x + sw / 2 - tw / 2 - 0.15;
  const cz = box.station ? z : z + sd / 2 - tw / 2 - 0.15;
  const bottom = y - sh / 2;
  const fill = Math.max(0.02, Math.min(1, level)) * tall;
  const tone = band(level);
  return [
    {
      kind: "box",
      key: `live:tank:${id}:glass`,
      ref: { type: "entity", id, part: "tank" },
      center: [cx, bottom + tall / 2, cz],
      size: [tw, tall, tw],
      color: mixHex(tokens.muted ?? "#888888", tokens.ink ?? "#ffffff", 0.3),
      opacity: 0.18,
    },
    {
      kind: "box",
      key: `live:tank:${id}:fill`,
      ref: { type: "entity", id, part: "tank" },
      center: [cx, bottom + fill / 2, cz],
      size: [tw * 0.86, fill, tw * 0.86],
      color: tone === "bad" ? (tokens.bad ?? "#ff5c5c") : tone === "warn" ? (tokens.warn ?? "#ffc857") : (tokens["accent-1"] ?? "#6ea8fe"),
      opacity: glass ? 0.3 : 0.95,
    },
  ];
}

// -- shapes with gauges of their own ----------------------------------------------------
//
// Some shapes carry a gauge as a param, so live data feeds the shape instead of
// drawing beside it: a drum's tank (`monitored`, `fill`), the port lights of an
// outside service (orb `rate`) and the ribbon of a way in (gate `rate`). The
// names are the shapes' own; this table is the one place that knows them.

const OWN_GAUGE = {
  drum: (shape: string | undefined) => shape === "drum",
  rate: new Set(["orb", "gate"]),
};

/** Calls a second, in steps, so a shape is rebuilt only when its traffic really moves. Capped at the params' 20. */
export function rateStep(rate: number): number {
  if (!(rate > 0)) return 0;
  if (rate < 1) return Math.max(0.25, Math.round(rate * 4) / 4);
  return Math.min(20, Math.round(rate));
}

/** A level in 5% steps. */
export function levelStep(level: number): number {
  return Math.round(Math.max(0, Math.min(1, level)) * 20) / 20;
}

lookFeeds.register("live", (look, entity, world, view) => {
  const state = live.shown;
  if (!state || !view.show.has("live")) return look;
  if (OWN_GAUGE.drum(look.shape)) {
    let level: number | null = null;
    for (const member of [entity.id, ...world.descendants(entity.id)]) {
      const l = state.entities[member]?.level;
      if (l != null) level = Math.max(level ?? 0, l);
    }
    if (level == null) return look;
    return { ...look, params: { ...look.params, monitored: true, fill: levelStep(level) } };
  }
  if (OWN_GAUGE.rate.has(look.shape)) {
    const n = rolled(world, state, entity.id, live.window);
    if (!n) return look;
    return { ...look, params: { ...look.params, rate: rateStep(n.rate) } };
  }
  return look;
});

layers.register("live", {
  label: "Live",
  meaning: "Traffic, errors, logs and levels from the running system, placed on what they came from.",
  available: () => live.on,
  compose,
});

layers.register("realtime", {
  label: "Real time",
  meaning: "The Time view rises by when each step really happens, from recent traces, instead of by order.",
  available: (world) => live.status !== "off" && live.status !== "snapshot" && world.flows.length > 0,
});

/** The Time view's heights from real traces, while "realtime" is on and traces reached the flow. */
export function realtimeLevels(show: () => ReadonlySet<string>) {
  return (_world: World, flowId: string, sequence: RiseStep[]): number[] | null => {
    if (!show().has("realtime")) return null;
    const data = live.flows.get(flowId);
    if (!data) return null;
    const { at } = stepTimes(data);
    const times = sequence.map((s) => (s.shared || s.flow !== flowId ? null : (at[s.index - 1] ?? null)));
    return realLevels(times, RISE.level);
  };
}

export function installRealtime(show: () => ReadonlySet<string>): void {
  riseTiming.levels = realtimeLevels(show);
}

// -- live numbers as facets, so they can colour, size and filter the map like any other fact ---

const liveFacet = (label: string, unit: string | undefined, meaning: string, read: (n: NonNullable<ReturnType<typeof rolled>>) => number | null) => ({
  label,
  kind: "number" as const,
  unit,
  meaning,
  value: (entity: { id: string }, world: World) => {
    const state = live.shown;
    if (!state) return null;
    const n = rolled(world, state, entity.id, live.window);
    return n ? read(n) : null;
  },
});

facets.register("live_rate", liveFacet("Live requests", "a second", "Requests arriving here, from live data.", (n) => Math.round(n.rate * 1000) / 1000));
facets.register("live_errors", liveFacet("Live errors", "%", "Share of requests here that fail, from live data.", (n) => (n.count ? Math.round(n.errors * 1000) / 10 : null)));
facets.register("live_p95", liveFacet("Live slowest 5%", "ms", "95th percentile time spent here, from live data.", (n) => n.p95));
facets.register("live_logs", liveFacet("Live log lines", "lines", "Log lines placed here, from live data.", (n) => n.logs[0] + n.logs[1] + n.logs[2]));
facets.register("live_warnings", liveFacet("Live warnings", "lines", "Warning and error log lines placed here.", (n) => n.logs[1] + n.logs[2]));
facets.register("live_level", {
  label: "Live level",
  kind: "number",
  unit: "%",
  meaning: "How full: used over limit, from live gauges.",
  value: (entity, world) => {
    const state = live.shown;
    if (!state) return null;
    let level: number | null = null;
    for (const id of [entity.id, ...world.descendants(entity.id)]) {
      const l = state.entities[id]?.level;
      if (l != null) level = Math.max(level ?? 0, l);
    }
    return level == null ? null : Math.round(level * 1000) / 10;
  },
});
