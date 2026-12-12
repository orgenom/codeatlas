// What the built-in connectors share: a path between two points, drawn as a
// run of straight segments, with an arrowhead when the link is directed.
//
// Every segment is one copy of a shared unit shape, stretched into place. So
// moving a link only writes a few matrices: no geometry is built or uploaded
// while things move, which is what keeps the exploded view and layout changes
// smooth. A link is a round tube in a floating layout and a flat belt on a
// factory floor. Dashes are copies too, one per dash, never a THREE.Line, so
// they batch like everything else.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { mixHex } from "../style/themes";
import { num, str, type Connector, type ConnectorContext, type Params } from "./types";

export interface PathSpec {
  /** Tube radius in scene units, before bundling. */
  radius: number;
  /**
   * What the line looks like along its length, which says what kind of link it
   * is: one solid run, dashes, or two thin runs side by side.
   */
  pattern?: Pattern;
  /** Older spelling of `pattern: "dashed"`, kept for plugins. */
  dashed?: boolean;
  /**
   * How it lies on a factory floor (conveyor routing). `belt` is a raised belt
   * in the link's colour. `railed` is a dark belt between two rails in the
   * link's colour, for live traffic. `paint` has no height at all, so it never
   * competes with the live belts.
   */
  floor?: "belt" | "railed" | "paint";
  /** Mark each place the link crosses a boundary with a lit portal (see `setCrossings`). */
  portals?: boolean;
  /** Points along the path from `from` to `to`. Two for a straight link. */
  path(from: THREE.Vector3, to: THREE.Vector3): THREE.Vector3[];
}

export type Pattern = "solid" | "dashed" | "double";

/** Where a link passes through the wall of something: a portal is drawn there. */
export interface Crossing {
  at: THREE.Vector3;
  /** Colour of the boundary it passes through. */
  color: string;
}

const UP = new THREE.Vector3(0, 1, 0);
const SIDE = new THREE.Vector3(1, 0, 0);

const shared = <T extends THREE.BufferGeometry>(geometry: T): T => {
  geometry.userData.shared = true; // `dispose` leaves shared geometry alone.
  return geometry;
};
const kept = new Map<string, THREE.BufferGeometry>();
/**
 * A geometry made once per key and shared by every link that asks for it, such
 * as an arrowhead of one size. Shared geometry lets the scene draw all of them
 * in one call (scene/batch.ts) and is never disposed with a link.
 */
export function keep(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let geometry = kept.get(key);
  if (!geometry) kept.set(key, (geometry = shared(make())));
  return geometry;
}

/** A unit tube along z: radius 1, length 1. */
const ROUND = shared(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).rotateX(Math.PI / 2));
/** A unit box, for belts, rails and portals. */
const FLAT = shared(new THREE.BoxGeometry(1, 1, 1));
/**
 * A unit box with only its top and long sides: what can be seen of a run on
 * the floor. Its bottom lies on the floor and its ends meet a station or the
 * next run, so they are left out: six triangles instead of twelve, which adds
 * up over thousands of runs.
 */
function open(width = 1): THREE.BufferGeometry {
  const box = new THREE.BoxGeometry(width, 1, 1);
  // A box's faces come in the order +x, -x, +y, -y, +z, -z, six indices each.
  box.setIndex(Array.from(box.index!.array).slice(0, 18));
  box.clearGroups();
  return box;
}
const BED = shared(open());
/** Rail share of a railed belt's width, each side. */
const RAIL = 0.14;
/** Both rails of a railed belt as one unit shape, so a belt's rails are one copy per run, not two. */
const RAILS = shared(mergeGeometries([open(RAIL).translate(-0.5 + RAIL / 2, 0, 0), open(RAIL).translate(0.5 - RAIL / 2, 0, 0)])!);
/** A unit square lying face up, for paint: two triangles where a box would cost twelve. */
const PAINT = shared(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));

const matrix = new THREE.Matrix4();
const basis = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const middle = new THREE.Vector3();
const direction = new THREE.Vector3();
const across = new THREE.Vector3();
const stretch = new THREE.Vector3();
const ORIGIN = new THREE.Vector3();

/** Turn so that +z points along `dir`, staying upright where that is possible. */
function aim(dir: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  // lookAt aims -z at the target, so look the other way.
  basis.lookAt(dir, ORIGIN, Math.abs(dir.y) > 0.98 ? SIDE : UP);
  return out.setFromRotationMatrix(basis);
}

/** Sideways from a direction, level with the floor where that is possible. */
function sideways(dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.crossVectors(dir, UP);
  if (out.lengthSq() < 1e-8) out.crossVectors(dir, SIDE);
  return out.normalize();
}

/**
 * One run of copies of a unit shape laid along the path: the belt itself, a
 * rail, a painted stripe, one of two lines. Every copy shares one geometry and
 * one material, so the scene's batcher folds all links' strips of one look
 * into a single draw call.
 */
interface Strip {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** Size across and up. */
  width: number;
  height: number;
  /** Offset across the path (+ is to the right going forward) and up. */
  side: number;
  lift: number;
  /** Dash and gap lengths, or null for one piece per straight run. */
  dash: [number, number] | null;
  /** Run past each corner by this much so a turn is filled in. */
  overrun: number;
  mesh: THREE.InstancedMesh | null;
}

const DASH_BELT: [number, number] = [0.3, 0.2];
const DASH_TUBE: [number, number] = [0.22, 0.16];

export function buildPath(params: Params, ctx: ConnectorContext, spec: PathSpec): Connector {
  // `rail` is a colour a layer puts on the link (health). A railed belt shows it on its rails only.
  const rail = str(params, "rail", "");
  const color = rail && spec.floor !== "railed" ? rail : str(params, "color", "#888888");
  const railColor = rail || color;
  const opacity = num(params, "opacity", 1);
  const pattern: Pattern = spec.pattern ?? (spec.dashed ? "dashed" : "solid");
  const radius = spec.radius * num(params, "width", 1) * ctx.bundle;
  const belt = ctx.routing === "conveyor";
  const floor = belt ? (spec.floor ?? "belt") : null;
  // A trunk is the stretch several links share: wider by how many ride it, and
  // tall enough to hold their own belts inside, so it is the thing you see.
  const riders = Math.max(1, ctx.trunk ?? 1);
  const widen = riders > 1 ? Math.min(3.5, 1 + 0.35 * (riders - 1)) : 1;
  const riderWidth = belt ? radius * 4.5 : radius;
  const riderHeight = belt ? Math.max(0.025, radius * 1.1) : radius;
  const width = riderWidth * widen;
  const height = riders > 1 && floor !== "railed" ? riderHeight * 1.15 : riderHeight;
  const fill = (tone: string, alpha = opacity, emphasis = 0) => ctx.finish("solid", tone, alpha, emphasis).fill;
  const object = new THREE.Group();
  let points: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3(0, 0, 1)];
  /** Distance along the path at each point, for finding a place by fraction. */
  let along: number[] = [0, 1];

  const strips: Strip[] = [];
  const strip = (s: Omit<Strip, "mesh" | "geometry" | "overrun"> & { geometry?: THREE.BufferGeometry; overrun?: number }) =>
    strips.push({ geometry: belt ? BED : ROUND, overrun: belt ? width : 0, ...s, mesh: null });
  const dash = pattern === "dashed" ? (belt ? DASH_BELT : DASH_TUBE) : null;
  if (floor === "paint") {
    // Flat on the floor. Trunks sit a hair above their riders' paint.
    const thin = 0.008;
    const lift = -riderHeight / 2 + thin / 2 + (riders > 1 ? 0.003 : 0.001);
    if (pattern === "double") {
      for (const side of [-1, 1]) strip({ geometry: PAINT, material: fill(color), width: width * 0.28, height: thin, side: side * width * 0.32, lift: lift + thin / 2, dash: null });
    } else strip({ geometry: PAINT, material: fill(color), width: width * 0.8, height: thin, side: 0, lift: lift + thin / 2, dash, overrun: dash ? 0 : width * 0.8 });
  } else if (floor === "railed") {
    // A dark belt between two raised rails in the link's colour, both standing on the floor.
    // A trunk's belt comes up to its riders' rail tops, so their own belts vanish into it.
    const dark = mixHex(color, ctx.theme.background, 0.68);
    const railWidth = width * RAIL;
    const ground = -riderHeight / 2;
    const bed = riders > 1 ? riderHeight * 1.45 : riderHeight * 0.8;
    const railHeight = bed + riderHeight * 0.6;
    // The bed between the rails only shows its top.
    strip({ geometry: PAINT, material: fill(dark), width: width - railWidth * 2, height: bed, side: 0, lift: ground + bed, dash });
    strip({ geometry: RAILS, material: fill(railColor), width, height: railHeight, side: 0, lift: ground + railHeight / 2, dash });
  } else if (pattern === "double") {
    const thin = belt ? width * 0.36 : radius * 0.6;
    for (const side of [-1, 1]) strip({ material: fill(color), width: thin, height: belt ? height : thin, side: side * (belt ? width * 0.3 : radius * 1.6), lift: 0, dash: null });
  } else strip({ material: fill(color), width, height, side: 0, lift: (height - riderHeight) / 2, dash, overrun: dash ? 0 : belt ? width : 0 });

  let arrow: THREE.Mesh | null = null;
  if (ctx.directed && riders === 1) {
    const size = +Math.max(0.09, belt ? width * 0.75 : radius * 3.2).toFixed(3);
    const cone = keep(`arrow|${size}`, () =>
      new THREE.ConeGeometry(size, size * 2.6, 10)
        .rotateX(Math.PI / 2) // Point along +z.
        .translate(0, 0, -size * 1.3),
    );
    arrow = new THREE.Mesh(cone, fill(color));
    object.add(arrow);
  }

  /** Make sure a strip's mesh has room for `count` copies, replacing it with a bigger one if not. */
  const room = (s: Strip, count: number): THREE.InstancedMesh => {
    if (s.mesh && s.mesh.instanceMatrix.count >= count) return s.mesh;
    if (s.mesh) {
      object.remove(s.mesh);
      s.mesh.dispose(); // Instance buffers only: geometry and material are shared.
    }
    s.mesh = new THREE.InstancedMesh(s.geometry, s.material, Math.max(8, 2 ** Math.ceil(Math.log2(Math.max(1, count)))));
    s.mesh.frustumCulled = false; // Its copies are spread out, so the unit shape's bounds say nothing.
    object.add(s.mesh);
    return s.mesh;
  };

  const lay = (s: Strip) => {
    const pieces: THREE.Matrix4[] = [];
    let phase = 0; // Where along the dash pattern the next run starts, so dashes carry on round corners.
    for (let i = 1; i < points.length; i++) {
      const [p, q] = [points[i - 1]!, points[i]!];
      const length = direction.subVectors(q, p).length();
      if (length < 1e-9) continue;
      direction.divideScalar(length);
      aim(direction, quaternion);
      sideways(direction, across);
      const put = (from: number, to: number, extra: number) => {
        middle.copy(p).addScaledVector(direction, (from + to) / 2).addScaledVector(across, s.side);
        middle.y += s.lift;
        stretch.set(s.width, s.height, to - from + extra);
        pieces.push(new THREE.Matrix4().compose(middle, quaternion, stretch));
      };
      if (!s.dash) {
        put(0, length, points.length > 2 ? s.overrun : 0);
        continue;
      }
      const [on, off] = s.dash;
      let at = -phase;
      while (at < length) {
        const from = Math.max(0, at);
        const to = Math.min(length, at + on);
        if (to > from + 1e-4) put(from, to, 0);
        at += on + off;
      }
      phase = (phase + length) % (on + off);
    }
    const mesh = room(s, pieces.length);
    pieces.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.count = pieces.length;
    mesh.instanceMatrix.needsUpdate = true;
  };

  // Portals: a lit frame over the belt where it passes through a boundary.
  const portals = new Map<string, THREE.InstancedMesh>();
  const setCrossings = (crossings: Crossing[]) => {
    for (const mesh of portals.values()) {
      object.remove(mesh);
      mesh.dispose();
    }
    portals.clear();
    if (!spec.portals || !belt) return;
    const byColor = new Map<string, Crossing[]>();
    for (const c of crossings) byColor.set(c.color, [...(byColor.get(c.color) ?? []), c]);
    const post = Math.max(0.03, width * 0.22);
    const tall = Math.max(0.32, width * 2.6);
    const span = width + post * 3;
    for (const [tone, list] of byColor) {
      const mesh = new THREE.InstancedMesh(FLAT, fill(tone, 1, 0.9), list.length * 3);
      mesh.frustumCulled = false;
      let n = 0;
      for (const c of list) {
        const t = closest(c.at);
        const i = Math.max(1, Math.min(points.length - 1, segmentAt(t)));
        direction.subVectors(points[i]!, points[i - 1]!).normalize();
        aim(direction, quaternion);
        sideways(direction, across);
        const base = c.at.y - riderHeight / 2;
        for (const side of [-1, 1]) {
          middle.copy(c.at).addScaledVector(across, (side * (span - post)) / 2);
          middle.y = base + tall / 2;
          mesh.setMatrixAt(n++, matrix.compose(middle, quaternion, stretch.set(post, tall, post)));
        }
        middle.copy(c.at);
        middle.y = base + tall - post / 2;
        mesh.setMatrixAt(n++, matrix.compose(middle, quaternion, stretch.set(span, post, post)));
      }
      mesh.count = n;
      portals.set(tone, mesh);
      object.add(mesh);
    }
  };

  /** Distance along the path of the point on it nearest `target`. */
  const closest = (target: THREE.Vector3): number => {
    let best = Infinity;
    let at = 0;
    for (let i = 1; i < points.length; i++) {
      const line = new THREE.Line3(points[i - 1]!, points[i]!);
      const t = line.closestPointToPointParameter(target, true);
      const d = line.at(t, middle).distanceToSquared(target);
      if (d < best) [best, at] = [d, along[i - 1]! + t * (along[i]! - along[i - 1]!)];
    }
    return at;
  };
  const segmentAt = (distance: number): number => {
    let i = 1;
    while (i < along.length - 1 && along[i]! < distance) i++;
    return i;
  };

  const pointAt = (t: number, target: THREE.Vector3): THREE.Vector3 => {
    const total = along[along.length - 1]!;
    const want = Math.min(1, Math.max(0, t)) * total;
    const i = segmentAt(want);
    const span = along[i]! - along[i - 1]!;
    return target.lerpVectors(points[i - 1]!, points[i]!, span > 1e-9 ? (want - along[i - 1]!) / span : 0);
  };

  const setPath = (next: THREE.Vector3[]) => {
    if (next.length < 2) return;
    points = next;
    along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + points[i]!.distanceTo(points[i - 1]!));
    for (const s of strips) lay(s);
    if (arrow) {
      const end = points[points.length - 1]!;
      direction.subVectors(end, points[points.length - 2]!).normalize();
      arrow.position.copy(end);
      aim(direction, arrow.quaternion);
    }
  };

  return {
    object,
    setPath,
    setEnds(from, to) {
      const path = spec.path(from, to);
      // A bowed path is given as a few points and drawn as a smooth curve through them.
      setPath(path.length > 2 ? new THREE.CatmullRomCurve3(path, false, "centripetal").getPoints(14) : path);
    },
    setCrossings: spec.portals ? setCrossings : undefined,
    pointAt,
  };
}

/** A path that bows away from the straight line by `lift`, for links that jump a boundary. */
export function bowed(lift: number): PathSpec["path"] {
  return (from, to) => {
    const direction = to.clone().sub(from);
    const axis = Math.abs(direction.clone().normalize().dot(UP)) > 0.9 ? new THREE.Vector3(1, 0, 0) : UP;
    // Bow perpendicular to the link, as close to "up" as the link allows.
    const side = direction.clone().cross(axis).cross(direction).normalize();
    const middle = from.clone().lerp(to, 0.5).addScaledVector(side, lift);
    return [from.clone(), middle, to.clone()];
  };
}

export const straight: PathSpec["path"] = (from, to) => [from.clone(), to.clone()];
