// Marking: names printed on the things themselves.
//
// A real chip carries its part number on its package and a board names its
// areas in silkscreen. Here every part that has a flat top carries its own
// name, with one line under it for what it is made of, and every area and
// board carries its name in its corner. Nothing floats over the board, so a
// hundred names cover nothing; a pin (scene/pins.ts) still comes up for the
// thing you point at or pick.
//
// It is a layer like any other (view/layers.ts): it reads the boxes of the
// frame and each thing's look, and adds lines of print (scene/prints.ts).
// Which shapes are written on, and where, is the `FACES` table: a new part
// gets a name by adding its face there.
import type { EntityNode, World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import type { Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { treeOf } from "../view/layoutInput";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import { planOf } from "./floorplan";
import { interiorOf } from "./footprint";
import { lidPrints } from "./lids";
import { scaleOf } from "../shapes/scaled";
import { SILK, titleOf } from "./boards";
import { chipFace, crystalFace, glassFace, memoryChips, memoryFace, type Face } from "./parts";
import { coreFace, libraryFace, storageFace } from "./roles";

type Print = Extract<FrameExtra, { kind: "print" }>;

interface Marking {
  /** The free rectangle on the part's top, relative to its centre. */
  face(params: Params): Face;
  /** The second line: what the part is made of. Null for none. */
  detail(entity: EntityNode, world: World): string | null;
  /** Name and detail side by side on one line (a narrow strip), not stacked. */
  inline?: boolean;
  /** The name at the top-left corner at a size that grows with the part (a lid), not centred in the face. */
  corner?: boolean;
}

/** Short marks for the languages a part is written in, as a chip carries a code and not a sentence. */
const TECH: Record<string, string> = {
  typescript: "TS", javascript: "JS", python: "PY", "c#": "C#", csharp: "C#", "c++": "C++", cpp: "C++", golang: "GO", go: "GO", rust: "RS", java: "JAVA",
  kotlin: "KT", swift: "SWIFT", ruby: "RB", php: "PHP", elixir: "EX", erlang: "ERL", gdscript: "GD", ".net": ".NET", dotnet: ".NET", html: "HTML", css: "CSS",
};

const count = (n: number) => (n >= 10000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

function techOf(entity: EntityNode): string | null {
  const first = (entity.raw.tech ?? [])[0];
  if (!first) return null;
  return TECH[first.toLowerCase()] ?? (first.length <= 6 ? first.toUpperCase() : first.slice(0, 5).toUpperCase());
}

/** `TS · 1.2k`: the language and the lines of code, whichever the atlas has. */
function madeOf(entity: EntityNode): string | null {
  const loc = (entity.raw.metrics as Record<string, number> | undefined)?.loc;
  const pieces = [techOf(entity), loc ? count(loc) : null].filter(Boolean);
  return pieces.length ? pieces.join(" · ") : null;
}

/** `12 parts`: how many parts are inside, however deep. */
export function holds(entity: EntityNode, world: World): string | null {
  const parts = world.descendants(entity.id).filter((id) => !world.entities.get(id)!.children.length).length;
  return parts ? `${parts} ${parts === 1 ? "part" : "parts"}` : null;
}

/**
 * The facts row of a board's title block: version, when the atlas was made, how many parts, and the revision,
 * each only when the atlas says it (`attrs.version`, `meta.generated_at`, `attrs.commit` or `attrs.revision`).
 */
export function titleLine(entity: EntityNode, world: World): string {
  const attrs = (entity.raw as { attrs?: Record<string, unknown> }).attrs ?? {};
  const bits: string[] = [];
  if (attrs.version != null) bits.push(`v${String(attrs.version).replace(/^v/i, "")}`);
  const made = world.docs.map((doc) => (doc.atlas as { meta?: { generated_at?: string | null } }).meta?.generated_at).find(Boolean);
  if (made) bits.push(made.slice(0, 10));
  const parts = holds(entity, world);
  if (parts) bits.push(parts);
  const rev = attrs.commit ?? attrs.revision;
  if (rev != null) bits.push(`REV ${String(rev).slice(0, 7)}`);
  return bits.join(" · ");
}

export const FACES: Record<string, Marking> = {
  chip: { face: chipFace, detail: madeOf },
  crystal: { face: crystalFace, detail: () => null, inline: true },
  memory: { face: memoryFace, detail: (entity) => (entity.children.length ? `${entity.children.length} ${entity.children.length === 1 ? "table" : "tables"}` : null), inline: true },
  glasslid: { face: glassFace, detail: holds, corner: true },
  // The parts for what a module is for that carry a flat top of their own (circuit/roles.ts).
  "role-core": { face: coreFace, detail: madeOf, inline: true },
  "role-library": { face: libraryFace, detail: madeOf, inline: true },
  "role-storage": { face: storageFace, detail: (entity) => (entity.children.length ? `${entity.children.length} ${entity.children.length === 1 ? "part" : "parts"}` : null), inline: true },
};

/** Sizes of print, in scene units. A name is never smaller than `least`: below that it is left to the pin. */
export const MARK = { least: 0.07, name: 0.3, detail: 0.6, lid: 0.12, lidMin: 0.2, lidMax: 1.1, zone: 0.24, table: 0.045 };

const INK = "#e6ecf5";
const DIM = "#9fb0c8";

function partPrints(id: string, name: string, center: Vec3, marking: Marking, params: Params, entity: EntityNode, world: World, fade: number): Print[] {
  // A part drawn larger or lower has a larger or lower face.
  const [k, up] = scaleOf(params);
  const own = marking.face(params);
  const face = { x0: own.x0 * k, x1: own.x1 * k, z0: own.z0 * k, z1: own.z1 * k, y: own.y * up };
  const [w, d] = [face.x1 - face.x0, face.z1 - face.z0];
  if (w < 0.2 || d < MARK.least) return [];
  const ref = { type: "entity" as const, id };
  const y = center[1] + face.y + 0.012;
  const detail = marking.detail(entity, world);
  const out: Print[] = [];
  if (marking.corner) {
    // A lid: the name big at the top-left, readable from far, and what it holds beside it.
    const height = Math.min(MARK.lidMax, Math.max(MARK.lidMin, Math.min(w, d) * MARK.lid), d * 0.5);
    const z = center[2] + face.z0 + height * 0.6;
    // It may grow for the far view to half the lid's depth, where only the model under the glass is covered.
    out.push({ kind: "print", key: `mark:${id}`, ref, at: [center[0] + face.x0, y, z], text: name.toUpperCase(), height, width: w, color: INK, opacity: 0.92 * fade, bold: true, names: "title", room: d * 0.5 });
    if (detail && d > height * 2.2) out.push({ kind: "print", key: `mark:${id}:d`, ref, at: [center[0] + face.x0, y, z + height * 0.95], text: detail, height: height * 0.5, width: w, color: DIM, opacity: 0.9 * fade, mono: true });
    return out;
  }
  if (marking.inline) {
    const height = Math.min(MARK.name, d * 0.8);
    const z = center[2] + (face.z0 + face.z1) / 2;
    // A closed container (a factory shed's roof) carries a region's title: it may grow for the far view, from its top edge to the face's far side.
    const region = entity.children.length > 0;
    out.push({ kind: "print", key: `mark:${id}`, ref, at: [center[0] + face.x0, y, z], text: name, height, width: detail ? w * 0.62 : w, color: INK, opacity: 0.95 * fade, ...(region ? { names: "title" as const, room: d * 0.5 + height * 0.5 } : { names: "name" as const }) });
    if (detail) out.push({ kind: "print", key: `mark:${id}:d`, ref, at: [center[0] + face.x1, y, z], text: detail, height: height * 0.7, width: w * 0.36, color: DIM, opacity: 0.9 * fade, mono: true, align: "right" });
    return out;
  }
  // A chip: the name across the middle, the detail under it when there is room for two lines.
  const two = detail != null && d >= MARK.least * 3.2;
  const height = Math.min(MARK.name * k, two ? d * 0.36 : d * 0.6, w * 0.32);
  if (height < MARK.least) return [];
  const mid = center[2] + (face.z0 + face.z1) / 2;
  out.push({ kind: "print", key: `mark:${id}`, ref, at: [center[0] + face.x0, y, two ? mid - height * 0.42 : mid], text: name, height, width: w, color: INK, opacity: 0.95 * fade, names: "name" });
  if (two) out.push({ kind: "print", key: `mark:${id}:d`, ref, at: [center[0] + face.x0, y, mid + height * 0.6], text: detail!, height: height * MARK.detail, width: w, color: DIM, opacity: 0.9 * fade, mono: true });
  return out;
}

function compose(ctx: LayerContext): { extras: FrameExtra[] } {
  const { world, boxes, lookOf, nameOf } = ctx;
  // A big planned board names its things with pins, which are budgeted for it: print is for boards read part by part.
  if (!lookOf || planOf(treeOf(world))) return { extras: [] };
  const extras: FrameExtra[] = [];
  for (const [id, box] of boxes) {
    const entity = world.entities.get(id);
    if (!entity) continue;
    const look = lookOf(id);
    const name = nameOf?.(id) ?? entity.raw.name;
    const fade = box.glass ? 0.3 : 1;
    if (box.station) {
      const lid = look.params.says
        ? lidPrints({ id, name, world, center: box.center, size: box.size, params: look.params, fade, inside: interiorOf(world, id), nameOf: (other) => nameOf?.(other) ?? world.entities.get(other)?.raw.name ?? other, holds: (e) => holds(e, world) })
        : null;
      if (lid) {
        extras.push(...lid);
        continue;
      }
      const marking = FACES[look.shape];
      if (marking) extras.push(...partPrints(id, name, box.center, marking, look.params, entity, world, fade));
      // A closed datastore names each table on its chip, when it has a chip per table.
      if (look.shape === "memory" && look.params.stick !== true) {
        const chips = memoryChips(look.params);
        if (chips.length === entity.children.length) {
          chips.forEach((chip, i) => {
            const height = Math.min(0.1, chip.d * 0.5);
            if (height < MARK.table) return;
            const child = entity.children[i]!;
            extras.push({ kind: "print", key: `mark:${id}:t${i}`, ref: { type: "entity", id }, at: [box.center[0] + chip.x, box.center[1] + chip.y + 0.016, box.center[2] + chip.z], text: nameOf?.(child) ?? world.entities.get(child)?.raw.name ?? child, height, width: chip.w * 0.8, color: "#0b0f16", opacity: 0.9 * fade, align: "center", mono: true });
          });
        }
      }
      continue;
    }
    // An open area or board: its name in the top-left corner, in the strip the layout keeps clear along its edge.
    const shape = look.expanded.shape;
    // A board's title block (circuit/boards.ts draws its frame): the name on the top row, the facts under it.
    if (shape === "board" && look.expanded.params.title === true) {
      const [w, h, d] = box.size;
      const tb = titleOf(box.params ?? look.expanded.params, w, d);
      if (tb) {
        const y = box.center[1] - h / 2 + Number(look.expanded.params.thickness ?? 0.5) + 0.012;
        const row = (tb.z1 - tb.z0) / 2;
        const x = box.center[0] + tb.x0 + 0.08;
        const width = tb.x1 - tb.x0 - 0.16;
        extras.push({ kind: "print", key: `mark:${id}:title`, ref: { type: "entity", id }, at: [x, y, box.center[2] + tb.z0 + row / 2], text: name, height: row * 0.55, width, color: SILK, opacity: 0.95 * fade, bold: true, names: "title" });
        const facts = titleLine(entity, world);
        if (facts) extras.push({ kind: "print", key: `mark:${id}:facts`, ref: { type: "entity", id }, at: [x, y, box.center[2] + tb.z0 + row * 1.5], text: facts, height: row * 0.45, width, color: "#b9c2d3", opacity: 0.9 * fade, mono: true });
      }
    }
    // A board keeps its pin: boards are few, and their names must read from across the room.
    if (shape !== "zone" || look.expanded.params.pour !== true) continue;
    const pad = Number(look.expanded.params.padding ?? 0.35);
    const height = Math.min(MARK.zone, pad * 0.62);
    if (height < MARK.least) continue;
    const [w, h, d] = box.size;
    const lift = Number(look.expanded.params.thickness ?? 0.02);
    const tint = String(look.expanded.params.color ?? INK);
    const detail = holds(entity, world);
    extras.push({
      kind: "print",
      key: `mark:${id}`,
      ref: { type: "entity", id },
      at: [box.center[0] - w / 2 + pad * 0.3, box.center[1] - h / 2 + lift + 0.012, box.center[2] - d / 2 + pad * 0.5],
      text: detail ? `${name.toUpperCase()} · ${detail}` : name.toUpperCase(),
      height,
      width: w - pad * 0.6,
      color: mixHex(tint, "#ffffff", 0.78),
      opacity: 0.95 * fade,
      bold: true,
      // A title in the strip the zone keeps clear: it may grow to fill that strip, never into the parts below it.
      names: "title",
      room: pad * 0.75,
    });
  }
  return { extras };
}

// Always on ("+"), and only where the circuit's shapes are drawn: other layouts have none of these shapes.
layers.register("+marking", {
  label: "Names on parts",
  meaning: "Each part's name printed on the part, and each area's in its corner.",
  available: () => true,
  compose,
});
