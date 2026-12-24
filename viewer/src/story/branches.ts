// The places a story asks the reader which way to go.
//
// A decision (a `choice` beat) forks the story: the map shows a card with one row per
// way, and hovering a row draws that way's route and says what happens there (story/dock/forkCard.ts,
// story/fork.ts). A flow step with a `condition` does not always happen: playback stops
// before it and asks whether to go there or skip it. This file works out what those cards
// say. It has no DOM in it.
import type { World } from "../atlas/world";
import { blueprint, branchOf, sequence, type ChoiceBeat, type Route, type Stop, type Story } from "./model";
import { reasonOf } from "./reason";

/** One way out of a decision, as the card says it. */
export interface Way {
  /** When the story goes this way, in the atlas's words. */
  when: string;
  /** What happens first on this way: its first chapter's name, or that nothing more happens. */
  what: string;
  /** Why it goes there: the first `why` the atlas wrote on this way, else what the hop says. */
  why: string | null;
  /** How many chapters this way has. 0 when nothing more happens on it. */
  chapters: number;
  /** The stops of the whole story were this way taken, and where the way's own stops are in them. */
  stops: Stop[];
  /** The way's first and last stop in `stops`, and where its first chapter ends; all -1 when it is empty. */
  first: number;
  firstEnd: number;
  last: number;
}

/** The reader's route with one decision taken the other way. */
function routeWith(route: Route, choice: ChoiceBeat, index: number): Route {
  return { choices: new Map(route.choices).set(choice.path, index), passes: route.passes };
}

/** Every way out of a decision, worked out on the route the reader is on. */
export function waysOf(world: World, story: Story, route: Route, choice: ChoiceBeat): Way[] {
  return choice.branches.map((branch, index) => {
    const stops = sequence(story, routeWith(route, choice, index), true);
    const inside = `${choice.path}.${index}.`;
    const own = stops.flatMap((s, i) => (s.beat.path.startsWith(inside) ? [i] : []));
    if (!own.length) return { when: branch.when, what: "Nothing more happens: the story goes straight on", why: null, chapters: 0, stops, first: -1, firstEnd: -1, last: -1 };
    const board = blueprint(world, story, stops);
    const parts = new Set(own.map((i) => board.partOf[i]!));
    const opening = board.parts[board.partOf[own[0]!]!]!;
    const reasons = stops.slice(opening.from, opening.to + 1).flatMap((s) => reasonOf(world, s) ?? []);
    const said = (reasons.find((r) => r.written) ?? reasons[0])?.text ?? branch.beats[0]?.caption ?? null;
    // A moment's caption is its chapter's name already: say it once.
    const why = said && said !== opening.label ? said : null;
    return { when: branch.when, what: opening.label, why, chapters: parts.size, stops, first: own[0]!, firstEnd: opening.to, last: own.at(-1)! };
  });
}

/** Which way the reader is on now. */
export const wayTaken = (route: Route, choice: ChoiceBeat): number => branchOf(choice, route);

/** The condition a stop's step needs, when it does not always happen. */
export function conditionOf(stop: Stop | undefined): string | null {
  if (!stop || stop.beat.kind !== "flow" || stop.again || stop.step < 1) return null;
  return stop.beat.flow.steps[stop.step - 1]?.raw.condition?.trim() || null;
}

/** The first stop after `from`, up to `to`, whose step does not always happen; -1 when there is none. */
export function conditionAhead(stops: Stop[], from: number, to: number): number {
  for (let i = Math.max(0, from + 1); i <= Math.min(to, stops.length - 1); i++) if (conditionOf(stops[i])) return i;
  return -1;
}

/** The last stop of the run that starts at `at` and needs the same condition: one question covers them all. */
export function conditionRun(stops: Stop[], at: number): number {
  const condition = conditionOf(stops[at]);
  let end = at;
  while (condition && conditionOf(stops[end + 1]) === condition) end++;
  return end;
}
