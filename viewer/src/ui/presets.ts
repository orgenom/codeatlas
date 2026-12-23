// The Colour tray's presets: one click colours the map by a question (UI study round 13, pick 10D).
// Each names the facets that can answer it, best first; the map's own values decide which is used.
import type { World } from "../atlas/world";
import { dominant, emptyLine, facet, facetNames, populated } from "../view/facets";

export interface Preset {
  label: string;
  hint: string;
  /** Facets that answer it, best first. */
  wants: string[];
}

export const PRESETS: Preset[] = [
  { label: "Kind", hint: "What each part is", wants: ["kind"] },
  { label: "Hotspots", hint: "Where change piles up", wants: ["hotspot", "churn", "fan_in"] },
  { label: "Ownership", hint: "Who looks after it", wants: ["owner", "authors"] },
  { label: "Age", hint: "How long since it changed", wants: ["age", "last_changed", "last_commit"] },
  // Only what is wrong in the structure. Written risk notes are not findings: they are under "Choose each channel".
  { label: "Health", hint: "Dependency loops, wrong-way links and broken rules", wants: ["findings"] },
  { label: "Live load", hint: "Requests a minute, from live data", wants: ["live_rate"] },
  { label: "Live errors", hint: "Share of requests that fail, from live data", wants: ["live_errors"] },
];

/** A preset as this map can show it. `empty`: why it has nothing to colour. `note`: what the reader should know about the pick. */
export interface OfferedPreset {
  label: string;
  hint: string;
  facet: string;
  empty?: string;
  note?: string;
}

/**
 * Each preset with the first of its facets this map has values for. One whose facets exist but are empty says so.
 * A facet that gives nearly every part the same colour is passed over for the next one that has values, and either
 * way the preset says why.
 */
export function offeredPresets(world: World): OfferedPreset[] {
  const names = new Set(facetNames(world));
  return PRESETS.flatMap(({ label, hint, wants }) => {
    const there = wants.filter((n) => names.has(n) && facet(world, n));
    if (!there.length) return [];
    const filled = there.filter((n) => populated(world, n));
    if (!filled.length) return [{ label, hint, facet: there[0]!, empty: emptyLine(world, there[0]!) }];
    const one = dominant(world, filled[0]!);
    if (!one) return [{ label, hint, facet: filled[0]! }];
    const other = filled.slice(1).find((n) => !dominant(world, n));
    const why = `${one.value} has ${one.count} of ${one.total} parts, so that colour would say nothing`;
    return other
      ? [{ label, hint, facet: other, note: `${why}. This shows ${facet(world, other)!.label.toLowerCase()} instead.` }]
      : [{ label, hint, facet: filled[0]!, note: `${one.value} has ${one.count} of ${one.total} parts, so nearly all of the map is one colour.` }];
  });
}
