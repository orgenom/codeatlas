// The designs parts are drawn in (shapes/designs): the special parts, drawn in theirs at every distance, and the
// families' own parts, drawn in theirs as far stand-ins. A design must stay inside the part's own room, so changing one
// never moves the layout, and a plugin must be able to swap one.
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import { buildContext, shapes, type NodeShape } from "../src/shapes";
import { designs } from "../src/shapes/designs";
import { FAMILY_BASE } from "../src/view/families";
import { ctx as baseCtx } from "./helpers";

const build = buildContext(baseCtx.theme, "ground");
const plain = { color: "#5aa9ff", opacity: 1, surface: "solid" };
const SPECIAL = ["agent", "model", "bot", "queue", "gateway", "plugin", "auth"];
/** The families' parts with a design of their own; a truck and a person stand in as their plain selves. */
const FAR = Object.values(FAMILY_BASE)
  .flatMap((bases) => Object.values(bases))
  .filter((base) => designs.has(base));

/** The room a built part takes, and the room it was given. */
function measured(name: string, params: Record<string, string | number | boolean>) {
  const shape = shapes.get(name) as NodeShape;
  const [w, h, d] = shape.bounds(params);
  const box = new THREE.Box3().setFromObject(shape.build(params, build));
  return { w, h, d, box, span: box.getSize(new THREE.Vector3()) };
}

function expectInside(name: string, params: Record<string, string | number | boolean>) {
  const m = measured(name, params);
  const label = `${name} (${m.w.toFixed(1)}x${m.d.toFixed(1)})`;
  expect(m.box.isEmpty(), label).toBe(false);
  expect(m.span.x, `${label} width`).toBeLessThanOrEqual(m.w + 0.02);
  expect(m.span.y, `${label} height`).toBeLessThanOrEqual(m.h + 0.02);
  expect(m.span.z, `${label} depth`).toBeLessThanOrEqual(m.d + 0.02);
  expect(m.box.min.y, `${label} stands on its floor`).toBeGreaterThanOrEqual(-m.h / 2 - 0.01);
  return { ...m, label };
}

describe("designs", () => {
  it("has one for every special part, and one for every family's part but the truck and the people", () => {
    for (const name of SPECIAL) expect(designs.has(name), name).toBe(true);
    const plainFar = Object.values(FAMILY_BASE).flatMap((bases) => Object.values(bases)).filter((base) => !designs.has(base));
    expect(plainFar.sort()).toEqual(["standee", "truck", "worker"]);
  });

  it.each(SPECIAL)("a special part, %s, stays inside its room on both layouts", (name) => {
    expectInside(`role-${name}`, plain);
    expectInside(`frole-${name}`, plain);
  });

  it.each(FAR)("the far stand-in for %s stays inside its room and fills it, so it reads at Fit", (base) => {
    const long = base === "rail" || base === "main" ? [{ width: 6, depth: 0.5 }, { width: 0.5, depth: 6 }] : [];
    for (const size of [{}, ...long]) {
      const m = expectInside(base, { ...plain, ...size, far: true });
      expect(Math.max(m.span.x / m.w, m.span.z / m.d), `${m.label} fills its footprint`).toBeGreaterThanOrEqual(0.6);
    }
  });
});

describe("a plugin's own design", () => {
  const queue = designs.get("queue")!;
  afterEach(() => void designs.register("queue", queue));

  it("replaces a part's on every layout, held inside the same room", () => {
    // Far bigger than the part: the kit brings it in.
    const own = { accent: "#a78bfa", draw: (k: Parameters<typeof queue.draw>[0]) => void k.box(k.body, 9, 9, 9, 0, 0, 0) };
    designs.register("queue", own);
    for (const name of ["role-queue", "frole-queue"]) {
      let meshes = 0;
      (shapes.get(name) as NodeShape).build(plain, build).traverse((o) => void (o instanceof THREE.Mesh && meshes++));
      expect(meshes, name).toBe(1);
      expectInside(name, plain);
    }
  });
});
