// The factory skin: the one thing the factory floor draws its own way.
//
// A closed container is a `block` by default, cut into one floor per child:
// every closed container looks the same. Here it becomes a glass `hall` over
// a small model of its children, each in its own colour and as big as its
// share (lines of code when the atlas has them, else what it holds), in the
// order the atlas lists them. A leaf, and any shape the atlas chose on
// purpose, is left exactly as it is.
import type { EntityNode, World } from "../atlas/world";
import { lensMini, packMini, type MiniItem } from "../shapes/mini";
import { lensColor } from "../view/facets";
import type { EntityLook } from "./looks";
import { skins, type Skin } from "./skins";

/** Most children modelled in one hall. The biggest are kept, in their order. */
export const HALL_MAX = 24;

const weightOf = (entity: EntityNode, world: World): number => {
  const loc = (entity.raw.metrics as Record<string, number> | undefined)?.loc;
  return Math.sqrt(loc && loc > 0 ? loc : 40 * (1 + world.descendants(entity.id).length));
};

/** The children of a container as a grid of small blocks inside a w by d footprint, h high. */
export function hallModel(entity: EntityNode, world: World, w: number, h: number, d: number): MiniItem[] {
  let kids = entity.children.map((id) => world.entities.get(id)!).filter(Boolean);
  if (kids.length > HALL_MAX) {
    const keep = new Set([...kids].sort((a, b) => weightOf(b, world) - weightOf(a, world)).slice(0, HALL_MAX));
    kids = kids.filter((kid) => keep.has(kid));
  }
  if (!kids.length) return [];
  const cols = Math.max(1, Math.min(kids.length, Math.round(Math.sqrt((kids.length * w) / d))));
  const rows = Math.ceil(kids.length / cols);
  const [cw, cd] = [(w * 0.9) / cols, (d * 0.9) / rows];
  const most = Math.max(...kids.map((kid) => weightOf(kid, world)));
  return kids.map((kid, i) => {
    const share = 0.45 + 0.55 * (weightOf(kid, world) / most);
    const color = String(kid.look.params.color ?? "#888888");
    return {
      x: -w * 0.45 + cw * ((i % cols) + 0.5),
      z: -d * 0.45 + cd * (Math.floor(i / cols) + 0.5),
      w: cw * 0.8 * share,
      d: cd * 0.8 * share,
      h: h * 0.62 * share,
      color: /^#[0-9a-f]{6}$/i.test(color) ? color : "#888888",
      id: kid.id,
    };
  });
}

export const factorySkin: Skin = {
  entity(look, entity, world): EntityLook {
    if (look.shape !== "block" || !entity.children.length) return look;
    const [w, h, d] = [Number(look.params.width ?? 1), Number(look.params.height ?? 1), Number(look.params.depth ?? 1)];
    return { ...look, shape: "hall", params: { ...look.params, mini: packMini(lensMini(hallModel(entity, world, w, h, d), (id) => lensColor(world, id))) } };
  },
};

skins.register("factory", factorySkin);
