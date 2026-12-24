// A change set: which parts a branch or a pull request changed, and what that reaches.
// `codeatlas changes` works it out (src/codeatlas/changes/); this module only holds the one
// on screen and says what it means for each thing on the map.
import type { World } from "../atlas/world";
import type { Section } from "../team/ask";

export interface FileChange {
  path: string;
  status: "added" | "changed" | "removed" | "moved";
  added?: number;
  removed?: number;
  /** Where a moved file was. */
  was?: string;
  source: string;
}

export interface PartChange {
  id: string;
  /** `added` when none of its files were there before, `removed` when none are left. */
  status: "changed" | "added" | "removed";
  added: number;
  removed: number;
  files: FileChange[];
}

export interface ChangeSet {
  /** What was asked for, such as `branch`, to ask again. */
  spec: string;
  title: string;
  parts: PartChange[];
  /** Changed files no part accounts for. */
  unmapped: FileChange[];
  left_out: number;
  /** Parts that use, or test, a changed one. */
  reached: string[];
  /** The same in words, as every answer of the map is written. */
  answer: { then?: string[]; ask?: string[]; checked?: string; more?: string[]; sections?: (Omit<Section, "total"> & { total?: number })[] };
}

/** Whether a source moved on since the map was made. */
export interface Fresh {
  source: string;
  code: string | null;
  state: "current" | "behind" | "older" | "unknown";
  /** "12 commits: 30 files in 8 parts changed". */
  words: string;
}

export interface Offers {
  /** The comparisons that have something to show. */
  offers: { spec: string; title: string; summary: string }[];
  fresh: Fresh[];
  /** The sources whose code was found in a git checkout. */
  found: string[];
}

/** Where change sets come from: the server of `codeatlas view`, or a published page. */
export interface ChangeSource {
  /** Whether a branch or a pull request can be asked for by name. */
  asks: boolean;
  /** The comparison to show as the map opens. */
  open: string | null;
  offers(): Promise<Offers>;
  /** Throws with a line for the reader when there is no such comparison. */
  of(spec: string): Promise<ChangeSet>;
}

/** What a thing on the map is to the change, in the words of the legend, most telling first. */
export const MARKS = [
  ["New", "good"],
  ["Gone", "bad"],
  ["Changed", "warn"],
  ["Affected", "accent-1"],
] as const;
export type Mark = (typeof MARKS)[number][0];

const OF_STATUS: Record<PartChange["status"], Mark> = { added: "New", removed: "Gone", changed: "Changed" };

const shown = new WeakMap<World, { set: ChangeSet; marks: Map<string, Mark> }>();

/** The change set on the map, if there is one. */
export const changesOn = (world: World): ChangeSet | null => shown.get(world)?.set ?? null;

/** What a thing is to the change on the map, or null when it has nothing to do with it. */
export const markOf = (world: World, id: string): Mark | null => shown.get(world)?.marks.get(id) ?? null;

/** Put a change set on the map, or take it off with null. */
export function setChanges(world: World, set: ChangeSet | null): void {
  if (set) shown.set(world, { set, marks: marksOf(world, set) });
  else shown.delete(world);
  // Colours are worked out once per revision.
  world.revision++;
}

/** What each thing is to a change. A container stands for what is inside it while it is closed. */
export function marksOf(world: World, set: ChangeSet): Map<string, Mark> {
  const marks = new Map<string, Mark>();
  const around = (ids: string[], mark: Mark) => {
    for (const id of ids) for (const at of world.ancestors(id)) if (!marks.has(at)) marks.set(at, mark);
  };
  for (const part of set.parts) if (world.entities.has(part.id)) marks.set(part.id, OF_STATUS[part.status]);
  // A new part changes what holds it; that is not new itself.
  around([...marks.keys()], "Changed");
  const reached = set.reached.filter((id) => world.entities.has(id) && !marks.has(id));
  for (const id of reached) marks.set(id, "Affected");
  around(reached, "Affected");
  return marks;
}
