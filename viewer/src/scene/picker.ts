// Picking by colour. The scene is drawn once more, off screen, with every
// object painted a flat colour that encodes its DataRef. The pixel under the
// pointer then says exactly what is there: a thin belt, a corner, one crate
// among many. Only a few pixels around the pointer are drawn, so the cost is
// the draw calls and nothing else, and it runs only when the pointer moves.
//
// Enclosures are drawn first and everything else over them, so a dome or a
// plate never hides what stands inside it.
import * as THREE from "three";
import { refKey, refOf, type DataRef } from "./dataref";

/** Pixels around the pointer that count as "under" it. Thin things are caught within this. */
const WINDOW = 7;

const drawable = (o: THREE.Object3D) => Boolean((o as THREE.Mesh).isMesh || (o as THREE.Line).isLine);

/** Paint a colour with the id in its bytes. Components are set directly so no colour space conversion touches them. */
function paint(color: THREE.Color, id: number): THREE.Color {
  color.r = ((id >> 16) & 255) / 255;
  color.g = ((id >> 8) & 255) / 255;
  color.b = (id & 255) / 255;
  return color;
}

export class IdPicker {
  private readonly target = new THREE.WebGLRenderTarget(WINDOW, WINDOW, { depthBuffer: true });
  private readonly pixels = new Uint8Array(WINDOW * WINDOW * 4);
  private readonly ids = new Map<string, number>();
  /** The same answer by the ref object itself, which most asks hit: no key has to be spelled out. */
  private known = new WeakMap<DataRef, number>();
  private refs: DataRef[] = [];
  private readonly fills = new Map<number, THREE.MeshBasicMaterial>();
  private readonly lines = new Map<number, THREE.LineBasicMaterial>();
  /** For instanced marks, whose colour comes from each copy. */
  private readonly white = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, toneMapped: false, side: THREE.DoubleSide });
  private readonly whiteLine = new THREE.LineBasicMaterial({ color: 0xffffff, fog: false, toneMapped: false });
  /** Bumped when the ids are forgotten, so colours painted from the old ids are painted again. */
  private epoch = 0;

  private idOf(ref: DataRef): number {
    const seen = this.known.get(ref);
    if (seen !== undefined) return seen;
    const key = refKey(ref)!;
    let id = this.ids.get(key);
    if (id === undefined) {
      this.refs.push(ref);
      id = this.refs.length;
      this.ids.set(key, id);
    }
    this.known.set(ref, id);
    return id;
  }

  private fill(id: number): THREE.MeshBasicMaterial {
    let m = this.fills.get(id);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ fog: false, toneMapped: false, side: THREE.DoubleSide });
      paint(m.color, id);
      this.fills.set(id, m);
    }
    return m;
  }

  private line(id: number): THREE.LineBasicMaterial {
    let m = this.lines.get(id);
    if (!m) {
      m = new THREE.LineBasicMaterial({ fog: false, toneMapped: false });
      paint(m.color, id);
      this.lines.set(id, m);
    }
    return m;
  }

  /** Forget every id. Call when the scene is rebuilt, so the tables do not grow for ever. */
  reset(): void {
    this.ids.clear();
    this.known = new WeakMap();
    this.refs = [];
    for (const m of [...this.fills.values(), ...this.lines.values()]) m.dispose();
    this.fills.clear();
    this.lines.clear();
    this.epoch++;
  }

  /**
   * What is drawn at a point of the canvas, in CSS pixels from its top left.
   * `back` is the layer drawn behind everything else.
   */
  pick(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, x: number, y: number, back: THREE.Object3D): DataRef | null {
    // Ids are three bytes, so there is room for millions. Forget them only when a long session has piled up stale ones.
    if (this.refs.length > 8_000_000) this.reset();
    const restore: (() => void)[] = [];
    const visit = (object: THREE.Object3D): void => {
      if (!object.visible) return;
      if (drawable(object)) {
        const mesh = object as THREE.Mesh;
        const marks = object.userData.refs as DataRef[] | undefined;
        const instanced = object as THREE.InstancedMesh;
        if (marks && instanced.isInstancedMesh) {
          // One id per copy, written into per-copy colours for this one draw. They are kept
          // between picks and painted again only when the copies changed (`refsVersion`).
          const shown = instanced.instanceColor;
          let picking = object.userData.pickColors as THREE.InstancedBufferAttribute | undefined;
          let fresh = false;
          if (!picking || picking.count < instanced.instanceMatrix.count) {
            picking = object.userData.pickColors = new THREE.InstancedBufferAttribute(new Float32Array(instanced.instanceMatrix.count * 3), 3);
            object.userData.pickStamp = undefined;
            fresh = true;
          }
          const version = object.userData.refsVersion as number | undefined;
          const stamp = `${this.epoch}|${version}`;
          if (version === undefined || object.userData.pickStamp !== stamp) {
            // A draw that says which copies changed (scene/instances.ts) has only those painted again:
            // one draw can hold hundreds of thousands of copies, and one of them moving is no reason to walk them all.
            const partial = object.userData.refsPartial === true;
            const told = object.userData.refsRanges as number[] | null | undefined;
            const sameIds = typeof object.userData.pickStamp === "string" && (object.userData.pickStamp as string).startsWith(`${this.epoch}|`);
            const runs = partial && !fresh && sameIds && Array.isArray(told) ? told : [0, instanced.count - 1];
            object.userData.pickStamp = stamp;
            const array = picking.array as Float32Array;
            for (let r = 0; r < runs.length; r += 2) {
              const first = runs[r]!;
              const last = Math.min(runs[r + 1]!, instanced.count - 1);
              if (last < first) continue;
              for (let i = first; i <= last; i++) {
                const ref = marks[i];
                const id = ref ? this.idOf(ref) : 0;
                array[i * 3] = ((id >> 16) & 255) / 255;
                array[i * 3 + 1] = ((id >> 8) & 255) / 255;
                array[i * 3 + 2] = (id & 255) / 255;
              }
              picking.addUpdateRange(first * 3, (last - first + 1) * 3);
            }
            picking.needsUpdate = true;
            if (partial) object.userData.refsRanges = [];
          }
          const material = mesh.material;
          instanced.instanceColor = picking;
          mesh.material = (object as THREE.Line).isLine ? this.whiteLine : this.white;
          restore.push(() => {
            instanced.instanceColor = shown;
            mesh.material = material;
          });
        } else {
          const ref = refOf(object);
          if (!ref) {
            object.visible = false;
            restore.push(() => (object.visible = true));
            return;
          }
          const id = this.idOf(ref);
          const material = mesh.material;
          mesh.material = (object as THREE.Line).isLine ? this.line(id) : this.fill(id);
          restore.push(() => (mesh.material = material));
        }
      } else if ((object as THREE.Points).isPoints || (object as THREE.Sprite).isSprite) {
        object.visible = false;
        restore.push(() => (object.visible = true));
        return;
      }
      for (const child of object.children) visit(child);
    };
    visit(scene);

    const size = renderer.getSize(new THREE.Vector2());
    const half = (WINDOW - 1) / 2;
    const background = scene.background;
    const fog = scene.fog;
    const clear = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    const auto = renderer.autoClear;
    scene.background = null;
    scene.fog = null;
    camera.setViewOffset(size.x, size.y, Math.round(x) - half, Math.round(y) - half, WINDOW, WINDOW);
    renderer.setRenderTarget(this.target);
    renderer.setClearColor(0x000000, 0);
    renderer.autoClear = false;
    renderer.clear();

    const layers = scene.children.map((child) => [child, child.visible] as const);
    for (const [child, shown] of layers) child.visible = shown && child === back;
    renderer.render(scene, camera);
    renderer.clearDepth();
    for (const [child, shown] of layers) child.visible = shown && child !== back;
    renderer.render(scene, camera);
    for (const [child, shown] of layers) child.visible = shown;

    renderer.readRenderTargetPixels(this.target, 0, 0, WINDOW, WINDOW, this.pixels);
    renderer.setRenderTarget(null);
    renderer.setClearColor(clear, alpha);
    renderer.autoClear = auto;
    camera.clearViewOffset();
    scene.background = background;
    scene.fog = fog;
    for (const undo of restore) undo();

    // The nearest painted pixel to the middle of the window wins.
    let best = 0;
    let bestDistance = Infinity;
    for (let py = 0; py < WINDOW; py++) {
      for (let px = 0; px < WINDOW; px++) {
        const at = (py * WINDOW + px) * 4;
        const id = (this.pixels[at]! << 16) | (this.pixels[at + 1]! << 8) | this.pixels[at + 2]!;
        if (!id) continue;
        const distance = Math.hypot(px - half, py - half);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = id;
        }
      }
    }
    return best ? (this.refs[best - 1] ?? null) : null;
  }

  dispose(): void {
    this.reset();
    this.target.dispose();
    this.white.dispose();
    this.whiteLine.dispose();
  }
}
