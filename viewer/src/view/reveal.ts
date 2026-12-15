// The opening reveal (`?reveal=1`): the map first shows the system closed, as one package, then
// opens it a level at a time down to the deepest level while the camera flies in from straight
// above (design canvas pick C, "Fly in").
//
// This file is the timing, a pure function of the atlas, so it can be tested without a renderer.
// The whole reveal takes about `REVEAL.seconds`. Each step's share of that follows how many shapes
// it adds, so a level that adds one part goes by quickly, and a level that adds nothing is skipped.
// The app (app.ts) runs the steps and stops them at the reader's first touch.
import type { World } from "../atlas/world";
import { knobs } from "../knobs";
import { levelNames } from "./visible";

export const REVEAL = {
  /** About how long the whole reveal takes, from the closed system to the deepest level. */
  seconds: 3,
  /** How long the closed system is shown before the first level opens. */
  hold: 0.5,
  /** The shortest a step can be, however little it adds. */
  shortest: 0.3,
};
knobs.register("reveal", REVEAL);

export interface RevealStep {
  /** The explode level this step opens to (view/visible.ts openToLevel). */
  level: number;
  /** Seconds after the reveal starts. */
  at: number;
}

export interface RevealPlan {
  steps: RevealStep[];
  /** Seconds from the start until the last step has had its time. */
  seconds: number;
}

/**
 * When each level opens. `counts[i]` is how many shapes are on screen at explode level i (levelNames).
 * Empty when the atlas has nothing to open.
 */
export function planCounts(counts: readonly number[], rule = REVEAL): RevealPlan {
  const adds = counts.slice(1).map((n, i) => ({ level: i + 1, adds: Math.max(0, n - counts[i]!) }));
  const live = adds.filter((a) => a.adds > 0);
  if (!live.length) return { steps: [], seconds: 0 };
  const total = live.reduce((sum, a) => sum + a.adds, 0);
  const budget = Math.max(0, rule.seconds - rule.hold);
  const steps: RevealStep[] = [];
  let at = rule.hold;
  for (const a of live) {
    steps.push({ level: a.level, at });
    at += Math.max(rule.shortest, (budget * a.adds) / total);
  }
  // Levels past the last one that adds a shape are still opened, with it, so the reveal ends at the deepest level.
  steps[steps.length - 1]!.level = counts.length - 1;
  return { steps, seconds: at };
}

export function revealPlan(world: World, rule = REVEAL): RevealPlan {
  return planCounts(
    levelNames(world).map((n) => n.count),
    rule,
  );
}

/** Whether the page asked for the reveal: `?reveal=1` (or any value but 0 and false). */
export function wantsReveal(href: string = location.href): boolean {
  const value = new URL(href).searchParams.get("reveal");
  return value !== null && value !== "0" && value !== "false";
}
