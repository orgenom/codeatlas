// The factory skin: what each thing in the atlas becomes on the factory floor.
//
// It maps the shape the atlas's style rules chose, as the circuit skin does,
// so an atlas that draws something another way on purpose keeps its meaning:
//
//   block   -> machine (or press)       drum, shelf -> tanks (or racks)
//   gate    -> dock                     orb         -> truck
//   tablet  -> cabinet                  beacon      -> clock
//   pebble  -> crate                    a rail      -> main
//   pipe, arc -> roller belt (or overhead track); line stays floor paint
//
// An open system is a yard, an open repository a building, any other open
// container a bay. A closed container is a shed over a model of its contents.
// Every choice is a knob in factory/knobs.ts; with the knobs at `TODAY` this
// draws exactly what the factory drew before (style/factorySkin.ts).
import { entryLook, heroStyleParams, roleLook } from "../circuit/role";
import { TWIN } from "./roles";
import type { EntityNode, World } from "../atlas/world";
import { withStandOut } from "../view/standout";
import { isBoard, linksOut, zoneMount } from "../circuit/skin";
import { titleLine } from "../circuit/marking";
import { lensMini, packMini } from "../shapes/mini";
import { lensColor } from "../view/facets";
import { shapes, type NodeShape, type Params } from "../shapes/types";
import { factorySkin as hallSkin, hallModel } from "../style/factorySkin";
import type { EntityLook, Look } from "../style/looks";
import type { Skin } from "../style/skins";
import { railsOf } from "../view/rails";
import { BAY, BUILDING, YARD } from "./floors";
import { footprints, insideOf } from "./footprint";
import { FACTORY } from "./knobs";
import { FIRST, printedLabel } from "../view/firstView";
import { dominantRelKind, HERO, heroesOf, storeSubtype } from "../view/concepts";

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
/** Where a thing stands in its building on the `flow` plan (circuit/arrange.ts): receiving, shipping, the service strip. */
function mountOf(entity: EntityNode, world: World): string | null {
  if (FACTORY.plan !== "flow") return null;
  if (isBoard(entity, world)) return "board";
  return zoneMount(entity, world, false, SERVICE_TAGS);
}

/** The knobs a look was made under, so a change of knob gives a new look and the scene rebuilds it. */
const stamp = (params: Params): Params => ({ ...params, safety: FACTORY.colour === "safety", ...(FACTORY.names === "painted" ? { label: printedLabel() } : {}) });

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
  if (entity.raw.kind === "system" && FACTORY.building === "building") {
    return { shape: "yard", requested: null, params: { color: "#888888", opacity: 1, label, padding: 1.2, thickness: YARD.thickness } };
  }
  if (isBoard(entity, world) && FACTORY.building === "building") {
    const dressed: Params = FACTORY.dressing ? { dressed: true, sign: entity.raw.name, facts: titleLine(entity, world), docks: linksOut(entity, world) } : {};
    return { shape: "building", requested: null, params: { color: buildingColor(entity, world), opacity: 1, label, padding: 0.8, thickness: BUILDING.thickness, ...dressed } };
  }
  if (entity.raw.kind === "system" || isBoard(entity, world) || FACTORY.floor === "plate") return look.expanded;
  const painted = FACTORY.names === "painted";
  return {
    shape: "bay",
    requested: null,
    // Under a lens (Colour by…) the bay's floor wears the lens's colour, as the closed building does.
    params: { color: look.params.lens ? (look.params.color ?? areaColor(entity, world)) : areaColor(entity, world), opacity: 1, label: painted ? printedLabel() : label, padding: painted ? 0.45 : 0.35, thickness: BAY.thickness, partitions: FACTORY.floor === "partitions" },
  };
}

const dressed: Skin = {
  entity(look, entity, world): EntityLook {
    const expanded = openLook(look, entity, world);

    // A closed container.
    if (entity.children.length) {
      // A closed datastore is its tank farm, one tank per table.
      if ((look.shape === "drum" || look.shape === "shelf") && FACTORY.store !== "drum") {
        const [w, h, d] = boundsOf(look);
        const held = footprints(world, factorySkin.entity!)?.get(entity.id);
        const params: Params = stamp({ ...look.params, w: Math.max(held?.[0] ?? w, 0.5), h: Math.max(0.5, Math.min(1.4, h)), d: Math.max(held?.[1] ?? d, 0.5), tables: entity.children.length });
        if (held) params.hold = true;
        return { shape: FACTORY.store === "racks" ? "racks" : "tanks", requested: look.requested, params, expanded };
      }
      if (FACTORY.closed === "hall" || look.shape !== "block") {
        const today = hallSkin.entity!(look, entity, world);
        return { ...today, expanded };
      }
      const held = footprints(world, factorySkin.entity!)?.get(entity.id);
      const [bw, bh, bd] = boundsOf(look);
      const [w, d] = held ?? [bw, bd];
      const h = Math.round((0.55 + 0.28 * Math.log10(Math.max(1, partsUnder(entity, world)))) * 100) / 100;
      const own = !look.params.lens;
      const color = !own ? (look.params.color ?? "#888888") : isBoard(entity, world) ? buildingColor(entity, world) : areaColor(entity, world);
      const mini = held ? insideOf(world, entity.id) : hallModel(entity, world, w, Math.max(bh, h), d);
      const params: Params = stamp({ ...look.params, color, w, h, d, mini: packMini(lensMini(mini, (id) => lensColor(world, id))), roof: FACTORY.closed === "roof" ? "roof" : "shed" });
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
    const to = (shape: string, size: [number, number, number], extra: Params = {}): EntityLook => ({
      shape,
      requested: look.requested,
      params: stamp({ ...look.params, w: size[0], h: size[1], d: size[2], ...extra, ...(mountOf(entity, world) ? { mount: mountOf(entity, world)! } : {}) }),
      expanded,
    });
    switch (look.shape) {
      case "block": {
        if (FACTORY.machine === "bar") break;
        const kit: Params = FACTORY.machine === "press" ? { press: true, gantry: 0.18 } : {};
        // What it is for, how sensitive, generated or bought in, how hot: the circuit's choice, as its factory twin.
        const role = FACTORY.roles ? roleLook(entity, world, look.params, { date: true }) : null;
        if (role && TWIN[role.shape]) return { shape: TWIN[role.shape]!, requested: look.requested, params: stamp({ ...role.params, ...(mountOf(entity, world) ? { mount: mountOf(entity, world)! } : {}) }), expanded };
        // Height still carries the atlas's measure, but a tall bar becomes a tall machine, not a tower. With roles on,
        // a plain machine is finished, with the date code of its last change (the review's factory pick C).
        const finish: Params = role
          ? {
              polish: true,
              ...(role.params.date != null ? { date: role.params.date, age: role.params.age } : {}),
              ...(role.params.family != null ? { family: role.params.family } : {}),
              ...(role.params.links != null ? { links: role.params.links } : {}),
            }
          : {};
        const loc = Number(entity.raw.metrics?.loc ?? 0);
        const locScale = FACTORY.footprintBySize && loc > 0 ? Math.min(1.45, Math.max(0.85, 0.8 + 0.14 * Math.log10(loc))) : 1;
        return to("machine", [+(w * locScale).toFixed(2), Math.min(1.5, 0.3 + 0.34 * h), +(d * locScale).toFixed(2)], { ...kit, ...finish });
      }
      case "drum": {
        if (FACTORY.store === "drum") break;
        const tables = entity.children.length || Number(look.params.tables ?? 1) || 1;
        if (FACTORY.roles && HERO.mode !== "off" && heroesOf(world).get(entity.id) === "queue") {
          return { shape: "frole-queue", requested: look.requested, params: stamp({ ...look.params, ...heroStyleParams("queue"), ...(mountOf(entity, world) ? { mount: mountOf(entity, world)! } : {}) }), expanded };
        }
        const sub = HERO.subtypes ? storeSubtype(entity) : null;
        const storeShape = FACTORY.store === "racks" || sub === "kv" || sub === "queue" ? "racks" : "tanks";
        return to(storeShape, [Math.max(w, 0.5), Math.max(0.5, Math.min(1.4, h)), Math.max(d, 0.5)], { tables });
      }
      case "shelf":
        if (FACTORY.table === "shelf") break;
        if (FACTORY.table === "totes") return to("totes", [Math.max(w, 0.45), Math.max(0.3, Math.min(1.2, h * 2)), Math.max(d, 0.4)]);
        return to(FACTORY.store === "racks" ? "racks" : "tanks", [Math.max(w, 0.5), Math.max(0.5, Math.min(1.4, h)), Math.max(d, 0.5)], { tables: 1 });
      case "gate":
        if (FACTORY.gate === "arch") break;
        return to(FACTORY.gate, [w, Math.min(h, 1), d]);
      case "orb": {
        if (FACTORY.roles && HERO.mode !== "off" && heroesOf(world).get(entity.id) === "model") {
          return { shape: "frole-model", requested: look.requested, params: stamp({ ...look.params, ...heroStyleParams("model"), ...(mountOf(entity, world) ? { mount: mountOf(entity, world)! } : {}) }), expanded };
        }
        if (FACTORY.orb === "globe") break;
        const size: [number, number, number] = [Math.max(w, 1.2), Math.min(h, 0.8), Math.max(0.5, d * 0.6)];
        // An outside service is not the biggest thing on the floor (FIRST.trucks): at most so many median machines.
        const cap = FIRST.trucks > 0 ? FIRST.trucks * medianArea(world) : 0;
        if (cap > 0 && size[0] * size[2] > cap) {
          const k = Math.sqrt(cap / (size[0] * size[2]));
          size[0] = +(size[0] * k).toFixed(2);
          size[2] = +(size[2] * k).toFixed(2);
        }
        return to(FACTORY.orb, size);
      }
      case "tablet":
        if (FACTORY.tablet === "tablet") break;
        return FACTORY.tablet === "board"
          ? to("notices", [Math.max(0.5, w * 0.8), Math.min(h, 1), Math.max(0.3, d)])
          : to("cabinet", [Math.max(0.4, w * 0.7), Math.min(h, 1), Math.max(0.35, d)]);
      case "beacon":
        // An entry point by how work comes in: a start button, a mains switch or a door sensor (factory/roles.ts).
        if (FACTORY.roles) {
          const entry = entryLook(entity, look.params);
          return { shape: TWIN[entry.shape]!, requested: look.requested, params: stamp({ ...entry.params, ...(mountOf(entity, world) ? { mount: mountOf(entity, world)! } : {}) }), expanded };
        }
        if (FACTORY.beacon === "beacon") break;
        return FACTORY.beacon === "arm" ? to("arm", [Math.max(w, 0.6), Math.min(h, 1.1), Math.max(w, 0.6)]) : to("clock", [w, Math.min(h, 1.3), w]);
      case "pebble":
        if (FACTORY.pebble === "pebble") break;
        return to(FACTORY.pebble, [w, Math.max(0.15, h * 0.7), d]);
      // A person and a hub keep the core shape's params, so they take the same room.
      case "figure":
        if (FACTORY.figure === "cutout") break;
        return { shape: "worker", requested: look.requested, params: stamp(look.params), expanded };
      case "hub":
        if (FACTORY.hub === "turntable") break;
        return { shape: "sorter", requested: look.requested, params: stamp(look.params), expanded };
    }
    return { ...look, expanded };
  },

  edge(look, bundle, world): Look {
    const belt = FACTORY.belt;
    const goods: Params = FACTORY.goods === "trains" ? {} : { goods: FACTORY.goods };
    const relKind = bundle ? (world ? dominantRelKind(bundle.rels, world) : undefined) ?? bundle.kind : undefined;
    const relParam: Params = relKind && HERO.linkKinds ? { relKind } : {};
    const extra: Params = { ...goods, ...relParam };
    if (belt === "railed" || (look.shape !== "pipe" && look.shape !== "arc")) {
      return Object.keys(extra).length === 0 ? look : { ...look, params: { ...look.params, ...extra } };
    }
    const shape = belt === "overhead" && look.shape === "pipe" ? "overhead" : "roller";
    return { shape, requested: look.requested, params: { ...look.params, ...extra, was: look.shape, arrows: FACTORY.arrows, ends: "own" } };
  },
};

export const factorySkin: Skin = withStandOut(dressed, { colour: areaColor, inside: insideOf, board: isBoard });
