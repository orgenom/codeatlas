// Animations: small motions a node can carry. Each is called every frame with
// the object to move and the time in seconds, already scaled by the speed param.
import type * as THREE from "three";
import { Registry } from "../registry";

export type Animation = (object: THREE.Object3D, t: number) => void;

export const animations = new Registry<Animation>("animation");

animations.register("none", () => {});
animations.register("pulse", (object, t) => {
  object.scale.setScalar(1 + Math.sin(t * 2.4) * 0.05);
});
animations.register("spin", (object, t) => {
  object.rotation.y = t * 0.6;
});
animations.register("bob", (object, t) => {
  object.position.y = Math.sin(t * 1.6) * 0.12;
});
