// The factory skin: what each thing in the atlas becomes on the factory floor.
//
// It maps the shape the atlas's style rules chose, as the circuit skin does,
// so an atlas that draws something another way on purpose keeps its meaning:
//
//   block   -> machine, or the station for what it is for (factory/roles.ts)
//   drum    -> tanks (racks for a cache or a queue)      shelf  -> one tank
//   gate    -> gatehouse                                 orb    -> truck
//   tablet  -> cabinet                                   beacon -> a trigger
//   pebble  -> bin              figure -> worker         hub    -> sorter
//   pipe, arc -> roller belt; line stays floor paint     a rail -> main
//
// An open system is a yard, an open repository a building, any other open
// container a bay. A closed container is a shed over a model of its contents.
import { entryLook, roleLook } from "../circuit/role";
import { TWIN } from "./roles";
import type { EntityNode, World } from "../atlas/world";
import { withStandOut } from "../view/standout";
import { isBoard, linksOut, zoneMount } from "../circuit/skin";
import { titleLine } from "../circuit/marking";
import { lensMini, packMini } from "../shapes/mini";
import { lensColor } from "../view/facets";
import { shapes, type NodeShape, type Params } from "../shapes/types";
import type { EntityLook, Look } from "../style/looks";
import type { Skin } from "../style/skins";
import { railsOf } from "../view/rails";
import { BAY, BUILDING, YARD } from "./floors";
import { footprints, insideOf } from "./footprint";
import { FACTORY } from "./knobs";
import { FIRST, printedLabel } from "../view/firstView";
import { dominantRelKind, heroesOf, storeSubtype } from "../view/concepts";

/** Colours each top area of the map takes in turn: its bay floor and the panels of what stands in it. */
const AREAS = ["#2f6fd0", "#8a48b0", "#c0445a", "#3f9a76", "#b8862a", "#2c8f98", "#c2622c", "#6a7386"];
/** Wall colours for buildings, taken in turn. */
const BUILDINGS = ["#4a86d8", "#d0663f", "#5aa36f", "#a565c8", "#c9a23a", "#3fa6b0"];

function areaColor(entity: EntityNode, world: World): string {
  const path = [...world.ancestors(entity.id).reverse(), entity.id];
  let list: readonly string[] = world.roots;
  for (const id of path) {
    const index = list.indexOf(id);
    // The first level with siblings decides, below any building.
    if (list.length > 1 && !isBoard(world.entities.get(id)!, world)) return AREAS[Math.max(0, index) % AREAS.length]!;
    list = world.entities.get(id)!.children;
  }
  return AREAS[0]!;
}

function buildingColor(entity: EntityNode, world: World): string {
  const siblings = (entity.parent ? world.entities.get(entity.parent)!.children : world.roots).filter((id) => isBoard(world.entities.get(id)!, world));
  return BUILDINGS[Math.max(0, siblings.indexOf(entity.id)) % BUILDINGS.length]!;
}

const boundsOf = (look: Look): [number, number, number] => {
  const shape = shapes.get(look.shape) as NodeShape | undefined;
  return shape?.category === "node" ? shape.bounds(look.params) : [1, 1, 1];
};

const SERVICE_TAGS = new Set(["tests", "tooling", "ci"]);
/** Where a thing stands in its building (circuit/arrange.ts): receiving, shipping, the service strip. */
function mountOf(entity: EntityNode, world: World): string | null {
  if (isBoard(entity, world)) return "board";
  return zoneMount(entity, world, false, SERVICE_TAGS);
}

/** What every factory part carries: steel with its colour on the panels (factory/kit.ts), and a painted name, not a pin (factory/signs.ts). */
const stamp = (params: Params): Params => ({ ...params, safety: true, label: printedLabel() });

/** The median footprint of the parts the factory draws from a module (a block): what "median part" means for FIRST.trucks. */
function medianArea(world: World): number {
  return world.keep("factory-median-area", () => {
    const areas: number[] = [];
    for (const node of world.entities.values()) {
      if (node.children.length || node.look.shape !== "block") continue;
      const [w, , d] = boundsOf(node.look);
      areas.push(w * d);
    }
    areas.sort((a, b) => a - b);
    return areas.length ? areas[Math.floor(areas.length / 2)]! : 0;
  });
}

function partsUnder(entity: EntityNode, world: World): number {
  return world.descendants(entity.id).length;
}

function openLook(look: EntityLook, entity: EntityNode, world: World): Look {
  const label = look.expanded.params.label ?? "always";
  if (entity.raw.kind === "system") {
    return { shape: "yard", requested: null, params: { color: "#888888", opacity: 1, label, padding: 1.2, thickness: YARD.thickness } };
  }
  if (isBoard(entity, world)) {
    return {
      shape: "building",
      requested: null,
      params: { color: buildingColor(entity, world), opacity: 1, label, padding: 0.8, thickness: BUILDING.thickness, sign: entity.raw.name, facts: titleLine(entity, world), docks: linksOut(entity, world) },
    };
  }
  return {
    shape: "bay",
    requested: null,
    // Under a lens (Colour by…) the bay's floor wears the lens's colour, as the closed building does.
    params: { color: look.params.lens ? (look.params.color ?? areaColor(entity, world)) : areaColor(entity, world), opacity: 1, label: printedLabel(), padding: 0.45, thickness: BAY.thickness },
  };
}

const dressed: Skin = {
  entity(look, entity, world): EntityLook {
    const expanded = openLook(look, entity, world);

    // A closed container.
    if (entity.children.length) {
      // A closed datastore is its tank farm, one tank per table.
      if (look.shape === "drum" || look.shape === "shelf") {
        const [w, h, d] = boundsOf(look);
        const held = footprints(world, factorySkin.entity!)?.get(entity.id);
        const params: Params = stamp({ ...look.params, w: Math.max(held?.[0] ?? w, 0.5), h: Math.max(0.5, Math.min(1.4, h)), d: Math.max(held?.[1] ?? d, 0.5), tables: entity.children.length });
        if (held) params.hold = true;
        return { shape: "tanks", requested: look.requested, params, expanded };
      }
      if (look.shape !== "block") return { ...look, expanded };
      const held = footprints(world, factorySkin.entity!)?.get(entity.id);
      const [bw, , bd] = boundsOf(look);
      const [w, d] = held ?? [bw, bd];
      const h = Math.round((0.55 + 0.28 * Math.log10(Math.max(1, partsUnder(entity, world)))) * 100) / 100;
      const own = !look.params.lens;
      const color = !own ? (look.params.color ?? "#888888") : isBoard(entity, world) ? buildingColor(entity, world) : areaColor(entity, world);
      const params: Params = stamp({ ...look.params, color, w, h, d, mini: packMini(lensMini(insideOf(world, entity.id), (id) => lensColor(world, id))) });
      if (held) params.hold = true;
      const mount = mountOf(entity, world);
      if (mount) params.mount = mount;
      return { shape: "shed", requested: look.requested, params, expanded };
    }

    // Something almost everything uses: a utility main with no belts to it.
    const users = FACTORY.mains > 0 ? railsOf(world).get(entity.id) : undefined;
    if (users != null && (look.shape === "block" || look.shape === "pebble")) {
      const [w, , d] = boundsOf(look);
      return { shape: "main", requested: look.requested, params: stamp({ ...look.params, w: Math.max(w, 1.6), h: 0.6, d: Math.max(0.3, d * 0.5), users }), expanded };
    }

    const [w, h, d] = boundsOf(look);
    const mount = mountOf(entity, world);
    /** A part with params of its own, standing where its kind stands in the building. */
    const placed = (shape: string, params: Params): EntityLook => ({ shape, requested: look.requested, params: stamp({ ...params, ...(mount ? { mount } : {}) }), expanded });
    /** A part as big as the look it stands for, or as `size` says. */
    const to = (shape: string, size: [number, number, number], extra: Params = {}): EntityLook => placed(shape, { ...look.params, w: size[0], h: size[1], d: size[2], ...extra });
    switch (look.shape) {
      case "block": {
        // What it is for, how sensitive, generated or bought in, how hot: the circuit's choice, as its factory twin.
        const role = roleLook(entity, world, look.params, { date: true });
        if (role && TWIN[role.shape]) return placed(TWIN[role.shape]!, role.params);
        // Height still carries the atlas's measure, but a tall bar becomes a tall machine, not a tower. A plain machine is
        // finished, with the date code of its last change.
        const finish: Params = { polish: true };
        for (const name of ["date", "age", "family", "links"]) if (role?.params[name] != null) finish[name] = role.params[name]!;
        const loc = Number(entity.raw.metrics?.loc ?? 0);
        const grow = loc > 0 ? Math.min(1.45, Math.max(0.85, 0.8 + 0.14 * Math.log10(loc))) : 1;
        return to("machine", [+(w * grow).toFixed(2), Math.min(1.5, 0.3 + 0.34 * h), +(d * grow).toFixed(2)], finish);
      }
      case "drum": {
        if (heroesOf(world).get(entity.id) === "queue") return placed("frole-queue", look.params);
        const kind = storeSubtype(entity);
        const tables = entity.children.length || Number(look.params.tables ?? 1) || 1;
        return to(kind === "kv" || kind === "queue" ? "racks" : "tanks", [Math.max(w, 0.5), Math.max(0.5, Math.min(1.4, h)), Math.max(d, 0.5)], { tables });
      }
      case "shelf":
        return to("tanks", [Math.max(w, 0.5), Math.max(0.5, Math.min(1.4, h)), Math.max(d, 0.5)], { tables: 1 });
      case "gate":
        return to("gatehouse", [w, Math.min(h, 1), d]);
      case "orb": {
        if (heroesOf(world).get(entity.id) === "model") return placed("frole-model", look.params);
        const size: [number, number, number] = [Math.max(w, 1.2), Math.min(h, 0.8), Math.max(0.5, d * 0.6)];
        // An outside service is not the biggest thing on the floor (FIRST.trucks): at most so many median machines.
        const cap = FIRST.trucks > 0 ? FIRST.trucks * medianArea(world) : 0;
        if (cap > 0 && size[0] * size[2] > cap) {
          const k = Math.sqrt(cap / (size[0] * size[2]));
          size[0] = +(size[0] * k).toFixed(2);
          size[2] = +(size[2] * k).toFixed(2);
        }
        return to("truck", size);
      }
      case "tablet":
        return to("cabinet", [Math.max(0.4, w * 0.7), Math.min(h, 1), Math.max(0.35, d)]);
      case "beacon": {
        // An entry point by how work comes in: a start button, a mains switch or a door sensor (factory/roles.ts).
        const entry = entryLook(entity, look.params);
        return placed(TWIN[entry.shape]!, entry.params);
      }
      case "pebble":
        return to("bin", [w, Math.max(0.15, h * 0.7), d]);
      // A person and a hub keep the core shape's params, so they take the same room.
      case "figure":
        return { shape: "worker", requested: look.requested, params: stamp(look.params), expanded };
      case "hub":
        return { shape: "sorter", requested: look.requested, params: stamp(look.params), expanded };
    }
    return { ...look, expanded };
  },

  edge(look, bundle, world): Look {
    // Only the story being played, live calls and one tote per flow ride the belts (view/marks.ts).
    const riding: Params = { goods: "tote" };
    const relKind = bundle ? (world ? dominantRelKind(bundle.rels, world) : undefined) ?? bundle.kind : undefined;
    if (relKind) riding.relKind = relKind;
    if (look.shape !== "pipe" && look.shape !== "arc") return { ...look, params: { ...look.params, ...riding } };
    return { shape: "roller", requested: look.requested, params: { ...look.params, ...riding, was: look.shape, ends: "own" } };
  },
};

export const factorySkin: Skin = withStandOut(dressed, { colour: areaColor, inside: insideOf, board: isBoard });
