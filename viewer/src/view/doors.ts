// Where a link to an opened container lands.
//
// A relationship is written once, at the most precise level the explorer
// knew, and sometimes that is a whole container: "the proxy calls the
// frontend". While the container is closed the link ends on it. Once it is
// open there is no body left to end on, and a wire that stops at the outline
// reads as going nowhere. So the link is carried on to the container's door:
// for a link coming in, the part where work enters; for a link going out, the
// part where it leaves.
//
// The door is read from the links between the container's own children:
// - in: a child others inside do not link to but which links onward (the
//   first stage). Among several, an interface wins, then the one with the
//   most links onward. With no first stage, an interface if there is one.
// - out: a child that links to nothing inside but is linked to (the last
//   stage), the most linked-to first.
// Tests, tooling and docs (view/aside.ts) are never a door. A container with
// no door keeps the link on its outline.
//
// This is a reading, not a fact from the atlas: the link's own record, its
// evidence and what the details panel says are unchanged.
import type { World } from "../atlas/world";
import { knobs } from "../knobs";
import { isAside } from "./aside";
import type { Visible } from "./visible";

export const DOORS = {
  /** Carry links to an opened container on to its door. */
  on: true,
  /** Kinds a door is preferred from when several children qualify. */
  kinds: new Set(["interface", "api", "endpoint", "entrypoint"]),
};
knobs.register("doors", DOORS);

interface Door {
  in: string | null;
  out: string | null;
}

const cache = new WeakMap<World, { links: number; doors: Map<string, Door> }>();

/** For every container: how many links each child gets from and gives to its siblings. */
function build(world: World): Map<string, Door> {
  const flow = new Map<string, Map<string, { in: number; out: number }>>();
  const chain = (id: string) => [id, ...world.ancestors(id)];
  for (const rel of world.relationships) {
    if (rel.from === rel.to) continue;
    const a = chain(rel.from);
    const b = chain(rel.to);
    // The lowest container holding both ends, and its child on each side.
    let i = a.length - 1;
    let j = b.length - 1;
    while (i > 0 && j > 0 && a[i] === b[j] && a[i - 1] === b[j - 1]) (i--, j--);
    if (a[i] !== b[j] || i === 0 || j === 0) continue;
    const parent = a[i]!;
    const from = a[i - 1]!;
    const to = b[j - 1]!;
    if (from === to || isAside(world, from) || isAside(world, to)) continue;
    let counts = flow.get(parent);
    if (!counts) flow.set(parent, (counts = new Map()));
    const count = (id: string) => counts!.get(id) ?? counts!.set(id, { in: 0, out: 0 }).get(id)!;
    count(from).out++;
    count(to).in++;
  }
  const doors = new Map<string, Door>();
  for (const [parent, counts] of flow) {
    const kids = (world.entities.get(parent)?.children ?? []).filter((id) => !isAside(world, id));
    const special = (id: string) => (DOORS.kinds.has(world.entities.get(id)?.raw.kind ?? "") ? 1 : 0);
    const of = (id: string) => counts.get(id) ?? { in: 0, out: 0 };
    const first = kids
      .filter((id) => of(id).in === 0 && of(id).out > 0)
      .sort((x, y) => special(y) - special(x) || of(y).out - of(x).out);
    const last = kids.filter((id) => of(id).out === 0 && of(id).in > 0).sort((x, y) => of(y).in - of(x).in);
    doors.set(parent, { in: first[0] ?? kids.find(special) ?? null, out: last[0] ?? null });
  }
  return doors;
}

/**
 * The visible thing a link written at `id` ends on: `id` itself, or, while it
 * stands open, its door, and that door's door while that stands open too.
 */
export function throughDoor(world: World, visible: Visible, id: string, side: "in" | "out"): string {
  if (!DOORS.on) return id;
  let at = id;
  for (let depth = 0; depth < 32 && visible.get(at)?.expanded; depth++) {
    let kept = cache.get(world);
    // A child atlas merged in later brings links of its own.
    if (!kept || kept.links !== world.relationships.length) cache.set(world, (kept = { links: world.relationships.length, doors: build(world) }));
    const next = kept.doors.get(at)?.[side];
    if (!next || !visible.has(next)) break;
    at = next;
  }
  return at;
}
