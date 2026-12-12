// How a link is drawn on a circuit: copper on the board, a cable off it.
//
// The router hands over one path. Where it runs flat on a board it is drawn
// as flat traces, one lane per relationship in the bundle (up to LANES), side
// by side like a bus. Where it leaves a board, drops to the chassis and runs
// to another board, it is drawn as one round cable, with a plug at each board
// edge it crosses. So a link that stays inside a repository and one that
// crosses between repositories look different, which is the point.
//
// Like the core connectors, every piece is a stretched copy of a shared unit
// shape, so moving a link writes matrices and builds no geometry.
import * as THREE from "three";
import { mixHex } from "../style/themes";
import { keep } from "../shapes/connectorKit";
import { num, str, type ConnectorShape } from "../shapes/types";
import { GOLD } from "./kit";

/** Most lanes drawn for one bundle. A bigger bundle is still this wide. */
export const LANES = 5;
/** A level change smaller than this is a step between zones, not a drop off the board. */
const DROP = 0.2;
const MAX_POINTS = 64;
const MAX_PLUGS = 8;

const shared = <T extends THREE.BufferGeometry>(geometry: T): T => {
  geometry.userData.shared = true; // `dispose` leaves shared geometry alone.
  return geometry;
};
const FLAT = shared(new THREE.BoxGeometry(1, 1, 1));
const ROUND = shared(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2));

const UP = new THREE.Vector3(0, 1, 0);
const SIDE = new THREE.Vector3(1, 0, 0);
const ORIGIN = new THREE.Vector3();
const basis = new THREE.Matrix4();
const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const middle = new THREE.Vector3();
const direction = new THREE.Vector3();
const stretch = new THREE.Vector3();

/** Turn so that +z points along `dir`, staying upright where that is possible. */
function aim(dir: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  basis.lookAt(dir, ORIGIN, Math.abs(dir.y) > 0.98 ? SIDE : UP);
  return out.setFromRotationMatrix(basis);
}

/** How many relationships a bundle scale stands for. The inverse of `bundleScale` in view/edges.ts. */
export function lanesFor(bundle: number): number {
  return Math.max(1, Math.min(LANES, Math.round(2 ** ((bundle - 1) / 0.45))));
}

/** A flat path moved sideways by `offset`, with mitred corners so parallel lanes stay parallel. */
export function offsetPath(points: THREE.Vector3[], offset: number): THREE.Vector3[] {
  if (Math.abs(offset) < 1e-9) return points;
  const normals: THREE.Vector2[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1]!.x - points[i]!.x;
    const dz = points[i + 1]!.z - points[i]!.z;
    const length = Math.hypot(dx, dz) || 1;
    normals.push(new THREE.Vector2(-dz / length, dx / length));
  }
  return points.map((p, i) => {
    const a = normals[Math.max(0, i - 1)]!;
    const b = normals[Math.min(normals.length - 1, i)]!;
    const mx = a.x + b.x;
    const mz = a.y + b.y;
    const length = Math.hypot(mx, mz);
    if (length < 1e-6) return new THREE.Vector3(p.x + a.x * offset, p.y, p.z + a.y * offset);
    // Divide by the cosine of half the turn, capped so a hairpin does not shoot off.
    const k = offset / Math.max(0.35, (mx * a.x + mz * a.y) / length) / length;
    return new THREE.Vector3(p.x + mx * k, p.y, p.z + mz * k);
  });
}

export const trace: ConnectorShape = {
  category: "connector",
  build(p, ctx) {
    // `rail` is a colour a layer puts on the link (health); a trace has no rails, so it takes it whole.
    const color = str(p, "rail", "") || str(p, "color", "#888888");
    const opacity = num(p, "opacity", 1);
    const lanes = lanesFor(ctx.bundle);
    const width = 0.06 * num(p, "width", 1);
    const pitch = width * 1.9;
    const height = 0.016;
    const girth = 0.04 + 0.012 * lanes; // The cable's radius.

    const copper = ctx.finish("solid", color, opacity, 0.45).fill;
    const jacket = ctx.finish("solid", mixHex(color, "#000000", 0.3), opacity).fill;
    const object = new THREE.Group();
    const make = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geometry, material, count);
      m.count = 0;
      m.frustumCulled = false; // Its copies are spread out, so the unit shape's bounds say nothing.
      object.add(m);
      return m;
    };
    const strips = make(FLAT, copper, MAX_POINTS * lanes);
    const cable = make(ROUND, jacket, MAX_POINTS);
    const plugs = make(FLAT, ctx.finish("solid", GOLD, opacity).fill, MAX_PLUGS);

    let arrow: THREE.Mesh | null = null;
    if (ctx.directed) {
      const size = +Math.max(0.08, ((lanes - 1) * pitch + width) * 0.8).toFixed(3);
      const head = keep(`trace-arrow|${size}`, () =>
        new THREE.ConeGeometry(size, size * 2.2, 3).rotateY(Math.PI).rotateX(Math.PI / 2).scale(1, 0.12, 1).translate(0, 0, -size * 1.1),
      );
      arrow = new THREE.Mesh(head, copper);
      object.add(arrow);
    }

    let points: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3(0, 0, 1)];
    let along: number[] = [0, 1];

    const put = (mesh: THREE.InstancedMesh, index: number, a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, extra: number, lift: number) => {
      const length = direction.subVectors(b, a).length();
      if (length > 1e-9) aim(direction.divideScalar(length), quaternion);
      stretch.set(w, h, length + extra);
      matrix.compose(middle.addVectors(a, b).multiplyScalar(0.5).setY((a.y + b.y) / 2 + lift), quaternion, stretch);
      mesh.setMatrixAt(index, matrix);
    };

    const setPath = (next: THREE.Vector3[]) => {
      if (next.length < 2) return;
      points = next.slice(0, MAX_POINTS);
      along = [0];
      for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + points[i]!.distanceTo(points[i - 1]!));

      // Which stretches are on a board. A path that never changes level by a
      // real drop is all trace. Otherwise its lowest level is the chassis, and
      // what runs there, or slopes, is cable.
      const segments = points.length - 1;
      // A step of a few hundredths is the edge of a zone, which is flush with its board: still a trace.
      const level = (i: number) => (Math.abs(points[i + 1]!.y - points[i]!.y) < DROP / 2 ? Math.max(points[i]!.y, points[i + 1]!.y) : null);
      let low = Infinity;
      let high = -Infinity;
      for (let i = 0; i < segments; i++) {
        const y = level(i);
        if (y != null) {
          low = Math.min(low, y);
          high = Math.max(high, y);
        }
      }
      const drops = high - low >= DROP;
      const onBoard = (i: number) => {
        const y = level(i);
        return y != null && (!drops || y > low + DROP / 2);
      };

      let strip = 0;
      let tube = 0;
      let plug = 0;
      for (let i = 0; i < segments; ) {
        if (!onBoard(i)) {
          put(cable, tube++, points[i]!, points[i + 1]!, girth, girth, girth * 0.6, girth);
          // A plug where the cable meets a board: at the end of this piece that touches a trace.
          for (const [end, other] of [[i, i - 1], [i + 1, i + 1]] as const) {
            if (other >= 0 && other < segments && onBoard(other) && plug < MAX_PLUGS) {
              const at = points[end]!;
              const q = points[end === i ? i + 1 : i]!;
              direction.set(q.x - at.x, 0, q.z - at.z);
              if (direction.lengthSq() > 1e-9) aim(direction.normalize(), quaternion);
              stretch.set((lanes - 1) * pitch + width + 0.1, 0.09, 0.16);
              matrix.compose(middle.copy(at).setY(at.y + 0.045), quaternion, stretch);
              plugs.setMatrixAt(plug++, matrix);
            }
          }
          i++;
          continue;
        }
        let end = i;
        while (end < segments && onBoard(end)) end++;
        const run = points.slice(i, end + 1);
        for (let lane = 0; lane < lanes; lane++) {
          const moved = offsetPath(run, (lane - (lanes - 1) / 2) * pitch);
          for (let k = 0; k < moved.length - 1; k++) put(strips, strip++, moved[k]!, moved[k + 1]!, width, height, moved.length > 2 ? width * 0.5 : 0, height / 2);
        }
        i = end;
      }
      for (const [mesh, count] of [[strips, strip], [cable, tube], [plugs, plug]] as const) {
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
      }
      if (arrow) {
        const end = points[points.length - 1]!;
        direction.subVectors(end, points[points.length - 2]!);
        direction.y = 0;
        if (direction.lengthSq() < 1e-9) direction.set(0, 0, 1);
        arrow.position.copy(end).setY(end.y + height);
        aim(direction.normalize(), arrow.quaternion);
      }
    };

    return {
      object,
      setPath,
      setEnds: (from, to) => setPath([from.clone(), to.clone()]),
      pointAt(t, target) {
        const total = along[along.length - 1]!;
        const want = Math.min(1, Math.max(0, t)) * total;
        let i = 1;
        while (i < along.length - 1 && along[i]! < want) i++;
        const span = along[i]! - along[i - 1]!;
        return target.lerpVectors(points[i - 1]!, points[i]!, span > 1e-9 ? (want - along[i - 1]!) / span : 0);
      },
    };
  },
};
