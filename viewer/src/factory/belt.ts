// Belts on the factory floor, drawn as a plant's conveyors are.
//
//   roller    a slim conveyor: a dark bed between two steel side rails, as
//             wide as what it carries (a bundle or a trunk is wider). The
//             link's colour is on the arrow at its end and a short coloured
//             tag where it leaves, so colour marks what kind of link it is
//             without painting the floor with it (as copper does on the
//             circuit board). Calls (`pipe`) run solid; messages (`arc`) run
//             as a tote lane, the bed in short pieces; a guess is dashed.
//   overhead  calls hang from a track: the route lifted on posts, dropping
//             to the floor at each end.
//
// Painted chevrons on the bed (`arrows`) say which way the work goes.
//
// Every piece is a copy of a shared unit shape stretched into place, as in
// shapes/connectorKit.ts, so moving a belt writes matrices and nothing else.
import * as THREE from "three";
import { keep } from "../shapes/connectorKit";
import { flag, num, str, type Connector, type ConnectorContext, type ConnectorShape, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { STEEL, STEEL_DARK } from "./kit";

export const BELT = { width: 0.12, lift: 0.85, arrowEvery: 1.6, tag: 0.35 };

const UP = new THREE.Vector3(0, 1, 0);
const SIDE = new THREE.Vector3(1, 0, 0);
const ORIGIN = new THREE.Vector3();
const basis = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const direction = new THREE.Vector3();
const across = new THREE.Vector3();
const middle = new THREE.Vector3();
const stretch = new THREE.Vector3();

const unitBox = () => keep("factory|box", () => new THREE.BoxGeometry(1, 1, 1));
const unitPlane = () => keep("factory|plane", () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
/** A chevron lying flat, pointing along +z, one unit long and wide. */
const unitChevron = () =>
  keep("factory|chevron", () => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.5, -0.5);
    shape.lineTo(0, 0.1);
    shape.lineTo(0.5, -0.5);
    shape.lineTo(0.5, -0.1);
    shape.lineTo(0, 0.5);
    shape.lineTo(-0.5, -0.1);
    shape.closePath();
    return new THREE.ShapeGeometry(shape).rotateX(Math.PI / 2);
  });

function aim(dir: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  basis.lookAt(dir, ORIGIN, Math.abs(dir.y) > 0.98 ? SIDE : UP);
  return out.setFromRotationMatrix(basis);
}
function sideways(dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.crossVectors(dir, UP);
  if (out.lengthSq() < 1e-8) out.crossVectors(dir, SIDE);
  return out.normalize();
}

interface Strip {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  width: number;
  height: number;
  side: number;
  lift: number;
  /** Dash and gap, or null for one piece per straight run. */
  dash: [number, number] | null;
  /** Only the first this-long stretch of the path (the tag where a belt leaves). */
  first?: number;
  /** Copies every this-far, each `height` long (chevrons). */
  every?: number;
  /** Run past each corner by this much, so a turn is filled in. */
  overrun: number;
  mesh: THREE.InstancedMesh | null;
}

export function buildBelt(p: Params, ctx: ConnectorContext, overhead: boolean): Connector {
  const color = str(p, "rail", "") || str(p, "color", "#888888");
  const opacity = num(p, "opacity", 1);
  const was = str(p, "was", "pipe");
  const riders = Math.max(1, ctx.trunk ?? 1);
  const widen = riders > 1 ? Math.min(3.5, 1 + 0.35 * (riders - 1)) : 1;
  const width = BELT.width * num(p, "width", 1) * ctx.bundle * widen;
  const height = Math.max(0.03, width * 0.35);
  const fill = (tone: string, glow = 0) => ctx.finish("solid", tone, opacity, glow).fill;
  const object = new THREE.Group();
  const guess = Boolean(ctx.inferred) || flag(p, "dash");
  const totes = was === "arc";
  const rail = Math.max(0.012, width * 0.16);
  const strips: Strip[] = [];
  const add = (s: Omit<Strip, "mesh" | "overrun"> & { overrun?: number }) => strips.push({ overrun: s.dash || s.every ? 0 : width, ...s, mesh: null });
  // The bed, the side rails, the tag in the link's colour.
  add({ geometry: unitBox(), material: fill(mixHex(color, STEEL_DARK, 0.82)), width: width - rail, height: height * 0.7, side: 0, lift: height * 0.35, dash: guess ? [0.3, 0.2] : totes ? [0.16, 0.06] : null });
  const rails = fill(mixHex(STEEL, color, 0.25));
  for (const side of [-1, 1]) add({ geometry: unitBox(), material: rails, width: rail, height, side: (side * (width - rail)) / 2, lift: height / 2, dash: guess ? [0.3, 0.2] : null });
  if (riders === 1) add({ geometry: unitBox(), material: fill(color, 0.4), width: width * 1.04, height: height * 1.05, side: 0, lift: height * 0.52, dash: null, first: BELT.tag, overrun: 0 });
  if (flag(p, "arrows") && !guess) add({ geometry: unitChevron(), material: fill(mixHex(color, "#ffffff", 0.45), 0.3), width: width * 0.62, height: width * 0.5, side: 0, lift: height * 0.72, dash: null, every: BELT.arrowEvery });
  // Overhead: a post under every corner.
  const posts: THREE.Vector3[] = [];
  const postMaterial = fill(STEEL_DARK);
  let postMesh: THREE.InstancedMesh | null = null;

  let arrow: THREE.Mesh | null = null;
  if (ctx.directed && riders === 1) {
    const size = +Math.max(0.07, width * 0.7).toFixed(3);
    arrow = new THREE.Mesh(
      keep(`factory|arrow|${size}`, () => new THREE.ConeGeometry(size, size * 2.2, 4).rotateY(Math.PI / 4).rotateX(Math.PI / 2).translate(0, 0, -size * 1.1)),
      fill(color, 0.3),
    );
    object.add(arrow);
  }

  let points: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3(0, 0, 1)];
  let along: number[] = [0, 1];

  const room = (s: Strip, count: number): THREE.InstancedMesh => {
    if (s.mesh && s.mesh.instanceMatrix.count >= count) return s.mesh;
    if (s.mesh) {
      object.remove(s.mesh);
      s.mesh.dispose();
    }
    s.mesh = new THREE.InstancedMesh(s.geometry, s.material, Math.max(8, 2 ** Math.ceil(Math.log2(Math.max(1, count)))));
    s.mesh.frustumCulled = false;
    object.add(s.mesh);
    return s.mesh;
  };

  const lay = (s: Strip) => {
    const pieces: THREE.Matrix4[] = [];
    let phase = 0;
    let travelled = 0;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1]!, points[i]!];
      let length = direction.subVectors(b, a).length();
      if (length < 1e-9) continue;
      direction.divideScalar(length);
      // Only flat runs carry chevrons and tags; a riser does not.
      const flat = Math.abs(direction.y) < 0.5;
      aim(direction, quaternion);
      sideways(direction, across);
      const put = (from: number, to: number, extra: number) => {
        middle.copy(a).addScaledVector(direction, (from + to) / 2).addScaledVector(across, s.side);
        middle.y += s.lift;
        stretch.set(s.width, s.height, to - from + extra);
        if (s.geometry === unitChevron() || s.geometry === unitPlane()) stretch.set(s.width, 1, to - from + extra);
        pieces.push(new THREE.Matrix4().compose(middle, quaternion, stretch));
      };
      if (s.first != null) {
        if (!flat) continue;
        const left = s.first - travelled;
        if (left <= 0) break;
        put(0, Math.min(length, left), 0);
        travelled += length;
        continue;
      }
      if (s.every) {
        if (!flat) continue;
        let at = s.every - (phase % s.every);
        while (at < length - s.height) {
          put(at, at + s.height, 0);
          at += s.every;
        }
        phase += length;
        continue;
      }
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
      length = 0;
    }
    const mesh = room(s, pieces.length);
    pieces.forEach((m, k) => mesh.setMatrixAt(k, m));
    mesh.count = pieces.length;
    mesh.instanceMatrix.needsUpdate = true;
  };

  const layPosts = () => {
    if (!overhead) return;
    const count = posts.length;
    if (!postMesh || postMesh.instanceMatrix.count < count) {
      if (postMesh) {
        object.remove(postMesh);
        postMesh.dispose();
      }
      postMesh = new THREE.InstancedMesh(unitBox(), postMaterial, Math.max(8, 2 ** Math.ceil(Math.log2(Math.max(1, count)))));
      postMesh.frustumCulled = false;
      object.add(postMesh);
    }
    posts.forEach((top, k) => {
      const tall = BELT.lift;
      middle.set(top.x, top.y - tall / 2, top.z);
      postMesh!.setMatrixAt(k, new THREE.Matrix4().compose(middle, quaternion.identity(), stretch.set(0.04, tall, 0.04)));
    });
    postMesh.count = count;
    postMesh.instanceMatrix.needsUpdate = true;
  };

  const setPath = (next: THREE.Vector3[]) => {
    if (next.length < 2) return;
    if (overhead) {
      // Up at the start, along the route on posts, down at the end.
      const lifted = next.map((v) => new THREE.Vector3(v.x, v.y + BELT.lift, v.z));
      posts.length = 0;
      for (let i = 1; i < lifted.length - 1; i++) posts.push(lifted[i]!);
      next = [next[0]!, lifted[0]!, ...lifted.slice(1, -1), lifted[lifted.length - 1]!, next[next.length - 1]!];
    }
    points = next;
    along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + points[i]!.distanceTo(points[i - 1]!));
    for (const s of strips) lay(s);
    layPosts();
    if (arrow) {
      const end = points[points.length - 1]!;
      direction.subVectors(end, points[points.length - 2]!).normalize();
      arrow.position.copy(end);
      arrow.position.y += height * 0.6;
      aim(direction, arrow.quaternion);
    }
  };

  const segmentAt = (distance: number): number => {
    let i = 1;
    while (i < along.length - 1 && along[i]! < distance) i++;
    return i;
  };
  return {
    object,
    setPath,
    setEnds(from, to) {
      setPath([from.clone(), to.clone()]);
    },
    pointAt(t, target) {
      const total = along[along.length - 1]!;
      const want = Math.min(1, Math.max(0, t)) * total;
      const i = segmentAt(want);
      const span = along[i]! - along[i - 1]!;
      return target.lerpVectors(points[i - 1]!, points[i]!, span > 1e-9 ? (want - along[i - 1]!) / span : 0);
    },
  };
}

export const roller: ConnectorShape = {
  category: "connector",
  drawsInferred: true,
  build: (p, ctx) => buildBelt(p, ctx, false),
};

export const overhead: ConnectorShape = {
  category: "connector",
  drawsInferred: true,
  build: (p, ctx) => buildBelt(p, ctx, true),
};
