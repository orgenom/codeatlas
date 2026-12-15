// Live data as the page holds it, and the pure sums the drawing needs.
//
// The server sends rolling totals (see src/codeatlas/live/aggregate.py): per
// entity and per link, for the last 1, 5 and 15 minutes, `[count, errors,
// p50, p95, mean]`. Nothing here talks to the network or the scene, so all of
// it is tested without a browser.
import type { World } from "../atlas/world";
import type { Bundle } from "../view/edges";
import { nearestVisible, type Visible } from "../view/visible";

/** `[count, errors, p50 ms, p95 ms, mean ms]` for one window. */
export type Summary = [number, number, number | null, number | null, number | null];

export interface Gauge {
  value: number;
  t: number;
  unit?: string;
  configured?: boolean;
}

export interface LiveEntity {
  /** One summary per window, in the order of `windows`. */
  w?: Summary[];
  /** `[info, warn, error]` log lines per window. */
  logs?: [number, number, number][];
  gauges?: Record<string, Gauge>;
  /** Used over limit, 0 to 1, when gauges say how full something is. */
  level?: number;
  /** Numbers a backend worked out itself (span metrics): rate, errors (a second), p95_ms. */
  stat?: Record<string, number>;
  confidence?: number;
  coarse?: boolean;
  how?: string;
  /**
   * Requests by the way in they used (a route, an RPC method, an endpoint of an
   * outside service; "" for none named, "*" for the rest past 16): per window
   * `[count, errors, writes]`.
   */
  parts?: Record<string, [number, number, number][]>;
  /** AI calls that arrived here: per window `[input tokens, output tokens]`. */
  tokens?: [number, number][];
  /** A connection pool: `[in use, most it may open]`. */
  pool?: [number, number];
  /** Messages waiting to be read. */
  backlog?: number;
  /** The share of cache lookups that found something, over the cache's life. */
  hit_ratio?: number;
}

export interface LiveEdge {
  a: string;
  b: string;
  w?: Summary[];
  stat?: Record<string, number>;
  /** False when the atlas draws no link between these: the code does something the map does not show. */
  drawn?: boolean;
}

export interface LiveIssue {
  key: string;
  entity: string | null;
  title: string;
  message: string;
  frames: { file: string | null; function: string | null; line: number | null; in_app: boolean }[];
  first: number;
  last: number;
  counts: number[];
  total: number;
  url?: string;
}

export interface LogLine {
  t: number;
  level: string;
  logger: string | null;
  body: string;
  entity: string | null;
  trace: string | null;
  how: string;
  source: string | null;
}

export interface SourceStatus {
  id: string;
  adapter: string;
  status: string;
  message: string;
  events?: number;
  last?: number | null;
  simulated?: boolean;
}

export interface Revision {
  service: string;
  entity: string | null;
  running: string;
  atlas: string | null;
  match: boolean | null;
}

export interface LiveState {
  t: number;
  windows: number[];
  entities: Record<string, LiveEntity>;
  edges: LiveEdge[];
  issues: LiveIssue[];
  placed?: Record<string, number>;
  unplaced?: number;
  events?: number;
  revisions?: Revision[];
  error_threshold?: number;
  sources?: SourceStatus[];
  recent_logs?: LogLine[];
  /** `live` for real sources, `sim` for simulated traffic. Only one feeds the map at a time. */
  mode?: "live" | "sim";
  /** The modes this server can switch between. */
  modes?: ("live" | "sim")[];
  /** The simulator's profile and what it is doing now, when one runs. */
  sim?: SimInfo;
}

/** A simulated environment's profile (`<name>.sim.json`), as the Traffic controls tune it. */
export interface SimInfo {
  load: number;
  errors: number;
  latency: number;
  wave: { period?: number; depth?: number };
  spikes: { every?: number; length?: number; factor?: number };
  flows: Record<string, { share?: number; error_rate?: number; why?: string }>;
  flow_names?: Record<string, string>;
  now?: { load: number; spiking: boolean };
  path?: string | null;
}

/** What arrives twice a second between full states: what moved since the last tick. */
export interface Delta {
  edges: [string, string, number, number][];
  entities: Record<string, [number, number]>;
  logs: LogLine[];
  /** Single calls, when the source sends them (spans do; sums from a backend do not). */
  calls?: CallRow[];
  /** One trace in this many is in `calls`: the rest were left out so the tick stays small. */
  per_dot?: number;
}

/**
 * One call: `[id, the id of the call that brought the request to its caller,
 * from (null for a request from outside the map), to, start in seconds, how
 * long the callee took in ms, failed (0 or 1), bytes carried]`. The last three
 * are null where the span does not say.
 */
export type CallRow = [number, number | null, string | null, string, number, number | null, number, number | null];

export const WINDOW_LABELS = ["1 min", "5 min", "15 min"];

export interface Numbers {
  /** Requests a second arriving here from somewhere else. */
  rate: number;
  /** Share of those that failed, 0 to 1. */
  errors: number;
  count: number;
  failed: number;
  p50: number | null;
  p95: number | null;
  logs: [number, number, number];
  /** True when the numbers came from a backend's own sums, not from single spans. */
  derived: boolean;
}

const EMPTY = (): Numbers => ({ rate: 0, errors: 0, count: 0, failed: 0, p50: null, p95: null, logs: [0, 0, 0], derived: false });

/** The numbers for one entity alone, in one window. */
export function own(state: LiveState, id: string, w: number): Numbers | null {
  const e = state.entities[id];
  if (!e) return null;
  const out = EMPTY();
  const span = state.windows[w] ?? 60;
  const s = e.w?.[w];
  if (s) {
    out.count = s[0];
    out.failed = s[1];
    out.p50 = s[2];
    out.p95 = s[3];
    out.rate = s[0] / span;
  } else if (e.stat) {
    out.derived = true;
    out.rate = e.stat.rate ?? 0;
    out.failed = (e.stat.errors ?? 0) * span;
    out.count = out.rate * span;
    out.p95 = e.stat.p95_ms ?? null;
  }
  out.errors = out.count ? out.failed / out.count : 0;
  const l = e.logs?.[w];
  if (l) out.logs = [l[0], l[1], l[2]];
  if (!s && !e.stat && !l && e.level == null && !e.gauges) return null;
  return out;
}

/**
 * The numbers for an entity as drawn: a closed container stands for all it
 * holds, so it counts what arrives at anything inside from outside it. Calls
 * between two things inside are subtracted, so a request is counted once.
 */
export function rolled(world: World, state: LiveState, id: string, w: number): Numbers | null {
  const inside = new Set([id, ...world.descendants(id)]);
  if (inside.size === 1) return own(state, id, w);
  const out = EMPTY();
  let any = false;
  const span = state.windows[w] ?? 60;
  let p95: number | null = null;
  for (const member of inside) {
    const n = own(state, member, w);
    if (!n) continue;
    any = true;
    out.count += n.count;
    out.failed += n.failed;
    out.derived ||= n.derived;
    for (let i = 0; i < 3; i++) out.logs[i]! += n.logs[i]!;
    if (n.p95 != null) p95 = Math.max(p95 ?? 0, n.p95);
  }
  if (!any) return null;
  for (const edge of state.edges) {
    if (inside.has(edge.a) && inside.has(edge.b) && edge.w?.[w]) {
      out.count -= edge.w[w]![0];
      out.failed -= edge.w[w]![1];
    }
  }
  out.count = Math.max(0, out.count);
  out.failed = Math.max(0, Math.min(out.count, out.failed));
  out.rate = out.count / span;
  out.errors = out.count ? out.failed / out.count : 0;
  // The slowest member is the honest upper bound for a box that hides its insides.
  out.p95 = p95;
  return out;
}

export interface BeltTraffic {
  key: string;
  rate: number;
  errors: number;
  p95: number | null;
  /** The bundle's own direction carries it (a to b), or against it. */
  forward: number;
  backward: number;
}

/** Live links laid onto the belts as drawn, and the links the map has no belt for. */
export function onBelts(world: World, visible: Visible, bundles: Bundle[], state: LiveState, w: number): { belts: Map<string, BeltTraffic>; drift: { a: string; b: string; rate: number; errors: number; live: LiveEdge[] }[] } {
  const byEnds = new Map<string, Bundle>();
  for (const b of bundles) {
    byEnds.set(`${b.a}|${b.b}`, b);
    if (!byEnds.has(`${b.b}|${b.a}`)) byEnds.set(`${b.b}|${b.a}`, b);
  }
  const span = state.windows[w] ?? 60;
  const belts = new Map<string, BeltTraffic>();
  const drift = new Map<string, { a: string; b: string; rate: number; errors: number; live: LiveEdge[] }>();
  for (const edge of state.edges) {
    const a = nearestVisible(world, visible, edge.a);
    const b = nearestVisible(world, visible, edge.b);
    if (!a || !b || a === b) continue;
    const s = edge.w?.[w];
    const count = s ? s[0] : (edge.stat?.rate ?? 0) * span;
    const failed = s ? s[1] : (edge.stat?.errors ?? 0) * span;
    if (count <= 0) continue;
    const bundle = byEnds.get(`${a}|${b}`);
    if (bundle) {
      const t = belts.get(bundle.key) ?? { key: bundle.key, rate: 0, errors: 0, p95: null, forward: 0, backward: 0 };
      t.rate += count / span;
      t.errors += failed / span;
      if (s?.[3] != null) t.p95 = Math.max(t.p95 ?? 0, s[3]);
      if (bundle.a === a) t.forward += count;
      else t.backward += count;
      belts.set(bundle.key, t);
    } else if (edge.drawn === false) {
      const key = `${a}|${b}`;
      const d = drift.get(key) ?? { a, b, rate: 0, errors: 0, live: [] };
      d.rate += count / span;
      d.errors += failed / span;
      d.live.push(edge);
      drift.set(key, d);
    }
  }
  return { belts, drift: [...drift.values()] };
}

/** Heat steps, so a belt's colour changes only when its traffic really moves (and the belt is not rebuilt every tick). */
export function heatStep(rate: number, max: number, steps = 5): number {
  if (rate <= 0 || max <= 0) return 0;
  const share = Math.log1p(rate) / Math.log1p(max);
  return Math.max(1, Math.min(steps, Math.ceil(share * steps)));
}

/** How full, for a tank: a level and the band it is in. */
export function band(level: number): "ok" | "warn" | "bad" {
  return level >= 0.9 ? "bad" : level >= 0.75 ? "warn" : "ok";
}

export function fmtRate(rate: number): string {
  if (rate === 0) return "0";
  if (rate >= 100) return `${Math.round(rate)}/s`;
  if (rate >= 1) return `${rate.toFixed(1)}/s`;
  if (rate * 60 >= 1) return `${(rate * 60).toFixed(rate * 60 >= 10 ? 0 : 1)}/min`;
  return `${(rate * 3600).toFixed(1)}/h`;
}

export function fmtMs(ms: number | null | undefined): string {
  if (ms == null) return "–";
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 0 : 1)} s`;
  return `${ms >= 10 ? Math.round(ms) : ms.toFixed(1)} ms`;
}

export function fmtShare(share: number): string {
  if (share === 0) return "0%";
  if (share < 0.001) return "<0.1%";
  return `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
}

export function fmtAgo(t: number, now: number): string {
  const s = Math.max(0, Math.round(now - t));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return `${Math.round(s / 3600)} h ago`;
}

export function fmtBytes(n: number): string {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return `${n >= 100 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}

export function fmtGauge(g: Gauge): string {
  const unit = (g.unit ?? "").toLowerCase();
  if (unit === "by" || unit === "bytes") return fmtBytes(g.value);
  if (unit === "ms") return fmtMs(g.value);
  if (unit === "%" || unit === "percent") return `${g.value.toFixed(1)}%`;
  const v = Math.abs(g.value) >= 100 ? Math.round(g.value).toLocaleString() : String(Math.round(g.value * 100) / 100);
  return g.unit ? `${v} ${g.unit}` : v;
}

// -- flows against real traces -------------------------------------------------------------

export interface TraceStep {
  entity: string;
  name: string;
  offset_ms: number;
  duration_ms: number;
  error: boolean;
}

export interface FlowTrace {
  id: string;
  start: number;
  duration_ms: number;
  error: boolean;
  hits: number;
  steps: (TraceStep | null)[];
}

export interface FlowTraces {
  flow: string;
  steps: string[];
  conformance: { reached: number; followed: number; partial: number; share: number | null };
  traces: FlowTrace[];
}

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** When each step of a flow happens, in ms from the start, as the median over recent traces. Null where no trace reached it. */
export function stepTimes(data: FlowTraces | null): { at: (number | null)[]; took: (number | null)[]; traces: number } {
  const n = data?.steps.length ?? 0;
  const at: (number | null)[] = [];
  const took: (number | null)[] = [];
  for (let i = 0; i < n; i++) {
    const hits = (data?.traces ?? []).map((t) => t.steps[i]).filter((s): s is TraceStep => s != null);
    at.push(median(hits.map((s) => s.offset_ms)));
    took.push(median(hits.map((s) => s.duration_ms)));
  }
  return { at, took, traces: data?.traces.length ?? 0 };
}

/**
 * Heights for the Time view in real time: each step at its real moment, scaled
 * so the whole journey is as tall as it is in order mode. Steps no trace
 * reached keep their order height. Two steps never touch: each is at least a
 * fifth of a level above the one before.
 */
export function realLevels(times: (number | null)[], level: number): number[] | null {
  const known = times.filter((t): t is number => t != null);
  if (known.length < 2) return null;
  const n = times.length;
  const span = Math.max(...known) - Math.min(...known) || 1;
  const height = (n - 1) * level;
  const out: number[] = [];
  let last = -Infinity;
  times.forEach((t, i) => {
    let y = t == null ? (i / Math.max(1, n - 1)) * height : ((t - Math.min(...known)) / span) * height;
    y = Math.max(y, last + level * 0.2);
    out.push(y);
    last = y;
  });
  return out;
}

// -- the Traffic controls' sliders ---------------------------------------------------------

export interface Scale {
  min: number;
  max: number;
  step: number;
  /** From the slider's position to the value, and back. */
  to(position: number): number;
  from(value: number): number;
}

export function linear(min: number, max: number, step: number): Scale {
  return { min, max, step, to: (p) => Math.round(p / step) * step, from: (v) => v };
}

/** For numbers that matter by ratio (a load of 1 or 100): even steps of the slider multiply. */
export function logScale(min: number, max: number): Scale {
  const a = Math.log(min);
  const b = Math.log(max);
  return {
    min: 0,
    max: 1000,
    step: 1,
    to: (p) => Number(Math.exp(a + ((b - a) * p) / 1000).toPrecision(2)),
    from: (v) => Math.round(((Math.log(Math.max(min, Math.min(max, v))) - a) / (b - a)) * 1000),
  };
}

/** Changes made while a send waits are merged, one level deep (flows, spikes, wave). */
export function merge(a: Record<string, unknown>, b: Record<string, unknown>): Record<string, unknown> {
  const out = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const before = out[key];
    if (value && typeof value === "object" && before && typeof before === "object") {
      const inner = { ...(before as Record<string, unknown>) };
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        const was = inner[k];
        inner[k] = v && typeof v === "object" && was && typeof was === "object" ? { ...(was as object), ...(v as object) } : v;
      }
      out[key] = inner;
    } else out[key] = value;
  }
  return out;
}
