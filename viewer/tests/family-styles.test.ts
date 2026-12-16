// Every family's own part (the chip, memory, header, jack, standee and rail of the circuit; the machine, racks,
// gatehouse, truck, worker and main of the factory) has at least five further designs for its far stand-in
// (shapes/familyStyles.ts). Each must build, stand inside the part's bounds on its floor, fill a fair share of them so
// it still reads at Fit, and look different from every other design of the same part, today's included.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import { buildContext, shapes, type NodeShape } from "../src/shapes";
import { FAMILY_STYLES, familyStyleChoices } from "../src/shapes/familyStyles";
import { FAMILY_BASE, FAMILY_TODAY, styleFor } from "../src/view/families";
import { ctx as baseCtx } from "./helpers";

const build = buildContext(baseCtx.theme, "ground");
const BASES = Object.keys(FAMILY_STYLES);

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

/** The params a part is tried with: its plain self, and a long one along each axis for the shared rail and main. */
function trials(base: string): Record<string, string | number>[] {
  const plain = { color: "#5aa9ff", opacity: 1, surface: "solid" };
  if (base !== "rail" && base !== "main") return [plain];
  return [plain, { ...plain, width: 6, depth: 0.5 }, { ...plain, width: 0.5, depth: 6 }];
}

describe("designs for each family part", () => {
  it("covers every family part of both layouts", () => {
    expect(BASES.sort()).toEqual(Object.values(FAMILY_BASE).flatMap((bases) => Object.values(bases)).sort());
  });

  it.each(BASES)("%s offers at least five designs besides today's", (base) => {
    const names = familyStyleChoices(base).map(([name]) => name);
    expect(names[0]).toBe("today");
    expect(names.length).toBeGreaterThanOrEqual(6);
    expect(new Set(names).size).toBe(names.length);
  });

  it.each(BASES)("%s: every design builds inside the part's bounds, fills them and differs from the others", (base) => {
    const shape = shapes.get(base) as NodeShape;
    for (const trial of trials(base)) {
      const seen = new Map<string, string>();
      for (const [style] of familyStyleChoices(base)) {
        const params = style === "today" ? trial : { ...trial, famStyle: style };
        const [w, h, d] = shape.bounds(params);
        const object = shape.build(params, build);
        const box = new THREE.Box3().setFromObject(object);
        const span = box.getSize(new THREE.Vector3());
        const label = `${base} ${style} (${w.toFixed(1)}x${d.toFixed(1)})`;
        if (style !== "today") {
          expect(span.x, `${label} width`).toBeLessThanOrEqual(w + 0.02);
          expect(span.y, `${label} height`).toBeLessThanOrEqual(h + 0.02);
          expect(span.z, `${label} depth`).toBeLessThanOrEqual(d + 0.02);
          expect(box.min.y, `${label} stands on its floor`).toBeGreaterThanOrEqual(-h / 2 - 0.01);
          // Read at Fit: along its longer side it takes most of the part's room.
          expect(Math.max(span.x / w, span.z / d), `${label} fills its footprint`).toBeGreaterThanOrEqual(0.6);
        }
        const fingerprint = print(object);
        expect(seen.get(fingerprint), `${label} looks like ${seen.get(fingerprint)}`).toBeUndefined();
        seen.set(fingerprint, style);
      }
    }
  });

  it("reads the design for a part from its own knob, today by default", () => {
    expect(styleFor("chip", FAMILY_TODAY)).toBe("today");
    expect(styleFor("racks", { ...FAMILY_TODAY, racksStyle: "silos" })).toBe("silos");
    expect(styleFor("chip", { ...FAMILY_TODAY, racksStyle: "silos" })).toBe("today");
  });
});
