// What the reader chose not to see. The Show tray (ui/show.ts) writes
// `state.hide` and `state.isolate`; compose() calls `applyVisibility` on a
// finished frame, so hiding something never moves the layout or re-routes a
// belt: it only leaves things out of what is drawn.
//
// Keys in `state.hide`, each one kind of drawn thing:
//   edge:<kind>     links of one relationship kind (calls, imports, ...)
//   edge:inferred   links nothing in the evidence backs (drawn faint, or dashed)
//   mark:<kind>     small marks of one kind (pip, crate, gate, port, ...)
//   layer:<name>    an always-on layer ("+story-figures", "+xray", ...)
//   starts          the green start markers
//   enclosures      open containers' floors and walls (their contents stay)
//   root:<id>       one top-level part (a repository, a board) and all inside it
// `state.isolate` is one part's id: everything outside it is left out.
//
// New kinds of drawn thing add a key here and a row in the tray's sections.
import type { World } from "../atlas/world";
import type { DataRef } from "../scene/dataref";
import type { Frame } from "./compose";
import type { ViewState } from "./state";

/** How much of each kind the frame had before anything was hidden: what the tray offers. */
export interface Inventory {
  edgeKinds: Map<string, number>;
  inferred: number;
  markKinds: Map<string, number>;
  starts: number;
  enclosures: number;
  /** Things left out of this frame, all kinds together. */
  hidden: number;
}

/**
 * The parts the reader can show, hide and isolate: the top-level entities, or
 * the children of the only one when there is a single root (a system of repositories).
 */
export function partsOf(world: World): string[] {
  if (world.roots.length !== 1) return [...world.roots];
  return [...(world.entities.get(world.roots[0]!)?.children ?? [])];
}

/** The part an entity belongs to, or null for the lone root itself. */
export function partOf(world: World, id: string, parts: ReadonlySet<string>): string | null {
  if (parts.has(id)) return id;
  for (const a of world.ancestors(id)) if (parts.has(a)) return a;
  return null;
}

/** True when anything at all is switched off. */
export const hidesAnything = (state: ViewState): boolean => state.hide.size > 0 || state.isolate != null;

/** A test for entities the reader left out, or null when every entity is shown. */
export function hiddenEntities(world: World, state: ViewState): ((id: string) => boolean) | null {
  const roots = [...state.hide].filter((k) => k.startsWith("root:")).map((k) => k.slice(5));
  if (!roots.length && !state.isolate) return null;
  const parts = new Set(partsOf(world));
  const off = new Set(roots);
  const memo = new Map<string, boolean>();
  return (id) => {
    let out = memo.get(id);
    if (out === undefined) {
      const part = partOf(world, id, parts);
      // The lone root holds every part, so it stays while any part is shown.
      out = part == null ? false : off.has(part) || (state.isolate != null && part !== state.isolate);
      memo.set(id, out);
    }
    return out;
  };
}

/** The kind part of a bundle key (`a|b|kind`). */
const kindOfEdge = (key: string): string => key.slice(key.lastIndexOf("|") + 1);

/**
 * Leave out of a composed frame what the reader switched off, and record what
 * there was. Layout, routes and bundles are kept whole, so picking, search and
 * the next frame's caches see the same scene.
 */
export function applyVisibility(world: World, state: ViewState, frame: Frame): Frame & { inventory: Inventory } {
  const inventory: Inventory = {
    edgeKinds: new Map(),
    inferred: 0,
    markKinds: new Map(),
    starts: frame.starts.length,
    enclosures: frame.enclosures.filter((e) => e.type === "entity").length,
    hidden: 0,
  };
  for (const e of frame.edges) {
    const kind = kindOfEdge(e.key);
    inventory.edgeKinds.set(kind, (inventory.edgeKinds.get(kind) ?? 0) + 1);
    if (e.inferred) inventory.inferred++;
  }
  // A notes mast's pole is part of the notes: it counts, shows and hides with them.
  const markKind = (kind: string) => (kind === "mast" ? "pip" : kind);
  for (const m of frame.marks) if (m.kind !== "mast") inventory.markKinds.set(m.kind, (inventory.markKinds.get(m.kind) ?? 0) + 1);
  if (!hidesAnything(state)) return { ...frame, inventory };

  const hide = state.hide;
  const gone = hiddenEntities(world, state) ?? (() => false);
  const nodes = frame.nodes.filter((n) => !gone(n.id));
  const enclosures = frame.enclosures.filter((e) => {
    if (e.type === "entity") return !hide.has("enclosures") && !gone(e.id);
    // A lens drawn round nothing but hidden things goes too.
    return world.groups.get(e.id)?.members.some((m) => !gone(m)) ?? true;
  });
  const edgeShown = (e: Frame["edges"][number]) =>
    !gone(e.a) && !gone(e.b) && !hide.has(`edge:${kindOfEdge(e.key)}`) && !(e.inferred && hide.has("edge:inferred"));
  const edges = frame.edges.filter(edgeShown);
  const edgeKeys = new Set(edges.map((e) => e.key));
  // A shared stretch stays while two of its riders do; one rider alone is drawn by its own belt.
  const trunks = frame.trunks
    .map((t) => ({ ...t, edges: t.edges.filter((k) => edgeKeys.has(k)) }))
    .filter((t) => t.edges.length >= 2);
  const starts = hide.has("starts") ? [] : frame.starts.filter((s) => !gone(s.id));
  const refShown = (ref: DataRef): boolean => {
    if (ref.type === "entity" || ref.type === "start" || ref.type === "home" || ref.type === "file") return !gone(ref.id);
    if (ref.type === "edge") return edgeKeys.has(ref.id) || !frame.edges.some((e) => e.key === ref.id);
    if (ref.type === "coupling") return !ref.id.split("|").some((id) => world.entities.has(id) && gone(id));
    return true;
  };
  const marks = frame.marks.filter((m) => {
    if (hide.has(`mark:${markKind(m.kind)}`)) return false;
    if ("node" in m.on) return !gone(m.on.node);
    return edgeKeys.has(m.on.edge);
  });
  const extras = frame.extras.filter((x) => refShown(x.ref));
  inventory.hidden =
    frame.nodes.length - nodes.length +
    (frame.edges.length - edges.length) +
    (frame.marks.length - marks.length) +
    (frame.extras.length - extras.length) +
    (frame.starts.length - starts.length);
  return { ...frame, nodes, enclosures, edges, trunks, starts, marks, extras, inventory };
}
