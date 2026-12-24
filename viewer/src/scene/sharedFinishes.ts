// Materials shared by everything of one look, so that shapes and links of that look are drawn together. Kept until the theme changes.
import * as THREE from "three";
import type { Stage } from "./stage";
import { buildContext } from "../shapes";
import type { Finish } from "../shapes/surfaces";

export class SharedFinishes {
  private made = new Map<string, Finish>();
  private lines = new Map<string, THREE.Material>();

  constructor(private readonly stage: Stage) {}

  /** One finish per look, shared by every link that has it. Kept until the theme changes. */
  readonly of = (surface: string, color: string, opacity: number, emphasis = 0): Finish => {
    const key = `${surface}|${color}|${opacity}|${emphasis}`;
    let finish = this.made.get(key);
    if (!finish) {
      finish = buildContext(this.stage.theme, this.stage.mode).finish(surface, color, opacity, emphasis);
      finish.fill.userData.shared = true; // `dispose` leaves shared materials alone.
      if (finish.edge) finish.edge.userData.shared = true;
      this.made.set(key, finish);
    }
    return finish;
  };

  /** The material a far link's line is drawn with. */
  line(color: string, opacity: number): THREE.Material {
    const key = `${color}|${opacity}`;
    let material = this.lines.get(key);
    if (!material) {
      material = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
      material.userData.shared = true;
      this.lines.set(key, material);
    }
    return material;
  }

  forget(): void {
    for (const finish of this.made.values()) {
      finish.fill.dispose();
      finish.edge?.dispose();
    }
    this.made = new Map();
    for (const material of this.lines.values()) material.dispose();
    this.lines = new Map();
  }
}
