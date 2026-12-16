// Drawing everything with few draw calls and a small scene graph.
//
// Shapes are still built the simple way: a builder returns a little tree of
// three.js meshes and outlines, which keeps shapes easy to write and lets a
// plugin add one without knowing about any of this. But that tree is never put
// in the drawn scene. It is flattened once into *parts* (a geometry, a
// material, a place), and every part becomes one copy in an instanced draw
// shared by all parts with the same geometry and material. A map of 2,000
// modules is then a few dozen draw calls and a few dozen objects for the
// renderer to walk each frame, where it used to be 5,000 calls and 50,000
// objects.
//
// Everything that draws through here has an *owner*: one node, one link, one
// enclosure. An owner can be moved, turned to glass and dropped on its own, and
// each costs only the copies that owner has, so selecting one thing in a huge
// scene touches what changed and nothing else. Each copy remembers the DataRef
// it stands for, so picking still names the exact thing under the pointer (the
// picker reads `userData.refs` per copy).
//
// What cannot be drawn as copies (a sprite, a shape that redraws itself each
// frame, a mesh with several materials) is reported by `partsOf` returning
// null, and the scene draws that one thing the old way.
import { probeBeat, type LiveBeat } from "../live/beats";
import * as THREE from "three";
import type { Finish } from "../shapes/surfaces";
import type { DataRef } from "./dataref";

/** A shape flattened: what to draw and where, relative to its owner. Never changed once made, so owners can share one. */
export interface Parts {
  count: number;
  geometry: THREE.BufferGeometry[];
  material: THREE.Material[];
  /** True for an outline (line segments), false for a mesh. */
  lines: boolean[];
  /** Hidden when the owner is glass: halos, badges. */
  decoration: boolean[];
  /** The ref of a part that stands for something narrower than its owner, else null. */
  ref: (DataRef | null)[];
  /** Sixteen numbers per part: its matrix relative to the owner (or to its pivot, for a part that faces the camera). */
  local: Float32Array;
  /** Three numbers per part: the colour of its copy, for parts whose look leaves the colour to the copy. Absent when none do. */
  color?: Float32Array;
  /** For parts that turn to face the camera (a cut-out person): each part's pivot, or -1. Absent when none turn. */
  turn?: Int16Array;
  /** Six numbers per pivot: where it stands in the owner, and its scale. */
  pivot?: Float32Array;
}

/** Line segments drawn as copies. three.js draws any object flagged like this with instancing; only InstancedMesh ships with it. */
export class InstancedLines extends THREE.LineSegments {
  readonly isInstancedMesh = true;
  instanceMatrix: THREE.InstancedBufferAttribute;
  instanceColor: THREE.InstancedBufferAttribute | null = null;
  morphTexture = null;
  override count = 0;

  constructor(geometry: THREE.BufferGeometry, material: THREE.Material, capacity: number) {
    super(geometry, material);
    this.instanceMatrix = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 16), 16);
    this.frustumCulled = false;
  }

  /** Free the per-copy buffers. Geometry and material belong to whoever made them. */
  override dispose(): void {
    (this as unknown as THREE.EventDispatcher<{ dispose: object }>).dispatchEvent({ type: "dispose" });
  }
}

type Copies = THREE.InstancedMesh | InstancedLines;

interface Batch {
  key: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  lines: boolean;
  mesh: Copies;
  capacity: number;
  count: number;
  /** Per copy: who owns it, which of the owner's parts it is, and what it stands for. */
  owners: Owner[];
  part: number[];
  refs: (DataRef | null)[];
  dirty: boolean;
  /**
   * Which copies changed since they were last handed to the graphics card: first and last place of
   * each run, in pairs. Only these are sent. Handing over every copy of a draw whenever one of them
   * moved cost 35 to 95 ms a frame on the kernel map, where one draw holds hundreds of thousands.
   */
  ranges: number[];
  /** Too many separate runs to list, or a new buffer: every copy is sent. */
  whole: boolean;
  /** True when a copy's colour changed since the colours were last handed to the graphics card. */
  tinted?: boolean;
  /** When the last copy left, while it is empty. An empty draw is kept a while: see `prune`. */
  emptySince?: number;
}

/** Changed copies this close together are sent as one run. */
const RUN_GAP = 64;
/** Past this many separate runs, the whole draw is sent instead. */
const MAX_RUNS = 24;

/** Note that the copy in this place changed. */
function touch(batch: Batch, slot: number): void {
  if (batch.whole) return;
  const runs = batch.ranges;
  // Newest run first: copies usually change in a row.
  for (let i = runs.length - 2; i >= 0; i -= 2) {
    if (slot < runs[i]! - RUN_GAP || slot > runs[i + 1]! + RUN_GAP) continue;
    if (slot < runs[i]!) runs[i] = slot;
    if (slot > runs[i + 1]!) runs[i + 1] = slot;
    return;
  }
  if (runs.length >= MAX_RUNS * 2) {
    batch.whole = true;
    runs.length = 0;
    return;
  }
  runs.push(slot, slot);
}

/**
 * How long a draw with no copies is kept before it is freed. Picking a part sends every other
 * part's copies to the glass draws and back, so the same draws empty and fill with each click.
 * Freeing them at once meant building them again (and growing them from 16 copies, doubling)
 * on the next one.
 */
const KEEP_EMPTY_MS = 20_000;

interface Owner {
  parts: Parts;
  ref: DataRef | null;
  glass: boolean;
  /** Glass that keeps its own colour: part of what is being read, though not in focus. */
  faint?: boolean;
  /** Where each part is drawn: its batch and its place in it, or null when not drawn. */
  batch: (Batch | null)[];
  slot: Int32Array;
  /** The owner's own matrix. Most owners only move, so only the translation is kept unless `matrix` is set. */
  x: number;
  y: number;
  z: number;
  matrix: Float32Array | null;
}

const IDENTITY = new THREE.Matrix4();

// -- one geometry for every box -------------------------------------------------------
//
// Builders make a box the size they want: `new BoxGeometry(w, h, d)`. Drawn as
// they come, every size is a geometry of its own and so a draw of its own, and
// a map whose modules are sized by their line counts has hundreds of sizes.
// Here a plain box, cylinder or ball (and a box's outline) is swapped for one
// shared unit shape and its size goes into the copy's matrix, so every box in
// the scene with one material is one draw whatever its size. A geometry that
// was moved or turned after it was made does not sit where its parameters say,
// so it is left as it is.

interface Canon {
  unit: THREE.BufferGeometry;
  sx: number;
  sy: number;
  sz: number;
  /** Where the shape's middle sits when it is not at the origin. */
  ox?: number;
  oy?: number;
  oz?: number;
}
const canon = new WeakMap<THREE.BufferGeometry, Canon | null>();
const units = new Map<string, THREE.BufferGeometry>();
const unit = (key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry => {
  let geometry = units.get(key);
  if (!geometry) {
    geometry = make();
    geometry.userData.shared = true;
    units.set(key, geometry);
  }
  return geometry;
};

/**
 * True when the geometry still sits where its parameters say: its box is the
 * unit shape's box scaled by the size. (A six-sided cylinder is narrower one
 * way than its radius, so the unit shape is measured and not assumed.)
 */
function fills(geometry: THREE.BufferGeometry, x: number, y: number, z: number, of?: THREE.BufferGeometry): boolean {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const box = geometry.boundingBox!;
  let lo = HALF_LO;
  let hi = HALF_HI;
  if (of) {
    if (!of.boundingBox) of.computeBoundingBox();
    lo = of.boundingBox!.min;
    hi = of.boundingBox!.max;
  }
  const eps = 1e-4 * Math.max(1, x, y, z);
  const near = (a: number, b: number) => Math.abs(a - b) <= eps;
  return near(box.min.x, lo.x * x) && near(box.max.x, hi.x * x) && near(box.min.y, lo.y * y) && near(box.max.y, hi.y * y) && near(box.min.z, lo.z * z) && near(box.max.z, hi.z * z);
}
const HALF_LO = new THREE.Vector3(-0.5, -0.5, -0.5);
const HALF_HI = new THREE.Vector3(0.5, 0.5, 0.5);

/** The unit box (or its edges) that draws this geometry when every corner of it is a corner of its bounds. */
function boxLike(geometry: THREE.BufferGeometry, what: "box" | "box-edges"): Canon | null {
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const [sx, sy, sz] = [max.x - min.x, max.y - min.y, max.z - min.z];
  if (!(sx > 0 && sy > 0 && sz > 0)) return null;
  const position = geometry.getAttribute("position");
  const eps = 1e-4 * Math.max(1, sx, sy, sz);
  const edge = (v: number, lo: number, hi: number) => Math.abs(v - lo) <= eps || Math.abs(v - hi) <= eps;
  for (let i = 0; i < position.count; i++) if (!edge(position.getX(i), min.x, max.x) || !edge(position.getY(i), min.y, max.y) || !edge(position.getZ(i), min.z, max.z)) return null;
  const made = what === "box" ? unit("box", () => new THREE.BoxGeometry(1, 1, 1)) : unit("box-edges", () => new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)));
  const [ox, oy, oz] = [(min.x + max.x) / 2, (min.y + max.y) / 2, (min.z + max.z) / 2];
  const off = Math.abs(ox) > eps || Math.abs(oy) > eps || Math.abs(oz) > eps;
  return off ? { unit: made, sx, sy, sz, ox, oy, oz } : { unit: made, sx, sy, sz };
}

function canonical(geometry: THREE.BufferGeometry): Canon | null {
  if (canon.has(geometry)) return canon.get(geometry)!;
  let found: Canon | null = null;
  const type = geometry.type;
  if (type === "BoxGeometry") {
    const p = (geometry as THREE.BoxGeometry).parameters;
    // A box that was moved after it was made (`translate`) is still the unit box, scaled and set off-centre.
    if (p.widthSegments === 1 && p.heightSegments === 1 && p.depthSegments === 1 && p.width > 0 && p.height > 0 && p.depth > 0 && geometry.index?.count === 36) found = boxLike(geometry, "box");
  } else if (type === "EdgesGeometry") {
    // The twelve edges of anything box-shaped, wherever it sits.
    if (geometry.getAttribute("position")?.count === 24) found = boxLike(geometry, "box-edges");
    if (!found) {
      // The outline of a round shape is the unit shape's outline at the same size.
      const p = (geometry as THREE.EdgesGeometry).parameters as { geometry?: THREE.BufferGeometry | null; thresholdAngle?: number } | undefined;
      const of = p?.geometry && (p.geometry.type === "CylinderGeometry" || p.geometry.type === "SphereGeometry") ? canonical(p.geometry) : null;
      if (of) {
        const angle = p!.thresholdAngle ?? 1;
        const same = unit(`edges|${of.unit.id}|${angle}`, () => new THREE.EdgesGeometry(of.unit, angle));
        if (same.getAttribute("position").count === geometry.getAttribute("position")?.count && fills(geometry, of.sx, of.sy, of.sz, same)) found = { unit: same, sx: of.sx, sy: of.sy, sz: of.sz };
      }
    }
  } else if (type === "CylinderGeometry") {
    const p = (geometry as THREE.CylinderGeometry).parameters;
    const full = p.thetaStart === 0 && Math.abs(p.thetaLength - Math.PI * 2) < 1e-9;
    if (full && p.radiusTop === p.radiusBottom && p.radiusTop > 0 && p.height > 0) {
      const same = unit(`cylinder|${p.radialSegments}|${p.heightSegments}|${p.openEnded}`, () => new THREE.CylinderGeometry(0.5, 0.5, 1, p.radialSegments, p.heightSegments, p.openEnded));
      if (fills(geometry, p.radiusTop * 2, p.height, p.radiusTop * 2, same)) found = { unit: same, sx: p.radiusTop * 2, sy: p.height, sz: p.radiusTop * 2 };
    }
  } else if (type === "SphereGeometry") {
    const p = (geometry as THREE.SphereGeometry).parameters;
    const full = p.phiStart === 0 && Math.abs(p.phiLength - Math.PI * 2) < 1e-9 && p.thetaStart === 0 && Math.abs(p.thetaLength - Math.PI) < 1e-9;
    if (full && p.radius > 0) {
      const same = unit(`sphere|${p.widthSegments}|${p.heightSegments}`, () => new THREE.SphereGeometry(0.5, p.widthSegments, p.heightSegments));
      if (fills(geometry, p.radius * 2, p.radius * 2, p.radius * 2, same)) found = { unit: same, sx: p.radius * 2, sy: p.radius * 2, sz: p.radius * 2 };
    }
  }
  canon.set(geometry, found);
  return found;
}

// --- one material per look ---------------------------------------------------
//
// Builders are free to make a new material every time they run. Two materials
// that draw the same are swapped for one here, so their copies share a draw.
// A material a builder goes on changing (a pulse, a fade) must stay its own:
// pass `own` to `partsOf` for those.

const looks = new Map<string, THREE.Material>();
const lookOf = new WeakMap<THREE.Material, THREE.Material>();
const TEXTURES = ["map", "alphaMap", "emissiveMap", "normalMap", "roughnessMap", "metalnessMap", "envMap", "lightMap", "aoMap", "bumpMap"] as const;
const stock = new THREE.Material();

/** The one material that stands for every material drawing like this one. Itself when it cannot be told. */
export function sharedLook(material: THREE.Material): THREE.Material {
  if (material.userData.shared) return material;
  const known = lookOf.get(material);
  if (known) return known;
  const m = material as THREE.MeshStandardMaterial & THREE.LineBasicMaterial;
  let key: string | null = null;
  const plainType = material.type === "MeshBasicMaterial" || material.type === "MeshStandardMaterial" || material.type === "LineBasicMaterial" || material.type === "MeshLambertMaterial";
  // A material someone customised (its own shader hook, clipping, a stencil) is left alone.
  if (plainType && material.onBeforeCompile === stock.onBeforeCompile && !material.clippingPlanes && !material.stencilWrite && !Object.keys(material.userData).length) {
    const bits: (string | number | boolean)[] = [
      material.type, m.color?.getHex() ?? -1, material.opacity, material.transparent, material.side, material.depthWrite, material.depthTest, material.blending,
      material.alphaTest, material.vertexColors, material.toneMapped, material.visible, material.colorWrite, material.premultipliedAlpha, material.dithering,
      material.polygonOffset, material.polygonOffsetFactor, material.polygonOffsetUnits, material.alphaHash, material.forceSinglePass, m.fog ?? true,
      m.wireframe ?? false, m.flatShading ?? false, m.roughness ?? -1, m.metalness ?? -1, m.emissive?.getHex() ?? -1, m.emissiveIntensity ?? -1, m.envMapIntensity ?? -1, m.linewidth ?? -1,
    ];
    for (const name of TEXTURES) {
      const texture = (material as unknown as Record<string, THREE.Texture | null | undefined>)[name];
      bits.push(texture ? texture.uuid : 0);
    }
    key = bits.join("|");
  }
  let found = material;
  if (key) {
    const first = looks.get(key);
    if (first) found = first;
    else {
      looks.set(key, material);
      // It now stands for others, so it outlives the thing it was made for.
      material.userData.shared = true;
    }
  }
  lookOf.set(material, found);
  return found;
}

const tints = new Map<string, THREE.Material>();
const tintOf = new WeakMap<THREE.Material, { look: THREE.Material; r: number; g: number; b: number } | null>();

/**
 * The look with its colour taken out, and the colour: two materials that differ
 * only in colour are then one draw, each copy carrying its own colour. A glow
 * in the material's own colour follows the copy's colour too. Null when the
 * colour cannot be taken out (a customised material, a glow of another colour).
 */
export function tintLook(material: THREE.Material): { look: THREE.Material; r: number; g: number; b: number } | null {
  if (tintOf.has(material)) return tintOf.get(material)!;
  const m = material as THREE.MeshStandardMaterial & THREE.LineBasicMaterial;
  let found: { look: THREE.Material; r: number; g: number; b: number } | null = null;
  const plainType = material.type === "MeshBasicMaterial" || material.type === "MeshStandardMaterial" || material.type === "LineBasicMaterial" || material.type === "MeshLambertMaterial";
  // A material already marked as shared between things is fine: that is the only note it may carry.
  const notes = Object.keys(material.userData);
  const plain = plainType && material.onBeforeCompile === stock.onBeforeCompile && !material.clippingPlanes && !material.stencilWrite && (!notes.length || (notes.length === 1 && notes[0] === "shared"));
  const glow = !m.emissive || m.emissive.getHex() === 0 ? "none" : m.emissive.equals(m.color) ? "follows" : null;
  if (plain && m.color && glow) {
    const bits: (string | number | boolean)[] = [
      material.type, glow, material.opacity, material.transparent, material.side, material.depthWrite, material.depthTest, material.blending,
      material.alphaTest, material.vertexColors, material.toneMapped, material.visible, material.colorWrite, material.premultipliedAlpha, material.dithering,
      material.polygonOffset, material.polygonOffsetFactor, material.polygonOffsetUnits, material.alphaHash, material.forceSinglePass, m.fog ?? true,
      m.wireframe ?? false, m.flatShading ?? false, m.roughness ?? -1, m.metalness ?? -1, m.emissiveIntensity ?? -1, m.envMapIntensity ?? -1, m.linewidth ?? -1,
    ];
    for (const name of TEXTURES) {
      const texture = (material as unknown as Record<string, THREE.Texture | null | undefined>)[name];
      bits.push(texture ? texture.uuid : 0);
    }
    const key = bits.join("|");
    let look = tints.get(key);
    if (!look) {
      const made = material.clone() as THREE.MeshStandardMaterial;
      made.color.setRGB(1, 1, 1);
      if (glow === "follows") {
        made.emissive.setRGB(1, 1, 1);
        // The glow takes the copy's colour, as the surface does.
        made.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\n#ifdef USE_COLOR\n\ttotalEmissiveRadiance *= vColor.rgb;\n#endif");
        };
        made.customProgramCacheKey = () => "glow-follows-copy";
      }
      made.userData.shared = true;
      tints.set(key, made);
      look = made;
    }
    found = { look, r: m.color.r, g: m.color.g, b: m.color.b };
  }
  tintOf.set(material, found);
  return found;
}

const scratch = new THREE.Matrix4();
const boxAt = new THREE.Matrix4();
const instance = new THREE.Matrix4();
const inverse = new THREE.Matrix4();
const sizing = new THREE.Vector3();
const pivotAt = new THREE.Vector3();
const pivotTurn = new THREE.Quaternion();
/** Merged boxes up to this many are drawn one by one; more than that and the merged geometry is cheaper. */
const SPLIT = 48;

/** The boxes a mesh or outline is made of, when it is few enough merged boxes to draw one by one. */
function splitList(mesh: THREE.Mesh): number[][] | undefined {
  const segments = Boolean((mesh as unknown as THREE.LineSegments).isLineSegments);
  let list = segments ? undefined : (mesh.geometry.userData.boxes as number[][] | undefined);
  // The outline of merged boxes is the outline of each box.
  if (segments && !(mesh.material as THREE.LineDashedMaterial).isLineDashedMaterial && mesh.geometry.type === "EdgesGeometry") {
    const of = ((mesh.geometry as THREE.EdgesGeometry).parameters as { geometry?: THREE.BufferGeometry | null } | undefined)?.geometry;
    const boxes = of?.userData.boxes as number[][] | undefined;
    if (boxes && mesh.geometry.getAttribute("position")?.count === boxes.length * 24) list = boxes;
  }
  return list && list.length <= SPLIT ? list : undefined;
}

/**
 * Flatten what a builder returned into parts, relative to `source` itself.
 * Null when something in it cannot be drawn as copies. `ownerRef` is the ref
 * the whole thing answers for, so parts that carry the same one store nothing.
 */
export function partsOf(source: THREE.Object3D, own = false): Parts | null {
  source.updateMatrixWorld(true);
  inverse.copy(source.matrixWorld).invert();
  const geometry: THREE.BufferGeometry[] = [];
  const material: THREE.Material[] = [];
  const lines: boolean[] = [];
  const decoration: boolean[] = [];
  const ref: (DataRef | null)[] = [];
  const local: number[] = [];
  const turns: number[] = [];
  const pivot: number[] = [];
  const colors: number[] = [];
  let tinted = false;
  let ok = true;
  const visit = (object: THREE.Object3D, hidden: boolean, own: DataRef | null, turn: { index: number; inverse: THREE.Matrix4 } | null): void => {
    if (!ok || !object.visible) return;
    // A cut-out that faces the camera: it and what hangs on it are kept relative to where it stands,
    // and the store turns them. (Drawn on its own, its `onBeforeRender` does the turning.)
    if (object.userData.billboard && !turn) {
      scratch.multiplyMatrices(inverse, object.matrixWorld).decompose(pivotAt, pivotTurn, sizing);
      turn = { index: pivot.length / 6, inverse: new THREE.Matrix4().copy(object.matrixWorld).invert() };
      pivot.push(pivotAt.x, pivotAt.y, pivotAt.z, sizing.x, sizing.y, sizing.z);
    }
    const deco = hidden || Boolean(object.userData.decoration);
    // The source's own ref is the owner's, which the store keeps once, not per part.
    const answers = object !== source && object.userData.ref ? (object.userData.ref as DataRef) : own;
    const mesh = object as THREE.Mesh;
    const isMesh = Boolean(mesh.isMesh);
    const isSegments = Boolean((object as THREE.LineSegments).isLineSegments);
    if (isMesh || isSegments) {
      const instanced = object as THREE.InstancedMesh;
      const custom = !object.userData.billboard && (object.onBeforeRender !== THREE.Object3D.prototype.onBeforeRender || object.onAfterRender !== THREE.Object3D.prototype.onAfterRender);
      if (Array.isArray(mesh.material) || mesh.morphTargetInfluences || custom || (instanced.isInstancedMesh && instanced.instanceColor) || (mesh as unknown as THREE.SkinnedMesh).isSkinnedMesh) {
        ok = false;
        return;
      }
      scratch.multiplyMatrices(turn ? turn.inverse : inverse, object.matrixWorld);
      const turning = turn ? turn.index : -1;
      // A dashed outline measures its dashes along the geometry it was made for, so that one is kept.
      const same = (mesh.material as THREE.LineDashedMaterial).isLineDashedMaterial ? null : canonical(mesh.geometry);
      const tint = own ? null : tintLook(mesh.material as THREE.Material);
      const look = tint ? tint.look : own ? (mesh.material as THREE.Material) : sharedLook(mesh.material as THREE.Material);
      if (tint) tinted = true;
      const [cr, cg, cb] = tint ? [tint.r, tint.g, tint.b] : [1, 1, 1];
      // A few boxes merged into one geometry (a frame, corner brackets) are drawn as the boxes they are.
      const list = instanced.isInstancedMesh ? undefined : splitList(mesh);
      if (list) {
        for (const [w, h, d, x, y, z] of list) {
          boxAt.makeScale(w!, h!, d!).setPosition(x!, y!, z!).premultiply(scratch);
          geometry.push(isSegments ? unit("box-edges", () => new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1))) : unit("box", () => new THREE.BoxGeometry(1, 1, 1)));
          material.push(look);
          lines.push(isSegments);
          decoration.push(deco);
          ref.push(answers);
          turns.push(turning);
          colors.push(cr, cg, cb);
          for (let i = 0; i < 16; i++) local.push(boxAt.elements[i]!);
        }
        for (const child of object.children) visit(child, deco, answers, turn);
        return;
      }
      const push = (m: THREE.Matrix4, r: DataRef | null) => {
        if (same) {
          if (same.ox !== undefined) m.multiply(boxAt.makeTranslation(same.ox, same.oy!, same.oz!));
          m.scale(sizing.set(same.sx, same.sy, same.sz));
        }
        geometry.push(same ? same.unit : mesh.geometry);
        material.push(look);
        lines.push(isSegments);
        decoration.push(deco);
        ref.push(r);
        turns.push(turning);
        colors.push(cr, cg, cb);
        for (let i = 0; i < 16; i++) local.push(m.elements[i]!);
      };
      if (instanced.isInstancedMesh) {
        const refs = object.userData.refs as (DataRef | null)[] | undefined;
        for (let i = 0; i < instanced.count; i++) {
          instanced.getMatrixAt(i, instance);
          push(instance.premultiply(scratch), refs?.[i] ?? answers);
        }
      } else push(scratch, answers);
    } else if ((object as THREE.Line).isLine || (object as THREE.Points).isPoints || (object as THREE.Sprite).isSprite) {
      ok = false;
      return;
    }
    for (const child of object.children) visit(child, deco, answers, turn);
  };
  visit(source, false, null, null);
  if (!ok) return null;
  const parts: Parts = { count: geometry.length, geometry, material, lines, decoration, ref, local: new Float32Array(local) };
  if (tinted) parts.color = new Float32Array(colors);
  if (pivot.length) {
    parts.turn = Int16Array.from(turns);
    parts.pivot = new Float32Array(pivot);
  }
  return parts;
}

const HIDDEN = 0;

/**
 * For a shape that moves itself: the pieces its `tick` never touches, as parts
 * to draw as copies, so only what really moves keeps an object of its own.
 * Those pieces stay in `source` but are no longer drawn there. Which pieces
 * move is found by running `tick` at a spread of times and watching what
 * changes. Null when nothing can be taken out.
 */
export function stillParts(source: THREE.Object3D, tick: (t: number, live?: LiveBeat | null) => void): Parts | null {
  const drawn: THREE.Object3D[] = [];
  source.traverse((object) => {
    const o = object as THREE.Mesh & THREE.Line & THREE.Points & THREE.Sprite;
    if (o.isMesh || o.isLine || o.isPoints || o.isSprite) drawn.push(object);
  });
  const state = (): string[] => {
    source.updateMatrixWorld(true);
    return drawn.map((object) => {
      let shown = true;
      for (let p: THREE.Object3D | null = object; p; p = p === source ? null : p.parent) shown &&= p.visible;
      const mesh = object as THREE.Mesh;
      const bits: (string | number | boolean)[] = [shown, mesh.geometry?.id ?? 0, mesh.geometry?.drawRange.start ?? 0, mesh.geometry?.drawRange.count ?? 0, object.layers.mask, object.renderOrder];
      for (const v of object.matrixWorld.elements) bits.push(Math.round(v * 1e5));
      for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
        const look = m as THREE.MeshStandardMaterial;
        bits.push(look.id, look.opacity, look.visible, look.transparent, look.color?.getHex() ?? -1, look.emissive?.getHex() ?? -1, look.emissiveIntensity ?? -1, look.depthWrite, look.version);
      }
      return bits.join(",");
    });
  };
  tick(0);
  const first = state();
  const moves = new Array<boolean>(drawn.length).fill(false);
  // Uneven steps, so a blink that is on for a sliver of each second is still caught.
  for (let i = 1; i <= 48; i++) {
    const t = i * 0.0731 + (i % 7) * 0.013;
    // Odd steps as live traffic would drive it, so a piece that moves only with traffic keeps objects of its own.
    tick(t, i % 2 ? probeBeat(t) : undefined);
    const now = state();
    for (let k = 0; k < drawn.length; k++) if (now[k] !== first[k]) moves[k] = true;
  }
  tick(0);
  const keep: THREE.Object3D[] = [];
  drawn.forEach((object, k) => {
    const o = object as THREE.Mesh & THREE.LineSegments;
    const copies = (o.isMesh || o.isLineSegments) && !moves[k] && first[k]!.startsWith("true");
    if (copies) keep.push(object);
  });
  if (!keep.length) return null;
  // Flatten only the still pieces: the rest is hidden for the moment it takes.
  const others = drawn.filter((object) => !keep.includes(object) && object.visible);
  for (const object of others) object.visible = false;
  // A moving piece hides what hangs under it, so a still piece under one cannot be taken out.
  const parts = partsOf(source);
  for (const object of others) object.visible = true;
  if (!parts || parts.count !== countUnder(keep)) return null;
  // Still drawn nowhere twice: the copies stand in, and anything hanging under a still piece is still walked.
  for (const object of keep) object.layers.mask = HIDDEN;
  return parts;
}

/** How many copies these objects flatten into (merged boxes count one each, as `partsOf` splits them). */
function countUnder(objects: THREE.Object3D[]): number {
  let n = 0;
  for (const object of objects) {
    const mesh = object as THREE.InstancedMesh;
    if (mesh.isInstancedMesh) n += mesh.count;
    else n += splitList(mesh as unknown as THREE.Mesh)?.length ?? 1;
  }
  return n;
}

/** Join parts lists into one, for an owner drawn from several pieces (a body and its badge). */
export function joinParts(...lists: Parts[]): Parts {
  const local = new Float32Array(lists.reduce((n, p) => n + p.local.length, 0));
  let at = 0;
  for (const p of lists) {
    local.set(p.local, at);
    at += p.local.length;
  }
  const joined: Parts = {
    count: lists.reduce((n, p) => n + p.count, 0),
    geometry: lists.flatMap((p) => p.geometry),
    material: lists.flatMap((p) => p.material),
    lines: lists.flatMap((p) => p.lines),
    decoration: lists.flatMap((p) => p.decoration),
    ref: lists.flatMap((p) => p.ref),
    local,
  };
  if (lists.some((p) => p.color)) {
    const color = new Float32Array(joined.count * 3).fill(1);
    let part = 0;
    for (const p of lists) {
      if (p.color) color.set(p.color, part * 3);
      part += p.count;
    }
    joined.color = color;
  }
  if (lists.some((p) => p.turn)) {
    const turn = new Int16Array(joined.count).fill(-1);
    const pivot: number[] = [];
    let part = 0;
    for (const p of lists) {
      if (p.turn) for (let i = 0; i < p.count; i++) if (p.turn[i]! >= 0) turn[part + i] = p.turn[i]! + pivot.length / 6;
      if (p.pivot) pivot.push(...p.pivot);
      part += p.count;
    }
    joined.turn = turn;
    joined.pivot = new Float32Array(pivot);
  }
  return joined;
}

export class InstanceStore {
  /** Add this to the scene. It holds one object per look, however many things are drawn. */
  readonly object = new THREE.Group();
  private readonly batches = new Map<string, Batch>();
  private readonly owners = new Map<string, Owner>();
  private glassFinish: Finish | null = null;
  /** Copies drawn right now, over all batches. */
  copies = 0;
  /** Owners with a part that faces the camera, and where the camera was when they were last turned. */
  private readonly turning = new Set<Owner>();
  private readonly eye = new THREE.Vector3(0, 0, 1e9);

  /** Turn the parts that face the camera towards it. Call when the camera has moved; costs nothing when it has not. */
  face(eye: THREE.Vector3): void {
    if (this.eye.equals(eye)) return;
    this.eye.copy(eye);
    for (const owner of this.turning) this.rewrite(owner, true);
  }

  /** The materials glass owners are drawn with. Set before anything is made glass. */
  setGlass(finish: Finish): void {
    this.glassFinish = finish;
  }

  has(key: string): boolean {
    return this.owners.has(key);
  }

  get size(): number {
    return this.owners.size;
  }

  /** Draw `parts` for an owner, replacing whatever it drew before. */
  put(key: string, parts: Parts, ref: DataRef | null, glass: boolean, x = 0, y = 0, z = 0): void {
    if (this.owners.has(key)) this.drop(key);
    const owner: Owner = { parts, ref, glass, batch: new Array<Batch | null>(parts.count).fill(null), slot: new Int32Array(parts.count).fill(-1), x, y, z, matrix: null };
    this.owners.set(key, owner);
    if (parts.turn) this.turning.add(owner);
    this.attach(owner);
  }

  /** Move an owner. */
  place(key: string, x: number, y: number, z: number): void {
    const owner = this.owners.get(key);
    if (!owner || (owner.x === x && owner.y === y && owner.z === z && !owner.matrix)) return;
    owner.x = x;
    owner.y = y;
    owner.z = z;
    owner.matrix = null;
    this.rewrite(owner);
  }

  /** Give an owner a full matrix: for the few that turn or pulse. */
  transform(key: string, matrix: THREE.Matrix4): void {
    const owner = this.owners.get(key);
    if (!owner) return;
    (owner.matrix ??= new Float32Array(16)).set(matrix.elements);
    this.rewrite(owner);
  }

  /**
   * Turn an owner to glass or back. Its copies move to the glass draws, so nothing is rebuilt.
   * Faint glass keeps the owner's own colours, so it reads as part of what is being read.
   */
  glass(key: string, on: boolean, faint = false): void {
    const owner = this.owners.get(key);
    if (!owner || (owner.glass === on && Boolean(owner.faint) === (on && faint))) return;
    this.detach(owner);
    owner.glass = on;
    owner.faint = on && faint;
    this.attach(owner);
  }

  drop(key: string): void {
    const owner = this.owners.get(key);
    if (!owner) return;
    this.detach(owner);
    this.turning.delete(owner);
    this.owners.delete(key);
  }

  private batchFor(geometry: THREE.BufferGeometry, material: THREE.Material, lines: boolean): Batch {
    const key = `${geometry.id}|${material.id}|${lines ? 1 : 0}`;
    let batch = this.batches.get(key);
    if (!batch) {
      batch = { key, geometry, material, lines, mesh: this.make(geometry, material, lines, 16), capacity: 16, count: 0, owners: [], part: [], refs: [], dirty: true, ranges: [], whole: true };
      this.batches.set(key, batch);
      this.object.add(batch.mesh);
    }
    return batch;
  }

  private make(geometry: THREE.BufferGeometry, material: THREE.Material, lines: boolean, capacity: number): Copies {
    const mesh = lines ? new InstancedLines(geometry, material, capacity) : new THREE.InstancedMesh(geometry, material, capacity);
    mesh.frustumCulled = false; // Copies are spread over the scene, so the unit shape's bounds say nothing.
    mesh.matrixAutoUpdate = false;
    // Every copy has a colour (white where the look has its own), so looks that differ only in colour share a draw.
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3).fill(1), 3);
    mesh.count = 0;
    // The picker may repaint only the copies named in `refsRanges` (scene/picker.ts).
    mesh.userData.refsPartial = true;
    return mesh;
  }

  private grow(batch: Batch): void {
    const capacity = batch.capacity * 2;
    const mesh = this.make(batch.geometry, batch.material, batch.lines, capacity);
    (mesh.instanceMatrix.array as Float32Array).set((batch.mesh.instanceMatrix.array as Float32Array).subarray(0, batch.count * 16));
    (mesh.instanceColor!.array as Float32Array).set((batch.mesh.instanceColor!.array as Float32Array).subarray(0, batch.count * 3));
    this.object.remove(batch.mesh);
    batch.mesh.dispose();
    this.object.add(mesh);
    batch.mesh = mesh;
    batch.tinted = true;
    batch.whole = true;
    batch.ranges.length = 0;
    batch.capacity = capacity;
  }

  private attach(owner: Owner): void {
    const { parts } = owner;
    for (let i = 0; i < parts.count; i++) {
      if (owner.glass && parts.decoration[i]) continue;
      let material = parts.material[i]!;
      if (owner.glass && this.glassFinish) material = parts.lines[i] ? this.glassFinish.edge! : this.glassFinish.fill;
      const batch = this.batchFor(parts.geometry[i]!, material, parts.lines[i]!);
      if (batch.count === batch.capacity) this.grow(batch);
      const slot = batch.count++;
      batch.owners[slot] = owner;
      batch.part[slot] = i;
      batch.refs[slot] = parts.ref[i] ?? owner.ref;
      owner.batch[i] = batch;
      owner.slot[i] = slot;
      const tint = batch.mesh.instanceColor!.array as Float32Array;
      const from = owner.glass && !owner.faint ? undefined : parts.color;
      tint[slot * 3] = from ? from[i * 3]! : 1;
      tint[slot * 3 + 1] = from ? from[i * 3 + 1]! : 1;
      tint[slot * 3 + 2] = from ? from[i * 3 + 2]! : 1;
      batch.tinted = true;
      this.write(owner, i, batch, slot);
      batch.dirty = true;
      this.copies++;
    }
  }

  private detach(owner: Owner): void {
    for (let i = 0; i < owner.parts.count; i++) {
      const batch = owner.batch[i];
      if (!batch) continue;
      const slot = owner.slot[i]!;
      const last = --batch.count;
      if (slot !== last) {
        // The last copy takes the freed place, so the copies stay packed.
        const array = batch.mesh.instanceMatrix.array as Float32Array;
        array.copyWithin(slot * 16, last * 16, last * 16 + 16);
        (batch.mesh.instanceColor!.array as Float32Array).copyWithin(slot * 3, last * 3, last * 3 + 3);
        batch.tinted = true;
        const moved = batch.owners[last]!;
        const movedPart = batch.part[last]!;
        batch.owners[slot] = moved;
        batch.part[slot] = movedPart;
        batch.refs[slot] = batch.refs[last]!;
        moved.slot[movedPart] = slot;
        touch(batch, slot);
      }
      batch.owners.length = batch.part.length = batch.refs.length = last;
      batch.dirty = true;
      owner.batch[i] = null;
      owner.slot[i] = -1;
      this.copies--;
    }
  }

  private rewrite(owner: Owner, turningOnly = false): void {
    const turn = owner.parts.turn;
    for (let i = 0; i < owner.parts.count; i++) {
      const batch = owner.batch[i];
      if (!batch || (turningOnly && !(turn && turn[i]! >= 0))) continue;
      this.write(owner, i, batch, owner.slot[i]!);
      batch.dirty = true;
    }
  }

  /** One copy's matrix: the owner's times the part's. */
  private write(owner: Owner, part: number, batch: Batch, slot: number): void {
    const out = batch.mesh.instanceMatrix.array as Float32Array;
    touch(batch, slot);
    const local = owner.parts.local;
    const from = part * 16;
    const to = slot * 16;
    const m = owner.matrix;
    const pivot = owner.parts.turn ? owner.parts.turn[part]! : -1;
    if (pivot >= 0) {
      // Stand at the pivot, turned about the upright to face the camera, at the pivot's (and the owner's) scale.
      const at = owner.parts.pivot!;
      const [px, py, pz] = [at[pivot * 6]!, at[pivot * 6 + 1]!, at[pivot * 6 + 2]!];
      let [sx, sy, sz] = [at[pivot * 6 + 3]!, at[pivot * 6 + 4]!, at[pivot * 6 + 5]!];
      let [wx, wy, wz] = [px + owner.x, py + owner.y, pz + owner.z];
      if (m) {
        wx = m[0]! * px + m[4]! * py + m[8]! * pz + m[12]!;
        wy = m[1]! * px + m[5]! * py + m[9]! * pz + m[13]!;
        wz = m[2]! * px + m[6]! * py + m[10]! * pz + m[14]!;
        sx *= Math.hypot(m[0]!, m[1]!, m[2]!);
        sy *= Math.hypot(m[4]!, m[5]!, m[6]!);
        sz *= Math.hypot(m[8]!, m[9]!, m[10]!);
      }
      const angle = Math.atan2(this.eye.x - wx, this.eye.z - wz);
      const [c, s] = [Math.cos(angle), Math.sin(angle)];
      for (let k = 0; k < 4; k++) {
        const [x, y, z, w] = [local[from + k * 4]!, local[from + k * 4 + 1]!, local[from + k * 4 + 2]!, local[from + k * 4 + 3]!];
        out[to + k * 4] = c * sx * x + s * sz * z + wx * w;
        out[to + k * 4 + 1] = sy * y + wy * w;
        out[to + k * 4 + 2] = -s * sx * x + c * sz * z + wz * w;
        out[to + k * 4 + 3] = w;
      }
      return;
    }
    if (!m) {
      for (let i = 0; i < 16; i++) out[to + i] = local[from + i]!;
      out[to + 12]! += owner.x;
      out[to + 13]! += owner.y;
      out[to + 14]! += owner.z;
      return;
    }
    // Column-major 4x4 product, with the bottom row known to be 0 0 0 1.
    for (let c = 0; c < 4; c++) {
      const [x, y, z, w] = [local[from + c * 4]!, local[from + c * 4 + 1]!, local[from + c * 4 + 2]!, local[from + c * 4 + 3]!];
      out[to + c * 4] = m[0]! * x + m[4]! * y + m[8]! * z + m[12]! * w;
      out[to + c * 4 + 1] = m[1]! * x + m[5]! * y + m[9]! * z + m[13]! * w;
      out[to + c * 4 + 2] = m[2]! * x + m[6]! * y + m[10]! * z + m[14]! * w;
      out[to + c * 4 + 3] = w;
    }
  }

  /** Hand changed copies to the graphics card. Call once before drawing. */
  sync(): void {
    for (const batch of this.batches.values()) {
      if (!batch.dirty) continue;
      batch.dirty = false;
      const mesh = batch.mesh;
      mesh.count = batch.count;
      mesh.visible = batch.count > 0;
      // Every copy in use, or only the runs that changed. Places past the count are not drawn, so they are never sent.
      const runs = batch.whole ? [0, batch.count - 1] : batch.ranges;
      for (let i = 0; i < runs.length; i += 2) {
        const first = runs[i]!;
        const count = Math.min(runs[i + 1]!, batch.count - 1) - first + 1;
        if (count <= 0) continue;
        mesh.instanceMatrix.addUpdateRange(first * 16, count * 16);
        if (batch.tinted) mesh.instanceColor!.addUpdateRange(first * 3, count * 3);
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (batch.tinted) mesh.instanceColor!.needsUpdate = true;
      batch.tinted = false;
      mesh.userData.refs = batch.refs;
      mesh.userData.refsVersion = ((mesh.userData.refsVersion as number | undefined) ?? 0) + 1;
      // The picker is told which copies changed too, until it has too many to list.
      const told = mesh.userData.refsRanges as number[] | null | undefined;
      if (batch.whole || !Array.isArray(told) || told.length + runs.length > MAX_RUNS * 8) mesh.userData.refsRanges = null;
      else told.push(...runs);
      batch.whole = false;
      batch.ranges = [];
    }
  }

  /** Forget draws nothing uses any more, so the geometry and materials they point at can be freed. */
  prune(now = performance.now(), keep = KEEP_EMPTY_MS): void {
    for (const [key, batch] of this.batches) {
      if (batch.count) {
        batch.emptySince = undefined;
        continue;
      }
      batch.emptySince ??= now;
      if (now - batch.emptySince < keep) continue;
      this.object.remove(batch.mesh);
      batch.mesh.dispose();
      this.batches.delete(key);
    }
  }

  /** How many draws this store costs right now. */
  get draws(): number {
    let n = 0;
    for (const batch of this.batches.values()) if (batch.count) n++;
    return n;
  }

  clear(): void {
    for (const batch of this.batches.values()) {
      this.object.remove(batch.mesh);
      batch.mesh.dispose();
    }
    this.batches.clear();
    this.owners.clear();
    this.turning.clear();
    this.copies = 0;
  }
}

export { IDENTITY };

/**
 * Parts built for a shape `bounds` big, scaled evenly to stand inside `size` and set down on its floor. Used for a
 * part's family stand-in from afar (view/families.ts), which must take no more room than the part it stands in for.
 * Parts that turn to face the camera keep their own size.
 */
export function fitParts(parts: Parts, bounds: readonly number[], size: readonly number[]): Parts {
  if (parts.turn) return parts;
  const ratio = Math.min(size[0]! / Math.max(1e-6, bounds[0]!), size[1]! / Math.max(1e-6, bounds[1]!), size[2]! / Math.max(1e-6, bounds[2]!));
  const s = Number.isFinite(ratio) && ratio > 0 ? Math.min(1, ratio) : 1;
  const drop = -size[1]! / 2 + (bounds[1]! * s) / 2;
  const fit = new THREE.Matrix4().makeTranslation(0, drop, 0).multiply(new THREE.Matrix4().makeScale(s, s, s));
  const local = new Float32Array(parts.local.length);
  const m = new THREE.Matrix4();
  for (let i = 0; i < parts.count; i++) {
    m.fromArray(parts.local, i * 16).premultiply(fit);
    m.toArray(local, i * 16);
  }
  return { ...parts, local };
}
