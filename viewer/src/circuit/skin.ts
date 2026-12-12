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
// other open container is a zone. A shape this file does not know (one from a
// plugin) is left exactly as it is.
import { ACTOR_KIND, namesActor } from "../story/people";
import type { EntityNode, World } from "../atlas/world";
import type { EntityLook, Look } from "../style/looks";
import type { Skin } from "../style/skins";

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
const EDGE_WIDTH: Record<string, number> = { line: 0.8, arc: 1, pipe: 1.3 };
const GROUP: Record<string, number> = { dome: 0.55, fence: 0, plate: 0 };

/** Solder mask colours boards really come in. A system's boards take them in turn. */
export const MASKS = ["#0e5a41", "#17437f", "#5a2270", "#7a2230", "#1d2026", "#806312"];
const MASKS_LIGHT = ["#2f8f6b", "#3c6fc0", "#8a52a8", "#b54a5a", "#4a4f5a", "#b8952c"];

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

function maskFor(entity: EntityNode, world: World): string {
  const siblings = (entity.parent ? world.entities.get(entity.parent)!.children : world.roots).filter((id) => isBoard(world.entities.get(id)!, world));
  const palette = world.theme.dark ? MASKS : MASKS_LIGHT;
  return palette[Math.max(0, siblings.indexOf(entity.id)) % palette.length]!;
}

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

function mountOf(entity: EntityNode): string | null {
  if (entity.raw.kind === "interface") return "in";
  if (entity.raw.kind === "external_service") return "out";
  return (entity.raw.tags ?? []).some((tag) => SERVICE_TAGS.has(tag)) ? "service" : null;
}

export const circuitSkin: Skin = {
  entity(look, entity, world): EntityLook {
    const board = isBoard(entity, world);
    const system = entity.raw.kind === "system";
    const label = look.expanded.params.label ?? "always";
    const expanded: Look = system
      ? { shape: "chassis", requested: null, params: { color: world.theme.dark ? "#1a2029" : "#aeb7c6", opacity: 1, label, padding: 1.5, thickness: 0.12 } }
      : board
        ? { shape: "board", requested: null, params: { color: maskFor(entity, world), opacity: 1, label, padding: 1, thickness: 0.55 } }
        : { shape: "zone", requested: null, params: { color: world.theme.tokens.ink ?? "#ffffff", opacity: 1, label, padding: 0.5, thickness: 0.02 } };

    const part = NODE[look.shape];
    if (!part) return { ...look, expanded };
    const params = { ...look.params, ...part.extra };
    const mount = mountOf(entity) ?? (board ? "board" : null);
    if (mount) params.mount = mount;
    if (look.shape === "figure" && params.stories == null) params.stories = storiesOf(entity, world);
    let shape = part.shape;
    if (look.shape === "block" && (board || system)) {
      shape = "module";
      params.mask = maskFor(entity, world);
    }
    return { shape, requested: look.requested, params, expanded };
  },

  edge(look): Look {
    const width = EDGE_WIDTH[look.shape];
    if (width == null) return look;
    // `was` keeps the factory shape, so marks (live traffic pulses) still know a pipe from a line.
    return { shape: "trace", requested: look.requested, params: { ...look.params, width: Number(look.params.width ?? 1) * width, was: look.shape } };
  },

  group(look): Look {
    const walls = GROUP[look.shape];
    if (walls == null) return look;
    return { shape: "shield", requested: look.requested, params: { ...look.params, walls } };
  },
};
