// The circuit skin: which electronic part each thing in the atlas becomes.
//
// It maps the shape the atlas's style rules chose, not the entity's kind, so
// an atlas that deliberately draws something another way keeps its meaning:
//
//   block   -> chip      (module on a closed repository or system)
//   hub     -> crystal   beacon -> led
//   pebble  -> smd       drum -> memory      gate   -> header
//   orb     -> jack      tablet -> rom
//   figure  -> standee   shelf  -> memory (one stick)
//   line, arc, pipe      -> trace
//   dome                 -> shield with walls (a runtime boundary)
//   fence, plate (group) -> shield without
//
// An open repository is a board, the open system is the chassis, and any
// other open container is a zone. A closed container on a small board is a
// glass lid over a model of what is inside. A shape this file does not know (one from a
// plugin) is left exactly as it is.
import { ACTOR_KIND, namesActor } from "../story/people";
import type { EntityNode, World } from "../atlas/world";
import type { EntityLook, Look } from "../style/looks";
import type { Skin } from "../style/skins";
import { shapes, type NodeShape } from "../shapes/types";
import { railsOf } from "../view/rails";
import { treeOf } from "../view/layoutInput";
import { arrayCell, lidSize, planOf } from "./floorplan";
import { footprints, interiorOf } from "./footprint";
import { lensMini, packMini } from "../shapes/mini";
import { lensColor } from "../view/facets";
import { SMALL } from "./small";
import { bundleScale } from "../view/edges";
import { lanesFor, TRACE } from "./trace";
import { entryLook, heroStyleParams, roleLook } from "./role";
import { maskIndex, VARIETY, zonePattern } from "./variety";
import { FIRST, printedLabel } from "../view/firstView";
import { BOARD } from "../view/board";
import { withStandOut } from "../view/standout";
import { dominantRelKind, HERO, heroesOf, interfaceSubtype, storeSubtype } from "../view/concepts";

const NODE: Record<string, { shape: string; extra?: Record<string, boolean> }> = {
  block: { shape: "chip" },
  hub: { shape: "crystal" },
  beacon: { shape: "led" },
  pebble: { shape: "smd" },
  drum: { shape: "memory" },
  gate: { shape: "header" },
  orb: { shape: "jack" },
  tablet: { shape: "rom" },
  // A person keeps the factory's standee, so they are one shape in every layout; a table is one stick of its datastore.
  figure: { shape: "standee" },
  shelf: { shape: "memory", extra: { stick: true } },
};
/** Parts that carry their own name in print on a small board. */
const MARKED = new Set(["chip", "crystal", "memory"]);
/** Narrowest and widest a bus is drawn on a planned board, in board units. The channel it runs in is `PLAN.channel` wide. */
export const BUS = { min: 0.25, perDoubling: 0.1, max: 1.3 };

/**
 * The `width` parameter that makes a trace carrying `count` relationships as
 * wide as a bus should be: wider by a fixed step each time the count doubles,
 * never wider than fits a channel beside another bus. In steps, so buses of
 * about the same load share one drawn shape.
 */
export function busWidth(count: number): number {
  const total = Math.min(BUS.max, BUS.min + BUS.perDoubling * Math.log2(Math.max(1, count)));
  const lanes = lanesFor(bundleScale(count));
  const lane = total / (1 + TRACE.pitch * (lanes - 1));
  return +(Math.round(lane / TRACE.lane / 0.5) * 0.5).toFixed(1);
}

/** Which of the stripes a family's cells carry: the same family the same stripe everywhere. */
function stripeOf(kin: string): number {
  let sum = 0;
  for (let i = 0; i < kin.length; i++) sum = (sum * 31 + kin.charCodeAt(i)) >>> 0;
  return sum % 3;
}

const EDGE_WIDTH: Record<string, number> = { line: 0.8, arc: 1, pipe: 1.3 };
const GROUP: Record<string, number> = { dome: 0.55, fence: 0, plate: 0 };

/** Solder mask colours boards really come in. A system's boards take them in turn. */
export const MASKS = ["#0e5a41", "#17437f", "#5a2270", "#7a2230", "#1d2026", "#806312"];
const MASKS_LIGHT = ["#2f8f6b", "#3c6fc0", "#8a52a8", "#b54a5a", "#4a4f5a", "#b8952c"];
/**
 * The same palettes with the red swapped for a slate (FIRST.masks "calm"): red reads as "something is wrong", and a
 * whole board in it was the first thing a reader saw. Swapped in place, so every other board keeps its colour.
 */
export const CALM_MASKS = MASKS.map((c) => (c === "#7a2230" ? "#2b4a58" : c));
const CALM_MASKS_LIGHT = MASKS_LIGHT.map((c) => (c === "#b54a5a" ? "#4f7b8a" : c));

const SERVICE_TAGS = new Set(["tests", "tooling", "ci"]);

/** A board is a repository. In an atlas with no repositories, whatever sits at the top is. */
export function isBoard(entity: EntityNode, world: World): boolean {
  if (entity.raw.kind === "repository") return true;
  if (entity.raw.kind === "system") return false;
  for (let at = entity.parent; at; at = world.entities.get(at)?.parent ?? null) {
    const kind = world.entities.get(at)?.raw.kind;
    if (kind === "repository") return false;
    if (kind !== "system") return false; // Under something that is itself the board.
  }
  // At the top, or directly under systems: a board if it holds things, unless a sibling is a repository.
  const siblings = entity.parent ? world.entities.get(entity.parent)!.children : world.roots;
  return entity.children.length > 0 && !siblings.some((id) => world.entities.get(id)?.raw.kind === "repository");
}

/** The one board colour under every map (`BOARD.ground`), so areas and parts are the colour on the screen: dark and light theme. */
const GRAPHITE = ["#23272e", "#b9bec6"] as const;

function maskFor(entity: EntityNode, world: World): string {
  if (BOARD.ground === "graphite") return GRAPHITE[world.theme.dark ? 0 : 1];
  const siblings = (entity.parent ? world.entities.get(entity.parent)!.children : world.roots).filter((id) => isBoard(world.entities.get(id)!, world));
  const calm = FIRST.masks === "calm";
  const palette = world.theme.dark ? (calm ? CALM_MASKS : MASKS) : calm ? CALM_MASKS_LIGHT : MASKS_LIGHT;
  return palette[maskIndex(entity, siblings, palette.length)]!;
}

/** The mask colour of the top zone a container sits in: the board's children take the colours in turn. */
function zoneColor(entity: EntityNode, world: World): string {
  const palette = world.theme.dark ? ZONES : ZONES_LIGHT;
  const path = [...world.ancestors(entity.id).reverse(), entity.id];
  // The first container that has siblings decides: below a lone root, its children.
  let list: readonly string[] = world.roots;
  for (const id of path) {
    const index = list.indexOf(id);
    if (list.length > 1) return palette[Math.max(0, index) % palette.length]!;
    list = world.entities.get(id)!.children;
  }
  return palette[0]!;
}
const ZONES = ["#2f6fd0", "#8a48b0", "#c0445a", "#3f9a76", "#b8862a", "#2c8f98", "#c2622c", "#6a7386"];
const ZONES_LIGHT = ["#3c6fc0", "#8a52a8", "#b54a5a", "#2f8f6b", "#b8952c", "#2c8f98", "#c2622c", "#5d6676"];

/** Stories whose actor names this person, for the rings on their pad. Matched as story/people.ts matches them. */
function storiesOf(entity: EntityNode, world: World): number {
  const people = [...world.entities.values()].filter((e) => e.raw.kind === ACTOR_KIND).map((e) => ({ id: e.id, name: e.raw.name }));
  let count = 0;
  for (const doc of world.docs) {
    for (const story of (doc.atlas as { stories?: { actor?: string | null }[] }).stories ?? []) {
      const best = Math.max(0, ...people.map((p) => namesActor(story.actor, p)));
      if (best > 0 && namesActor(story.actor, { id: entity.id, name: entity.raw.name }) === best) count++;
    }
  }
  return count;
}

/** Links with one end on this board and the other off it: one edge finger each (circuit/boards.ts). */
export function linksOut(entity: EntityNode, world: World): number {
  const inside = new Set([entity.id, ...world.descendants(entity.id)]);
  let n = 0;
  for (const rel of world.relationships) if (inside.has(rel.from) !== inside.has(rel.to)) n++;
  return n;
}

/** The median footprint (top area, scene units) of a plain module drawn as a chip: what "median part" means for the floors. */
export function medianChipArea(world: World): number {
  return world.keep("median-chip-area", () => {
    const areas: number[] = [];
    for (const node of world.entities.values()) {
      if (node.children.length || node.look.shape !== "block") continue;
      const [w, , d] = (shapes.get("chip") as NodeShape | undefined)?.bounds(node.look.params) ?? [1, 1, 1];
      areas.push(w * d);
    }
    areas.sort((a, b) => a - b);
    return areas.length ? areas[Math.floor(areas.length / 2)]! : 0;
  });
}

/** A memory part's `radius` so its footprint is at least `share` of the median chip's; its own when already that big. */
function storeRadius(world: World, params: Look["params"], share: number): number {
  const radius = Number(params.radius ?? 1);
  const median = medianChipArea(world);
  const memory = shapes.get("memory") as NodeShape | undefined;
  if (!memory || !(median > 0)) return radius;
  const [w, , d] = memory.bounds(params);
  const area = w * d;
  // Footprint grows with the square of the radius.
  return area >= median * share ? radius : +(radius * Math.sqrt((median * share) / Math.max(1e-6, area))).toFixed(2);
}

/** Whole-zone compass: mount a leaf or homogeneous container by >= 70% of its leaf descendants. */
export function zoneMount(
  entity: EntityNode,
  world: World,
  storesBelow: boolean,
  serviceTags: Set<string>,
): string | null {
  if (entity.raw.kind === "interface") return "in";
  if (entity.raw.kind === "external_service") return "out";
  if (storesBelow && (entity.raw.kind === "datastore" || entity.raw.kind === "asset_set")) return "store";
  if ((entity.raw.tags ?? []).some((tag) => serviceTags.has(tag))) return "service";
  if (
    !entity.children.length ||
    entity.raw.kind === "system" ||
    entity.raw.kind === "repository" ||
    isBoard(entity, world)
  ) {
    return null;
  }
  const leaves: EntityNode[] = [];
  const stack = [...entity.children];
  const seen = new Set<string>([entity.id]);
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    const node = world.entities.get(id);
    if (!node) continue;
    if (node.children.length) stack.push(...node.children);
    else leaves.push(node);
  }
  if (!leaves.length) return null;
  const share = (pred: (n: EntityNode) => boolean) => leaves.filter(pred).length / leaves.length;
  if (share((n) => n.raw.kind === "external_service") >= 0.7) return "out";
  if (storesBelow && share((n) => n.raw.kind === "datastore" || n.raw.kind === "asset_set") >= 0.7) return "store";
  if (share((n) => (n.raw.tags ?? []).some((tag) => serviceTags.has(tag))) >= 0.7) return "service";
  if (share((n) => n.raw.kind === "interface" || n.raw.kind === "actor") >= 0.7) return "in";
  return null;
}

function mountOf(entity: EntityNode, world: World): string | null {
  return zoneMount(entity, world, SMALL.storesBelow, SERVICE_TAGS);
}

const dressed: Skin = {
  entity(look, entity, world): EntityLook {
    const board = isBoard(entity, world);
    const system = entity.raw.kind === "system";
    const label = look.expanded.params.label ?? "always";
    const expanded: Look = system
      ? { shape: "chassis", requested: null, params: { color: world.theme.dark ? "#1a2029" : "#aeb7c6", opacity: 1, label, padding: 1.5, thickness: 0.12 } }
      : board
        ? // A planned board fills its rectangle (`whole`): it is not cut to fit (circuit/cut.ts).
          { shape: "board", requested: null, params: { color: maskFor(entity, world), opacity: 1, label, padding: SMALL.boardPad, thickness: 0.55, fiducial: VARIETY.fiducial, ...(planOf(treeOf(world)) ? { whole: true } : SMALL.titleBlock ? { title: true, fingers: linksOut(entity, world) } : {}) } }
        : planOf(treeOf(world))
          ? { shape: "zone", requested: null, params: { color: world.theme.tokens.ink ?? "#ffffff", opacity: 1, label, padding: SMALL.zonePad, thickness: 0.02 } }
          : // On a small board a zone is a copper pour in its area's colour, with its name printed in its corner (circuit/marking.ts): no pin.
            { shape: "zone", requested: null, params: { color: look.params.lens ? (look.params.color ?? zoneColor(entity, world)) : zoneColor(entity, world), opacity: 1, label: printedLabel(), padding: SMALL.zonePad, thickness: 0.02, pour: true, floor: zonePattern(entity, world), stitch: VARIETY.stitch } };

    // On a big board the spine is drawn as a backplane, and a look-alike folder in a row of slots as a card.
    if (!system && !board && entity.children.length) {
      const plan = planOf(treeOf(world));
      const special = plan?.spine === entity.id ? "backplane" : plan && entity.parent && plan.cut.get(entity.parent) === "slots" ? "card" : null;
      if (special) expanded.shape = special;
    }
    // On a big board a closed folder is a package that fills the folder's outline (circuit/floorplan.ts).
    if (entity.children.length) {
      const plan = planOf(treeOf(world));
      const size = plan && lidSize(plan, entity.id);
      if (plan && size) {
        const parts = plan.parts.get(entity.id) ?? 1;
        let levels = 0;
        const deepest = (id: string, depth: number) => {
          levels = Math.max(levels, depth);
          if (depth < 4) for (const child of world.entities.get(id)!.children) if (world.entities.get(child)!.children.length) deepest(child, depth + 1);
        };
        deepest(entity.id, 1);
        // Each top zone of the board has a solder mask colour, and everything in it wears it, so a
        // zone reads as one area however far it is opened. A colour a lens set is kept.
        const own = !look.params.lens;
        const color = own ? zoneColor(entity, world) : (look.params.color ?? "#888888");
        return { shape: "package", requested: look.requested, params: { ...look.params, color, w: size[0], d: size[1], h: Math.round((0.3 + 0.22 * Math.log10(parts)) * 100) / 100, levels }, expanded };
      }
    }
    // On a small board a closed container is a package too, as big as it is when everything is open, and an open
    // one never shrinks below that: opening reveals and moves nothing (circuit/footprint.ts).
    if (entity.children.length) {
      const size = footprints(world, circuitSkin.entity!)?.get(entity.id);
      if (size) {
        let [parts, levels] = [0, 0];
        const walk = (id: string, depth: number) => {
          const inside = world.entities.get(id)!.children;
          if (inside.length) levels = Math.max(levels, depth);
          for (const child of inside) {
            parts++;
            walk(child, depth + 1);
          }
        };
        walk(entity.id, 1);
        const params: Look["params"] = { ...look.params, w: size[0], d: size[1], h: Math.round((0.3 + 0.22 * Math.log10(Math.max(1, parts))) * 100) / 100, levels: Math.min(4, levels), hold: true };
        // The lid wears the colour its area has when open, so a closed and an open area are the same place. A colour a lens set is kept.
        if (!look.params.lens) params.color = board ? maskFor(entity, world) : zoneColor(entity, world);
        const mount = mountOf(entity, world) ?? (board ? "board" : null);
        if (mount) params.mount = mount;
        // Under the glass: what is inside, where it stands when open. The name is printed on the glass.
        params.mini = packMini(lensMini(interiorOf(world, entity.id), (id) => lensColor(world, id)));
        if (FIRST.minis === "quiet") params.quiet = true;
        params.label = printedLabel();
        return { shape: "glasslid", requested: look.requested, params, expanded };
      }
    }
    // Something almost everything links to is a rail: a bus bar, with no wires drawn to it (view/rails.ts).
    const users = railsOf(world).get(entity.id);
    if (users != null && look.shape === "block") return { shape: "rail", requested: look.requested, params: { ...look.params, users, ...(planOf(treeOf(world)) ? {} : { mount: "rail" }) }, expanded };

    // On a planned board a look-alike file stands as a cell of its family's array (circuit/floorplan.ts).
    if (look.shape === "block" && entity.parent && !entity.children.length) {
      const plan = planOf(treeOf(world));
      const kin = plan?.arrays.get(entity.id);
      const side = kin != null ? arrayCell(plan!, entity.parent) : null;
      if (side) return { shape: "cell", requested: look.requested, params: { ...look.params, side, stripe: stripeOf(kin!) }, expanded };
    }

    const part = NODE[look.shape];
    if (!part) return { ...look, expanded };
    const params: Look["params"] = { ...look.params, ...part.extra };
    // A datastore is drawn no smaller than the median part (FIRST.stores), so where data lives can be found from afar.
    if (part.shape === "memory" && !params.stick && FIRST.stores > 0) params.radius = storeRadius(world, params, FIRST.stores);
    // These carry their name in print (circuit/marking.ts), so no pin floats over them.
    if (MARKED.has(part.shape) && !planOf(treeOf(world))) params.label = printedLabel();
    const mount = mountOf(entity, world) ?? (board ? "board" : null);
    if (mount) params.mount = mount;
    if (look.shape === "figure" && params.stories == null) params.stories = storiesOf(entity, world);
    if (HERO.subtypes && part.shape === "memory" && !params.stick) {
      const subtype = storeSubtype(entity);
      if (subtype) params.subtype = subtype;
    }
    if (HERO.subtypes && part.shape === "header") {
      const subtype = interfaceSubtype(entity);
      if (subtype) params.subtype = subtype;
    }
    let shape = part.shape;
    // A crystal beats only at a rate something measured (live data sets `speed`). The hub's default of 1
    // would make every coordinator beat once a second, which reads as data and is not.
    if (shape === "crystal" && params.speed === 1) params.speed = 0;
    if (look.shape === "block" && (board || system)) {
      shape = "module";
      params.mask = maskFor(entity, world);
    } else if (shape === "jack" && SMALL.roles && HERO.mode !== "off" && heroesOf(world).get(entity.id) === "model") {
      return { shape: "role-model", requested: look.requested, params: { ...params, ...heroStyleParams("model") }, expanded };
    } else if (shape === "memory" && SMALL.roles && HERO.mode !== "off" && heroesOf(world).get(entity.id) === "queue") {
      // A queue the facts name (Kafka, RabbitMQ...) draws as a queue near; at Fit it is a store like the rest.
      return { shape: "role-queue", requested: look.requested, params: { ...params, ...heroStyleParams("queue") }, expanded };
    } else if (shape === "chip" && SMALL.roles) {
      // What it is for, how sensitive, generated or bought in, how hot (circuit/role.ts).
      const role = roleLook(entity, world, params);
      if (role) return { shape: role.shape, requested: look.requested, params: role.params, expanded };
    } else if (shape === "led" && SMALL.roles) {
      const entry = entryLook(entity, params);
      return { shape: entry.shape, requested: look.requested, params: entry.params, expanded };
    }
    return { shape, requested: look.requested, params, expanded };
  },

  edge(look, bundle, world): Look {
    const width = EDGE_WIDTH[look.shape];
    if (width == null) return look;
    // `was` keeps the factory shape, so marks (live traffic pulses) still know a pipe from a line.
    const params: Look["params"] = { ...look.params, width: Number(look.params.width ?? 1) * width, was: look.shape };
    // On a planned board a trace sized for one chip is a hair: a bus is as wide as what it carries, within its channel.
    const planned = Boolean(bundle && world && planOf(treeOf(world)));
    if (planned) (params.width = busWidth(bundle!.rels.length)), (params.unpatterned = true);
    // A small board reads left to right, so a link that runs back is drawn as feedback (circuit/trace.ts).
    else if (SMALL.feedback) params.feedback = true;
    const relKind = bundle ? (world ? dominantRelKind(bundle.rels, world) : undefined) ?? bundle.kind : undefined;
    if (relKind && HERO.linkKinds) params.relKind = relKind;
    return { shape: "trace", requested: look.requested, params };
  },

  group(look): Look {
    const walls = GROUP[look.shape];
    if (walls == null) return look;
    return { shape: "shield", requested: look.requested, params: { ...look.params, walls } };
  },

  // A closed board prints its areas' names itself (circuit/lids.ts); the model under a lid has none.
  inside: (look, entity, world) => (look.params.mini && look.params.says !== "areas" ? interiorOf(world, entity.id) : []),
};

export const circuitSkin: Skin = withStandOut(dressed, {
  colour: zoneColor,
  inside: interiorOf,
  board: isBoard,
  // A planned board's parts fill the outlines its floorplan gave them.
  skip: (world) => planOf(treeOf(world)) != null,
});
