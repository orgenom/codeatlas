// The reader's eye as plain numbers, for rules that follow the camera without touching the scene (view/zoomOpen.ts).
import * as THREE from "three";
import type { Eye } from "../view/zoomOpen";

/** An eye from a perspective camera and the height of what it draws into, in pixels. */
export function eyeOf(camera: THREE.PerspectiveCamera, height: number): Eye {
  camera.updateMatrixWorld();
  const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  const box = new THREE.Box3();
  const half = new THREE.Vector3();
  const mid = new THREE.Vector3();
  return {
    position: [camera.position.x, camera.position.y, camera.position.z],
    scale: height / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)),
    sees: (b) => frustum.intersectsBox(box.setFromCenterAndSize(mid.set(b.center[0], b.center[1], b.center[2]), half.set(b.size[0], b.size[1], b.size[2]))),
  };
}
