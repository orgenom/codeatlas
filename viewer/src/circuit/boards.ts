// What components stand on, and what is drawn around them.
//
//   board    an open repository: a circuit board on standoffs, cut round what
//            it carries (circuit/cut.ts). Its solder mask colour is the
//            board's own, so boards tell apart.
//   zone     an open package. On a small board (`pour`) it is an area poured
//            in its own colour with a line round it, its name printed in its
//            corner (circuit/marking.ts). On a big planned board it is marked
//            out in silkscreen. Either way it adds no height, as on a real board.
//   backplane  the open spine of a big board (circuit/floorplan.ts): the zone
//            every other zone uses. Copper bus bars run its whole length, one
//            per level of gold the eye can count (up to six), so it reads as
//            what carries the shared signals.
//   card     an open look-alike folder standing in a row of slots: a zone
//            with gold edge fingers along the side that plugs in.
//   chassis  the open system: the tray every board is mounted on.
//   shield   a group drawn by a lens: a frame on the board in the group's
//            colour, with walls when the group is a runtime boundary (things
//            under one shield run together).
//
// Each reads `thickness` from its params: how far above its own floor its
// children stand. The layout engine and the router read the same number.
import * as THREE from "three";
import { at, group } from "../shapes/kit";
import { flag, num, str, type EnclosureShape, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { outlineOf, unpackRects } from "./cut";
import { boxes, FR4, GOLD, type Box } from "./kit";
import { LOOK } from "../scene/look";
import { room } from "../shapes/surfaces";

/** Thickness of the board itself. The rest of a board's `thickness` is the standoffs under it. */
export const SLAB = 0.14;

function lit(color: string, opacity: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.Material {
  // Gold on a board (its edge plating, fingers, mounting pads) is real metal when the look asks for it.
  const metal = color === GOLD && LOOK.metal === "metal" && room.map ? { roughness: 0.3, metalness: 0.92, envMap: room.map, envMapIntensity: 1, emissiveIntensity: 0.02 } : {};
  const finish = LOOK.finish === "today" ? (LOOK.shadow === "none" ? {} : { emissiveIntensity: 0.04 }) : { roughness: LOOK.finish === "matte" ? 0.9 : 0.42, metalness: 0, emissiveIntensity: 0.04 };
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.5,
    metalness: 0.15,
    emissive: color,
    emissiveIntensity: 0.1,
    ...finish,
    transparent: opacity < 1,
    opacity,
    depthWrite: opacity >= 0.6,
    ...extra,
    ...metal,
  });
}

function flat(color: string, opacity: number): THREE.Material {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 0.6, side: THREE.DoubleSide, forceSinglePass: true });
}

/**
 * The copper pour that shows through a solder mask, in one of the patterns an area can be poured with
 * (circuit/variety.ts): a hatch (the board's, and today's areas), a grid, dots, dashes or none. Greyscale, so it
 * tints to any colour. One texture per pattern, shared by everything that draws it.
 */
const POURS = new Map<string, THREE.Texture>();
function pourTexture(pattern: string = "hatch"): THREE.Texture | null {
  if (typeof document === "undefined" || pattern === "plain") return null;
  const known = POURS.get(pattern);
  if (known) return known;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#e9e9e9";
  g.fillRect(0, 0, 128, 128);
  if (pattern === "grid") {
    g.strokeStyle = "#ffffff";
    g.lineWidth = 3;
    for (let i = 0; i <= 128; i += 32) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i, 128);
      g.moveTo(0, i);
      g.lineTo(128, i);
      g.stroke();
    }
  } else if (pattern === "dots") {
    g.fillStyle = "#ffffff";
    for (let x = 8; x < 128; x += 24) for (let y = 8; y < 128; y += 24) {
      g.beginPath();
      g.arc(x, y, 5, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = "#c4c4c4";
    for (let x = 20; x < 128; x += 24) for (let y = 20; y < 128; y += 24) g.fillRect(x - 2, y - 2, 4, 4);
  } else if (pattern === "dashes") {
    g.fillStyle = "#ffffff";
    for (let y = 8; y < 128; y += 24) {
      for (let x = 0; x < 128; x += 32) g.fillRect(x + ((y / 24) % 2 ? 8 : 0), y, 20, 5);
    }
  } else {
    // The hatch a board's mask carries, with stitching vias where its lines cross.
    g.strokeStyle = "#ffffff";
    g.lineWidth = 3;
    for (let i = -128; i < 256; i += 16) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + 128, 128);
      g.moveTo(i + 128, 0);
      g.lineTo(i, 128);
      g.stroke();
    }
    g.fillStyle = "#c4c4c4";
    for (let x = 0; x < 128; x += 32) for (let y = 0; y < 128; y += 32) g.fillRect(x + 14, y + 14, 4, 4);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  POURS.set(pattern, texture);
  return texture;
}

/** A rectangular frame of four bars lying on a floor. */
function frame(w: number, d: number, bar: number, height: number, y: number): Box[] {
  return [
    [w, height, bar, 0, y, -d / 2 + bar / 2],
    [w, height, bar, 0, y, d / 2 - bar / 2],
    [bar, height, d - bar * 2, -w / 2 + bar / 2, y, 0],
    [bar, height, d - bar * 2, w / 2 - bar / 2, y, 0],
  ];
}

const opacityOf = (p: Params) => num(p, "opacity", 1);

/**
 * The longest side one flat piece may have. A surface thousands of units long
 * that passes the camera loses its depth accuracy (the card works a triangle's
 * depth out from corners far behind and far ahead), and whatever lies just
 * under it shows through in stripes. So a huge slab is laid as tiles.
 */
export const TILE = 160;

/** How a floor of `w` by `d` is cut into equal tiles no longer than `TILE`. */
export function tiling(w: number, d: number): { nx: number; nz: number; tw: number; td: number } {
  const nx = Math.max(1, Math.ceil(w / TILE));
  const nz = Math.max(1, Math.ceil(d / TILE));
  return { nx, nz, tw: w / nx, td: d / nz };
}

/** A flat slab centred at height `y`: one box, or a grid of equal boxes sharing one geometry and one material. */
function slab(w: number, t: number, d: number, material: THREE.Material, y: number): THREE.Object3D {
  const { nx, nz, tw, td } = tiling(w, d);
  if (nx === 1 && nz === 1) return at(new THREE.Mesh(new THREE.BoxGeometry(w, t, d), material), 0, y, 0);
  const tile = new THREE.BoxGeometry(tw, t, td);
  const out = new THREE.Group();
  for (let i = 0; i < nx; i++) for (let k = 0; k < nz; k++) out.add(at(new THREE.Mesh(tile, material), -w / 2 + tw * (i + 0.5), y, -d / 2 + td * (k + 0.5)));
  return out;
}

/** How big one repeat of the pour pattern is on a board, in scene units. */
const POUR_REPEAT = 2.4;

/** Silkscreen white: the title block's frame and print. */
export const SILK = "#e8edf6";

/** A rectangle in board-local units. */
export interface Area { x0: number; x1: number; z0: number; z1: number }

/**
 * Where a board's title block sits, in board-local units: the bottom right corner inside the padding strip,
 * clear of the mounting hole, or (`at` "top", when cutting the board took that corner away) on the top
 * strip just after the corner the name keeps. Null when the board is too small to carry one.
 */
export function titleBlock(w: number, d: number, pad: number, at: "corner" | "top" = "corner"): Area | null {
  const inset = Math.min(0.42, Math.min(w, d) * 0.12);
  const tw = Math.min(3.4, w * 0.45);
  const td = pad * 0.8;
  if (tw < 1.2 || td < 0.3) return null;
  if (at === "top") {
    const x0 = -w / 2 + Math.min(w, 5) + 0.2;
    if (x0 + tw > w / 2 - inset - 0.3) return null;
    return { x0, x1: x0 + tw, z0: -d / 2 + 0.1, z1: -d / 2 + 0.1 + td };
  }
  const x1 = w / 2 - inset - 0.3;
  const z1 = d / 2 - 0.1;
  return { x0: x1 - tw, x1, z0: z1 - td, z1 };
}

/** The title block a board's params ask for, where it lands, or null: none asked for, too small, or cut away. */
export function titleOf(p: Params, w: number, d: number): Area | null {
  if (!flag(p, "title")) return null;
  const tb = titleBlock(w, d, num(p, "padding", 0.7), str(p, "titleAt", "corner") === "top" ? "top" : "corner");
  if (!tb) return null;
  const kept = unpackRects(str(p, "cut", ""));
  const [x, z] = [(tb.x0 + tb.x1) / 2, (tb.z0 + tb.z1) / 2];
  // A cut is in board-local units too (circuit/index.ts packs it relative to the board's centre).
  return !kept.length || kept.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) ? tb : null;
}

/** Pitch of the gold edge fingers, one per link that leaves the board. */
export const FINGER = { w: 0.42, d: 0.16, pitch: 0.28, max: 12 };

export const board: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const lift = Math.max(SLAB, num(p, "thickness", 0.5));
    const top = -h / 2 + lift;
    const mask = str(p, "color", "#0f5a40");
    const opacity = opacityOf(p);
    const texture = pourTexture();
    // A board cut to fit (circuit/cut.ts) is the rectangles it keeps. Without a cut it is its whole rectangle.
    const kept = unpackRects(str(p, "cut", ""));
    const out = group();
    if (kept.length) {
      const laminate: Box[] = [];
      const skin: Box[] = [];
      for (const r of kept) {
        const [rw, rd, x, z] = [r.x1 - r.x0, r.z1 - r.z0, (r.x0 + r.x1) / 2, (r.z0 + r.z1) / 2];
        laminate.push([rw, SLAB - 0.03, rd, x, top - 0.03 - (SLAB - 0.03) / 2, z]);
        skin.push([rw, 0.03, rd, x, top - 0.015, z]);
      }
      const maskGeometry = boxes(skin);
      // The pattern is laid by place, so it runs unbroken across the pieces.
      const position = maskGeometry.getAttribute("position");
      const uv = maskGeometry.getAttribute("uv");
      for (let i = 0; i < position.count; i++) uv.setXY(i, position.getX(i) / POUR_REPEAT, position.getZ(i) / POUR_REPEAT);
      delete maskGeometry.userData.boxes;
      const map = texture ? texture.clone() : null;
      if (map) map.needsUpdate = true;
      const edge = outlineOf(kept).map((e): Box => (e.z0 === e.z1 ? [e.x1 - e.x0 + 0.05, 0.008, 0.05, (e.x0 + e.x1) / 2, top + 0.004, e.z0 + (e.z0 < 0 ? 0.055 : -0.055)] : [0.05, 0.008, e.z1 - e.z0 + 0.05, e.x0 + (e.x0 < 0 ? 0.055 : -0.055), top + 0.004, (e.z0 + e.z1) / 2]));
      out.add(new THREE.Mesh(boxes(laminate), lit(FR4, opacity)), new THREE.Mesh(maskGeometry, lit(mask, opacity, map ? { map } : {})), new THREE.Mesh(boxes(edge), lit(GOLD, opacity * 0.9)));
    } else {
      let map: THREE.Texture | null = null;
      if (texture) {
        // One copy of the shared pattern per board, repeated to the board's size.
        map = texture.clone();
        // Each tile of a huge board carries the pattern whole, so it repeats a whole number of times per tile.
        const { tw, td } = tiling(w, d);
        map.repeat.set(Math.max(1, Math.round(tw / POUR_REPEAT)), Math.max(1, Math.round(td / POUR_REPEAT)));
        map.needsUpdate = true;
      }
      out.add(
        // The laminate, with the solder mask as a skin on top of it.
        slab(w, SLAB - 0.03, d, lit(FR4, opacity), top - 0.03 - (SLAB - 0.03) / 2),
        slab(w, 0.03, d, lit(mask, opacity, map ? { map } : {}), top - 0.015),
        // A bare copper border all round, as on a board with a plated edge.
        new THREE.Mesh(boxes(frame(w - 0.06, d - 0.06, 0.05, 0.008, top + 0.004)), lit(GOLD, opacity * 0.9)),
      );
    }
    // Mounting holes with their pads, and the standoffs that hold the board off the chassis: at each corner the board still has.
    const inset = Math.min(0.42, Math.min(w, d) * 0.12);
    const post = lift - SLAB;
    const has = (x: number, z: number) => !kept.length || kept.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
    for (const x of [-w / 2 + inset, w / 2 - inset]) {
      for (const z of [-d / 2 + inset, d / 2 - inset]) {
        if (!has(x, z)) continue;
        out.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.012, 20), lit(GOLD, opacity)), x, top + 0.006, z));
        out.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 6), lit("#8d939e", opacity)), x, top + 0.025, z));
        if (post > 0.02) out.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, post, 6), lit("#b08a3c", opacity)), x, -h / 2 + post / 2, z));
      }
    }
    // Fiducials: the gold marks a pick-and-place machine reads, in the corners the cut kept.
    if (flag(p, "fiducial")) {
      const mark = Math.max(0.18, inset * 0.3);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const x = sx * (w / 2 - mark);
          const z = sz * (d / 2 - mark);
          if (!has(x, z)) continue;
          out.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.008, 18), lit(GOLD, opacity)), x, top + 0.004, z));
          out.add(at(new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.01, 12), lit("#0b0f14", opacity)), x, top + 0.007, z));
        }
      }
    }
    // Title block (the review's board pick B): a silkscreen frame in the bottom right corner, split in two rows; the
    // name and the facts are printed into it by circuit/marking.ts.
    const tb = titleOf(p, w, d);
    if (tb) {
      const y = top + 0.003;
      const [cx, cz, tw, td] = [(tb.x0 + tb.x1) / 2, (tb.z0 + tb.z1) / 2, tb.x1 - tb.x0, tb.z1 - tb.z0];
      const bar = 0.025;
      out.add(new THREE.Mesh(boxes([
        [tw, 0.004, bar, cx, y, tb.z0], [tw, 0.004, bar, cx, y, tb.z1],
        [bar, 0.004, td, tb.x0, y, cz], [bar, 0.004, td, tb.x1, y, cz],
        [tw, 0.004, bar * 0.8, cx, y, tb.z0 + td * 0.5],
      ]), lit(SILK, opacity)));
    }
    // Edge fingers: one gold finger per link that leaves the board, along the middle of its right edge, as on a card
    // that plugs into a slot.
    // A cut board puts them on the right edge of what it keeps (`fingersAt`: x of that edge, z of its middle, how many fit).
    const [fx, fz, room] = str(p, "fingersAt", "").split(",").map(Number);
    const fingers = Math.min(FINGER.max, Math.max(0, Math.round(num(p, "fingers", 0))), Number.isFinite(room) ? room! : FINGER.max);
    if (fingers) {
      const pads: Box[] = [];
      const x = (Number.isFinite(fx) ? fx! : w / 2) - FINGER.w / 2 - 0.03;
      for (let i = 0; i < fingers; i++) {
        const z = (Number.isFinite(fz) ? fz! : 0) + (i - (fingers - 1) / 2) * FINGER.pitch;
        if (has(x, z)) pads.push([FINGER.w, 0.02, FINGER.d, x, top + 0.01, z]);
      }
      if (pads.length) out.add(new THREE.Mesh(boxes(pads), lit(GOLD, opacity)));
    }
    return out;
  },
};

/** How strongly a zone's colour lies over the board's mask. Nested zones lie on each other, so the inner one reads a step stronger. */
export const POUR = { tint: 0.5, shade: 0.25, line: 0.85 };

export const zone: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const t = Math.max(0.01, num(p, "thickness", 0.02));
    const color = str(p, "color", ctx.theme.tokens.ink ?? "#ffffff");
    const y = -h / 2 + t;
    if (!flag(p, "pour")) {
      // A big planned board: the area is only marked out, in silkscreen. Corner brackets in a heavier stroke, and a fine line joining them.
      const tick = Math.min(0.5, Math.min(w, d) * 0.2);
      const bar = 0.035;
      const marks: Box[] = [];
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          marks.push([tick, 0.008, bar * 1.7, sx * (w / 2 - tick / 2), y + 0.004, sz * (d / 2 - (bar * 1.7) / 2)]);
          marks.push([bar * 1.7, 0.008, tick, sx * (w / 2 - (bar * 1.7) / 2), y + 0.004, sz * (d / 2 - tick / 2)]);
        }
      }
      return group(
        slab(w, t, d, flat(color, 0.06 * opacityOf(p)), -h / 2 + t / 2),
        new THREE.Mesh(boxes(frame(w, d, bar * 0.6, 0.006, y + 0.003)), flat(color, 0.55)),
        new THREE.Mesh(boxes(marks), flat(color, 0.95)),
      );
    }
    // A copper pour in the area's own colour: the pattern shows through, so areas read apart from far away
    // and the parts keep their contrast. A line of the same colour, lighter, closes it.
    const pattern = str(p, "floor", "hatch");
    const texture = pourTexture(pattern);
    let map: THREE.Texture | null = null;
    if (texture) {
      map = texture.clone();
      const { tw, td } = tiling(w, d);
      const repeat = pattern === "dots" ? 1 : pattern === "dashes" ? 1.6 : 1.2;
      map.repeat.set(Math.max(1, Math.round(tw / repeat)), Math.max(1, Math.round(td / repeat)));
      map.needsUpdate = true;
    }
    const pourMaterial = new THREE.MeshBasicMaterial({ color: mixHex(color, "#000000", POUR.shade), transparent: true, opacity: POUR.tint * opacityOf(p), depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, ...(map ? { map } : {}) });
    // Stitching: a row of small gold vias just inside the edge, tying the pour to the board's ground.
    let vias: THREE.Mesh | null = null;
    if (flag(p, "stitch")) {
      const inset = 0.12;
      const pitch = 0.6;
      const nx = Math.max(2, Math.floor((w - inset * 2) / pitch));
      const nz = Math.max(2, Math.floor((d - inset * 2) / pitch));
      const marks: Box[] = [];
      for (let i = 0; i <= nx; i++) {
        const x = -w / 2 + inset + ((w - inset * 2) * i) / nx;
        marks.push([0.07, 0.012, 0.07, x, y + 0.006, -d / 2 + inset], [0.07, 0.012, 0.07, x, y + 0.006, d / 2 - inset]);
      }
      for (let i = 1; i < nz; i++) {
        const z = -d / 2 + inset + ((d - inset * 2) * i) / nz;
        marks.push([0.07, 0.012, 0.07, -w / 2 + inset, y + 0.006, z], [0.07, 0.012, 0.07, w / 2 - inset, y + 0.006, z]);
      }
      vias = new THREE.Mesh(boxes(marks), flat(GOLD, 0.95));
    }
    return group(
      slab(w, t, d, pourMaterial, -h / 2 + t / 2),
      new THREE.Mesh(boxes(frame(w, d, 0.03, 0.006, y + 0.003)), flat(mixHex(color, "#ffffff", 0.45), POUR.line)),
      ...(vias ? [vias] : []),
    );
  },
};

export const chassis: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const t = Math.max(0.04, num(p, "thickness", 0.12));
    const metal = str(p, "color", "#1a2029");
    const top = -h / 2 + t;
    const rail = 0.22;
    // Slots along the tray, the way a chassis is punched for airflow and cable ties.
    const slots: Box[] = [];
    const count = Math.max(2, Math.floor(w / 1.6));
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * (w / count);
      for (const side of [-1, 1]) slots.push([0.7, 0.006, 0.1, x, top + 0.003, side * (d / 2 - rail - 0.22)]);
    }
    return group(
      slab(w, t, d, lit(metal, opacityOf(p), { metalness: 0.4, roughness: 0.6 }), -h / 2 + t / 2),
      new THREE.Mesh(boxes(frame(w, d, rail * 0.5, rail, top + rail / 2)), lit(mixHex(metal, "#ffffff", 0.12), opacityOf(p), { metalness: 0.4 })),
      new THREE.Mesh(boxes(slots), flat(mixHex(metal, "#000000", 0.55), 1)),
    );
  },
};

export const shield: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const color = str(p, "color", ctx.theme.tokens.surface ?? "#888888");
    const walls = Math.min(h, num(p, "walls", 0));
    const y = -h / 2;
    const out = group(
      slab(w, 0.012, d, flat(color, 0.16), y + 0.03),
      new THREE.Mesh(boxes(frame(w, d, 0.06, 0.02, y + 0.04)), flat(color, 0.95)),
    );
    if (walls > 0) {
      // The can: thin walls and a lid you can see through.
      out.add(new THREE.Mesh(boxes(frame(w, d, 0.025, walls, y + walls / 2)), flat(color, 0.28)));
      out.add(at(new THREE.Mesh(new THREE.BoxGeometry(w, 0.012, d), flat(color, 0.1)), 0, y + walls, 0));
    }
    return out;
  },
};

export const backplane: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const t = Math.max(0.01, num(p, "thickness", 0.02));
    const y = -h / 2 + t;
    const long = w >= d;
    const [length, across] = long ? [w, d] : [d, w];
    // Bus bars along the whole length, near both edges, leaving the middle for what stands on it.
    const bars: Box[] = [];
    const count = Math.max(2, Math.min(6, Math.floor(across / 3)));
    const pitch = Math.min(0.5, (across * 0.12) / count);
    for (let i = 0; i < count; i++) {
      for (const side of [-1, 1]) {
        const off = side * (across / 2 - 0.2 - i * pitch * 1.6);
        bars.push(long ? [length - 0.4, 0.012, pitch, 0, y + 0.006, off] : [pitch, 0.012, length - 0.4, off, y + 0.006, 0]);
      }
    }
    return group(
      at(new THREE.Mesh(new THREE.BoxGeometry(w, t, d), flat(GOLD, 0.1 * opacityOf(p))), 0, -h / 2 + t / 2, 0),
      new THREE.Mesh(boxes(frame(w, d, 0.05, 0.008, y + 0.004)), flat(GOLD, 0.9)),
      new THREE.Mesh(boxes(bars), lit(GOLD, opacityOf(p), { metalness: 0.5, roughness: 0.35 })),
    );
  },
};

export const card: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const out = zone.build(p, ctx);
    const t = Math.max(0.01, num(p, "thickness", 0.02));
    const y = -h / 2 + t;
    // Edge fingers along one short side: where the card plugs in.
    const along = w <= d ? w : d;
    const n = Math.max(3, Math.min(40, Math.floor(along / 0.5)));
    const fingers: Box[] = [];
    for (let i = 0; i < n; i++) {
      const off = ((i + 0.5) / n - 0.5) * (along - 0.3);
      fingers.push(w <= d ? [(along / n) * 0.55, 0.012, 0.5, off, y + 0.006, d / 2 - 0.3] : [0.5, 0.012, (along / n) * 0.55, w / 2 - 0.3, y + 0.006, off]);
    }
    out.add(new THREE.Mesh(boxes(fingers), lit(GOLD, opacityOf(p), { metalness: 0.5, roughness: 0.35 })));
    return out;
  },
};
