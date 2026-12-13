// Links in the sky: star streams.
//
// The router bends each link through the middles of the areas it leaves and
// enters (hierarchical edge bundling, Holten 2006), so links between the same
// two areas run together as one stream and the map reads as a few bright
// currents instead of a hairball. A link inside one area stays a short straight
// line, stopping short of each star like the figures drawn on a star chart.
//
// The connector draws the stream as a thin line of light with specks of dust
// on it. A wave of brightness runs through the specks toward what the link
// calls, so direction reads without arrowheads.
//
// Which area a thing is in is read from the boxes alone (an open area's box
// holds what is inside it), so the router stays plain data and can run in a worker.
import * as THREE from "three";
import { routers, type RouteBox, type Router } from "../layout/routing";
import type { Vec3 } from "../layout/types";
import { num, str, type Connector, type ConnectorShape } from "../shapes/types";
import { mixHex } from "../style/themes";
import { glowMaterial } from "./glow";
import { SKY } from "./knobs";

/** How strongly a stream follows the areas' middles: 1 all the way, 0 a straight line. */
export const BUNDLE = 0.8;

const holds = (box: RouteBox, p: Vec3) => [0, 1, 2].every((k) => Math.abs(p[k]! - box.center[k]!) <= box.size[k]! / 2 + 1e-6);
const volume = (b: RouteBox) => b.size[0] * b.size[1] * b.size[2];

/** Points along a uniform B-spline through the control points, ends pinned. */
export function bspline(control: Vec3[], per = 6): Vec3[] {
  if (control.length < 3) return control;
  const pts = [control[0]!, control[0]!, ...control, control[control.length - 1]!, control[control.length - 1]!];
  const out: Vec3[] = [];
  for (let i = 0; i + 3 < pts.length; i++) {
    for (let s = 0; s < per; s++) {
      const t = s / per;
      const [b0, b1, b2, b3] = [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t ** 2 + 4) / 6, (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6, t ** 3 / 6];
      out.push([0, 1, 2].map((k) => b0 * pts[i]![k]! + b1 * pts[i + 1]![k]! + b2 * pts[i + 2]![k]! + b3 * pts[i + 3]![k]!) as Vec3);
    }
  }
  out.push(control[control.length - 1]!);
  out[0] = control[0]!;
  return out;
}

export const stream: Router = (requests, scene) => {
  const out = new Map<string, Vec3[]>();
  const boxes = new Map<string, RouteBox>();
  for (const box of [...scene.floors, ...scene.stations]) boxes.set(box.id, box);
  // The open areas round a point, outermost first.
  const floors = [...scene.floors].sort((a, b) => volume(b) - volume(a));
  const chains = new Map<string, RouteBox[]>();
  const chain = (box: RouteBox): RouteBox[] => {
    let found = chains.get(box.id);
    if (!found) chains.set(box.id, (found = floors.filter((f) => f.id !== box.id && volume(f) > volume(box) && holds(f, box.center))));
    return found;
  };
  for (const request of requests) {
    const a = boxes.get(request.a);
    const b = boxes.get(request.b);
    if (!a || !b) continue;
    const [A, B] = [chain(a), chain(b)];
    let k = 0;
    while (k < A.length && k < B.length && A[k]!.id === B[k]!.id) k++;
    const via = [...A.slice(k).reverse(), ...B.slice(k)].map((f) => f.center);
    if (!via.length) {
      out.set(request.key, [a.center, b.center]);
      continue;
    }
    const control = [a.center, ...via, b.center];
    // Pulled toward the straight line a little, so streams that share a way still fan out at their ends.
    const n = control.length - 1;
    const straightened = control.map((p, i) => [0, 1, 2].map((c) => BUNDLE * p[c]! + (1 - BUNDLE) * (a.center[c]! + (i / n) * (b.center[c]! - a.center[c]!))) as Vec3);
    out.set(request.key, bspline(straightened));
  }
  return out;
};
// Not a built-in (worker) router: the worker does not load this plugin, and a
// stream costs one walk up the containment tree, so it runs on the page.
routers.register("stream", stream);

const tube = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);
tube.userData.shared = true;
const quad = new THREE.PlaneGeometry(1, 1);
quad.userData.shared = true;
const lines = new Map<string, THREE.Material>();
function lineMaterial(color: string, opacity: number): THREE.Material {
  const key = `${color}|${opacity.toFixed(2)}`;
  let m = lines.get(key);
  if (!m) {
    m = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
    m.userData.shared = true;
    lines.set(key, m);
  }
  return m;
}

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const s3 = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const d3 = new THREE.Vector3();

/** A star stream: a thin line of light, and specks of dust drifting toward what it calls. */
export const streamLine: ConnectorShape = {
  category: "connector",
  build(p, ctx): Connector {
    const color = mixHex(str(p, "color", "#a9bce8"), "#ffffff", 0.15);
    const opacity = Math.min(1, num(p, "opacity", 1));
    const radius = 0.016 * num(p, "width", 1) * Math.min(3, ctx.bundle);
    /** A link inside one area stops short of each star by this much. */
    const short = num(p, "short", 0.3);
    const object = new THREE.Group();
    let points: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3(0, 0, 1)];
    let along: number[] = [0, 1];
    let runs: THREE.InstancedMesh | null = null;
    let dust: THREE.InstancedMesh | null = null;
    const room = (mesh: THREE.InstancedMesh | null, count: number, geometry: THREE.BufferGeometry, material: THREE.Material) => {
      if (mesh && mesh.instanceMatrix.count >= count) return mesh;
      if (mesh) {
        object.remove(mesh);
        mesh.dispose();
      }
      const made = new THREE.InstancedMesh(geometry, material, Math.max(8, 2 ** Math.ceil(Math.log2(Math.max(1, count)))));
      made.frustumCulled = false;
      object.add(made);
      return made;
    };
    const lay = (path: THREE.Vector3[]) => {
      // A straight link between two stars stops short of both.
      if (path.length === 2) {
        const [a, b] = [path[0]!.clone(), path[1]!.clone()];
        const length = a.distanceTo(b);
        const cut = Math.min(short, length * 0.3);
        d3.subVectors(b, a).normalize();
        path = [a.addScaledVector(d3, cut), b.addScaledVector(d3, -cut)];
      }
      points = path;
      along = [0];
      for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + points[i]!.distanceTo(points[i - 1]!));
      const total = along[along.length - 1]!;
      runs = room(runs, points.length - 1, tube, lineMaterial(color, 0.55 * opacity));
      for (let i = 1; i < points.length; i++) {
        const [a, b] = [points[i - 1]!, points[i]!];
        const length = a.distanceTo(b);
        q.setFromUnitVectors(Z, d3.subVectors(b, a).normalize());
        runs.setMatrixAt(i - 1, m4.compose(a, q, s3.set(radius, radius, Math.max(1e-4, length))));
      }
      runs.count = points.length - 1;
      runs.instanceMatrix.needsUpdate = true;
      // Dust: evenly along the stream, a little loose, phased by how far along it is so the wave runs toward the target.
      const count = Math.max(2, Math.min(SKY.dustMax, Math.ceil(total * SKY.dust)));
      dust = room(dust, count, quad, glowMaterial("dust", color, opacity));
      const at = new THREE.Vector3();
      for (let k = 0; k < count; k++) {
        const f = (k + 0.5) / count;
        pointAt(f, at);
        const size = 0.09 + 0.05 * ((k * 7) % 3);
        dust.setMatrixAt(k, m4.compose(at, q.identity(), s3.set(size, size, 0.001 + f * 0.998)));
      }
      dust.count = count;
      dust.instanceMatrix.needsUpdate = true;
    };
    const pointAt = (t: number, target: THREE.Vector3): THREE.Vector3 => {
      const total = along[along.length - 1]!;
      const want = Math.min(1, Math.max(0, t)) * total;
      let i = 1;
      while (i < along.length - 1 && along[i]! < want) i++;
      const span = along[i]! - along[i - 1]! || 1;
      return target.lerpVectors(points[i - 1]!, points[i]!, (want - along[i - 1]!) / span);
    };
    return {
      object,
      setEnds: (from, to) => lay([from.clone(), to.clone()]),
      setPath: (path) => lay(path.map((v) => v.clone())),
      pointAt,
    };
  },
};
