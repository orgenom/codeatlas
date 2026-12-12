// A link's path as plain points: where it runs, how long it is, and a sphere
// around it. The scene keeps one for every link whether or not the link's full
// shape has been built, so marks, the flow marker and the far view (a link far
// from the camera is drawn as this line and nothing more) never need the shape.
import * as THREE from "three";
import type { Parts } from "./instances";

/** Two points, from the origin one unit along z. A copy's matrix stretches it over one straight run. */
export const SEGMENT = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 0, 0, 1]), 3));
SEGMENT.userData.shared = true;

export class PathLine {
  points: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3()];
  /** Distance along the path at each point. */
  private along: number[] = [0, 0];
  /** A sphere that holds the whole path, for asking how far away it is. */
  readonly center = new THREE.Vector3();
  radius = 0;

  set(points: THREE.Vector3[]): void {
    if (points.length < 2) return;
    this.points = points;
    this.along = [0];
    let [minX, minY, minZ, maxX, maxY, maxZ] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < points.length; i++) {
      const p = points[i]!;
      if (i) this.along.push(this.along[i - 1]! + p.distanceTo(points[i - 1]!));
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.z < minZ) minZ = p.z;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
    }
    this.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    this.radius = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
  }

  get length(): number {
    return this.along[this.along.length - 1]!;
  }

  /** How far a point is from the nearest part of the sphere around the path. Zero inside it. */
  distanceTo(point: THREE.Vector3): number {
    return Math.max(0, point.distanceTo(this.center) - this.radius);
  }

  /** A place along the path, from 0 at its start to 1 at its end. */
  pointAt(t: number, target: THREE.Vector3): THREE.Vector3 {
    const { points, along } = this;
    const want = Math.min(1, Math.max(0, t)) * this.length;
    let i = 1;
    while (i < along.length - 1 && along[i]! < want) i++;
    const span = along[i]! - along[i - 1]!;
    return target.lerpVectors(points[i - 1]!, points[i]!, span > 1e-9 ? (want - along[i - 1]!) / span : 0);
  }

  /** The path as line copies: one per straight run. `lift` raises it off the floor so it is not lost in a plate. */
  parts(material: THREE.Material, lift = 0): Parts {
    const { points } = this;
    const count = points.length - 1;
    const local = new Float32Array(count * 16);
    for (let i = 0; i < count; i++) {
      const [p, q] = [points[i]!, points[i + 1]!];
      const at = i * 16;
      local[at] = 1;
      local[at + 5] = 1;
      // The unit run lies along z, so the z column is the run itself.
      local[at + 8] = q.x - p.x;
      local[at + 9] = q.y - p.y;
      local[at + 10] = q.z - p.z;
      local[at + 12] = p.x;
      local[at + 13] = p.y + lift;
      local[at + 14] = p.z;
      local[at + 15] = 1;
    }
    return {
      count,
      geometry: new Array<THREE.BufferGeometry>(count).fill(SEGMENT),
      material: new Array<THREE.Material>(count).fill(material),
      lines: new Array<boolean>(count).fill(true),
      decoration: new Array<boolean>(count).fill(false),
      ref: new Array<null>(count).fill(null),
      local,
    };
  }
}
