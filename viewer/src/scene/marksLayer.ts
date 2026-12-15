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
import { livelyMark } from "./still";

export interface MarkAnchors {
  /** Where a station is right now, or null if it is not drawn. */
  node(id: string): THREE.Vector3 | null;
  /** A point along a belt, from 0 to 1, or null if it is not drawn. */
  along(edge: string, t: number, target: THREE.Vector3): THREE.Vector3 | null;
  /** The middle of a belt, written to `target`, and how far from it the belt reaches. Negative when it is not drawn. */
  bounds?(edge: string, target: THREE.Vector3): number;
}

/** The side of one cell of the grid marks are sorted into, in scene units. */
const CELL = 48;
/** A mark that shows from further than this is looked at every time and not sorted into the grid. */
const WIDE = 260;
const cellKey = (cx: number, cz: number): number => (cx + 32768) * 65536 + (cz + 32768);

/** One mesh's marks by where they are. */
interface Near {
  cells: Map<number, number[]>;
  wide: number[];
  /** The furthest any mark in the grid shows from. */
  reach: number;
  /** The lowest and highest mark in the grid, so a camera far above them all skips the grid. */
  floor: number;
  roof: number;
  /** Per mark of the mesh: the pass that last looked at it, so none is looked at twice in one. */
  seen: Uint32Array;
  pass: number;
}

type Form = NonNullable<FrameMark["form"]>;
const FORMS: Record<Form, THREE.BufferGeometry> = {
  box: new THREE.BoxGeometry(1, 1, 1),
  post: new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0),
  arm: new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0, 0),
};
for (const geometry of Object.values(FORMS)) geometry.userData.shared = true;
const UP = new THREE.Vector3(0, 1, 0);

/**
 * The marks of one form. Only the marks that show have a copy: a map with a
 * million marks draws the few thousand near the camera and nothing for the
 * rest. A mark that comes into view takes the next free copy; when one goes,
 * the last copy moves into its place, so the copies stay packed.
 */
interface Copies {
  mesh: THREE.InstancedMesh;
  material: THREE.Material;
  /** Which marks, by index into the frame's list, are of this form. Positions in this list are what the rest speaks of. */
  marks: number[];
  /** Per mark of the form: the copy it is drawn with, or -1. */
  copyOf: Int32Array;
  /** Per copy: the mark it draws. */
  drawn: number[];
  /** Per copy: what it answers for when picked (the mesh's `userData.refs`). */
  refs: DataRef[];
  /** Its marks by where they are. Null until they have been placed once. */
  near: Near | null;
}

export class MarksLayer {
  readonly object = new THREE.Group();
  private readonly copies = new Map<Form, Copies>();
  private marks: FrameMark[] = [];
  /** True when some mark travels or swings, so the scene keeps drawing. */
  moving = false;

  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly center = new THREE.Vector3();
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

  /** Per mark: where its owner is, and from how far any of the owner's marks could show (negative: nowhere). */
  private where = new Float32Array(0);
  private range = new Float32Array(0);
  /** Per mark: where exactly it is, once that has been worked out (1), or that it cannot be (2). */
  private exact = new Float32Array(0);
  private ready = new Uint8Array(0);
  /** Per mark: 0 not drawn, 1 drawn, 2 drawn but to be written again. */
  private state = new Uint8Array(0);
  /** Marks that move by themselves (trains, loads, booms): worked out every frame they are in view. */
  private lively = new Uint8Array(0);
  /** Set when every mark must be placed again: a new frame, or what they sit on moved. */
  private stale = true;
  /** Set when only which marks are in focus may have changed: nothing is worked out again, only shown or hidden. */
  private focusStale = false;
  /** Set by `refresh`: some drawn marks must be written again. */
  private redo = false;
  /** The marks on each belt, by index, as of the last full placing. */
  private readonly onEdge = new Map<string, number[]>();
  private readonly lastCamera = new THREE.Vector3(Infinity, 0, 0);
  private lastAll = false;
  private lastMotion = true;

  update(marks: FrameMark[]): void {
    // The same marks as last time (view/marks.ts hands the same objects out again): at most
    // their owners went in or out of focus, which the next placing reads off each mark.
    const before = this.marks;
    let same = marks.length === before.length;
    for (let i = 0; same && i < marks.length; i++) same = marks[i] === before[i];
    this.marks = marks;
    if (same) {
      this.focusStale = true;
      this.moving = false;
      for (let i = 0; i < marks.length && !this.moving; i++) this.moving = this.lively[i] === 1 && !marks[i]!.glass;
      return;
    }
    this.stale = true;
    if (this.state.length < marks.length) {
      this.where = new Float32Array(marks.length * 3);
      this.range = new Float32Array(marks.length);
      this.exact = new Float32Array(marks.length * 3);
      this.ready = new Uint8Array(marks.length);
      this.state = new Uint8Array(marks.length);
      this.lively = new Uint8Array(marks.length);
    }
    this.moving = false;
    const byForm = new Map<Form, number[]>();
    for (let i = 0; i < marks.length; i++) {
      const m = marks[i]!;
      // Only what moves at a rate keeps the scene drawing: a crate parked on its belt (speed 0) does not.
      const lively = livelyMark(m);
      this.lively[i] = lively ? 1 : 0;
      if (lively && !m.glass) this.moving = true;
      const form = m.form ?? "box";
      const list = byForm.get(form);
      if (list) list.push(i);
      else byForm.set(form, [i]);
    }
    for (const [form, copies] of this.copies) if (!byForm.has(form)) this.drop(form, copies);
    for (const [form, list] of byForm) {
      let copies = this.copies.get(form);
      if (!copies) {
        const material = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
        copies = { mesh: this.mesh(form, material, 256), material, marks: [], copyOf: new Int32Array(0), drawn: [], refs: [], near: null };
        this.object.add(copies.mesh);
        this.copies.set(form, copies);
      }
      copies.marks = list;
      copies.near = null;
      // Every copy belonged to a mark of the last frame. The next placing hands them out again.
      copies.copyOf = new Int32Array(list.length).fill(-1);
      copies.drawn.length = 0;
      copies.refs.length = 0;
      copies.mesh.count = 0;
      this.touch(copies);
    }
  }

  private mesh(form: Form, material: THREE.Material, capacity: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(FORMS[form], material, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false; // Copies are spread over the whole scene.
    mesh.matrixAutoUpdate = false;
    mesh.setColorAt(0, this.color.set(0xffffff)); // Makes the colour buffer.
    mesh.userData.form = form;
    return mesh;
  }

  /** The copies changed: what each answers for when picked is read again. */
  private touch(copies: Copies): void {
    const mesh = copies.mesh;
    mesh.userData.refs = copies.refs;
    mesh.userData.refsVersion = ((mesh.userData.refsVersion as number | undefined) ?? 0) + 1;
  }

  /** Room for more copies: a bigger mesh takes over what the old one held. */
  private grow(copies: Copies, need: number): void {
    const old = copies.mesh;
    const mesh = this.mesh(old.userData.form as Form, copies.material, Math.max(need, old.instanceMatrix.count * 2));
    (mesh.instanceMatrix.array as Float32Array).set((old.instanceMatrix.array as Float32Array).subarray(0, old.count * 16));
    (mesh.instanceColor!.array as Float32Array).set((old.instanceColor!.array as Float32Array).subarray(0, old.count * 3));
    mesh.count = old.count;
    mesh.userData.refsVersion = old.userData.refsVersion;
    this.object.remove(old);
    old.dispose();
    this.object.add(mesh);
    copies.mesh = mesh;
  }

  /**
   * One belt's shape changed (it is drawn in full now, or as a line again) though not where it
   * runs: the marks on it are worked out again when next looked at, and the rest are left alone.
   */
  refresh(edge: string): void {
    const riders = this.onEdge.get(edge);
    if (!riders) return;
    for (const index of riders) {
      this.ready[index] = 0;
      if (this.state[index] === 1) {
        this.state[index] = 2;
        this.redo = true;
      }
    }
  }

  /** What the marks sit on moved: place them again on the next frame. */
  invalidate(): void {
    this.stale = true;
  }

  /**
   * Show the marks near the camera where their owners are now. `all` ignores distance, for info mode.
   *
   * A big map has a million marks and shows a few thousand. So a mark first only knows where its
   * owner is; its own place is worked out the first time the camera comes near enough for it to
   * show, and kept. When the camera moves, only the marks that are drawn (they may have to go, or
   * move on) and the marks in the grid cells round the camera (they may have to come) are looked
   * at. Marks that travel or swing are worked out every frame they are in view.
   */
  place(t: number, camera: THREE.Vector3, anchors: MarkAnchors, options: { motion: boolean; all: boolean }): void {
    const stale = this.stale || options.all !== this.lastAll || options.motion !== this.lastMotion;
    const cameraMoved = !camera.equals(this.lastCamera);
    this.stale = false;
    this.lastAll = options.all;
    this.lastMotion = options.motion;
    this.lastCamera.copy(camera);
    const focusStale = this.focusStale;
    this.focusStale = false;
    const redo = this.redo;
    this.redo = false;
    if (!stale && !cameraMoved && !focusStale && !redo && !(this.moving && options.motion)) return;
    const { where, exact, ready, state, range, marks, lively, onEdge } = this;
    if (stale) onEdge.clear();
    for (const copies of this.copies.values()) {
      const list = copies.marks;
      const { copyOf, drawn, refs } = copies;
      let out = copies.mesh.instanceMatrix.array as Float32Array;
      let colors = copies.mesh.instanceColor!.array as Float32Array;
      let count = copies.mesh.count;
      let wrote = false;
      let changed = false;
      if (stale) {
        // Every copy goes back: the marks are handed copies again as they are found to show.
        for (let c = 0; c < count; c++) copyOf[drawn[c]!] = -1;
        if (count) changed = true;
        count = 0;
        drawn.length = 0;
        refs.length = 0;
      }
      const show = (i: number, index: number, matrix: THREE.Matrix4): void => {
        let copy = copyOf[i]!;
        if (copy < 0) {
          copy = count++;
          if (count > copies.mesh.instanceMatrix.count) {
            copies.mesh.count = count - 1;
            this.grow(copies, count);
            out = copies.mesh.instanceMatrix.array as Float32Array;
            colors = copies.mesh.instanceColor!.array as Float32Array;
          }
          copyOf[i] = copy;
          drawn[copy] = i;
          refs[copy] = marks[index]!.ref;
          this.color.set(marks[index]!.color).toArray(colors, copy * 3);
          changed = true;
        }
        out.set(matrix.elements, copy * 16);
        state[index] = 1;
        wrote = true;
      };
      const hide = (i: number, index: number): void => {
        const copy = copyOf[i]!;
        state[index] = 0;
        if (copy < 0) return;
        const last = --count;
        if (copy !== last) {
          // The last copy moves into the gap.
          const moved = drawn[last]!;
          out.copyWithin(copy * 16, last * 16, last * 16 + 16);
          colors.copyWithin(copy * 3, last * 3, last * 3 + 3);
          drawn[copy] = moved;
          refs[copy] = refs[last]!;
          copyOf[moved] = copy;
        }
        drawn.length = count;
        refs.length = count;
        copyOf[i] = -1;
        changed = true;
        wrote = true;
      };
      let belt: string | null = null;
      let beltRadius = -1;
      let beltMarks: number[] | undefined;
      const one = (i: number): void => {
        const index = list[i]!;
        const mark = marks[index]!;
        if (stale) {
          // Where its owner is, and from how far any of the owner's marks could show.
          let reach = -1;
          if ("node" in mark.on) {
            const at = anchors.node(mark.on.node);
            if (at) {
              this.position.copy(at);
              reach = mark.reach + Math.hypot(mark.on.offset[0], mark.on.offset[1], mark.on.offset[2]);
            }
          } else {
            // A belt's marks come one after another, so the belt is looked up once for the run of them.
            if (mark.on.edge !== belt) {
              belt = mark.on.edge;
              beltRadius = anchors.bounds ? anchors.bounds(belt, this.center) : anchors.along(belt, 0.5, this.center) ? Infinity : -1;
              beltMarks = onEdge.get(belt);
              if (!beltMarks) onEdge.set(belt, (beltMarks = []));
            }
            this.position.copy(this.center);
            if (beltRadius >= 0) reach = mark.reach + beltRadius;
            beltMarks!.push(index);
          }
          where[index * 3] = this.position.x;
          where[index * 3 + 1] = this.position.y;
          where[index * 3 + 2] = this.position.z;
          range[index] = reach;
          ready[index] = 0;
          state[index] = 0;
        }
        const far = range[index]!;
        if (far < 0) return; // Nowhere to be: its owner is not drawn.
        if (!mark.glass) {
          let dx = where[index * 3]! - camera.x;
          let dy = where[index * 3 + 1]! - camera.y;
          let dz = where[index * 3 + 2]! - camera.z;
          if (options.all || dx * dx + dy * dy + dz * dz < far * far) {
            if (lively[index] && options.motion) {
              // A mark that moves is worked out every frame it is near enough to be seen.
              const moved = this.matrixOf(mark, t, camera, anchors, options);
              if (moved) return show(i, index, moved);
            } else {
              if (!ready[index]) {
                const made = this.matrixOf(mark, t, camera, anchors, { motion: options.motion, all: true });
                if (made) {
                  exact[index * 3] = this.position.x;
                  exact[index * 3 + 1] = this.position.y;
                  exact[index * 3 + 2] = this.position.z;
                  ready[index] = 1;
                } else ready[index] = 2;
              }
              if (ready[index] === 1) {
                dx = exact[index * 3]! - camera.x;
                dy = exact[index * 3 + 1]! - camera.y;
                dz = exact[index * 3 + 2]! - camera.z;
                if (options.all || dx * dx + dy * dy + dz * dz < mark.reach * mark.reach) {
                  // Drawn already and nothing about it changed: its copy stands.
                  if (state[index] === 1) return;
                  const made = this.matrixOf(mark, t, camera, anchors, { motion: options.motion, all: true });
                  if (made) return show(i, index, made);
                }
              }
            }
          }
        }
        if (state[index] !== 0) hide(i, index);
      };
      const near = copies.near;
      if (stale || focusStale || options.all || !near) {
        // Everything: a new frame, a new focus, or info mode (which draws all of them).
        for (let i = 0; i < list.length; i++) one(i);
        copies.near = options.all ? null : stale || !near ? this.index(copies) : near;
      } else {
        // Only the marks that are drawn and the marks in the cells round the camera. The rest stay as they are.
        const pass = ++near.pass;
        const seen = near.seen;
        const visit = (i: number): void => {
          if (seen[i] === pass) return;
          seen[i] = pass;
          one(i);
        };
        for (const i of drawn.slice()) visit(i);
        for (const i of near.wide) visit(i);
        if (Math.abs(camera.y - near.floor) < near.reach || Math.abs(camera.y - near.roof) < near.reach || (camera.y > near.floor && camera.y < near.roof)) {
          const hi = Math.floor((camera.x + near.reach) / CELL);
          const to = Math.floor((camera.z + near.reach) / CELL);
          for (let cx = Math.floor((camera.x - near.reach) / CELL); cx <= hi; cx++) {
            for (let cz = Math.floor((camera.z - near.reach) / CELL); cz <= to; cz++) {
              const cell = near.cells.get(cellKey(cx, cz));
              if (cell) for (const i of cell) visit(i);
            }
          }
        }
      }
      const mesh = copies.mesh;
      mesh.count = count;
      if (wrote) mesh.instanceMatrix.needsUpdate = true;
      if (changed) {
        mesh.instanceColor!.needsUpdate = true;
        this.touch(copies);
      }
    }
  }

  /**
   * Sort one form's marks into a grid over the floor by where their owners are, so that when the
   * camera moves only the cells within reach of it are looked at. A mark that shows from very far
   * (a crate, a load on a very long belt) is kept on a short list that is always looked at.
   */
  private index(copies: Copies): Near {
    const list = copies.marks;
    const { where, range } = this;
    const near: Near = { cells: new Map(), wide: [], reach: 0, floor: Infinity, roof: -Infinity, seen: new Uint32Array(list.length), pass: 0 };
    for (let i = 0; i < list.length; i++) {
      const index = list[i]!;
      const reach = range[index]!;
      if (reach < 0) continue; // Nowhere to be.
      if (!(reach <= WIDE)) {
        near.wide.push(i);
        continue;
      }
      const y = where[index * 3 + 1]!;
      if (y < near.floor) near.floor = y;
      if (y > near.roof) near.roof = y;
      if (reach > near.reach) near.reach = reach;
      const key = cellKey(Math.floor(where[index * 3]! / CELL), Math.floor(where[index * 3 + 2]! / CELL));
      const cell = near.cells.get(key);
      if (cell) cell.push(i);
      else near.cells.set(key, [i]);
    }
    return near;
  }

  /** A mark's matrix, or null when it is not drawn. Leaves where the mark is in `this.position`. */
  private matrixOf(mark: FrameMark, t: number, camera: THREE.Vector3, anchors: MarkAnchors, options: { motion: boolean; all: boolean }): THREE.Matrix4 | null {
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
    copies.material.dispose();
    copies.mesh.dispose();
    this.copies.delete(form);
  }

  dispose(): void {
    for (const [form, copies] of [...this.copies]) this.drop(form, copies);
  }
}
