// Draws every mark (see view/marks.ts) as copies of a few unit shapes, one
// draw call per shape. A few hundred notes, crates and ports cost the same as
// a handful. Each copy keeps its own ref, so each is picked and described on
// its own.
//
// Forms: a `box` centred on its place, a `post` standing on it (a lever, a
// barrier post) and an `arm` reaching out sideways from it (a boom). A mark on
// a belt is turned to run along the belt: its z is the belt's direction and
// its x points across, so `side` and `turn` mean the same on every belt.
import * as THREE from "three";
import type { FrameMark } from "../view/marks";
import type { DataRef } from "./dataref";

export interface MarkAnchors {
  /** Where a station is right now, or null if it is not drawn. */
  node(id: string): THREE.Vector3 | null;
  /** A point along a belt, from 0 to 1, or null if it is not drawn. */
  along(edge: string, t: number, target: THREE.Vector3): THREE.Vector3 | null;
}

type Form = NonNullable<FrameMark["form"]>;
const FORMS: Record<Form, THREE.BufferGeometry> = {
  box: new THREE.BoxGeometry(1, 1, 1),
  post: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  arm: new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0),
};
for (const geometry of Object.values(FORMS)) geometry.userData.shared = true;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const UP = new THREE.Vector3(0, 1, 0);

interface Copies {
  mesh: THREE.InstancedMesh;
  /** Which marks, by index into the frame's list, this mesh draws. */
  marks: number[];
  signature: string;
}

export class MarksLayer {
  readonly object = new THREE.Group();
  private readonly copies = new Map<Form, Copies>();
  private marks: FrameMark[] = [];
  /** True when some mark travels or swings, so the scene keeps drawing. */
  moving = false;

  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly ahead = new THREE.Vector3();
  private readonly behind = new THREE.Vector3();
  private readonly tangent = new THREE.Vector3();
  private readonly across = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();
  private readonly scale = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly euler = new THREE.Euler();
  private readonly quaternion = new THREE.Quaternion();
  private readonly color = new THREE.Color();

  update(marks: FrameMark[]): void {
    this.marks = marks;
    this.moving = marks.some((m) => !m.glass && (("edge" in m.on && m.on.travel) || m.swing !== undefined));
    const byForm = new Map<Form, number[]>();
    marks.forEach((m, i) => {
      const form = m.form ?? "box";
      byForm.set(form, [...(byForm.get(form) ?? []), i]);
    });
    for (const [form, copies] of this.copies) if (!byForm.has(form)) this.drop(form, copies);
    for (const [form, list] of byForm) {
      let copies = this.copies.get(form);
      if (!copies || copies.mesh.instanceMatrix.count < list.length) {
        if (copies) this.drop(form, copies);
        const capacity = Math.max(64, Math.ceil(list.length * 1.5));
        const mesh = new THREE.InstancedMesh(FORMS[form], new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), capacity);
        mesh.frustumCulled = false; // Copies are spread over the whole scene.
        this.object.add(mesh);
        copies = { mesh, marks: [], signature: "" };
        this.copies.set(form, copies);
      }
      copies.marks = list;
      copies.mesh.count = list.length;
      copies.mesh.userData.refs = list.map((i): DataRef => marks[i]!.ref);
      const signature = list.map((i) => marks[i]!.color).join();
      if (signature !== copies.signature) {
        copies.signature = signature;
        list.forEach((m, i) => copies.mesh.setColorAt(i, this.color.set(marks[m]!.color)));
        if (copies.mesh.instanceColor) copies.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  /** Put every mark where its owner is now. `all` ignores distance, for info mode. */
  place(t: number, camera: THREE.Vector3, anchors: MarkAnchors, options: { motion: boolean; all: boolean }): void {
    for (const copies of this.copies.values()) {
      const mesh = copies.mesh;
      copies.marks.forEach((index, i) => mesh.setMatrixAt(i, this.matrixOf(this.marks[index]!, t, camera, anchors, options) ?? HIDDEN));
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  private matrixOf(mark: FrameMark, t: number, camera: THREE.Vector3, anchors: MarkAnchors, options: { motion: boolean; all: boolean }): THREE.Matrix4 | null {
    if (mark.glass) return null;
    this.quaternion.identity();
    if ("node" in mark.on) {
      const at = anchors.node(mark.on.node);
      if (!at) return null;
      this.position.copy(at).add(this.scale.fromArray(mark.on.offset));
    } else {
      let along = mark.on.t;
      if (mark.on.travel && options.motion) {
        const phase = (((t * 0.07 * mark.on.travel.speed + mark.on.t) % 1) + 1) % 1;
        along = mark.on.travel.reversed ? 1 - phase : phase;
      } else if (mark.on.travel?.reversed) along = 1 - along;
      if (!anchors.along(mark.on.edge, along, this.position)) return null;
      // Turn to run along the belt, the way it is travelled.
      anchors.along(mark.on.edge, Math.min(1, along + 0.01), this.ahead);
      anchors.along(mark.on.edge, Math.max(0, along - 0.01), this.behind);
      this.tangent.subVectors(this.ahead, this.behind).setY(0);
      if (mark.on.travel?.reversed) this.tangent.negate();
      if (this.tangent.lengthSq() > 1e-10) {
        this.tangent.normalize();
        this.across.crossVectors(UP, this.tangent).normalize();
        this.basis.makeBasis(this.across, UP, this.tangent);
        this.quaternion.setFromRotationMatrix(this.basis);
        if (mark.on.side) this.position.addScaledVector(this.across, mark.on.side);
      }
      this.position.y += mark.on.lift;
    }
    if (!options.all && this.position.distanceToSquared(camera) >= mark.reach * mark.reach) return null;
    const [x, y, z] = mark.turn ?? [0, 0, 0];
    // A boom lifts and drops: up for a while, then down across the belt again.
    const lift = mark.swing !== undefined && options.motion ? Math.max(0, Math.sin(t * 1.2 + mark.swing)) * 1.2 : 0;
    if (x || y || z || lift) this.quaternion.multiply(this.turn.setFromEuler(this.euler.set(x, y, z + lift)));
    return this.matrix.compose(this.position, this.quaternion, this.scale.fromArray(mark.size));
  }

  private drop(form: Form, copies: Copies): void {
    this.object.remove(copies.mesh);
    (copies.mesh.material as THREE.Material).dispose();
    copies.mesh.dispose();
    this.copies.delete(form);
  }

  dispose(): void {
    for (const [form, copies] of [...this.copies]) this.drop(form, copies);
  }
}
