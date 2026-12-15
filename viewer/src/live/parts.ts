// The small parts of a thing, from live data: a way in's lanes, an outside
// service's ports, a datastore's tables. Each becomes one token of an activity
// string (shapes/activity.ts) for the shape to light. Pure, tested without a
// browser.
import type { World } from "../atlas/world";
import { encodeActivity, type Activity } from "../shapes/activity";
import { laneIndex, lanesOf } from "../style/lanes";
import { own, type LiveState } from "./model";

export interface PartNumbers {
  key: string;
  rate: number;
  errors: number;
  writes: number;
  count: number;
}

/** The parts an entity's requests used, in one window, busiest first. */
export function partNumbers(state: LiveState, id: string, w: number): PartNumbers[] {
  const parts = state.entities[id]?.parts;
  if (!parts) return [];
  const span = state.windows[w] ?? 60;
  return Object.entries(parts)
    .map(([key, windows]) => {
      const [count, failed, writes] = windows[w] ?? [0, 0, 0];
      return { key, count, rate: count / span, errors: count ? failed / count : 0, writes: count ? writes / count : 0 };
    })
    .filter((p) => p.count > 0)
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

function sum(parts: PartNumbers[], threshold: number): Activity {
  const count = parts.reduce((s, p) => s + p.count, 0);
  const rate = parts.reduce((s, p) => s + p.rate, 0);
  const failed = parts.reduce((s, p) => s + p.errors * p.count, 0);
  const writes = parts.reduce((s, p) => s + p.writes * p.count, 0);
  return { rate, write: count > 0 && writes / count > 0.5, bad: count > 0 && failed / count > threshold };
}

const QUIET: Activity = { rate: 0, write: false, bad: false };

/** A string param only when something is busy, so a quiet shape is left as it was drawn. */
const encoded = (slots: Activity[]) => (slots.some((s) => s.rate > 0) ? encodeActivity(slots) : null);

/**
 * One token per lane of a way in. With routes in the atlas, a call lands in the
 * lane its route falls in; without, the parts the calls named are dealt to the
 * lanes in name order, so each keeps its lane while traffic changes.
 */
export function laneActivity(world: World, state: LiveState, id: string, lanes: number, w: number, threshold: number): string | null {
  const parts = partNumbers(state, id, w).filter((p) => p.key);
  if (!parts.length || lanes < 1) return null;
  const routes = world.entities.get(id)?.raw.runtime?.routes ?? [];
  const names = lanesOf(routes);
  const buckets: PartNumbers[][] = Array.from({ length: lanes }, () => []);
  const keys = [...new Set(parts.map((p) => p.key))].sort();
  for (const p of parts) {
    const index = routes.length ? laneIndex(p.key, routes, names) : null;
    const slot = index != null ? index % lanes : keys.indexOf(p.key) % lanes;
    buckets[slot]!.push(p);
  }
  return encoded(buckets.map((b) => (b.length ? sum(b, threshold) : QUIET)));
}

/** One token per port of an outside service: the endpoints it was called on, dealt in name order. */
export function portActivity(state: LiveState, id: string, ports: number, w: number, threshold: number): string | null {
  const parts = partNumbers(state, id, w);
  if (!parts.length || ports < 1) return null;
  const keys = [...new Set(parts.map((p) => p.key))].sort();
  const buckets: PartNumbers[][] = Array.from({ length: ports }, () => []);
  for (const p of parts) buckets[keys.indexOf(p.key) % ports]!.push(p);
  return encoded(buckets.map((b) => (b.length ? sum(b, threshold) : QUIET)));
}

/**
 * One token per table of a datastore, in the order of its children (the order
 * its chips stand in). A store the atlas lists no tables for deals the
 * collections its calls named to its `chips`; one that named none is one token
 * for every chip.
 */
export function chipActivity(world: World, state: LiveState, id: string, w: number, threshold: number, chips = 1): string | null {
  const children = world.entities.get(id)?.children ?? [];
  if (children.length) return encoded(children.map((child) => tableActivity(state, child, w, threshold)));
  const named = partNumbers(state, id, w).filter((p) => p.key);
  if (named.length > 1 && chips > 1) return portActivity(state, id, chips, w, threshold);
  return encoded([tableActivity(state, id, w, threshold)]);
}

/** One table, or a datastore with no tables, as a single token: its calls, whether they wrote, whether they failed. */
export function tableActivity(state: LiveState, id: string, w: number, threshold: number): Activity {
  const parts = partNumbers(state, id, w);
  if (parts.length) return sum(parts, threshold);
  const n = own(state, id, w);
  return n && n.count > 0 ? { rate: n.rate, write: false, bad: n.errors > threshold } : QUIET;
}

/** A single token for a whole stick (one table). */
export function stickActivity(state: LiveState, id: string, w: number, threshold: number): string | null {
  return encoded([tableActivity(state, id, w, threshold)]);
}

/** Tokens a second an AI service spent, input and output together, in one window. */
export function tokenRate(state: LiveState, id: string, w: number): number | null {
  const t = state.entities[id]?.tokens?.[w];
  if (!t) return null;
  return (t[0] + t[1]) / (state.windows[w] ?? 60);
}
