// Names painted on the factory itself (`FACTORY.names = "painted"`).
//
// A plant names its bays in stencil on the floor and its machines on their
// guards; nothing hangs in the air. Machines, sheds and tank farms get their
// name through the circuit's print table (circuit/marking.ts `FACES`): a new
// face there is all a part needs. Bays and buildings have no such face, so
// this layer stencils their names on the floor, in the front-left corner the
// layout keeps clear.
import { FACES, holds } from "../circuit/marking";
import type { EntityNode } from "../atlas/world";
import type { Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import { machineFace, shedFace, tanksFace } from "./parts";

const TECH: Record<string, string> = { typescript: "TS", javascript: "JS", python: "PY", "c#": "C#", csharp: "C#", go: "GO", rust: "RS", java: "JAVA", gdscript: "GD" };
const short = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

function madeOf(entity: EntityNode): string | null {
  const tech = (entity.raw.tech ?? [])[0];
  const loc = (entity.raw.metrics as Record<string, number> | undefined)?.loc;
  const pieces = [tech ? (TECH[tech.toLowerCase()] ?? tech.slice(0, 4).toUpperCase()) : null, loc ? short(loc) : null].filter(Boolean);
  return pieces.length ? pieces.join(" · ") : null;
}

/** No face, so no print, unless the skin chose painted names (it then hides the pin, or keeps it for when the print is too small to read). */
const painted = (p: Params) => p.label === "never" || p.label === "print";
const only = (face: (p: Params) => { x0: number; x1: number; z0: number; z1: number; y: number }) => (p: Params) =>
  painted(p) ? face(p) : { x0: 0, x1: 0, z0: 0, z1: 0, y: 0 };

FACES.machine = { face: only(machineFace), detail: madeOf };
FACES.shed = { face: only(shedFace), detail: holds, inline: true };
FACES.tanks = { face: only(tanksFace), detail: (entity) => (entity.children.length ? `${entity.children.length} tables` : null), inline: true };

/** Height of a bay's stencil and a building's name, in scene units. */
export const SIGN = { bay: 0.26, building: 0.42, least: 0.08 };

function compose(ctx: LayerContext): { extras: FrameExtra[] } {
  const { world, boxes, lookOf, nameOf } = ctx;
  if (!lookOf) return { extras: [] };
  const extras: FrameExtra[] = [];
  for (const [id, box] of boxes) {
    if (box.station) continue;
    const entity = world.entities.get(id);
    if (!entity) continue;
    const open = lookOf(id).expanded;
    if (open.shape !== "bay" && open.shape !== "building") continue;
    if (open.shape === "bay" && !painted(open.params)) continue;
    const building = open.shape === "building";
    const pad = Number(open.params.padding ?? 0.4);
    const height = building ? SIGN.building : Math.min(SIGN.bay, pad * 0.6);
    if (height < SIGN.least) continue;
    const [w, h, d] = box.size;
    const lift = Number(open.params.thickness ?? 0.02);
    const name = nameOf?.(id) ?? entity.raw.name;
    const detail = holds(entity, world);
    const tint = String(open.params.color ?? "#ffffff");
    extras.push({
      kind: "print",
      key: `sign:${id}`,
      ref: { type: "entity", id },
      // Along the front edge, where the camera looks in.
      at: [box.center[0] - w / 2 + pad * 0.35, box.center[1] - h / 2 + lift + 0.012, box.center[2] + d / 2 - pad * 0.5],
      text: detail ? `${name.toUpperCase()} · ${detail}` : name.toUpperCase(),
      height,
      width: w - pad * 0.7,
      color: building ? "#eef2f7" : mixHex(tint, "#ffffff", 0.7),
      opacity: (box.glass ? 0.3 : 1) * 0.95,
      bold: true,
      // A title in the strip the area keeps clear along its front: it may grow to fill that strip.
      names: "title",
      room: pad * 0.75,
    });
  }
  return { extras };
}

layers.register("+factory-signs", {
  label: "Painted names",
  meaning: "Each bay's and building's name stencilled on its floor.",
  available: () => true,
  compose,
});
