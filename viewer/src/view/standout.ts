// Which parts stand out. A skin decides what a thing looks like; this sets, on top of that, how big it is and how much
// colour it keeps, from what it is for: special parts (an agent, a model, a gateway) biggest, then stores, ways in
// and guarded parts, and ordinary code low and grey, as tall as it has lines. It also tells a closed part how to show
// what is in it. The circuit's and the factory's skins both end here; the choices are in view/board.ts.
import type { EntityNode, World } from "../atlas/world";
import type { MiniItem } from "../shapes/mini";
import type { EntityLook, Look } from "../style/looks";
import type { Skin } from "../style/skins";
import { BOARD } from "./board";
import { familyOf } from "./families";

const SPECIAL = /^f?role-(agent|model|bot|queue|gateway|plugin|auth)$/;
const IMPORTANT = /^(f?role-(trigger|secure)|memory|tanks|racks|header|gatehouse|dock)$/;
const PLAIN = /^(chip|machine|f?role-heatsink)$/;
/** Closed containers drawn with their contents showing. */
const LIDDED = new Set(["glasslid", "shed"]);
/** Containers that are drawn as one part even with things in them. */
const WHOLE = new Set(["memory", "tanks", "racks"]);
/** What ordinary code is drawn in. A part's body is a good deal darker than its colour, so this is a light grey. */
const GREY = "#a3adbd";

export const isSpecial = (shape: string) => SPECIAL.test(shape);
export const isImportant = (shape: string) => isSpecial(shape) || IMPORTANT.test(shape);
/** Whether a part is drawn in the grey of ordinary code. */
export const isGrey = (params: Look["params"]) => params.color === GREY;
export const isPlain = (shape: string) => PLAIN.test(shape);

const linesOf = (e: EntityNode) => Number((e.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);
/** Height against a part's usual one: a wafer up to 20 lines, its usual height at about 170, and 2.6 times it from about 23,000. */
export const heightForLines = (lines: number) => +Math.min(2.6, 0.3 + 0.75 * Math.log10(Math.max(20, lines) / 20)).toFixed(2);

/** What a skin knows and this does not. */
export interface Surroundings {
  /** The colour of the area a thing stands in. */
  colour(entity: EntityNode, world: World): string;
  /** What stands in a closed container, where it stands when the container is open. */
  inside(world: World, id: string): readonly MiniItem[];
  board(entity: EntityNode, world: World): boolean;
  /** A map this leaves alone. */
  skip?(world: World): boolean;
}

/** A skin whose parts are set apart by what they are for. */
export function withStandOut(skin: Skin, around: Surroundings): Skin {
  return { ...skin, entity: (look, entity, world) => (around.skip?.(world) ? skin.entity!(look, entity, world) : standOut(skin.entity!(look, entity, world), entity, world, around)) };
}

export function standOut(look: EntityLook, entity: EntityNode, world: World, around: Surroundings): EntityLook {
  const whole = !entity.children.length || WHOLE.has(look.shape);
  const add = LIDDED.has(look.shape) ? lidParams(look, entity, world, around) : whole ? partParams(look, entity) : null;
  if (!add) return look;
  const params = { ...look.params, ...add };
  if (add.says) delete params.quiet; // A model that says what each thing is needs each thing's colour.
  return { ...look, params };
}

function partParams({ shape, params }: EntityLook, entity: EntityNode): Look["params"] | null {
  const out: Look["params"] = {};
  const grow = +(BOARD.grow * (isSpecial(shape) ? BOARD.special : isImportant(shape) ? BOARD.important : 1)).toFixed(2);
  if (grow !== 1) out.grow = grow;
  if (isPlain(shape)) {
    // A colour or a height the reader chose (Colour by, Height) says something of its own, and is kept.
    if (BOARD.plain === "grey" && !params.lens) out.color = GREY;
    if (BOARD.heightByLines && !params.sized) out.tall = heightForLines(linesOf(entity));
  }
  return Object.keys(out).length ? out : null;
}

/** How a closed container shows what is in it: `says` names the way, `kinds` and `tints` are the facts it draws from. */
function lidParams(look: EntityLook, entity: EntityNode, world: World, around: Surroundings): Look["params"] | null {
  const items = around.inside(world, entity.id);
  if (look.shape === "shed") return BOARD.roof === "glass" ? { says: "glass" } : null;
  const at = (item: MiniItem) => (item.id ? world.entities.get(item.id) : undefined);
  if (around.board(entity, world)) {
    if (BOARD.first !== "areas") return null;
    return { says: "areas", tints: items.map((i) => (at(i) && i.h <= 0 ? around.colour(at(i)!, world).slice(1) : "")).join(",") };
  }
  if (BOARD.lid !== "models") return null;
  // One letter per thing, in the model's order: the family that says which small model stands for it.
  return { says: "models", kinds: items.map((i) => (at(i) && i.h > 0 ? familyOf(at(i)!.raw.kind, at(i)!.raw.tags ?? [], "")[0]! : "-")).join("") };
}
