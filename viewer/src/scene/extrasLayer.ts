// Draws what layers add to a frame (see view/layers.ts): bars, curves and
// boxes that stand free of any station or belt. Each is one mesh tagged with
// its DataRef, so it is picked and described like everything else.
//
// A frame holds at most a few hundred of these, and they only change when the
// frame does, so they are rebuilt by key and never animated.
import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import type { Vec3 } from "../layout/types";
import type { FrameExtra } from "../view/layers";
import { silhouette } from "../shapes/core/figure";
import { shapes, type BuildContext, type NodeShape } from "../shapes/types";
import { mixHex } from "../style/themes";
import { refKey, tag, type DataRef } from "./dataref";
import { InstanceStore, partsOf } from "./instances";
import { PrintLayer, type Print } from "./prints";

const v3 = (p: Vec3) => new THREE.Vector3(p[0], p[1], p[2]);
const UNIT = new THREE.BoxGeometry(1, 1, 1);
UNIT.userData.shared = true;

/** How long a dash and its gap are, in scene units. */
const DASH = 0.34;

function material(color: string, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, toneMapped: false });
}

function tube(extra: Extract<FrameExtra, { kind: "tube" }>): THREE.Object3D {
  if (extra.arrow && extra.points.length === 2) return arrow(extra);
  const points = extra.points.map(v3);
  const curve: THREE.Curve<THREE.Vector3> =
    points.length >= 3 ? new THREE.QuadraticBezierCurve3(points[0]!, points[1]!, points[2]!) : new THREE.LineCurve3(points[0]!, points[1]!);
  const mat = material(extra.color, extra.opacity);
  const length = curve.getLength();
  if (!extra.dash) {
    const segments = points.length >= 3 ? Math.max(12, Math.round(length * 3)) : 1;
    return new THREE.Mesh(new THREE.TubeGeometry(curve, segments, extra.radius, 6, false), mat);
  }
  // Dashes are separate short tubes under one group, so the gaps are really empty and picking falls through them.
  const group = new THREE.Group();
  const count = Math.max(2, Math.round(length / (DASH * 2)));
  for (let i = 0; i < count; i++) {
    const a = curve.getPointAt(i / count);
    const b = curve.getPointAt((i + 0.5) / count);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, extra.radius, 6, false), mat));
  }
  return group;
}

/** A straight bar ending in an arrowhead whose tip is the last point. One material for both. */
function arrow(extra: Extract<FrameExtra, { kind: "tube" }>): THREE.Object3D {
  const [from, to] = [v3(extra.points[0]!), v3(extra.points[1]!)];
  const mat = material(extra.color, extra.opacity);
  const head = Math.min(from.distanceTo(to) * 0.4, extra.radius * 7);
  const direction = to.clone().sub(from).normalize();
  const neck = to.clone().addScaledVector(direction, -head);
  const shaft = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(from, neck), 1, extra.radius, 6, false), mat);
  const cone = new THREE.Mesh(new THREE.ConeGeometry(extra.radius * 2.6, head, 10).translate(0, head / 2, 0), mat);
  cone.position.copy(neck);
  cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction);
  const group = new THREE.Group();
  group.add(shaft, cone);
  return group;
}

function box(extra: Extract<FrameExtra, { kind: "box" }>, onPick?: (ref: DataRef) => void): THREE.Object3D {
  const mesh = new THREE.Mesh(UNIT, material(extra.color, extra.opacity));
  mesh.position.copy(v3(extra.center));
  mesh.scale.copy(v3(extra.size));
  if (extra.yaw) mesh.rotation.y = extra.yaw;
  if (!extra.label) return mesh;
  // The pin rides in a group beside the mesh, so the mesh's scale does not stretch it.
  const group = new THREE.Group();
  const element = document.createElement("div");
  element.className = "pin pin-extra";
  element.textContent = extra.label; // Text only, never HTML.
  element.addEventListener("click", (event) => {
    event.stopPropagation();
    onPick?.(extra.ref);
  });
  const pin = new CSS2DObject(element);
  pin.center.set(0, 0.5);
  pin.position.set(extra.center[0] + extra.size[0] / 2 + 0.12, extra.center[1], extra.center[2]);
  group.add(mesh, pin);
  return group;
}

const discs = new Map<string, THREE.CylinderGeometry>();
function disc(extra: Extract<FrameExtra, { kind: "disc" }>): THREE.Object3D {
  const key = `${Math.round(extra.radius * 1e4)}|${Math.round(extra.height * 1e4)}`;
  let made = discs.get(key);
  if (!made) {
    made = new THREE.CylinderGeometry(extra.radius, extra.radius, extra.height, 20);
    made.userData.shared = true;
    discs.set(key, made);
  }
  const mesh = new THREE.Mesh(made, material(extra.color, extra.opacity));
  mesh.position.copy(v3(extra.center));
  return mesh;
}

/** A flat band along a cubic curve, level across, with lighter stripes along it as vertex colours. */
function ribbon(extra: Extract<FrameExtra, { kind: "ribbon" }>): THREE.Object3D {
  const [a, b, c, d] = extra.points.map(v3) as [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  const curve = new THREE.CubicBezierCurve3(a, b, c, d);
  const steps = 32;
  const lanes = Math.max(1, (extra.stripes?.count ?? 0) * 2 + 1);
  const base = new THREE.Color(extra.color);
  const lit = new THREE.Color(extra.stripes?.color ?? extra.color);
  const position: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  for (let i = 0; i <= steps; i++) {
    const p = curve.getPoint(i / steps);
    curve.getTangent(i / steps, along);
    across.set(-along.z, 0, along.x);
    if (across.lengthSq() < 1e-6) across.set(1, 0, 0);
    across.normalize();
    // Each lane has its own two edges, so a stripe's colour stops sharply at its edge.
    for (let l = 0; l < lanes; l++) {
      const tone = l % 2 ? lit : base;
      for (const edge of [l, l + 1]) {
        const s = (edge / lanes - 0.5) * extra.width;
        position.push(p.x + across.x * s, p.y, p.z + across.z * s);
        color.push(tone.r, tone.g, tone.b);
      }
    }
  }
  const row = lanes * 2;
  for (let i = 0; i < steps; i++) {
    for (let l = 0; l < lanes; l++) {
      const q = i * row + l * 2;
      index.push(q, q + 1, q + row, q + 1, q + row + 1, q + row);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
  geometry.setIndex(index);
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: extra.opacity < 1, opacity: extra.opacity, toneMapped: false });
  return new THREE.Mesh(geometry, mat);
}

/** A part as the map draws it, scaled evenly to fit `size`, standing on the bottom of that box. */
function part(extra: Extract<FrameExtra, { kind: "part" }>, ctx: BuildContext | null): THREE.Object3D {
  const shape = shapes.get(extra.shape) as NodeShape | undefined;
  const group = new THREE.Group();
  if (!ctx || shape?.category !== "node") {
    group.add(box({ kind: "box", key: extra.key, ref: extra.ref, center: extra.center, size: extra.size, color: String(extra.params.color ?? "#555b66"), opacity: 1 }));
    return group;
  }
  const [bw, bh, bd] = shape.bounds(extra.params);
  // Turned a quarter when that lets it be drawn bigger: a long part laid along the long side of its room.
  const fit = (w: number, d: number) => Math.min(extra.size[0] / Math.max(w, 1e-3), extra.size[2] / Math.max(d, 1e-3), extra.size[1] / Math.max(bh, 1e-3));
  const turn = fit(bd, bw) > fit(bw, bd) * 1.05;
  const scale = turn ? fit(bd, bw) : fit(bw, bd);
  const built = shape.build(extra.params, ctx);
  built.scale.setScalar(scale);
  if (turn) built.rotation.y = Math.PI / 2;
  built.position.set(extra.center[0], extra.center[1] - extra.size[1] / 2 + (bh * scale) / 2, extra.center[2]);
  group.add(built);
  return group;
}

const UP = new THREE.Vector3(0, 1, 0);
const want = new THREE.Quaternion();
const parentTurn = new THREE.Quaternion();
const here = new THREE.Vector3();

/**
 * A story's walker: the same cut-out person as an actor (shapes/core/figure.ts),
 * so the map has one sign for a person, standing on a disc cut into one
 * segment per flow the story plays. Segments light as the story plays: played
 * ones in the walker's colour, the one playing now brightest. Each segment
 * answers for its own flow. The cut-out turns to face the camera.
 */
function person(extra: Extract<FrameExtra, { kind: "figure" }>): THREE.Object3D {
  const h = extra.height;
  const transparent = extra.opacity < 1;
  const mat = new THREE.MeshStandardMaterial({ color: extra.color, roughness: 0.45, transparent, opacity: extra.opacity, depthWrite: !transparent });
  const disc = h * 0.03;
  const radius = h * 0.26;
  // A plain disc under the segments, so even a story with no flows stands on something.
  const base = new THREE.Mesh(stand(radius, disc), mat);
  base.position.y = disc / 2;
  const group = new THREE.Group();
  group.add(base); // a mesh first: removal disposes the first child's material
  const segments = extra.segments ?? [];
  const share = (Math.PI * 2) / Math.max(1, segments.length);
  const gap = segments.length > 1 ? Math.min(0.12, share * 0.15) : 0;
  segments.forEach((segment, i) => {
    const tone =
      segment.lit === "now" ? mixHex(extra.color, "#ffffff", 0.45) : segment.lit === "done" ? extra.color : mixHex(extra.color, "#000000", 0.55);
    const lit = segment.lit === "now";
    const sides = Math.max(6, Math.round(48 / segments.length));
    // The same slice for every segment (and every walker this size), turned into its place.
    const ring = new THREE.Mesh(
      slice(radius, disc * (lit ? 1.8 : 1), sides, share - gap),
      new THREE.MeshStandardMaterial({ color: tone, roughness: 0.5, transparent, opacity: extra.opacity, depthWrite: !transparent, emissive: tone, emissiveIntensity: lit ? 0.6 : 0.1 }),
    );
    ring.rotation.y = i * share + gap / 2;
    ring.position.y = (disc * (segment.lit === "now" ? 1.8 : 1)) / 2;
    group.add(tag(ring, segment.ref));
  });
  // The cut-out: scaled so the top of the head is the figure's height.
  const tall = h / 0.93;
  const standee = new THREE.Mesh(silhouette(tall), mat);
  standee.position.y = disc + tall / 2;
  standee.userData.billboard = true; // Drawn as copies, the layer's store does the turning.
  standee.onBeforeRender = (_r, _s, camera) => {
    standee.parent?.getWorldQuaternion(parentTurn);
    standee.getWorldPosition(here);
    want.setFromAxisAngle(UP, Math.atan2(camera.position.x - here.x, camera.position.z - here.z));
    standee.quaternion.copy(parentTurn.invert().multiply(want));
    standee.updateMatrixWorld();
  };
  group.add(standee);
  group.position.copy(v3(extra.feet));
  return group;
}

const slices = new Map<string, THREE.CylinderGeometry>();
/** A slice of a disc starting at angle zero, shared by everything that asks for the same one. */
function slice(radius: number, height: number, sides: number, length: number): THREE.CylinderGeometry {
  const key = [radius, height, sides, length].map((v) => Math.round(v * 1e4)).join("|");
  let made = slices.get(key);
  if (!made) {
    made = new THREE.CylinderGeometry(radius, radius, height, sides, 1, false, 0, length);
    made.userData.shared = true;
    slices.set(key, made);
  }
  return made;
}

const stands = new Map<string, THREE.CylinderGeometry>();
/** The plain disc a walker stands on, one per size. */
function stand(radius: number, height: number): THREE.CylinderGeometry {
  const key = `${Math.round(radius * 1e4)}|${Math.round(height * 1e4)}`;
  let made = stands.get(key);
  if (!made) {
    made = new THREE.CylinderGeometry(radius * 0.62, radius * 0.66, height, 24);
    made.userData.shared = true;
    stands.set(key, made);
  }
  return made;
}

export class ExtrasLayer {
  readonly object = new THREE.Group();

  /** `onPick` runs when a label is clicked, the same as clicking what it names. */
  constructor(private readonly onPick?: (ref: DataRef) => void) {}

  private readonly built = new Map<string, { signature: string; object: THREE.Object3D }>();
  /** What can be drawn as copies is: a layer that adds a thousand bars costs a draw per colour, not per bar. */
  private readonly store = new InstanceStore();
  private stale = false;
  /** Lines of print are one mesh between them (scene/prints.ts), not an object each. */
  private readonly prints = new PrintLayer();

  /** Every print of the frame, before `printFilter`. */
  allPrints: Print[] = [];
  /**
   * What the view can show of them: the scene leaves out print too small to read where the camera is and
   * grows region titles (scene/legible.ts). Null draws them all, as given.
   */
  printFilter: ((prints: Print[]) => Print[]) | null = null;

  /** Draw the frame's prints again through the filter: the camera came to rest somewhere else. The mesh is rebuilt only if what is drawn changed. */
  reprint(): void {
    this.prints.update(this.printFilter ? this.printFilter(this.allPrints) : this.allPrints);
  }

  /** Whether a print shows its whole name at a height (a cut "SHOP SERV…" does not name the area). */
  namesFully(print: Print, height: number): boolean {
    return this.prints.namesFully(print, height);
  }

  /** Turn the cut-out people towards the camera, and hand changed copies to the graphics card. Call before drawing. */
  place(eye: THREE.Vector3): void {
    if (!this.store.object.parent) this.object.add(this.store.object);
    this.store.face(eye);
    this.store.sync();
  }

  /** The boxes each ref is drawn as, joined: what the hover outline goes round when a spot is pointed at. */
  private readonly spots = new Map<string, THREE.Box3>();

  /** Where a ref's boxes are, as one box: a pad and its row, a note's square and rim, a file's plate. Null when it has none. */
  boxOf(ref: DataRef): { position: THREE.Vector3; size: [number, number, number] } | null {
    const box = this.spots.get(refKey(ref)!);
    if (!box) return null;
    const size = box.getSize(new THREE.Vector3());
    return { position: box.getCenter(new THREE.Vector3()), size: [Math.max(size.x, 0.02), Math.max(size.y, 0.02), Math.max(size.z, 0.02)] };
  }

  /** What node shapes are built with, for extras that draw a part as the map does. Without it they are plain boxes. */
  private ctx: BuildContext | null = null;

  update(extras: FrameExtra[], _motion: boolean, ctx?: BuildContext): void {
    if (ctx) this.ctx = ctx;
    const seen = new Set<string>();
    this.spots.clear();
    for (const extra of extras) {
      if (extra.kind !== "box" && extra.kind !== "disc" && extra.kind !== "part") continue;
      const key = refKey(extra.ref)!;
      const size: Vec3 = extra.kind === "disc" ? [extra.radius * 2, extra.height, extra.radius * 2] : extra.size;
      const half = size.map((v) => v / 2);
      const box = new THREE.Box3(
        new THREE.Vector3(extra.center[0] - half[0]!, extra.center[1] - half[1]!, extra.center[2] - half[2]!),
        new THREE.Vector3(extra.center[0] + half[0]!, extra.center[1] + half[1]!, extra.center[2] + half[2]!),
      );
      const have = this.spots.get(key);
      if (have) have.union(box);
      else this.spots.set(key, box);
    }
    if (!this.prints.object.parent) this.object.add(this.prints.object);
    this.allPrints = extras.filter((extra): extra is Print => extra.kind === "print");
    this.reprint();
    for (const extra of extras) {
      if (extra.kind === "print") continue;
      seen.add(extra.key);
      const signature = JSON.stringify(extra);
      const have = this.built.get(extra.key);
      if (have?.signature === signature) continue;
      if (have) this.remove(extra.key);
      const object = tag(
        extra.kind === "tube" ? tube(extra) : extra.kind === "figure" ? person(extra) : extra.kind === "disc" ? disc(extra) : extra.kind === "ribbon" ? ribbon(extra) : extra.kind === "part" ? part(extra, this.ctx) : box(extra, this.onPick),
        extra.ref,
      );
      this.object.add(object);
      this.built.set(extra.key, { signature, object });
      const parts = partsOf(object);
      if (parts) {
        object.updateMatrix();
        this.store.put(extra.key, parts, extra.ref, false);
        this.store.transform(extra.key, object.matrix);
        // The object stays for its label; its meshes are drawn by the store now.
        object.traverse((child) => {
          if ((child as THREE.Mesh).isMesh || (child as THREE.Line).isLine) child.layers.mask = 0;
        });
      }
    }
    for (const key of [...this.built.keys()]) if (!seen.has(key)) this.remove(key);
    if (this.stale) this.store.prune();
    this.stale = false;
  }

  private remove(key: string): void {
    const record = this.built.get(key);
    if (!record) return;
    this.object.remove(record.object);
    this.store.drop(key);
    this.stale = true;
    // Every geometry and material here was made for this one extra, except the shared unit box.
    const materials = new Set<THREE.Material>();
    record.object.traverse((child) => {
      // A label inside a group is not told it was removed, so its element is taken out here.
      if (child instanceof CSS2DObject) child.element.remove();
      const mesh = child as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (!mesh.geometry.userData.shared) mesh.geometry.dispose();
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m);
    });
    // A material that came to stand for others with the same look lives on.
    for (const m of materials) if (!m.userData.shared) m.dispose();
    this.built.delete(key);
  }

  dispose(): void {
    this.prints.dispose();
    for (const key of [...this.built.keys()]) this.remove(key);
  }
}
