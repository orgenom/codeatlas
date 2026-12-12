// What the proposals view measures about a builder, the same way for a core
// shape and for a candidate, so the two can be compared on one card. Plain
// functions of a built object: the tests run them too.
import * as THREE from "three";
import { audit, refOf, tag } from "../scene/dataref";
import type { BuildContext, NodeShape, Params } from "../shapes/types";

export interface Inspection {
  /** Triangles drawn, decoration included. */
  triangles: number;
  /** Meshes and lines: roughly the draw calls one copy costs. */
  draws: number;
  /** The DataRef rule: once the scene tags the root, nothing drawn is inert and nothing escapes to another ref. */
  dataRef: { pass: boolean; detail: string };
  /** The solid parts stay inside `bounds()`, which layout trusts. Decoration may spill. */
  bounds: { pass: boolean; detail: string; declared: [number, number, number]; actual: [number, number, number] };
  /** Every solid part's material came from `ctx.finish`, so surfaces, glass and both themes reach it. */
  themable: { pass: boolean; detail: string };
}

/** A build context that remembers every material it handed out. */
export function recording(ctx: BuildContext): { ctx: BuildContext; issued: Set<THREE.Material> } {
  const issued = new Set<THREE.Material>();
  return {
    issued,
    ctx: {
      ...ctx,
      finish: (surface, color, opacity, emphasis) => {
        const finish = ctx.finish(surface, color, opacity, emphasis);
        issued.add(finish.fill);
        if (finish.edge) issued.add(finish.edge);
        return finish;
      },
    },
  };
}

const drawable = (o: THREE.Object3D) =>
  Boolean((o as THREE.Mesh).isMesh || (o as THREE.Line).isLine || (o as THREE.Points).isPoints);

function isDecoration(object: THREE.Object3D): boolean {
  for (let at: THREE.Object3D | null = object; at; at = at.parent) if (at.userData.decoration) return true;
  return false;
}

export function triangles(object: THREE.Object3D): number {
  let total = 0;
  object.traverseVisible((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    const count = g.index ? g.index.count : (g.attributes.position?.count ?? 0);
    const copies = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
    total += Math.floor(count / 3) * copies;
  });
  return total;
}

/** Build a shape and measure it. `ctx` should be fresh: the materials it issues are what the themable check trusts. */
export function inspect(shape: NodeShape, params: Params, ctx: BuildContext): { object: THREE.Object3D; report: Inspection } {
  const rec = recording(ctx);
  const object = shape.build(params, rec.ctx);
  return { object, report: measure(object, shape.bounds(params), rec.issued) };
}

export function measure(object: THREE.Object3D, declared: [number, number, number], issued: Set<THREE.Material>): Inspection {
  // Measure the object on its own, in its own frame, wherever it is mounted.
  const parent = object.parent;
  parent?.remove(object);
  // The rule, checked as the scene would apply it: tag a root, audit under it.
  const root = tag(new THREE.Group(), { type: "entity", id: "probe", part: "body" });
  root.add(object);
  const inert = audit(root);
  const strays: string[] = [];
  root.traverse((child) => {
    if (drawable(child) && refOf(child)?.id !== "probe") strays.push(child.name || child.type);
  });
  root.remove(object);

  let draws = 0;
  const foreign: string[] = [];
  const box = new THREE.Box3();
  object.updateMatrixWorld(true);
  object.traverseVisible((child) => {
    if (!drawable(child)) return;
    draws += 1;
    if (isDecoration(child)) return;
    const materials = (child as THREE.Mesh).material;
    for (const m of Array.isArray(materials) ? materials : [materials]) {
      if (!issued.has(m)) foreign.push(`${child.type} with ${m.type}`);
    }
    if ((child as THREE.Mesh).isMesh) box.expandByObject(child, true);
  });
  parent?.add(object);

  const size = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
  const actual: [number, number, number] = [size.x, size.y, size.z];
  const slack = 1.02;
  const over = (["x", "y", "z"] as const).filter((_, i) => actual[i]! > declared[i]! * slack + 1e-6);
  const fmt = (v: number[]) => v.map((n) => n.toFixed(2)).join(" × ");
  return {
    triangles: triangles(object),
    draws,
    dataRef: {
      pass: inert.length === 0 && strays.length === 0,
      detail:
        inert.length || strays.length
          ? `${inert.length} inert, ${strays.length} answering for something else`
          : "every part answers for the node",
    },
    bounds: {
      pass: over.length === 0,
      detail: over.length ? `spills past bounds on ${over.join(", ")}: ${fmt(actual)} in ${fmt(declared)}` : `${fmt(actual)} in ${fmt(declared)}`,
      declared,
      actual,
    },
    themable: {
      pass: foreign.length === 0,
      detail: foreign.length ? `own materials: ${[...new Set(foreign)].join(", ")}` : "all solid parts use the theme's finish",
    },
  };
}
