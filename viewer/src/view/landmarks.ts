// Landmarks: the few things on screen that always get a readable name at Fit (round 22).
//
// "Almost no text until you ask" stays the rule, so the set is small (FIRST.landmarks, 8 by default)
// and chosen from facts, never from how the frame happens to look: how important the atlas says a
// thing is, whether work enters there, what kind of thing it is (where data lives, what is outside,
// who uses it), how much of the board it takes and how many links it has. One function scores; ties
// go by id, so the same atlas always names the same things.
import { knobs } from "../knobs";

/** What the score reads about one thing on screen. */
export interface LandmarkFacts {
  id: string;
  kind: string;
  tags: readonly string[];
  /** `layout.importance`, 0 to 1 (0.5 when the atlas says nothing). */
  importance: number;
  /** Top-face area in scene units: what it takes of the board, so of the screen at Fit. */
  area: number;
  /** Links drawn to or from it. */
  degree: number;
}

/** The roles a reader asks about first: where work enters, where data lives, what is outside, who uses it. */
export type LandmarkRole = "entry" | "store" | "outside" | "person" | "interface";

export function roleOf(facts: Pick<LandmarkFacts, "kind" | "tags">): LandmarkRole | null {
  if (facts.tags.includes("entry-point")) return "entry";
  if (facts.kind === "datastore") return "store";
  if (facts.kind === "external_service") return "outside";
  if (facts.kind === "actor") return "person";
  if (facts.kind === "interface") return "interface";
  return null;
}

/** Weights of the score, a tuner row each. `perRole` caps how many of one role the set may hold, so seven datastores do not take every name. */
export const LANDMARK = {
  importance: 3,
  role: { entry: 2.5, store: 2, outside: 2, person: 1.5, interface: 1.5 } as Record<LandmarkRole, number>,
  area: 2,
  degree: 1,
  perRole: 3,
};
knobs.register("landmarks", LANDMARK as unknown as Record<string, unknown>);

/**
 * One thing's score: importance, plus its role's weight, plus its share of the largest area on screen
 * (square root, so a huge zone does not drown everything), plus its links against the most linked thing
 * (logarithmic). Higher is more of a landmark.
 */
export function landmarkScore(facts: LandmarkFacts, largestArea: number, mostLinks: number, weights = LANDMARK): number {
  const role = roleOf(facts);
  const area = largestArea > 0 ? Math.sqrt(Math.max(0, facts.area) / largestArea) : 0;
  const links = mostLinks > 0 ? Math.log1p(Math.max(0, facts.degree)) / Math.log1p(mostLinks) : 0;
  return weights.importance * facts.importance + (role ? weights.role[role] : 0) + weights.area * area + weights.degree * links;
}

/**
 * The `count` landmarks, best first. Ranked by score, ties by id; at most `perRole` of any one role;
 * and every role present on screen gets at least its best one in, in place of the weakest thing with
 * no role, so where work enters, where data lives and what is outside can always be named.
 */
export function rankLandmarks(all: readonly LandmarkFacts[], count: number, weights = LANDMARK): string[] {
  if (count <= 0 || !all.length) return [];
  const largest = Math.max(0, ...all.map((f) => f.area));
  const most = Math.max(0, ...all.map((f) => f.degree));
  const ranked = all
    .map((f) => ({ f, role: roleOf(f), score: landmarkScore(f, largest, most, weights) }))
    .sort((a, b) => b.score - a.score || (a.f.id < b.f.id ? -1 : a.f.id > b.f.id ? 1 : 0));
  const perRole = new Map<LandmarkRole, number>();
  const chosen: typeof ranked = [];
  for (const item of ranked) {
    if (chosen.length >= count) break;
    if (item.role) {
      const n = perRole.get(item.role) ?? 0;
      if (n >= weights.perRole) continue;
      perRole.set(item.role, n + 1);
    }
    chosen.push(item);
  }
  // Each role on screen and not yet in: its best takes the place of the weakest pick without a role.
  for (const role of ["entry", "store", "outside", "person", "interface"] as const) {
    if (perRole.has(role)) continue;
    const best = ranked.find((r) => r.role === role);
    if (!best) continue;
    let weakest = -1;
    for (let i = chosen.length - 1; i >= 0; i--) if (!chosen[i]!.role) { weakest = i; break; }
    if (chosen.length < count) chosen.push(best);
    else if (weakest >= 0) chosen.splice(weakest, 1, best);
    else continue;
    perRole.set(role, 1);
  }
  return chosen.sort((a, b) => b.score - a.score || (a.f.id < b.f.id ? -1 : 1)).map((c) => c.f.id);
}
