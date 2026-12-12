// Drawing many small things with few draw calls.
//
// Each link is built by its connector shape as its own little group of meshes
// (a run of belt segments, an arrowhead, plugs), which keeps shapes simple and
// lets a plugin add a connector without knowing about any of this. But drawn
// one by one, a scene of 2,700 links cost over 8,000 draw calls, and a graphics
// card spends its time on calls, not triangles.
//
// So before drawing, every mesh under a layer that shares its geometry and
// material with others is copied into one instanced mesh, and the originals are
// hidden. Each copy remembers the DataRef of the link it came from, so picking
// still names the exact link under the pointer (the picker reads `userData.refs`
// per copy, as it does for marks). Lines, meshes with children and meshes that
// colour their own copies are left as they are.
//
// It is rebuilt only when the layer changed: a new frame, a glass change, a
// straight link following its moving ends. A still scene costs nothing extra.
import * as THREE from "three";
import { refOf, type DataRef } from "./dataref";

interface Gathered {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  matrices: number[];
  refs: (DataRef | null)[];
}

const scratch = new THREE.Matrix4();
const instance = new THREE.Matrix4();

export class Batch {
  /** Add this to the scene where the source layer would have been drawn. */
  readonly object = new THREE.Group();
  /** Set when the source layer changed. The next `sync` rebuilds. */
  dirty = true;
  /** How many draw calls the last rebuild saved: meshes hidden minus merged meshes made. */
  saved = 0;
  private readonly merged = new Map<string, THREE.InstancedMesh>();
  private hidden: THREE.Object3D[] = [];

  constructor(private readonly source: THREE.Object3D) {}

  /** Rebuild if anything changed since the last time. */
  sync(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.rebuild();
  }

  private rebuild(): void {
    for (const object of this.hidden) object.visible = true;
    this.hidden = [];
    this.source.updateMatrixWorld(true);
    const groups = new Map<string, Gathered>();
    const visit = (object: THREE.Object3D): void => {
      if (!object.visible) return;
      const mesh = object as THREE.Mesh;
      const instanced = object as THREE.InstancedMesh;
      const mergeable =
        mesh.isMesh &&
        !Array.isArray(mesh.material) &&
        object.children.length === 0 &&
        !(instanced.isInstancedMesh && instanced.instanceColor) &&
        !mesh.morphTargetInfluences;
      if (!mergeable) {
        for (const child of object.children) visit(child);
        return;
      }
      const material = mesh.material as THREE.Material;
      const key = `${mesh.geometry.uuid}|${material.uuid}`;
      let group = groups.get(key);
      if (!group) groups.set(key, (group = { geometry: mesh.geometry, material, matrices: [], refs: [] }));
      const ref = refOf(object);
      if (instanced.isInstancedMesh) {
        const own = object.userData.refs as (DataRef | null)[] | undefined;
        for (let i = 0; i < instanced.count; i++) {
          instanced.getMatrixAt(i, instance);
          scratch.multiplyMatrices(object.matrixWorld, instance);
          group.matrices.push(...scratch.elements);
          group.refs.push(own?.[i] ?? ref);
        }
      } else {
        group.matrices.push(...object.matrixWorld.elements);
        group.refs.push(ref);
      }
      object.visible = false;
      this.hidden.push(object);
    };
    visit(this.source);

    const used = new Set<string>();
    for (const [key, group] of groups) {
      const count = group.refs.length;
      if (!count) continue;
      used.add(key);
      let mesh = this.merged.get(key);
      if (!mesh || mesh.instanceMatrix.count < count) {
        if (mesh) this.drop(key);
        // Room to grow, so a few more links do not mean a new buffer.
        mesh = new THREE.InstancedMesh(group.geometry, group.material, Math.max(16, 2 ** Math.ceil(Math.log2(count))));
        mesh.frustumCulled = false; // Its copies are spread over the scene.
        this.merged.set(key, mesh);
        this.object.add(mesh);
      }
      (mesh.instanceMatrix.array as Float32Array).set(group.matrices);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.count = count;
      mesh.userData.refs = group.refs;
    }
    for (const key of [...this.merged.keys()]) if (!used.has(key)) this.drop(key);
    this.saved = this.hidden.length - this.merged.size;
  }

  private drop(key: string): void {
    const mesh = this.merged.get(key)!;
    this.object.remove(mesh);
    mesh.dispose(); // The instance buffers only: geometry and material belong to the source meshes.
    this.merged.delete(key);
  }

  dispose(): void {
    for (const object of this.hidden) object.visible = true;
    this.hidden = [];
    for (const key of [...this.merged.keys()]) this.drop(key);
  }
}
