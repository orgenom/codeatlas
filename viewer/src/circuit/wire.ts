// A wire that says what its link does: the colour and the line pattern of its kind (view/linkKinds.ts), drawn along
// each lane of copper that circuit/trace.ts lays. The trace keeps the path, the pads, the cables and the arrow.
import * as THREE from "three";
import { aim } from "../shapes/polyline";
import { flag, str, type Params } from "../shapes/types";
import { BOARD } from "../view/board";
import { linkKindOf, type WirePattern } from "../view/linkKinds";

export interface WireLook {
  color: string;
  width: number;
  pattern: WirePattern;
}

/** How a link's wire is drawn, or null when wires are plain copper. */
export function wireLook(p: Params, dark: boolean): WireLook | null {
  const relation = str(p, "relKind", "");
  if (BOARD.wires !== "kinds" || !relation) return null;
  const kind = linkKindOf(relation);
  // On a planned board a wire is a bus as wide as what it carries, across thousands of parts: its colour says the kind.
  const plain = flag(p, "unpatterned");
  return { color: dark ? kind.color : kind.light, width: plain ? 1 : kind.width, pattern: plain ? "solid" : kind.pattern };
}

const BAR = new THREE.BoxGeometry(1, 1, 1);
const DOT = new THREE.CylinderGeometry(0.5, 0.5, 1, 14);
for (const g of [BAR, DOT]) g.userData.shared = true; // `dispose` leaves shared geometry alone.

/** Length drawn and length left out, for the patterns that repeat. */
const BEAT: Partial<Record<WirePattern, readonly [on: number, off: number]>> = { long: [0.34, 0.14], short: [0.12, 0.12], dots: [0.001, 0.2] };

interface Mark {
  at: THREE.Vector3;
  along: THREE.Vector3;
  w: number;
  h: number;
  l: number;
}

/** Copies of one unit shape, re-made only when a path needs more of them than there are. */
class Copies {
  private list: Mark[] = [];
  private mesh: THREE.InstancedMesh | null = null;

  constructor(private readonly geometry: THREE.BufferGeometry, private readonly material: THREE.Material, private readonly parent: THREE.Object3D) {}

  clear(): void {
    this.list = [];
  }

  add(mark: Mark): void {
    this.list.push(mark);
  }

  write(): void {
    const n = this.list.length;
    if (n > (this.mesh?.instanceMatrix.count ?? 0)) {
      if (this.mesh) {
        this.parent.remove(this.mesh);
        this.mesh.dispose();
      }
      this.mesh = new THREE.InstancedMesh(this.geometry, this.material, Math.ceil(n * 1.3) + 4);
      this.mesh.frustumCulled = false; // Its copies are spread out, so the unit shape's bounds say nothing.
      this.parent.add(this.mesh);
    }
    if (!this.mesh) return;
    this.mesh.count = n;
    this.list.forEach((mark, i) => {
      aim(mark.along, turn);
      this.mesh!.setMatrixAt(i, matrix.compose(mark.at, turn, size.set(mark.w, mark.h, mark.l)));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
const matrix = new THREE.Matrix4();
const turn = new THREE.Quaternion();
const size = new THREE.Vector3();
const AHEAD = new THREE.Vector3(0, 0, 1);

/** Draws the lanes of one wire in its pattern. `start`, a `lane` per lane, then `finish`, each time the path changes. */
export class WirePen {
  private readonly bars: Copies;
  private readonly dots: Copies;

  constructor(private readonly pattern: WirePattern, material: THREE.Material, parent: THREE.Object3D) {
    this.bars = new Copies(BAR, material, parent);
    this.dots = new Copies(DOT, material, parent);
  }

  start(): void {
    this.bars.clear();
    this.dots.clear();
  }

  finish(): void {
    this.bars.write();
    this.dots.write();
  }

  lane(points: readonly THREE.Vector3[], width: number, height: number): void {
    const beat = BEAT[this.pattern];
    let start = 0; // How far along the lane this stretch begins, so the pattern carries on round a corner.
    for (let i = 0; i < points.length - 1; i++) {
      const [a, b] = [points[i]!, points[i + 1]!];
      const length = a.distanceTo(b);
      if (length < 1e-6) continue;
      const along = b.clone().sub(a).divideScalar(length);
      const bar = (from: number, to: number, w: number, side = 0) => {
        const at = a.clone().addScaledVector(along, (from + to) / 2);
        at.x -= along.z * side;
        at.z += along.x * side;
        at.y += height / 2;
        this.bars.add({ at, along, w, h: height, l: to - from + w * 0.5 });
      };
      if (!beat) {
        if (this.pattern === "double") for (const side of [-0.62, 0.62]) bar(0, length, width * 0.55, width * side);
        else bar(0, length, width);
      } else {
        const period = beat[0] + beat[1];
        for (let n = Math.floor(start / period); n * period < start + length; n++) {
          const from = Math.max(0, n * period - start);
          const to = Math.min(length, n * period + beat[0] - start);
          if (this.pattern === "dots") {
            if (n * period < start) continue; // It was drawn on the stretch before.
            const at = a.clone().addScaledVector(along, from);
            at.y += height / 2;
            this.dots.add({ at, along: AHEAD, w: width * 1.5, h: height * 1.2, l: width * 1.5 });
          } else if (to - from > 1e-4) bar(from, to, width);
        }
      }
      start += length;
    }
  }
}
