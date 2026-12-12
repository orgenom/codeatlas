// Helpers shared by the built-in builders. A plugin's builder can use them too.
import * as THREE from "three";
import type { Finish } from "./surfaces";
import { num, str, type BuildContext, type Params } from "./types";

/** The finish a node's shared params ask for. */
export function nodeFinish(params: Params, ctx: BuildContext): Finish {
  return ctx.finish(
    str(params, "surface", "solid"),
    str(params, "color", "#888888"),
    num(params, "opacity", 1),
    num(params, "emphasis", 0),
  );
}

/** A mesh with its outline, sharing one finish. */
export function part(geometry: THREE.BufferGeometry, finish: Finish, outline = true): THREE.Object3D {
  const mesh = new THREE.Mesh(geometry, finish.fill);
  if (outline && finish.edge) {
    mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 28), finish.edge));
  }
  return mesh;
}

/** A soft halo behind an emphasised shape: the same geometry, larger, lit from inside. */
export function halo(geometry: THREE.BufferGeometry, params: Params): THREE.Object3D | null {
  const emphasis = num(params, "emphasis", 0);
  if (emphasis <= 0) return null;
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshBasicMaterial({
      color: str(params, "color", "#888888"),
      transparent: true,
      opacity: 0.22 * emphasis,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  mesh.scale.setScalar(1.18);
  mesh.userData.decoration = true; // Not swapped to glass, not picked.
  return mesh;
}

export function group(...children: (THREE.Object3D | null)[]): THREE.Group {
  const g = new THREE.Group();
  for (const child of children) if (child) g.add(child);
  return g;
}

export function at<T extends THREE.Object3D>(object: T, x: number, y: number, z: number): T {
  object.position.set(x, y, z);
  return object;
}

/** Free every geometry and material under an object. */
export function dispose(object: THREE.Object3D): void {
  object.traverse((child) => {
    const mesh = child as THREE.Mesh;
    // Unit shapes shared by every connector outlive any one of them.
    if (!mesh.geometry?.userData.shared) mesh.geometry?.dispose();
    if ((mesh as unknown as THREE.InstancedMesh).isInstancedMesh) (mesh as unknown as THREE.InstancedMesh).dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    // So do materials shared between several things.
    for (const m of Array.isArray(material) ? material : material ? [material] : []) if (!m.userData.shared) m.dispose();
  });
}
