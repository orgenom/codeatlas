// The four enclosures. An enclosure wraps a box: an open container's children,
// or the members of a group when its lens is on.
import * as THREE from "three";
import { PLATE } from "../../layout/engine";
import { at, group } from "../kit";
import { num, str, type EnclosureContext, type EnclosureShape, type Params } from "../types";

// Materials are made once per colour and strength and shared by every enclosure
// that asks for the same, so the scene can draw all plates of one colour in one
// call (scene/instances.ts). Shared materials are never disposed with an enclosure.
const fills = new Map<string, THREE.Material>();
const outlines = new Map<string, THREE.Material>();

function fill(p: Params, ctx: EnclosureContext, strength = 1): THREE.Material {
  const color = str(p, "color", ctx.theme.tokens.surface ?? "#888888");
  const opacity = Math.min(1, num(p, "opacity", 0.35) * strength);
  const key = `${color}|${opacity}`;
  let material = fills.get(key);
  if (!material) {
    material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true });
    material.userData.shared = true;
    fills.set(key, material);
  }
  return material;
}

function outline(p: Params, ctx: EnclosureContext, opacity: number, dashed = false): THREE.Material {
  const color = str(p, "color", ctx.theme.tokens.surface ?? "#888888");
  const key = `${color}|${opacity}|${dashed}`;
  let material = outlines.get(key);
  if (!material) {
    material = dashed
      ? new THREE.LineDashedMaterial({ color, transparent: true, opacity, dashSize: 0.3, gapSize: 0.2 })
      : new THREE.LineBasicMaterial({ color, transparent: true, opacity });
    material.userData.shared = true;
    outlines.set(key, material);
  }
  return material;
}

function boxEdges(size: [number, number, number], material: THREE.Material): THREE.LineSegments {
  const lines = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(...size)),
    material,
  );
  lines.computeLineDistances();
  return lines;
}

/** Only the corners of a box: enough to read its extent, without a cage of lines. */
function corners(size: [number, number, number], material: THREE.Material): THREE.LineSegments {
  const [w, h, d] = [size[0] / 2, size[1] / 2, size[2] / 2];
  const reach = Math.min(0.5, Math.min(...size) * 0.22);
  const points: THREE.Vector3[] = [];
  for (const x of [-w, w]) {
    for (const y of [-h, h]) {
      for (const z of [-d, d]) {
        const corner = new THREE.Vector3(x, y, z);
        points.push(corner, new THREE.Vector3(x - Math.sign(x) * reach, y, z));
        points.push(corner, new THREE.Vector3(x, y - Math.sign(y) * reach, z));
        points.push(corner, new THREE.Vector3(x, y, z - Math.sign(z) * reach));
      }
    }
  }
  return new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(points), material);
}

/** Ground that belongs to one owner. In space there is no ground, so it is a faint volume with marked corners. */
export const plate: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    if (ctx.mode === "space") {
      return group(
        new THREE.Mesh(new THREE.BoxGeometry(w, h, d), fill(p, ctx, 0.16)),
        corners([w, h, d], outline(p, ctx, 0.95)),
        boxEdges([w, h, d], outline(p, ctx, 0.22)),
      );
    }
    // A glass slab with a raised kerb round its edge. The kerb is as high as
    // the container is deeply nested, so opened layers step up like terraces
    // and you can always tell how far in you are.
    const lift = num(p, "elevation", 0);
    const base = -h / 2 + PLATE / 2 + lift;
    const depth = Math.max(1, Math.min(6, ctx.depth ?? 1));
    const kerb = 0.05 + 0.06 * depth;
    const rim = Math.min(0.08, w * 0.08, d * 0.08);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(w, PLATE, d), fill(p, ctx, 0.55));
    const out = group(at(glass, 0, base, 0), at(boxEdges([w, PLATE, d], outline(p, ctx, 0.5)), 0, base, 0));
    const wall = fill(p, ctx, 1.9);
    const top = base + PLATE / 2 + kerb / 2;
    for (const [x, z, sx, sz] of [
      [0, -(d - rim) / 2, w, rim],
      [0, (d - rim) / 2, w, rim],
      [-(w - rim) / 2, 0, rim, d - rim * 2],
      [(w - rim) / 2, 0, rim, d - rim * 2],
    ] as const) {
      out.add(at(new THREE.Mesh(new THREE.BoxGeometry(sx, kerb, sz), wall), x, top, z));
    }
    out.add(at(boxEdges([w, kerb, d], outline(p, ctx, 0.85)), 0, top, 0));
    return out;
  },
};

/** One pass of the stripe texture for a striped wall, made once. */
let stripes: THREE.CanvasTexture | null = null;
function stripeTexture(): THREE.CanvasTexture | null {
  if (stripes || typeof document === "undefined") return stripes;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 32, 32);
  g.fillStyle = "#3a3a3a";
  g.fillRect(0, 0, 14, 32);
  stripes = new THREE.CanvasTexture(canvas);
  stripes.wrapS = stripes.wrapT = THREE.RepeatWrapping;
  stripes.userData.shared = true;
  return stripes;
}

/**
 * A runtime boundary on the floor: a low round wall instead of a roof, so
 * nothing inside is hidden. Its pattern is the kind: solid for a process,
 * striped for a container, dashed for a network.
 */
function ringWall(p: Params, ctx: EnclosureContext): THREE.Object3D {
  const [w, h, d] = ctx.size;
  const tall = Math.min(0.3, h * 0.5);
  const pattern = str(p, "wall", "solid");
  const color = str(p, "color", ctx.theme.tokens.surface ?? "#888888");
  const opacity = Math.min(1, num(p, "opacity", 0.35) * 1.6);
  const out = new THREE.Group();
  // A plain wall looks the same drawn in one pass. A striped one keeps two, so the far side stays behind the near.
  const material = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: pattern !== "striped" });
  if (pattern === "striped") {
    const map = stripeTexture();
    if (map) {
      material.map = map.clone();
      material.map.repeat.set(Math.max(8, Math.round((w + d) * 3)), 1);
      material.map.needsUpdate = true;
    }
  }
  if (pattern === "dashed") {
    const dashes = Math.max(12, Math.round((w + d) * 3));
    const share = (Math.PI * 2) / dashes;
    for (let i = 0; i < dashes; i++) out.add(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, tall, 4, 1, true, i * share, share * 0.6), material));
  } else out.add(new THREE.Mesh(new THREE.CylinderGeometry(1, 1, tall, 64, 1, true), material));
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.97, 1.03, 64).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide, forceSinglePass: true }));
  out.add(at(ring, 0, tall / 2 + 0.002, 0));
  // An ellipse through the box's corners, so everything inside stays inside.
  out.scale.set(w * 0.72, 1, d * 0.72);
  out.position.y = -h / 2 + tall / 2;
  return group(out);
}

export const dome: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const ground = ctx.mode === "ground";
    if (ground) return ringWall(p, ctx);
    // On the ground it is a half dome over the footprint. In space it is a full bubble.
    const sphere = new THREE.SphereGeometry(1, 40, 24, 0, Math.PI * 2, 0, ground ? Math.PI / 2 : Math.PI);
    const shell = new THREE.Mesh(sphere, fill(p, ctx, 0.3));
    const wires = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.SphereGeometry(1, 12, 6)), outline(p, ctx, 0.28));
    const out = group(shell, ground ? null : wires);
    // The ellipsoid is a little larger than the box so corners stay inside.
    const k = 0.72;
    if (ground) {
      out.scale.set(w * k, h * 1.25, d * k);
      out.position.y = -h / 2;
    } else {
      out.scale.set(w * k, h * k, d * k);
    }
    return group(out);
  },
};

/** A soft boundary: a layer or a domain. A layer can stand on a terrace (`terrace`). */
export const fence: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const dashed = p.dash !== false;
    if (ctx.mode === "space") {
      return group(
        boxEdges([w, h, d], outline(p, ctx, 0.75, dashed)),
        new THREE.Mesh(new THREE.BoxGeometry(w, h, d), fill(p, ctx, 0.08)),
      );
    }
    if (ctx.terrace) {
      // A terrace: the layer stands on its own raised floor, higher layers higher.
      const rise = ctx.terrace;
      return group(
        at(new THREE.Mesh(new THREE.BoxGeometry(w, rise, d), fill(p, ctx, 1.6)), 0, -h / 2 + rise / 2, 0),
        at(boxEdges([w, rise, d], outline(p, ctx, 0.85)), 0, -h / 2 + rise / 2, 0),
      );
    }
    const rail = Math.min(h, num(p, "height", 0.3));
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, rail, d), fill(p, ctx, 0.25));
    return group(
      at(wall, 0, -h / 2 + rail / 2, 0),
      at(boxEdges([w, rail, d], outline(p, ctx, 0.8, dashed)), 0, -h / 2 + rail / 2, 0),
    );
  },
};

/** No geometry. The scene recolours the members instead. */
export const tint: EnclosureShape = {
  category: "enclosure",
  tints: true,
  build: () => new THREE.Group(),
};
