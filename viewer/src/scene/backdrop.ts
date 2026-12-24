// Faint points far away. In a floating space they are the only cue for depth and rotation; on a floor there are none.
import * as THREE from "three";
import { dispose } from "../shapes";
import type { Theme } from "../style/themes";
import { exempt } from "./dataref";

const STARS = 900;

export class Backdrop {
  private stars: THREE.Points | null = null;

  /** Draw what this theme and kind of layout have behind them. */
  apply(scene: THREE.Scene, theme: Theme, mode: "space" | "ground"): void {
    if (this.stars) {
      scene.remove(this.stars);
      dispose(this.stars);
      this.stars = null;
    }
    if (mode !== "space") return;
    const positions = new Float32Array(STARS * 3);
    let seed = 1234567;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < STARS; i++) {
      const p = new THREE.Vector3(random(), random(), random()).normalize().multiplyScalar(260 + Math.abs(random()) * 500);
      positions.set([p.x, p.y, p.z], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.stars = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({ color: theme.tokens.muted ?? "#888888", size: 1.6, sizeAttenuation: false, transparent: true, opacity: theme.dark ? 0.55 : 0.3, fog: false }),
    );
    exempt(this.stars, "backdrop");
    scene.add(this.stars);
  }
}
