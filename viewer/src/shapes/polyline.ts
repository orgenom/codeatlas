// Small sums every link shape needs: which way a piece faces, which way is
// sideways from it, and where a point a share of the way along a polyline is.
// connectorKit.ts, the circuit's traces and the factory's belts all use these.
import * as THREE from "three";

const UP = new THREE.Vector3(0, 1, 0);
const SIDE = new THREE.Vector3(1, 0, 0);
const ORIGIN = new THREE.Vector3();
const basis = new THREE.Matrix4();

/** Turn so that +z points along `dir`, staying upright where that is possible. */
export function aim(dir: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  // lookAt aims -z at the target, so look the other way.
  basis.lookAt(dir, ORIGIN, Math.abs(dir.y) > 0.98 ? SIDE : UP);
  return out.setFromRotationMatrix(basis);
}

/** Sideways from a direction, level with the floor where that is possible. */
export function sideways(dir: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  out.crossVectors(dir, UP);
  if (out.lengthSq() < 1e-8) out.crossVectors(dir, SIDE);
  return out.normalize();
}

/** The segment (index of its far point, from 1) that `distance` along the path falls in. `along` is the running length at each point. */
export function segmentAt(along: readonly number[], distance: number): number {
  let i = 1;
  while (i < along.length - 1 && along[i]! < distance) i++;
  return i;
}

/** The point `t` (0 to 1) of the way along `points`, by length. */
export function pointAlong(points: readonly THREE.Vector3[], along: readonly number[], t: number, target: THREE.Vector3): THREE.Vector3 {
  const total = along[along.length - 1]!;
  const want = Math.min(1, Math.max(0, t)) * total;
  const i = segmentAt(along, want);
  const span = along[i]! - along[i - 1]!;
  return target.lerpVectors(points[i - 1]!, points[i]!, span > 1e-9 ? (want - along[i - 1]!) / span : 0);
}
