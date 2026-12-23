// How a link is drawn on a circuit: copper on the board, a cable off it.
//
// The router hands over one path. Where it runs flat on a board it is drawn
// as thin flat traces, one lane per relationship in the bundle (up to LANES),
// side by side like a bus, with the router's sharp 45 degree bends (the
// round 7 call; `BEND` rounds them instead). The lanes wear the colour and the line pattern
// of what the link does (circuit/wire.ts; `BOARD.wires`), or are plain copper, as on a real board, with
// the link's colour in the pads at its ends, its arrow and the comets of traffic that ride it. A health layer's `rail` colour still recolours the
// copper, since that is the point of turning it on. A link nobody cited a source for is drawn
// faint in its kind's pattern, or in dashed copper (`drawsInferred`), not as a see-through ghost. Live traffic rides it as comets. Where it leaves a board, drops to the chassis and runs
// to another board, it is drawn as a ribbon cable (the round 6 review pick): one
// round wire per relationship, the first one red as on a real ribbon, with a
// plug at each board edge it crosses. Live traffic rides it as pulses (load
// marks, see view/marks.ts). So a link that stays inside a repository and one that
// crosses between repositories look different, which is the point.
//
// Like the core connectors, every piece is a stretched copy of a shared unit
// shape, so moving a link writes matrices and builds no geometry.
import * as THREE from "three";
import { aim, pointAlong } from "../shapes/polyline";
import { mixHex } from "../style/themes";
import { keep } from "../shapes/connectorKit";
import { flag, num, str, type ConnectorShape } from "../shapes/types";
import { HERO, linkTreatment } from "../view/concepts";
import { BOARD } from "../view/board";
import { COPPER, GOLD } from "./kit";
import { WirePen, wireLook } from "./wire";

/** Most lanes drawn for one bundle. A bigger bundle is still this wide. */
export const LANES = 5;
/** One lane's width per unit of the `width` parameter, and the lane pitch as a multiple of that width. */
export const TRACE = { lane: 0.045, pitch: 2.6 };
/**
 * Feedback. A board that asks for it (`feedback`, set by the skin on small boards) reads left to
 * right, so a link whose target stands this far or more to the left of its source runs against
 * the reading direction: something answering back, or a loop. Its copper is tinned, a pale steel,
 * so the few links that go back are told at a glance from the many that go forward.
 */
export const FEEDBACK = { from: 0.5, color: "#d9d4c7" };
/** A level change smaller than this is a step between zones, not a drop off the board. */
/** The leg a lane ends on: how far it reaches out over the board and in to the part, and the coloured foot beyond it. */
export const PIN = { width: 0.05, height: 0.045, out: 0.07, in: 0.1, foot: 0.05 };
const DROP = 0.2;
const MAX_POINTS = 64;
const MAX_PLUGS = 8;

const shared = <T extends THREE.BufferGeometry>(geometry: T): T => {
  geometry.userData.shared = true; // `dispose` leaves shared geometry alone.
  return geometry;
};
const FLAT = shared(new THREE.BoxGeometry(1, 1, 1));
const ROUND = shared(new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).rotateX(Math.PI / 2));

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();
const middle = new THREE.Vector3();
const direction = new THREE.Vector3();
const stretch = new THREE.Vector3();


/** How many relationships a bundle scale stands for. The inverse of `bundleScale` in view/edges.ts. */
export function lanesFor(bundle: number): number {
  return Math.max(1, Math.min(LANES, Math.round(2 ** ((bundle - 1) / 0.45))));
}

/** A flat path moved sideways by `offset`, with mitred corners so parallel lanes stay parallel. */
export function offsetPath(points: THREE.Vector3[], offset: number): THREE.Vector3[] {
  if (Math.abs(offset) < 1e-9) return points;
  const normals: THREE.Vector2[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const dx = points[i + 1]!.x - points[i]!.x;
    const dz = points[i + 1]!.z - points[i]!.z;
    const length = Math.hypot(dx, dz) || 1;
    normals.push(new THREE.Vector2(-dz / length, dx / length));
  }
  return points.map((p, i) => {
    const a = normals[Math.max(0, i - 1)]!;
    const b = normals[Math.min(normals.length - 1, i)]!;
    const mx = a.x + b.x;
    const mz = a.y + b.y;
    const length = Math.hypot(mx, mz);
    if (length < 1e-6) return new THREE.Vector3(p.x + a.x * offset, p.y, p.z + a.y * offset);
    // Divide by the cosine of half the turn, capped so a hairpin does not shoot off.
    const k = offset / Math.max(0.35, (mx * a.x + mz * a.y) / length) / length;
    return new THREE.Vector3(p.x + mx * k, p.y, p.z + mz * k);
  });
}

/**
 * How far a bend's curve starts before the corner. 0 keeps the router's sharp
 * 45 degree bends, which the maintainer chose over rounded ones; raise it to round them.
 */
const BEND = 0;
/** How strong a wire nobody cited a source for is drawn, when wires say what they do. */
const UNPROVEN = 0.4;
/** Dash and gap along an inferred trace. */
const DASH: [number, number] = [0.1, 0.07];

/** A flat run with each corner replaced by a short curve, never longer than half the shorter side. */
export function rounded(points: THREE.Vector3[], radius: number): THREE.Vector3[] {
  if (points.length < 3) return points;
  const out = [points[0]!];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, p, b] = [points[i - 1]!, points[i]!, points[i + 1]!];
    const inDir = p.clone().sub(a);
    const outDir = b.clone().sub(p);
    const r = Math.min(radius, inDir.length() * 0.45, outDir.length() * 0.45);
    inDir.normalize();
    outDir.normalize();
    if (r < 1e-3 || inDir.dot(outDir) > 0.999) {
      out.push(p);
      continue;
    }
    const start = p.clone().addScaledVector(inDir, -r);
    const end = p.clone().addScaledVector(outDir, r);
    for (let j = 0; j <= 4; j++) {
      const u = j / 4;
      out.push(new THREE.Vector3().addScaledVector(start, (1 - u) ** 2).addScaledVector(p, 2 * u * (1 - u)).addScaledVector(end, u * u));
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

/** The dashes along a polyline, the pattern carried round corners. */
function dashesOf(points: THREE.Vector3[]): [THREE.Vector3, THREE.Vector3][] {
  const out: [THREE.Vector3, THREE.Vector3][] = [];
  const period = DASH[0] + DASH[1];
  let along = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = a.distanceTo(b);
    let s = 0;
    while (s < length) {
      const phase = (along + s) % period;
      const on = phase < DASH[0];
      const step = Math.min(length - s, on ? DASH[0] - phase : period - phase);
      if (on && step > 1e-4) out.push([a.clone().lerp(b, s / length), a.clone().lerp(b, (s + step) / length)]);
      s += Math.max(step, 1e-4);
    }
    along += length;
  }
  return out;
}

export const trace: ConnectorShape = {
  category: "connector",
  drawsInferred: true,
  build(p, ctx) {
    // `rail` is a colour a layer puts on the link (health); a trace has no rails, so it takes it whole.
    const color = str(p, "color", "#888888");
    const health = str(p, "rail", "");
    const relKind = str(p, "relKind", "");
    const treatment = !health && HERO.linkKinds && relKind ? linkTreatment(relKind) : {};
    const said = health ? null : wireLook(p, ctx.theme.dark);
    const accent = health || said?.color || treatment.accent || color;
    // In a pattern of its own a wire cannot be dashed as well, so one nobody cited a source for is faint.
    const opacity = num(p, "opacity", 1) * (said && ctx.inferred ? UNPROVEN : 1);
    const lanes = lanesFor(ctx.bundle);
    const width = TRACE.lane * num(p, "width", 1) * (said?.width ?? 1);
    const pitch = width * TRACE.pitch;
    const dashed = !said && (Boolean(ctx.inferred) || Boolean(treatment.dashed));
    const height = Math.max(0.016, width * 0.25); // A wide bus stands proud enough to be seen from across a big board.
    const wire = 0.022; // Each ribbon wire's radius.
    const ribbon = wire * 2.3; // Wire to wire.

    const painted = health || said?.color;
    const copper = ctx.finish(painted ? "solid" : "metal", painted || COPPER, opacity, painted ? 0.45 : 0.1).fill;
    const tinned = flag(p, "feedback") && ctx.directed && !painted ? ctx.finish("solid", FEEDBACK.color, opacity, 0.1).fill : null;
    const own = ctx.finish("solid", accent, opacity, 0.6).fill; // The link's colour: pads and arrow.
    const jacket = ctx.finish("solid", mixHex(accent, "#000000", 0.3), opacity).fill;
    const object = new THREE.Group();
    const make = (geometry: THREE.BufferGeometry, material: THREE.Material, count: number) => {
      const m = new THREE.InstancedMesh(geometry, material, count);
      m.count = 0;
      m.frustumCulled = false; // Its copies are spread out, so the unit shape's bounds say nothing.
      object.add(m);
      return m;
    };
    let strips = make(FLAT, copper, MAX_POINTS * lanes);
    const cable = make(ROUND, jacket, MAX_POINTS * lanes);
    const first = lanes > 1 ? make(ROUND, ctx.finish("solid", ctx.theme.tokens.bad ?? "#ff6b6b", opacity).fill, MAX_POINTS) : null;
    const plugs = make(FLAT, ctx.finish("metal", GOLD, opacity).fill, MAX_PLUGS);
    const pads = make(FLAT, own, LANES * 2);
    // The leg each lane lands on. It belongs to the link, so every leg on a part is a link and sits exactly where its copper ends.
    const pins = make(FLAT, plugs.material as THREE.Material, LANES * 2);

    const pen = said && said.pattern !== "solid" ? new WirePen(said.pattern, copper, object) : null;
    let arrow: THREE.Mesh | null = null;
    if (ctx.directed) {
      const size = +Math.max(0.08, ((lanes - 1) * pitch + width) * 0.8).toFixed(3);
      const head = keep(`trace-arrow|${size}`, () =>
        new THREE.ConeGeometry(size, size * 2.2, 3).rotateY(Math.PI).rotateX(Math.PI / 2).scale(1, 0.12, 1).translate(0, 0, -size * 1.1),
      );
      arrow = new THREE.Mesh(head, own);
      arrow.scale.setScalar(BOARD.arrow);
      object.add(arrow);
    }

    let points: THREE.Vector3[] = [new THREE.Vector3(), new THREE.Vector3(0, 0, 1)];
    let along: number[] = [0, 1];

    const put = (mesh: THREE.InstancedMesh, index: number, a: THREE.Vector3, b: THREE.Vector3, w: number, h: number, extra: number, lift: number) => {
      const length = direction.subVectors(b, a).length();
      if (length > 1e-9) aim(direction.divideScalar(length), quaternion);
      stretch.set(w, h, length + extra);
      matrix.compose(middle.addVectors(a, b).multiplyScalar(0.5).setY((a.y + b.y) / 2 + lift), quaternion, stretch);
      mesh.setMatrixAt(index, matrix);
    };

    const setPath = (next: THREE.Vector3[]) => {
      if (next.length < 2) return;
      points = next.slice(0, MAX_POINTS);
      along = [0];
      for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + points[i]!.distanceTo(points[i - 1]!));

      // Which stretches are on a board. A path that never changes level by a
      // real drop is all trace. Otherwise its lowest level is the chassis, and
      // what runs there, or slopes, is cable.
      const segments = points.length - 1;
      // A step of a few hundredths is the edge of a zone, which is flush with its board: still a trace.
      const level = (i: number) => (Math.abs(points[i + 1]!.y - points[i]!.y) < DROP / 2 ? Math.max(points[i]!.y, points[i + 1]!.y) : null);
      let low = Infinity;
      let high = -Infinity;
      for (let i = 0; i < segments; i++) {
        const y = level(i);
        if (y != null) {
          low = Math.min(low, y);
          high = Math.max(high, y);
        }
      }
      const drops = high - low >= DROP;
      const onBoard = (i: number) => {
        const y = level(i);
        return y != null && (!drops || y > low + DROP / 2);
      };

      let strip = 0;
      pen?.start();
      const pieces: [THREE.Vector3, THREE.Vector3, number][] = [];
      let tube = 0;
      let pad = 0;
      let red = 0;
      let plug = 0;
      for (let i = 0; i < segments; ) {
        let end = i;
        if (!onBoard(i)) {
          while (end < segments && !onBoard(end)) end++;
          // A plug where the cable meets a board: at each end of this run that touches a trace.
          for (const [at, next, other] of [[i, i + 1, i - 1], [end, end - 1, end]] as const) {
            if (other >= 0 && other < segments && onBoard(other) && plug < MAX_PLUGS) {
              const here = points[at]!;
              const q = points[next]!;
              direction.set(q.x - here.x, 0, q.z - here.z);
              if (direction.lengthSq() > 1e-9) aim(direction.normalize(), quaternion);
              stretch.set((lanes - 1) * ribbon + wire * 2 + 0.1, 0.09, 0.16);
              matrix.compose(middle.copy(here).setY(here.y + 0.045), quaternion, stretch);
              plugs.setMatrixAt(plug++, matrix);
            }
          }
          const run = points.slice(i, end + 1);
          for (let lane = 0; lane < lanes; lane++) {
            const moved = offsetPath(run, (lane - (lanes - 1) / 2) * ribbon);
            const red_ = first && lane === 0;
            for (let k = 0; k < moved.length - 1; k++) {
              if (red_) put(first, red++, moved[k]!, moved[k + 1]!, wire, wire, wire * 0.6, wire);
              else put(cable, tube++, moved[k]!, moved[k + 1]!, wire, wire, wire * 0.6, wire);
            }
          }
          i = end;
          continue;
        }
        while (end < segments && onBoard(end)) end++;
        const run = rounded(points.slice(i, end + 1), BEND);
        for (let lane = 0; lane < lanes; lane++) {
          const moved = offsetPath(run, (lane - (lanes - 1) / 2) * pitch);
          // A pad in the link's colour where a lane starts or ends on a board.
          for (const [atEnd, k] of [[i === 0, 0], [end === segments, moved.length - 1]] as const) {
            if (!atEnd || pad >= LANES * 2) continue;
            const q = moved[k === 0 ? 1 : k - 1]!;
            direction.subVectors(moved[k]!, q).setY(0);
            if (direction.lengthSq() > 1e-9) aim(direction.normalize(), quaternion);
            // The leg straddles the part's edge: out over the board, and in to the body. Its foot, in the link's colour, is on the board side.
            const wide = Math.max(PIN.width, width * 1.5);
            stretch.set(wide, PIN.height, PIN.out + PIN.in);
            matrix.compose(middle.copy(moved[k]!).addScaledVector(direction, (PIN.in - PIN.out) / 2).setY(moved[k]!.y + PIN.height / 2), quaternion, stretch);
            pins.setMatrixAt(pad, matrix);
            stretch.set(wide * 1.25, height * 1.3, PIN.foot);
            matrix.compose(middle.copy(moved[k]!).addScaledVector(direction, -(PIN.out + PIN.foot / 2)).setY(moved[k]!.y + height * 0.65), quaternion, stretch);
            pads.setMatrixAt(pad++, matrix);
          }
          if (pen) {
            pen.lane(moved, width, height);
          } else if (dashed) {
            for (const [a, b] of dashesOf(moved)) pieces.push([a, b, 0]);
          } else {
            for (let k = 0; k < moved.length - 1; k++) pieces.push([moved[k]!, moved[k + 1]!, moved.length > 2 ? width * 0.5 : 0]);
          }
        }
        i = end;
      }
      if (pieces.length > strips.instanceMatrix.count) {
        // A long or very bendy path: grow the mesh rather than drop copper.
        object.remove(strips);
        strips.dispose();
        strips = make(FLAT, copper, Math.ceil(pieces.length * 1.5));
      }
      if (tinned) strips.material = points[points.length - 1]!.x < points[0]!.x - FEEDBACK.from ? tinned : copper;
      for (const [a, b, extra] of pieces) put(strips, strip++, a, b, width, height, extra, height / 2);
      for (const [mesh, count] of [[strips, strip], [cable, tube], [first, red], [plugs, plug], [pads, pad], [pins, pad]] as const) {
        if (!mesh) continue;
        mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
      }
      pen?.finish();
      if (arrow) {
        const end = points[points.length - 1]!;
        direction.subVectors(end, points[points.length - 2]!);
        direction.y = 0;
        if (direction.lengthSq() < 1e-9) direction.set(0, 0, 1);
        arrow.position.copy(end).setY(end.y + height);
        aim(direction.normalize(), arrow.quaternion);
      }
    };

    return {
      object,
      setPath,
      setEnds: (from, to) => setPath([from.clone(), to.clone()]),
      pointAt: (t, target) => pointAlong(points, along, t, target),
    };
  },
};
