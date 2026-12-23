// Facets a viewpoint colours by, where nothing the atlas already records answers its question:
//
//   data_use   Data: which things are stores, and who reads or writes them
//   surface    Design: where screens, assets and generated files live
//
// A container says what is inside it, so a closed area answers the question for its parts.
import type { EntityNode, World } from "../atlas/world";
import { facets } from "../view/facets";

const STORES = new Set(["datastore", "table"]);
const TAKES = new Set(["reads", "consumes"]);
const PUTS = new Set(["writes", "publishes"]);

const isStore = (world: World, id: string) => [id, ...world.ancestors(id)].some((a) => STORES.has(world.entities.get(a)!.raw.kind));

export const DATA_USES = ["store", "writes", "reads and writes", "reads"] as const;
type DataUse = (typeof DATA_USES)[number];

/**
 * What each thing has to do with stored data. A container of nothing but stores is one; one that also holds
 * code says what that code does with the stores, so an area never reads as a store because one stands in it.
 */
export function dataUses(world: World): Map<string, DataUse> {
  return world.keep("data_use", () => {
    const does = new Map<string, { reads: boolean; writes: boolean }>();
    const mark = (id: string, what: "reads" | "writes") => {
      const at = does.get(id) ?? { reads: false, writes: false };
      at[what] = true;
      does.set(id, at);
    };
    const stores = new Set([...world.entities.keys()].filter((id) => isStore(world, id)));
    for (const { raw, from, to } of world.relationships) {
      const what = TAKES.has(raw.kind) ? "reads" : PUTS.has(raw.kind) ? "writes" : null;
      if (!what || !stores.has(to) || stores.has(from)) continue;
      for (const id of [from, ...world.ancestors(from)]) mark(id, what);
    }
    const out = new Map<string, DataUse>();
    for (const [id, use] of does) out.set(id, use.reads && use.writes ? "reads and writes" : use.writes ? "writes" : "reads");
    for (const id of stores) out.set(id, "store");
    const holds = (e: EntityNode): boolean => e.children.length > 0 && e.children.every((c) => out.get(c) === "store" || holds(world.entities.get(c)!));
    for (const e of world.entities.values()) if (!out.has(e.id) && holds(e)) out.set(e.id, "store");
    return out;
  });
}

facets.register("data_use", {
  label: "Data use",
  kind: "category",
  meaning: "Whether it is a store, or reads from or writes to one, itself or through anything inside it.",
  empty: "This map has no datastores.",
  order: (v) => DATA_USES.indexOf(v as DataUse),
  palette: ["accent-1", "accent-5", "accent-2", "accent-3"],
  value: (e, world) => dataUses(world).get(e.id) ?? null,
});

export const SURFACES = ["screens", "assets", "generated files"] as const;
type Surface = (typeof SURFACES)[number];

const ownSurface = (e: EntityNode): Surface | null =>
  e.raw.tags?.includes("role:ui") ? "screens" : e.raw.kind === "asset_set" ? "assets" : e.raw.kind === "artifact" ? "generated files" : null;

/** What a designer looks for in each thing: the first of `SURFACES` it is or holds. */
export function surfaces(world: World): Map<string, Surface> {
  return world.keep("surface", () => {
    const out = new Map<string, Surface>();
    for (const e of world.entities.values()) {
      const own = ownSurface(e);
      if (!own) continue;
      for (const id of [e.id, ...world.ancestors(e.id)]) {
        const have = out.get(id);
        if (!have || SURFACES.indexOf(own) < SURFACES.indexOf(have)) out.set(id, own);
      }
    }
    return out;
  });
}

facets.register("surface", {
  label: "UI and assets",
  kind: "category",
  meaning: "Where screens, asset sets and generated files live, itself or inside it.",
  empty: "This map marks no screens or asset sets.",
  order: (v) => SURFACES.indexOf(v as Surface),
  palette: ["accent-1", "accent-3", "muted"],
  value: (e, world) => surfaces(world).get(e.id) ?? null,
});
