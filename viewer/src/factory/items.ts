// More of the factory's parts: the second proposal for each kind of single
// item, so every kind has a choice on the tuner page (round 16).
//
//   gatehouse  an interface: a gatehouse booth with a barrier arm per lane.
//   container  an outside service: a shipping container on twist-locks, its
//              doors to the building, a yellow placard per group of callers.
//   notices    a document or config: a notice board on legs, one sheet per page.
//   arm        a job: a robot arm on a plinth; it swings once per run when a
//              run rate is known, else it stands still.
//   bin        a symbol: an open-fronted parts bin; public ones carry a yellow label.
//   totes      a table: a stack of totes on a dolly, one per step of its height.
//   worker     a person: today's cut-out with a hard hat and a walkway ring.
//   sorter     a hub: a round sorter, trays running round a ring, a chute per
//              connection; it runs as fast as the hub dispatches.
//
// Sizes come from the skin as `w`, `h`, `d` (factory/parts.ts), except the
// worker and the sorter, which keep the core shape's own params so their room
// does not change.
import * as THREE from "three";
import { at, group, halo } from "../shapes/kit";
import { figure } from "../shapes/core/figure";
import { flag, num, str, type NodeShape, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { bodyOf, boxes, clampInt, LAMPS, mesh, own, plain, SAFETY, sized, STEEL, STEEL_DARK, type Box } from "./kit";

const glowOf = (p: Params) => halo(new THREE.BoxGeometry(...sized(p)), p);
const INK = "#0b0f14";

export const gatehouse: NodeShape = {
  category: "node",
  bounds: (p) => sized(p, 1.5, 1, 0.45),
  build(p, ctx) {
    const [w, h, d] = sized(p, 1.5, 1, 0.45);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const lanes = clampInt(num(p, "lanes", 1), 1, 6);
    const out = group(glowOf(p));
    // The booth at the left end: pale walls, a window band in the interface's colour, a dark roof that overhangs.
    const bw = Math.min(w * 0.3, 0.55);
    const bx = -w / 2 + bw / 2;
    const bh = h * 0.78;
    out.add(mesh(boxes([[bw, bh, d * 0.8, bx, floor + bh / 2, 0]]), plain(p, ctx, mixHex("#c9ced6", color, 0.15)), true));
    out.add(mesh(boxes([[bw * 1.02, bh * 0.22, d * 0.82, bx, floor + bh * 0.68, 0]]), own(p, ctx, color, 0.45)));
    out.add(mesh(boxes([[bw * 1.25, 0.04, d * 1.05, bx, floor + bh + 0.02, 0]]), plain(p, ctx, STEEL_DARK)));
    // A kerbed island under the booth and the posts, and an arm across each lane, striped yellow and black.
    const lane = (w - bw) / lanes;
    const armY = floor + h * 0.42;
    const dark: Box[] = [[w, 0.03, d * 0.3, 0, floor + 0.015, -d * 0.32]];
    const yellow: Box[] = [];
    const black: Box[] = [];
    for (let i = 0; i < lanes; i++) {
      const x0 = -w / 2 + bw + lane * i;
      dark.push([0.06, h * 0.46, 0.06, x0 + 0.05, floor + h * 0.23, -d * 0.32]);
      const seg = (lane * 0.86) / 6;
      for (let s = 0; s < 6; s++) (s % 2 ? black : yellow).push([seg, 0.035, 0.035, x0 + 0.08 + seg * (s + 0.5), armY, -d * 0.32]);
      // The lane's painted stop line.
      yellow.push([lane * 0.8, 0.006, 0.03, x0 + lane / 2, floor + 0.003, d * 0.3]);
    }
    out.add(mesh(boxes(dark), plain(p, ctx, STEEL_DARK)));
    out.add(mesh(boxes(yellow), plain(p, ctx, SAFETY)));
    out.add(mesh(boxes(black), plain(p, ctx, "#15181d")));
    return out;
  },
};

export const container: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const out = group(glowOf(p));
    const lift = 0.04;
    const ch = h * 0.92 - lift;
    const cy = floor + lift + ch / 2;
    // The box in the service's colour, ribs down both long sides, corner castings, doors at the end facing the building (-x).
    out.add(mesh(boxes([[w * 0.98, ch, d * 0.94, 0, cy, 0]]), own(p, ctx, color, 0.05), true));
    const ribs: Box[] = [];
    const n = clampInt(w / 0.12, 6, 24);
    for (let i = 1; i < n; i++) {
      const x = -w * 0.49 + (w * 0.98 * i) / n;
      ribs.push([0.025, ch * 0.92, d * 0.98, x, cy, 0]);
    }
    out.add(mesh(boxes(ribs), plain(p, ctx, mixHex(color, INK, 0.3))));
    const corners: Box[] = [];
    for (const x of [-w * 0.49 + 0.03, w * 0.49 - 0.03]) for (const z of [-d * 0.47 + 0.03, d * 0.47 - 0.03]) for (const y of [floor + lift + 0.03, floor + lift + ch - 0.03]) corners.push([0.07, 0.07, 0.07, x, y, z]);
    for (const x of [-w * 0.4, w * 0.4]) for (const z of [-d * 0.4, d * 0.4]) corners.push([0.06, lift, 0.06, x, floor + lift / 2, z]);
    out.add(mesh(boxes(corners), plain(p, ctx, STEEL_DARK)));
    const bars: Box[] = [];
    for (const z of [-d * 0.33, -d * 0.12, d * 0.12, d * 0.33]) bars.push([0.02, ch * 0.9, 0.018, -w * 0.49 - 0.012, cy, z]);
    out.add(mesh(boxes(bars), plain(p, ctx, STEEL)));
    // Callers: a yellow placard on the side per group of callers, up to four.
    const callers = clampInt(num(p, "callers", 0), 0, 4);
    if (callers) {
      const plates: Box[] = [];
      for (let i = 0; i < callers; i++) plates.push([0.14, 0.14, d * 0.98 + 0.02, w * 0.3 - i * 0.2, cy + ch * 0.15, 0]);
      out.add(mesh(boxes(plates), plain(p, ctx, SAFETY)));
    }
    return out;
  },
};

export const board: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const pages = clampInt(num(p, "pages", 3), 1, 6);
    const out = group(glowOf(p));
    // Two legs on feet, a dark board framed in the document's colour, facing the front (+z).
    const bh = h * 0.6;
    const by = floor + h - bh / 2 - 0.02;
    const legs: Box[] = [];
    for (const x of [-w * 0.44, w * 0.44]) legs.push([0.04, h, 0.04, x, 0, 0], [0.05, 0.03, d * 0.7, x, floor + 0.015, 0]);
    out.add(mesh(boxes(legs), plain(p, ctx, STEEL_DARK)));
    out.add(mesh(boxes([[w * 0.84, bh, 0.03, 0, by, 0.01]]), plain(p, ctx, "#262c35"), true));
    const f = 0.03;
    out.add(mesh(boxes([[w * 0.88, f, 0.05, 0, by + bh / 2, 0.01], [w * 0.88, f, 0.05, 0, by - bh / 2, 0.01], [f, bh, 0.05, -w * 0.43, by, 0.01], [f, bh, 0.05, w * 0.43, by, 0.01]]), own(p, ctx, color, 0.3)));
    // A sheet per page, each with a strip of colour at its head.
    const cols = Math.min(3, pages);
    const rows = Math.ceil(pages / cols);
    const sw = (w * 0.76) / cols;
    const sh = (bh * 0.84) / rows;
    const sheets: Box[] = [];
    const heads: Box[] = [];
    for (let i = 0; i < pages; i++) {
      const x = -w * 0.38 + sw * ((i % cols) + 0.5);
      const y = by + bh * 0.42 - sh * (Math.floor(i / cols) + 0.5);
      sheets.push([sw * 0.8, sh * 0.82, 0.01, x, y, 0.032]);
      heads.push([sw * 0.8, sh * 0.14, 0.012, x, y + sh * 0.34, 0.034]);
    }
    out.add(mesh(boxes(sheets), plain(p, ctx, "#dfe4ea", 0.1)));
    out.add(mesh(boxes(heads), own(p, ctx, color, 0.3)));
    return out;
  },
};

export const arm: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const rate = Math.max(0, num(p, "pulse_rate", 0));
    const out = group(glowOf(p));
    const s = Math.min(h, Math.max(w, d) * 1.1, 1);
    const t = Math.max(0.05, s * 0.09);
    const body = own(p, ctx, bodyOf(p, ctx));
    const dark = plain(p, ctx, STEEL_DARK);
    // A plinth, a round base in the job's colour, and a lamp on it that is lit while the job runs.
    out.add(mesh(boxes([[w * 0.8, 0.04, d * 0.8, 0, floor + 0.02, 0]]), dark));
    const baseH = s * 0.14;
    out.add(at(mesh(new THREE.CylinderGeometry(s * 0.17, s * 0.2, baseH, 20), own(p, ctx, color, 0.15), true), 0, floor + 0.04 + baseH / 2, 0));
    out.add(mesh(boxes([[0.05, 0.05, 0.05, s * 0.15, floor + 0.04 + baseH + 0.025, s * 0.1]]), plain(p, ctx, rate > 0 ? LAMPS.warn : mixHex(LAMPS.warn, INK, 0.5), 0.6)));
    // The arm: it turns on the base, leans at the shoulder, bends at the elbow, and ends in a gripper.
    const yaw = new THREE.Group();
    yaw.position.set(0, floor + 0.04 + baseH, 0);
    out.add(yaw);
    const joint = new THREE.CylinderGeometry(t * 0.75, t * 0.75, t * 1.5, 14).rotateX(Math.PI / 2);
    const shoulder = new THREE.Group();
    shoulder.position.y = t * 0.6;
    shoulder.rotation.z = -0.3;
    yaw.add(shoulder);
    shoulder.add(mesh(joint, dark));
    const upper = s * 0.42;
    shoulder.add(at(mesh(new THREE.BoxGeometry(t, upper, t), body, true), 0, upper / 2, 0));
    const elbow = new THREE.Group();
    elbow.position.y = upper;
    elbow.rotation.z = 1.5;
    shoulder.add(elbow);
    elbow.add(mesh(joint, dark));
    const fore = s * 0.34;
    elbow.add(at(mesh(new THREE.BoxGeometry(t * 0.8, fore, t * 0.8), body, true), 0, fore / 2, 0));
    elbow.add(mesh(boxes([[t * 1.4, t * 0.4, t * 1.1, 0, fore + t * 0.2, 0], [t * 0.2, t * 0.7, t * 0.6, -t * 0.55, fore + t * 0.7, 0], [t * 0.2, t * 0.7, t * 0.6, t * 0.55, fore + t * 0.7, 0]]), plain(p, ctx, STEEL_DARK)));
    // One pick and place per run: swing over, dip, swing back. Still when the run rate is unknown.
    if (rate > 0) {
      out.userData.tick = (time: number) => {
        const beat = (time * rate) % 1;
        const swing = Math.sin(beat * Math.PI * 2);
        yaw.rotation.y = swing * 1.1;
        elbow.rotation.z = 1.5 + Math.max(0, Math.sin(beat * Math.PI * 4)) * 0.25;
      };
    }
    return out;
  },
};

export const bin: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const out = group(glowOf(p));
    // An open-fronted bin: tall at the back, low at the front so you can reach in.
    const wall = Math.min(0.03, w * 0.08);
    const front = h * 0.45;
    const shell: Box[] = [
      [w, wall, d, 0, floor + wall / 2, 0],
      [w, h, wall, 0, 0, -d / 2 + wall / 2],
      [w, front, wall, 0, floor + front / 2, d / 2 - wall / 2],
      [wall, h, d * 0.5, -w / 2 + wall / 2, 0, -d * 0.25],
      [wall, h, d * 0.5, w / 2 - wall / 2, 0, -d * 0.25],
      [wall, h * 0.72, d * 0.5, -w / 2 + wall / 2, floor + h * 0.36, d * 0.25],
      [wall, h * 0.72, d * 0.5, w / 2 - wall / 2, floor + h * 0.36, d * 0.25],
    ];
    out.add(mesh(boxes(shell), own(p, ctx, color, 0.1), true));
    // What is in it, and a label on the front lip: yellow when the symbol is public.
    const bits: Box[] = [];
    for (let i = 0; i < 3; i++) bits.push([w * 0.22, h * 0.25, d * 0.22, -w * 0.25 + w * 0.25 * i, floor + wall + h * 0.125, -d * 0.05 + (i % 2) * d * 0.15]);
    out.add(mesh(boxes(bits), plain(p, ctx, STEEL)));
    out.add(mesh(boxes([[w * 0.5, front * 0.4, 0.008, 0, floor + front * 0.55, d / 2 + 0.004]]), plain(p, ctx, flag(p, "public") ? SAFETY : "#dfe4ea", 0.1)));
    return out;
  },
};

export const totes: NodeShape = {
  category: "node",
  bounds: (p) => sized(p),
  build(p, ctx) {
    const [w, h, d] = sized(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const out = group(glowOf(p));
    // A dolly on four casters, and a stack of totes on it: one per step of the table's height.
    const dolly = 0.07;
    const wheels: Box[] = [];
    for (const x of [-w * 0.38, w * 0.38]) for (const z of [-d * 0.38, d * 0.38]) wheels.push([0.05, 0.04, 0.05, x, floor + 0.02, z]);
    out.add(mesh(boxes([[w * 0.9, 0.03, d * 0.9, 0, floor + dolly - 0.015, 0], ...wheels]), plain(p, ctx, STEEL_DARK)));
    const n = clampInt((h - dolly) / 0.2, 1, 6);
    const step = (h - dolly) / n;
    const bodies: Box[] = [];
    const rims: Box[] = [];
    const labels: Box[] = [];
    for (let i = 0; i < n; i++) {
      const y = floor + dolly + step * i;
      bodies.push([w * 0.84, step * 0.88, d * 0.84, 0, y + step * 0.44, 0]);
      rims.push([w * 0.88, step * 0.12, d * 0.88, 0, y + step * 0.88, 0]);
      labels.push([w * 0.3, step * 0.3, 0.008, 0, y + step * 0.45, d * 0.42 + 0.004]);
    }
    out.add(mesh(boxes(bodies), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes(rims), own(p, ctx, color, 0.25)));
    out.add(mesh(boxes(labels), plain(p, ctx, "#dfe4ea", 0.1)));
    return out;
  },
};

export const worker: NodeShape = {
  category: "node",
  bounds: (p) => figure.bounds(p),
  build(p, ctx) {
    const h = num(p, "height", 1.6);
    const out = figure.build(p, ctx);
    // A hard hat over the head (round, so it needs no turning) and a yellow walkway ring round the base.
    const head = -h / 2 + 0.8 * h;
    const hat = plain(p, ctx, SAFETY, 0.15);
    out.add(at(mesh(new THREE.SphereGeometry(h * 0.115, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), hat), 0, head + h * 0.06, 0));
    out.add(at(mesh(new THREE.CylinderGeometry(h * 0.15, h * 0.15, h * 0.01, 20), hat), 0, head + h * 0.065, 0));
    const ring = new THREE.RingGeometry(h * 0.3, h * 0.33, 32).rotateX(-Math.PI / 2);
    out.add(at(mesh(ring, plain(p, ctx, SAFETY)), 0, -h / 2 + 0.003, 0));
    return out;
  },
};

export const sorter: NodeShape = {
  category: "node",
  bounds: (p) => {
    const s = num(p, "size", 1);
    return [s * 1.8, s * 0.36, s * 1.8];
  },
  build(p, ctx) {
    const s = num(p, "size", 1);
    const spokes = Math.max(3, Math.round(num(p, "spokes", 6)));
    const speed = num(p, "speed", 0);
    const color = str(p, "color", "#888888");
    const bottom = -s * 0.18;
    const out = group(halo(new THREE.CylinderGeometry(s * 0.9, s * 0.9, s * 0.36, 32), p) ?? new THREE.Group());
    // A dark deck, a ring track round it, and the control column in the hub's colour.
    out.add(at(mesh(new THREE.CylinderGeometry(s * 0.5, s * 0.54, s * 0.12, 40), plain(p, ctx, STEEL_DARK), true), 0, bottom + s * 0.06, 0));
    out.add(at(mesh(new THREE.TorusGeometry(s * 0.64, s * 0.05, 8, 56).rotateX(Math.PI / 2), plain(p, ctx, STEEL)), 0, bottom + s * 0.14, 0));
    out.add(at(mesh(new THREE.CylinderGeometry(s * 0.14, s * 0.16, s * 0.3, 20), own(p, ctx, color, 0.3), true), 0, bottom + s * 0.15, 0));
    // A chute out per connection, sloping down to the floor, with a yellow lip.
    const chute = new THREE.Group();
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2;
      const c = at(mesh(boxes([[s * 0.22, s * 0.02, s * 0.16, 0, 0, 0]]), plain(p, ctx, STEEL)), Math.cos(a) * s * 0.79, bottom + s * 0.08, Math.sin(a) * s * 0.79);
      c.rotation.set(0, -a, -0.35);
      chute.add(c);
      const l = at(mesh(boxes([[s * 0.03, s * 0.04, s * 0.17, 0, 0, 0]]), plain(p, ctx, SAFETY)), Math.cos(a) * s * 0.89, bottom + s * 0.04, Math.sin(a) * s * 0.89);
      l.rotation.y = -a;
      chute.add(l);
    }
    out.add(chute);
    // Trays riding the ring, lit in the hub's colour; they run as fast as the hub dispatches.
    const trays = new THREE.Group();
    trays.position.y = bottom + s * 0.2;
    const n = Math.max(8, spokes * 2);
    const tray: Box[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      tray.push([s * 0.09, s * 0.03, s * 0.09, Math.cos(a) * s * 0.64, 0, Math.sin(a) * s * 0.64]);
    }
    trays.add(mesh(boxes(tray), own(p, ctx, mixHex(color, "#ffffff", 0.3), 0.6)));
    out.add(trays);
    // Still unless something measured how fast it dispatches (live data sets `speed`).
    if (speed > 0)
      out.userData.tick = (time: number) => {
        trays.rotation.y = -time * speed * 0.6;
      };
    return out;
  },
};
