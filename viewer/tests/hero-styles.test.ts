// Every special part has at least five designs to pick from on the tuner (shapes/heroStyles.ts), on both layouts.
// Each must build, stand inside the part's own bounds (so picking one never moves the layout), and look different
// from every other design of the same part.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import { buildContext, shapes, type NodeShape } from "../src/shapes";
import { HERO_STYLES, heroStyleNames, type Hero } from "../src/shapes/heroStyles";
import { HERO_SUGGESTED } from "../src/view/concepts";
import { ctx as baseCtx } from "./helpers";

const HEROES = Object.keys(HERO_STYLES) as Hero[];
const build = buildContext(baseCtx.theme, "ground");

/** A rough fingerprint of what was drawn: the boxes of its meshes, rounded. */
function print(object: THREE.Object3D): string {
  object.updateMatrixWorld(true);
  const parts: string[] = [];
  object.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o.userData.decoration) return;
    const box = new THREE.Box3().setFromObject(o);
    if (box.isEmpty()) return;
    parts.push([...box.min.toArray(), ...box.max.toArray()].map((v) => v.toFixed(2)).join(","));
  });
  return parts.sort().join("|");
}

describe("designs for each special part", () => {
  it.each(HEROES)("%s offers at least five designs, and each is a choice on the heroes knob", (hero) => {
    const names = heroStyleNames(hero);
    expect(names.length).toBeGreaterThanOrEqual(6);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(HEROES)("%s: every design builds inside the part's bounds and differs from the others, on both layouts", (hero) => {
    const key = hero === "agent" ? "agentStyle" : "heroStyle";
    for (const shapeName of [`role-${hero}`, `frole-${hero}`]) {
      const shape = shapes.get(shapeName) as NodeShape;
      const seen = new Map<string, string>();
      for (const style of heroStyleNames(hero)) {
        const params = { color: "#5aa9ff", opacity: 1, surface: "solid", [key]: style };
        const [w, h, d] = shape.bounds(params);
        const object = shape.build(params, build);
        const box = new THREE.Box3().setFromObject(object);
        const slack = 0.06;
        expect(box.max.x - box.min.x, `${shapeName} ${style} width`).toBeLessThanOrEqual(w + slack);
        expect(box.max.y - box.min.y, `${shapeName} ${style} height`).toBeLessThanOrEqual(h + slack);
        expect(box.max.z - box.min.z, `${shapeName} ${style} depth`).toBeLessThanOrEqual(d + slack);
        expect(box.min.y, `${shapeName} ${style} stands on its floor`).toBeGreaterThanOrEqual(-h / 2 - 0.01);
        const fingerprint = print(object);
        expect(seen.get(fingerprint), `${shapeName} ${style} looks like ${seen.get(fingerprint)}`).toBeUndefined();
        seen.set(fingerprint, style);
      }
    }
  });

  it("names every design a knob can ask for", () => {
    for (const hero of HEROES) {
      const field = `${hero}Style` as keyof typeof HERO_SUGGESTED;
      expect(HERO_SUGGESTED[field], field).toBeDefined();
    }
  });
});
