// The factory's twins of the circuit's role parts (shape library round 21,
// the review's factory picks). Each reads the same params as its circuit twin in
// circuit/roles.ts (same data, same facts drawn) and is made from the
// factory's own kit: painted steel, safety yellow, concrete, stack-light
// lamps. Moving parts use the same motion hook (`moves`), so live traffic
// drives both layouts alike (live/beats.ts).
//
// Names are printed by the factory's marking layer (factory/signs.ts) or the
// name pin, so a part does not stencil its own.
import * as THREE from "three";
import { at, group } from "../shapes/kit";
import { flag, num, str, type BuildContext, type NodeShape, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { moves, SENS } from "../circuit/roles";
import { printed } from "../circuit/print";
import { bodyOf, boxes, CONCRETE, LAMPS, mesh, own, plain, ring, SAFETY, STEEL, STEEL_DARK, type Box } from "./kit";
import { machine } from "./parts";
import { heroDesign, styleOf, type Hero, type Palette } from "../shapes/heroStyles";

/** The factory's materials for the further designs of a special part: a concrete pad, steel, safety marks. */
export const FACTORY_PALETTE: Palette = {
  base: CONCRETE,
  metal: STEEL,
  metal2: STEEL_DARK,
  ink: "#0b0d10",
  body: (p, ctx) => own(p, ctx, bodyOf(p, ctx)),
  bodyDark: (p, ctx) => own(p, ctx, mixHex(bodyOf(p, ctx), STEEL_DARK, 0.5)),
};
const designed = (hero: Hero, p: Params, ctx: BuildContext, size: [number, number, number]) => heroDesign(hero, styleOf(hero, p), p, ctx, size, FACTORY_PALETTE);

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
const INK = "#0b0f14";
const setOpacity = (m: THREE.Mesh, v: number) => ((m.material as THREE.MeshBasicMaterial).opacity = v);

function lamp(geometry: THREE.BufferGeometry, color: string, opacity: number, ctx: BuildContext): THREE.Mesh {
  const m = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: ctx.theme.dark ? THREE.AdditiveBlending : THREE.NormalBlending }));
  m.userData.decoration = true;
  return m;
}
const passColor = (v: number) => (v > 0.7 ? LAMPS.good : v > 0.4 ? LAMPS.warn : LAMPS.bad);
/** Names are printed by the marking layer or the pin (see the head of this file). */
function stencil(_p: Params, _w: number, _d: number, _y: number, _z = 0, _color = ""): THREE.Object3D {
  return new THREE.Group();
}
/** Today's factory machine at a size, with whatever params ride along. */
function base(p: Params, ctx: BuildContext, w: number, h: number, d: number): THREE.Object3D {
  return machine.build({ ...p, w, h, d }, ctx);
}

export const f_pogo: NodeShape = {
  category: "node",
  bounds: () => [1.5, 0.9, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 3), 1, 12);
    const level = num(p, "level", -1);
    const out = group();
    // Belt bed with rails, running through.
    out.add(mesh(boxes([[w, 0.16, 0.34, 0, floor + 0.08, 0]]), plain(p, ctx, "#1d2127"), true));
    out.add(mesh(boxes([[w, 0.04, 0.03, 0, floor + 0.18, 0.17], [w, 0.04, 0.03, 0, floor + 0.18, -0.17]]), plain(p, ctx, STEEL)));
    // Gantry: two legs each side and a beam in the suite's colour.
    const legs: Box[] = [];
    for (const sz of [-1, 1]) legs.push([0.06, h - 0.1, 0.06, -0.3, floor + (h - 0.1) / 2, sz * d * 0.4], [0.06, h - 0.1, 0.06, 0.3, floor + (h - 0.1) / 2, sz * d * 0.4]);
    out.add(mesh(boxes(legs), plain(p, ctx, SAFETY)));
    out.add(mesh(boxes([[0.7, 0.1, d * 0.86, 0, floor + h - 0.08, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
    // A probe head over the belt.
    out.add(mesh(boxes([[0.14, 0.2, 0.14, 0, floor + h - 0.23, 0]]), plain(p, ctx, STEEL_DARK)));
    // One lamp per suite along the beam's front.
    const pass = level < 0 ? -1 : Math.round(level * n);
    const pitch = Math.min(0.08, (d * 0.8) / n);
    for (let i = 0; i < n; i++) {
      const c = pass < 0 ? mixHex(LAMPS.good, INK, 0.6) : i < pass ? LAMPS.good : LAMPS.bad;
      out.add(at(lamp(new THREE.BoxGeometry(0.05, 0.05, pitch * 0.7), c, pass < 0 ? 0.5 : 1, ctx), 0.37, floor + h - 0.08, (i - (n - 1) / 2) * pitch));
    }
    out.add(stencil(p, 0.6, 0.14, floor + h - 0.025));
    return out;
  },
};

export const f_jtag: NodeShape = {
  category: "node",
  bounds: () => [1.4, 1.1, 0.9],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 3), 1, 12);
    const level = num(p, "level", -1);
    const rate = Math.max(0, num(p, "rate", 0));
    const op = num(p, "opacity", 1);
    const out = group();
    out.add(mesh(boxes([[w, 0.04, d, 0, floor + 0.02, 0]]), plain(p, ctx, CONCRETE), true));
    // Bench and pegboard.
    out.add(mesh(boxes([[w * 0.85, 0.06, d * 0.45, 0, floor + 0.45, -d * 0.18], [0.05, 0.42, 0.05, -w * 0.38, floor + 0.23, -d * 0.18], [0.05, 0.42, 0.05, w * 0.38, floor + 0.23, -d * 0.18]]), plain(p, ctx, STEEL_DARK)));
    out.add(mesh(boxes([[w * 0.85, 0.5, 0.04, 0, floor + 0.78, -d * 0.42]]), own(p, ctx, bodyOf(p, ctx)), true));
    const tools: Box[] = [];
    const pitch = (w * 0.75) / n;
    for (let i = 0; i < n; i++) {
      const x = -w * 0.375 + pitch * (i + 0.5);
      tools.push(i % 2 ? [pitch * 0.25, 0.28, 0.03, x, floor + 0.78, -d * 0.39] : [pitch * 0.5, 0.06, 0.03, x, floor + 0.86, -d * 0.39], [0.02, 0.2, 0.03, x, floor + 0.72, -d * 0.39]);
    }
    out.add(mesh(boxes(tools), plain(p, ctx, str(p, "color", "#888888"), 0.2)));
    // Cage: corner posts and top rails, see-through mesh.
    const cage: Box[] = [...ring(w, d, 0.03, 0.03, floor + h - 0.015)];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) cage.push([0.04, h, 0.04, sx * (w / 2 - 0.02), 0, sz * (d / 2 - 0.02)]);
    out.add(mesh(boxes(cage), plain(p, ctx, SAFETY)));
    out.add(at(new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, h - 0.1, 0.01), ctx.finish("wireframe", STEEL, op * 0.5).fill), 0, 0, d / 2 - 0.02));
    // The beacon.
    const lc = level < 0 ? LAMPS.warn : passColor(level);
    out.add(mesh(boxes([[0.06, 0.06, 0.06, w / 2 - 0.05, floor + h + 0.03, -d / 2 + 0.05]]), plain(p, ctx, STEEL_DARK)));
    const b = lamp(new THREE.CylinderGeometry(0.05, 0.05, 0.09, 14), lc, level < 0 && !rate ? 0.12 : op, ctx);
    out.add(at(b, w / 2 - 0.05, floor + h + 0.1, -d / 2 + 0.05));
    moves(out, { rate, beat: (ph) => setOpacity(b, (ph < 0.2 ? 1 : 0.15) * op) });
    out.add(stencil(p, w * 0.7, 0.14, floor + 0.485, -d * 0.05));
    return out;
  },
};

export const f_dip: NodeShape = {
  category: "node",
  bounds: () => [1.3, 1.0, 0.6],
  build(p, ctx) {
    const [w, h] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 4), 1, 16);
    const mask = num(p, "on", -1);
    const out = group();
    out.add(mesh(boxes([[0.5, 0.04, 0.4, 0, floor + 0.02, 0], [0.08, 0.5, 0.08, 0, floor + 0.25, 0]]), plain(p, ctx, STEEL_DARK)));
    const panel = new THREE.Group();
    panel.position.set(0, floor + 0.72, 0);
    panel.rotation.x = -0.5;
    panel.add(mesh(new THREE.BoxGeometry(w, 0.45, 0.08), own(p, ctx, bodyOf(p, ctx)), true));
    const pitch = Math.min(0.12, (w - 0.16) / n);
    const lev: Box[] = [];
    const leds: Box[] = [];
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * pitch;
      const on = mask >= 0 && ((mask >> i) & 1) === 1;
      lev.push([pitch * 0.35, 0.16, 0.03, x, on ? 0.06 : -0.06, 0.07]);
      leds.push([pitch * 0.4, 0.04, 0.02, x, 0.17, 0.05]);
      if (on) panel.add(at(lamp(new THREE.BoxGeometry(pitch * 0.4, 0.04, 0.02), LAMPS.good, 1, ctx), x, 0.17, 0.06));
    }
    panel.add(mesh(boxes(lev), plain(p, ctx, mask < 0 ? STEEL : "#e8ecf2")));
    panel.add(mesh(boxes(leds), plain(p, ctx, mixHex(LAMPS.good, INK, 0.7))));
    out.add(panel);
    out.add(stencil(p, w * 0.7, 0.12, floor + 0.042, 0.13));
    return out;
  },
};

export const f_oled: NodeShape = {
  category: "node",
  bounds: () => [1.5, 1.0, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 4), 1, 16);
    const rate = Math.max(0, num(p, "rate", 0));
    const op = num(p, "opacity", 1);
    const color = str(p, "color", "#888888");
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0], [w, 0.12, d, 0, floor + h - 0.06, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes([[0.05, h - 0.18, 0.05, -w / 2 + 0.03, 0, d / 2 - 0.03], [0.05, h - 0.18, 0.05, w / 2 - 0.03, 0, d / 2 - 0.03], [w, h - 0.18, 0.04, 0, 0, -d / 2 + 0.02]]), plain(p, ctx, STEEL_DARK)));
    const cols = Math.min(n, n > 8 ? 6 : 4);
    const rows = Math.ceil(n / cols);
    const cw = (w - 0.2) / cols;
    const ch = (h - 0.36) / rows;
    const panes = new THREE.Group();
    const screens: Box[] = [];
    for (let i = 0; i < n; i++) screens.push([cw * 0.82, ch * 0.75, 0.01, -w / 2 + 0.1 + cw * ((i % cols) + 0.5), floor + 0.12 + ch * (rows - Math.floor(i / cols) - 0.5), d / 2 - 0.02]);
    const lit = lamp(boxes(screens), mixHex(color, "#ffffff", 0.35), op * 0.55, ctx);
    panes.add(lit);
    out.add(panes);
    out.add(at(new THREE.Mesh(new THREE.BoxGeometry(w - 0.06, h - 0.18, 0.015), ctx.finish("solid", "#bfe3ff", op * 0.16).fill), 0, 0, d / 2));
    moves(out, { rate, beat: (ph) => setOpacity(lit, op * (0.4 + 0.5 * Math.max(0, 1 - ph * 2.5))) });
    out.add(stencil(p, w * 0.7, 0.16, floor + h + 0.002));
    return out;
  },
};

export const f_opto: NodeShape = {
  category: "node",
  bounds: () => [1.5, 1.0, 0.8],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 2), 1, 8);
    const rate = Math.max(0, num(p, "rate", 0));
    const op = num(p, "opacity", 1);
    const out = group();
    out.add(mesh(boxes([[w, h, 0.12, 0, 0, -d / 2 + 0.06]]), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes([[w, 0.12, d, 0, floor + 0.06, 0]]), plain(p, ctx, CONCRETE), true));
    const pitch = (w - 0.1) / n;
    const doors: Box[] = [];
    const bump: Box[] = [];
    const lamps: THREE.Mesh[] = [];
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 0.05 + pitch * (i + 0.5);
      doors.push([pitch * 0.78, h * 0.62, 0.02, x, floor + 0.12 + h * 0.31, -d / 2 + 0.13]);
      for (let s = 0; s < 6; s++) doors.push([pitch * 0.78, 0.008, 0.024, x, floor + 0.15 + s * h * 0.1, -d / 2 + 0.135]);
      bump.push([pitch * 0.7, 0.05, 0.04, x, floor + 0.1, -d / 2 + 0.16]);
      const l = lamp(new THREE.BoxGeometry(0.06, 0.04, 0.03), LAMPS.good, rate > 0 ? op : 0.12, ctx);
      out.add(at(l, x, floor + 0.12 + h * 0.67, -d / 2 + 0.14));
      lamps.push(l);
    }
    out.add(mesh(boxes(doors), plain(p, ctx, "#9aa3ae")));
    out.add(mesh(boxes(bump), plain(p, ctx, SAFETY)));
    moves(out, { rate, beat: (ph, live) => lamps.forEach((b, i) => { const q = live ? ph - i * 0.06 : (ph + i * 0.37) % 1; setOpacity(b, (q >= 0 && q < 0.25 ? 1 : 0.12) * op); }) });
    out.add(stencil(p, w * 0.7, 0.14, floor + h + 0.002, -d / 2 + 0.06));
    return out;
  },
};

export const f_passives: NodeShape = {
  category: "node",
  bounds: () => [1.5, 0.7, 0.8],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 6), 1, 24);
    const pub = Math.round(Math.max(0, Math.min(1, num(p, "level", 0))) * n);
    const out = group();
    const shelf: Box[] = [[w, 0.04, d, 0, floor + 0.3, 0], [w, 0.04, d, 0, floor + 0.02, 0]];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) shelf.push([0.04, 0.34, 0.04, sx * (w / 2 - 0.02), floor + 0.17, sz * (d / 2 - 0.02)]);
    out.add(mesh(boxes(shelf), plain(p, ctx, STEEL_DARK)));
    const cols = Math.ceil(n / 2);
    const pitch = (w - 0.1) / cols;
    const molds: Box[] = [];
    const yell: Box[] = [];
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 0.05 + pitch * ((i % cols) + 0.5);
      const z = Math.floor(i / cols) ? d * 0.2 : -d * 0.2;
      (i < pub ? yell : molds).push([pitch * 0.8, 0.14, d * 0.32, x, floor + 0.39, z]);
    }
    if (molds.length) out.add(mesh(boxes(molds), own(p, ctx, bodyOf(p, ctx)), true));
    if (yell.length) out.add(mesh(boxes(yell), plain(p, ctx, SAFETY)));
    out.add(stencil(p, w * 0.6, 0.12, floor + 0.042, d * 0.3));
    return out;
  },
};

export const f_relay: NodeShape = {
  category: "node",
  bounds: () => [1.0, 1.4, 0.8],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const rate = Math.max(0, num(p, "rate", 0));
    const op = num(p, "opacity", 1);
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0], [0.5, 0.12, 0.5, 0, floor + 0.12, 0]]), plain(p, ctx, STEEL_DARK), true));
    out.add(mesh(boxes([[0.07, h - 0.06, 0.07, -0.3, floor + 0.06 + (h - 0.06) / 2, 0], [0.07, h - 0.06, 0.07, 0.3, floor + 0.06 + (h - 0.06) / 2, 0], [0.7, 0.1, 0.16, 0, floor + h - 0.05, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
    const hammer = mesh(boxes([[0.36, 0.26, 0.3, 0, 0, 0]]), plain(p, ctx, SAFETY), true);
    const up = floor + h - 0.3;
    hammer.position.set(0, up, 0);
    out.add(hammer);
    const spark = lamp(new THREE.SphereGeometry(0.07, 10, 8), "#ffd27a", 0, ctx);
    out.add(at(spark, 0, floor + 0.2, 0.2));
    moves(out, { rate, beat: (ph) => {
      const on = ph < 0.3;
      hammer.position.y = on ? floor + 0.31 : up;
      setOpacity(spark, on ? op : 0);
    } });
    out.add(stencil(p, w * 0.8, 0.12, floor + 0.062, d * 0.36));
    return out;
  },
};

export const f_dial: NodeShape = {
  category: "node",
  bounds: () => [1.0, 1.2, 0.6],
  build(p, ctx) {
    const [w, h] = this.bounds(p);
    const floor = -h / 2;
    const level = num(p, "level", -1);
    const out = group();
    out.add(mesh(boxes([[0.4, 0.04, 0.4, 0, floor + 0.02, 0]]), plain(p, ctx, STEEL_DARK)));
    out.add(at(mesh(new THREE.CylinderGeometry(0.06, 0.06, h * 0.55, 12), own(p, ctx, str(p, "color", "#888888"), 0.2), true), 0, floor + h * 0.28, 0));
    const R = Math.min(w, h) * 0.38;
    const face = new THREE.Group();
    face.position.set(0, floor + h - R - 0.02, 0.02);
    face.add(mesh(new THREE.CylinderGeometry(R, R, 0.1, 32).rotateX(Math.PI / 2), plain(p, ctx, STEEL), true));
    face.add(at(mesh(new THREE.CircleGeometry(R * 0.88, 32), plain(p, ctx, "#f1efe6")), 0, 0, 0.051));
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * (1.25 - i * 0.15);
      const c = i < 6 ? LAMPS.good : i < 8 ? LAMPS.warn : LAMPS.bad;
      const t = mesh(new THREE.BoxGeometry(0.02, R * 0.16, 0.005), plain(p, ctx, c));
      t.rotation.z = a - Math.PI / 2;
      face.add(at(t, Math.cos(a) * R * 0.72, Math.sin(a) * R * 0.72, 0.054));
    }
    const needle = mesh(new THREE.BoxGeometry(0.018, R * 0.75, 0.006), plain(p, ctx, level < 0 ? "#8b93a3" : "#d23b3b"));
    needle.geometry.translate(0, R * 0.33, 0);
    const turn = (v: number) => (needle.rotation.z = Math.PI * (1.25 - Math.max(0, Math.min(1, v)) * 1.5) - Math.PI / 2);
    turn(level < 0 ? 0 : level);
    face.add(at(needle, 0, 0, 0.058));
    out.add(face);
    moves(out, { rate: 0, level: (v: number) => turn(v) });
    out.add(stencil(p, w * 0.7, 0.12, floor + 0.042, 0.12));
    return out;
  },
};

export const f_canmodule: NodeShape = {
  category: "node",
  bounds: () => [1.6, 0.8, 0.8],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const color = mixHex(str(p, "color", "#888888"), "#5b4a3a", 0.5);
    const out = group();
    out.add(mesh(boxes([[w, h - 0.04, d, 0, floor + 0.02 + (h - 0.04) / 2, 0]]), own(p, ctx, color), true));
    const ribs: Box[] = [];
    for (let i = 0; i < 11; i++) ribs.push([0.025, h - 0.12, 0.012, -w / 2 + 0.1 + i * ((w - 0.2) / 10), floor + 0.06 + (h - 0.12) / 2, d / 2 + 0.006]);
    out.add(mesh(boxes(ribs), plain(p, ctx, mixHex(color, INK, 0.3))));
    out.add(mesh(boxes([[0.03, 0.03, d + 0.02, w / 2 - 0.03, floor + 0.02, 0], [0.03, 0.03, d + 0.02, -w / 2 + 0.03, floor + 0.02, 0], [0.06, h * 0.7, 0.05, w / 2 + 0.01, 0, 0]]), plain(p, ctx, STEEL_DARK)));
    // Seal on the door.
    out.add(mesh(boxes([[0.03, 0.08, 0.06, w / 2 + 0.03, 0, 0]]), plain(p, ctx, "#d23b3b", 0.3)));
    const name = str(p, "name", "");
    const version = str(p, "version", "");
    if (name || version) out.add(at(printed(`${name}${version ? "  " + version : ""}`, w * 0.85, 0.24, "#f1efe6", { bold: true }), 0, floor + h + 0.001, 0));
    if (flag(p, "net")) out.add(mesh(boxes([[0.03, 0.5, 0.03, -w / 2 + 0.12, floor + h + 0.25, -d / 2 + 0.12], [0.16, 0.03, 0.03, -w / 2 + 0.12, floor + h + 0.45, -d / 2 + 0.12]]), plain(p, ctx, STEEL)));
    return out;
  },
};

export const f_shieldcan: NodeShape = {
  category: "node",
  bounds: (p) => [1.6, Math.max(0.9, num(p, "height", 1.2) * 0.75), 1.3],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const tags = str(p, "sens", "secret").split(",").filter((s) => SENS[s]);
    const c = SENS[tags[0] ?? "secret"]!;
    const out = group();
    out.add(mesh(boxes([[w, h, d, 0, 0, 0]]), plain(p, ctx, "#5d6672"), true));
    const rivets: Box[] = [];
    for (let i = 0; i < 9; i++) rivets.push([0.03, 0.03, 0.01, -w / 2 + 0.1 + i * ((w - 0.2) / 8), floor + h - 0.08, d / 2 + 0.005], [0.03, 0.03, 0.01, -w / 2 + 0.1 + i * ((w - 0.2) / 8), floor + 0.08, d / 2 + 0.005]);
    out.add(mesh(boxes(rivets), plain(p, ctx, STEEL)));
    out.add(at(mesh(new THREE.CylinderGeometry(h * 0.3, h * 0.3, 0.05, 28).rotateX(Math.PI / 2), plain(p, ctx, c, 0.2), true), w * 0.15, 0, d / 2 + 0.02));
    out.add(at(mesh(new THREE.TorusGeometry(h * 0.12, 0.015, 6, 20), plain(p, ctx, STEEL_DARK)), w * 0.15, 0, d / 2 + 0.05));
    tags.forEach((t, i) => out.add(mesh(boxes([[0.14, 0.14, 0.012, -w * 0.36, floor + h * 0.7 - i * 0.18, d / 2 + 0.006]]), plain(p, ctx, SENS[t]!, 0.4))));
    out.add(stencil(p, w * 0.7, 0.16, floor + h + 0.002));
    return out;
  },
};

export const f_heatsink: NodeShape = {
  category: "node",
  bounds: (p) => [1.4, Math.min(1.2, num(p, "height", 1.2) * 0.6) + 0.2 + 0.7 * num(p, "hot", 0.5), 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const hot = Math.max(0, Math.min(1, num(p, "hot", 0.5)));
    const n = clampInt(num(p, "n", 6) / 3, 1, 4);
    const mh = Math.min(1.2, num(p, "height", 1.2) * 0.6);
    const out = group();
    const m = base(p, ctx, w, mh, d);
    m.position.y = floor + mh / 2;
    out.add(m);
    const th = 0.2 + 0.7 * hot;
    const cw = (w * 0.7) / n;
    const towerColor = mixHex("#9aa3ae", "#ff6a3d", hot * 0.7);
    for (let i = 0; i < n; i++) {
      const x = -w * 0.35 + cw * (i + 0.5);
      out.add(at(mesh(new THREE.CylinderGeometry(cw * 0.36, cw * 0.46, th, 16, 1, true), plain(p, ctx, towerColor, hot * 0.3)), x, floor + mh + th / 2, 0));
      out.add(at(mesh(new THREE.TorusGeometry(cw * 0.36, 0.012, 6, 16).rotateX(Math.PI / 2), plain(p, ctx, STEEL_DARK)), x, floor + mh + th, 0));
    }
    return out;
  },
};

export const f_labelled: NodeShape = {
  category: "node",
  bounds: () => [1.6, 1.2, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const color = str(p, "color", "#888888");
    const out = group();
    out.add(mesh(boxes([[w, 0.05, d, 0, floor + 0.025, 0]]), plain(p, ctx, CONCRETE), true));
    const px = -w * 0.18;
    out.add(mesh(boxes([[0.7, 0.5, 0.6, px, floor + 0.3, 0], [0.08, 0.6, 0.08, px - 0.3, floor + 0.8, -0.2], [0.08, 0.6, 0.08, px + 0.3, floor + 0.8, -0.2], [0.75, 0.16, 0.3, px, floor + h - 0.08, -0.15]]), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes([[0.4, 0.14, 0.3, px, floor + 0.86, 0]]), plain(p, ctx, STEEL_DARK)));
    const stack: Box[] = [];
    for (let i = 0; i < 8; i++) stack.push([0.42, 0.03, 0.32, w * 0.3, floor + 0.07 + i * 0.04, 0.1]);
    out.add(mesh(boxes(stack), plain(p, ctx, mixHex(color, "#d6dbe3", 0.5))));
    const from = str(p, "from", "");
    if (from) out.add(at(printed(`from ${from}`, 0.66, 0.16, "#ffd27a", { bold: true }), px, floor + 0.552, 0.05));
    out.add(stencil(p, 0.6, 0.14, floor + 0.552, -0.17));
    return out;
  },
};

export const f_trigger: NodeShape = {
  category: "node",
  bounds: (p) => (str(p, "trigger", "person") === "always" ? [1.0, 1.4, 0.5] : [0.7, 1.4, 0.7]),
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const op = num(p, "opacity", 1);
    const rate = Math.max(0, num(p, "rate", 0));
    const color = str(p, "color", "#888888");
    const kind = str(p, "trigger", "person");
    const out = group();
    let l: THREE.Mesh;
    if (kind === "always") {
      // Switchboard: a tall cabinet, a big rotary isolator, a lamp that is always lit.
      out.add(mesh(boxes([[w, h - 0.05, d, 0, floor + 0.05 + (h - 0.05) / 2, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
      out.add(mesh(boxes([[w * 0.8, 0.3, 0.02, 0, floor + h * 0.75, d / 2 + 0.01]]), plain(p, ctx, INK)));
      out.add(at(mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 20).rotateX(Math.PI / 2), plain(p, ctx, SAFETY), true), 0, floor + h * 0.45, d / 2 + 0.03));
      out.add(mesh(boxes([[0.05, 0.22, 0.05, 0, floor + h * 0.45, d / 2 + 0.07]]), plain(p, ctx, "#c43b3b")));
      l = lamp(new THREE.SphereGeometry(0.05, 12, 8), LAMPS.good, op, ctx);
      out.add(at(l, w * 0.3, floor + h * 0.75, d / 2 + 0.03));
    } else if (kind === "event") {
      // Door sensor: a post by a doorway with a sensor head that looks at the door.
      out.add(mesh(boxes([[0.5, 0.04, 0.5, 0, floor + 0.02, 0], [0.07, h - 0.3, 0.07, 0, floor + (h - 0.3) / 2, 0]]), plain(p, ctx, STEEL_DARK)));
      out.add(at(mesh(new THREE.SphereGeometry(0.16, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2), own(p, ctx, color, 0.2), true), 0, floor + h - 0.2, 0.04));
      l = lamp(new THREE.CircleGeometry(0.09, 20), "#ff5a5a", 0.25 * op, ctx);
      out.add(at(l, 0, floor + h - 0.2, 0.17));
    } else {
      // Start button pedestal: a yellow post, a big green button on top under a guard ring.
      out.add(mesh(boxes([[0.5, 0.04, 0.5, 0, floor + 0.02, 0], [0.22, h - 0.2, 0.22, 0, floor + (h - 0.2) / 2, 0]]), plain(p, ctx, SAFETY), true));
      out.add(mesh(boxes([[0.32, 0.06, 0.32, 0, floor + h - 0.17, 0]]), own(p, ctx, bodyOf(p, ctx))));
      out.add(at(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 20), plain(p, ctx, LAMPS.good, 0.2)), 0, floor + h - 0.11, 0));
      l = lamp(new THREE.TorusGeometry(0.13, 0.02, 8, 24).rotateX(Math.PI / 2), mixHex(color, "#ffffff", 0.35), 0.35 * op, ctx);
      out.add(at(l, 0, floor + h - 0.13, 0));
    }
    moves(out, { rate, beat: (ph) => setOpacity(l, (ph < 0.15 ? 1 : kind === "always" ? 0.7 : 0.25) * op) });
    return out;
  },
};

/**
 * The machine, finished (the review's pick C, polished with a date code): chamfer strips on its corners, a yellow guard
 * edge along its top, and a nameplate on its front with the date code of its last change (`date`, from a history
 * overlay) and a lamp that ages from green to grey (`age`). The name itself is printed by factory/signs.ts.
 */
export const polishedMachine: NodeShape = {
  ...machine,
  build(p, ctx) {
    const out = machine.build(p, ctx);
    if (p.polish !== true) return out;
    const [w, h, d] = machine.bounds(p);
    const floor = -h / 2;
    const bw = w * 0.86;
    const bd = d * 0.8;
    const edges: Box[] = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) edges.push([0.035, h * 0.8, 0.035, sx * (bw / 2), floor + h * 0.45, sz * (bd / 2)]);
    out.add(mesh(boxes(edges), plain(p, ctx, STEEL)));
    out.add(mesh(boxes([[bw * 1.03, 0.02, 0.03, 0, floor + h - 0.02, bd / 2 + 0.01]]), plain(p, ctx, SAFETY)));
    const date = str(p, "date", "");
    if (date) {
      out.add(mesh(boxes([[Math.min(0.5, w * 0.4), 0.14, 0.01, -w * 0.12, floor + h * 0.38, bd / 2 + 0.02]]), plain(p, ctx, "#cfd5de")));
      out.add(at(printed(date, Math.min(0.46, w * 0.36), 0.11, "#20252d", { bold: true, mono: true }), -w * 0.12, floor + h * 0.38, bd / 2 + 0.027).rotateX(Math.PI / 2));
      const age = Math.max(0, Math.min(1, num(p, "age", 0.2)));
      out.add(at(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.012, 14).rotateX(Math.PI / 2), plain(p, ctx, age < 0.3 ? LAMPS.good : age < 0.7 ? LAMPS.warn : "#8b93a3", 0.5)), w * 0.2, floor + h * 0.38, bd / 2 + 0.025));
    }
    return out;
  },
};

/** A core: a reactor vessel on a concrete pad. One pipe per link it serves (`links`), a lamp on the lid per part it
 * holds (`n`), and a window on the glowing core that beats at the recorded rate. */
export const f_core: NodeShape = {
  category: "node",
  bounds: () => [1.7, 1.6, 1.5],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const links = clampInt(num(p, "links", 6), 0, 16);
    const n = clampInt(num(p, "n", 4), 1, 12);
    const rate = Math.max(0, num(p, "rate", 0));
    const op = num(p, "opacity", 1);
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    // Vessel: a banded cylinder in the part's colour, with a lid ring.
    const R = Math.min(w, d) * 0.31;
    const bodyH = h * 0.58;
    out.add(at(mesh(new THREE.CylinderGeometry(R, R, bodyH, 24), own(p, ctx, bodyOf(p, ctx)), true), 0, floor + 0.06 + bodyH / 2, 0));
    out.add(at(mesh(new THREE.CylinderGeometry(R * 1.06, R * 1.06, 0.07, 24), plain(p, ctx, STEEL_DARK), true), 0, floor + 0.06 + bodyH, 0));
    out.add(at(mesh(new THREE.CylinderGeometry(R * 0.3, R * 0.3, 0.2, 16), plain(p, ctx, STEEL)), 0, floor + 0.18 + bodyH, 0));
    // Pipes: one per link it serves, round the vessel.
    const pipes: Box[] = [];
    for (let i = 0; i < links; i++) {
      const a = (i / Math.max(1, links)) * Math.PI * 2;
      pipes.push([0.07, bodyH * 0.7, 0.07, Math.cos(a) * R * 1.12, floor + 0.08 + bodyH * 0.45, Math.sin(a) * R * 1.12]);
    }
    if (pipes.length) out.add(mesh(boxes(pipes), plain(p, ctx, SAFETY)));
    // Gauge lamps on the lid: one per part it holds, in a row across the front of the lid.
    const glow = lamp(new THREE.CylinderGeometry(R * 0.42, R * 0.42, 0.02, 20).rotateX(Math.PI / 2), "#ffb347", op * 0.85, ctx);
    out.add(at(glow, 0, floor + 0.16 + bodyH, R * 1.005));
    const pitch = Math.min(0.09, (R * 1.2) / Math.max(1, n - 1));
    for (let i = 0; i < n; i++) out.add(at(lamp(new THREE.BoxGeometry(0.05, 0.05, 0.03), LAMPS.good, op, ctx), (i - (n - 1) / 2) * pitch, floor + 0.1 + bodyH, R * 0.55));
    moves(out, { rate, beat: (ph) => setOpacity(glow, (0.35 + 0.6 * Math.max(0, 1 - ph * 2)) * op) });
    out.add(stencil(p, w * 0.7, 0.14, floor + 0.061, d * 0.34));
    return out;
  },
};

/** A library: a shelving unit of parts bins, one bin per part offered (`n`), on a concrete pad with a counter. */
export const f_library: NodeShape = {
  category: "node",
  bounds: () => [1.7, 1.3, 0.9],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 4), 1, 12);
    const out = group();
    out.add(mesh(boxes([[w, 0.05, d, 0, floor + 0.025, 0]]), plain(p, ctx, CONCRETE), true));
    // Uprights and two shelves.
    const frame: Box[] = [];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) frame.push([0.06, h - 0.1, 0.06, sx * (w / 2 - 0.03), floor + (h - 0.1) / 2, sz * (d / 2 - 0.03)]);
    for (const y of [floor + 0.42, floor + 0.82, floor + h - 0.06]) frame.push([w - 0.06, 0.04, d - 0.06, 0, y, 0]);
    out.add(mesh(boxes(frame), plain(p, ctx, STEEL_DARK), true));
    // Bins: `n` cubbies, the part's colour on the fronts.
    const cols = Math.min(6, n);
    const rows = Math.ceil(n / cols);
    const bw = (w - 0.2) / cols;
    const bh = Math.min(0.34, (h - 0.2) / Math.max(1, rows));
    const bins: Box[] = [];
    for (let i = 0; i < n; i++) {
      const x = -w / 2 + 0.1 + bw * ((i % cols) + 0.5);
      const y = floor + 0.44 + bh * (Math.floor(i / cols) + 0.5);
      bins.push([bw * 0.88, bh * 0.9, d * 0.5, x, y, -d * 0.08]);
    }
    out.add(mesh(boxes(bins), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(stencil(p, w * 0.6, 0.12, floor + h - 0.038, d * 0.3));
    return out;
  },
};

/** A driver: a drive unit. A motor drives a pulley through a belt; the pulley turns at the recorded rate and one
 * roller per link it drives (`links`) stands along the delivery side. A fin tinted by heat (`hot`) tops the motor. */
export const f_driver: NodeShape = {
  category: "node",
  bounds: () => [1.5, 1.2, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const links = clampInt(num(p, "links", 3), 0, 8);
    const hot = Math.max(0, Math.min(1, num(p, "hot", 0.5)));
    const rate = Math.max(0, num(p, "rate", 0));
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    // Motor: a ribbed block in the part's colour, with its terminal box.
    out.add(mesh(boxes([[w * 0.5, h * 0.45, d * 0.55, -w * 0.18, floor + 0.06 + h * 0.225, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes([[w * 0.16, 0.12, d * 0.3, -w * 0.18, floor + 0.12 + h * 0.45, 0]]), plain(p, ctx, STEEL_DARK)));
    // Belt guard and the driven pulley, which turns.
    out.add(mesh(boxes([[0.05, h * 0.5, d * 0.6, w * 0.06, floor + 0.06 + h * 0.25, 0]]), plain(p, ctx, SAFETY)));
    const wheel = new THREE.Group();
    wheel.position.set(w * 0.24, floor + 0.06 + h * 0.3, 0);
    wheel.add(mesh(new THREE.CylinderGeometry(Math.min(w, h) * 0.18, Math.min(w, h) * 0.18, d * 0.55, 20).rotateX(Math.PI / 2), plain(p, ctx, STEEL), true));
    wheel.add(mesh(boxes([[0.03, w * 0.3, 0.03, 0, 0.0, 0]]), plain(p, ctx, STEEL_DARK)));
    out.add(wheel);
    // A fin over the motor, warmer the hotter it runs.
    const fin = mixHex(STEEL, "#ff6a3d", hot * 0.7);
    const fins: Box[] = [];
    for (let i = 0; i < 5; i++) fins.push([w * 0.42, 0.02, 0.05, -w * 0.18, floor + 0.1 + h * 0.45 + i * 0.05, d * 0.12]);
    out.add(mesh(boxes(fins), plain(p, ctx, fin)));
    // Rollers along the delivery side: one per link it drives.
    const rollers: Box[] = [];
    for (let i = 0; i < links; i++) rollers.push([0.18, 0.05, d * 0.5, w * 0.38, floor + 0.09, (i - (links - 1) / 2) * (d * 0.55) / Math.max(1, links)]);
    if (rollers.length) out.add(mesh(boxes(rollers), plain(p, ctx, STEEL_DARK)));
    moves(out, { rate, spin: (angle) => (wheel.rotation.z = angle) });
    out.add(stencil(p, w * 0.5, 0.12, floor + 0.06 + h * 0.225, d * 0.28));
    return out;
  },
};

/** Storage: a loaded pallet. One crate per part stored (`n`), stacked in rows on a pallet with straps and a bay
 * number plate. */
export const f_storage: NodeShape = {
  category: "node",
  bounds: () => [1.4, 1.1, 1.1],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 4), 1, 12);
    const out = group();
    // Pallet: deck boards on bearers.
    const pallet: Box[] = [[w, 0.05, d, 0, floor + 0.1, 0]];
    for (let i = 0; i < 3; i++) pallet.push([0.09, 0.1, d, (i - 1) * (w * 0.4), floor + 0.05, 0]);
    out.add(mesh(boxes(pallet), plain(p, ctx, "#8a6a3f"), true));
    // Crates: one per part, in rows of three.
    const cols = Math.min(3, n);
    const rows = Math.ceil(n / cols);
    const cw = Math.min(0.4, (w - 0.2) / cols);
    const ch = Math.min(0.32, (h - 0.3) / rows);
    const crates: Box[] = [];
    for (let i = 0; i < n; i++) crates.push([cw * 0.9, ch * 0.9, cw * 0.9, (i % cols - (cols - 1) / 2) * cw, floor + 0.13 + ch * (Math.floor(i / cols) + 0.5), 0]);
    out.add(mesh(boxes(crates), own(p, ctx, bodyOf(p, ctx)), true));
    // Straps over the load.
    out.add(mesh(boxes([[0.03, 0.02 + ch * rows, d * 0.82, -w * 0.22, floor + 0.13 + (ch * rows) / 2, 0], [0.03, 0.02 + ch * rows, d * 0.82, w * 0.22, floor + 0.13 + (ch * rows) / 2, 0]]), plain(p, ctx, SAFETY)));
    out.add(stencil(p, w * 0.5, 0.12, floor + 0.13, d * 0.34));
    return out;
  },
};

/** Autonomous gantry bot on a steel plinth: articulated arm head + status visor. */
export const f_agent: NodeShape = {
  category: "node",
  bounds: () => [1.35, 1.1, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("agent", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const style = str(p, "agentStyle", "beam");
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    out.add(mesh(boxes([[w * 0.72, 0.16, d * 0.72, 0, floor + 0.14, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
    if (style === "tower") {
      out.add(mesh(boxes([[w * 0.28, h * 0.62, d * 0.42, -w * 0.18, floor + 0.22 + h * 0.31, 0], [w * 0.28, h * 0.62, d * 0.42, w * 0.18, floor + 0.22 + h * 0.31, 0]]), plain(p, ctx, STEEL)));
      out.add(mesh(boxes([[w * 0.56, 0.07, 0.04, 0, floor + 0.22 + h * 0.55, d * 0.22]]), plain(p, ctx, "#38bdf8", 0.85)));
    } else {
      const col = style === "visor" ? 0.34 : 0.24;
      out.add(at(mesh(new THREE.CylinderGeometry(col, col, h * 0.36, 14), plain(p, ctx, STEEL), true), 0, floor + 0.22 + h * 0.18, 0));
      out.add(mesh(boxes([[w * 0.44, h * 0.2, d * 0.38, 0, floor + 0.22 + h * 0.48, 0]]), plain(p, ctx, STEEL_DARK)));
      out.add(mesh(boxes([[w * 0.32, 0.07, 0.04, 0, floor + 0.22 + h * 0.48, d * 0.2]]), plain(p, ctx, "#38bdf8", 0.85)));
      out.add(mesh(boxes([[0.04, 0.14, 0.04, -0.14, floor + h - 0.1, 0], [0.04, 0.14, 0.04, 0.14, floor + h - 0.1, 0]]), plain(p, ctx, SAFETY)));
    }
    return out;
  },
};

/** Model reactor bay: pressure vessel with glass sight cylinder and glowing core. */
export const f_model: NodeShape = {
  category: "node",
  bounds: () => [1.2, 1.05, 1.2],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("model", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    out.add(at(mesh(new THREE.CylinderGeometry(w * 0.36, w * 0.38, 0.18, 16), own(p, ctx, bodyOf(p, ctx)), true), 0, floor + 0.15, 0));
    out.add(at(mesh(new THREE.CylinderGeometry(w * 0.28, w * 0.28, h * 0.56, 16), ctx.finish("solid", "#c58cff", 0.35, 0.4), true), 0, floor + 0.24 + h * 0.28, 0));
    out.add(at(mesh(new THREE.SphereGeometry(w * 0.16, 12, 10), plain(p, ctx, "#c58cff", 0.85)), 0, floor + 0.24 + h * 0.28, 0));
    return out;
  },
};

/** Messaging relay station: gantry frame with dual signal masts and lamp indicator. */
export const f_bot: NodeShape = {
  category: "node",
  bounds: () => [1.3, 0.9, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("bot", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    out.add(mesh(boxes([[w * 0.7, h * 0.36, d * 0.6, 0, floor + 0.06 + h * 0.18, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes([[0.05, h * 0.4, 0.05, -w * 0.22, floor + h * 0.62, 0], [0.05, h * 0.34, 0.05, w * 0.22, floor + h * 0.59, 0]]), plain(p, ctx, STEEL)));
    out.add(mesh(boxes([[0.12, 0.08, 0.12, -w * 0.22, floor + h * 0.85, 0]]), plain(p, ctx, LAMPS.good, 0.8)));
    return out;
  },
};

/** Buffer hopper row: serial staging bins on a safety-yellow rail bed. */
export const f_queue: NodeShape = {
  category: "node",
  bounds: () => [1.6, 0.65, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("queue", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    const bins: Box[] = [];
    for (let i = 0; i < 4; i++) bins.push([w * 0.18, h * 0.52, d * 0.64, -w * 0.33 + i * w * 0.22, floor + 0.06 + h * 0.26, 0]);
    out.add(mesh(boxes(bins), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes([[w * 0.88, 0.04, 0.05, 0, floor + 0.08 + h * 0.52, -d * 0.35], [w * 0.88, 0.04, 0.05, 0, floor + 0.08 + h * 0.52, d * 0.35]]), plain(p, ctx, SAFETY)));
    return out;
  },
};

/** Loading bridge / gateway manifold: steel pass-through portal with side bollards. */
export const f_gateway: NodeShape = {
  category: "node",
  bounds: () => [1.45, 0.8, 1.05],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("gateway", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    out.add(mesh(boxes([[w * 0.68, h * 0.55, d * 0.5, 0, floor + 0.06 + h * 0.275, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes([[0.09, h * 0.72, d * 0.78, -w * 0.38, floor + 0.06 + h * 0.36, 0], [0.09, h * 0.72, d * 0.78, w * 0.38, floor + 0.06 + h * 0.36, 0]]), plain(p, ctx, STEEL)));
    return out;
  },
};

/** Tool-changer magazine: keyed bay with indexed docking fingers. */
export const f_plugin: NodeShape = {
  category: "node",
  bounds: () => [1.4, 0.72, 0.95],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("plugin", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    out.add(mesh(boxes([[w * 0.72, h * 0.55, d * 0.62, 0, floor + 0.06 + h * 0.275, -0.04]]), own(p, ctx, bodyOf(p, ctx)), true));
    const fingers: Box[] = [];
    for (let i = 0; i < 4; i++) fingers.push([0.1, 0.05, 0.12, -w * 0.24 + i * w * 0.16, floor + 0.085, d * 0.36]);
    out.add(mesh(boxes(fingers), plain(p, ctx, SAFETY)));
    return out;
  },
};

/** Security checkpoint booth: armored steel enclosure with access reader cap. */
export const f_auth: NodeShape = {
  category: "node",
  bounds: () => [1.3, 0.78, 0.95],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("auth", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, CONCRETE), true));
    out.add(mesh(boxes([[w * 0.7, h * 0.54, d * 0.68, 0, floor + 0.06 + h * 0.27, 0]]), own(p, ctx, bodyOf(p, ctx)), true));
    out.add(mesh(boxes([[w * 0.32, 0.1, d * 0.22, 0, floor + 0.11 + h * 0.54, 0]]), plain(p, ctx, SAFETY)));
    return out;
  },
};

/** The factory's role parts by circuit name (`role-<name>` there, `frole-<name>` here). */
export const FACTORY_ROLE_PARTS: Record<string, NodeShape> = {
  pogo: f_pogo, jtag: f_jtag, dip: f_dip, oled: f_oled, opto: f_opto, passives: f_passives, relay: f_relay,
  dial: f_dial, canmodule: f_canmodule, shieldcan: f_shieldcan, heatsink: f_heatsink, labelled: f_labelled, trigger: f_trigger,
  core: f_core, library: f_library, driver: f_driver, storage: f_storage,
  agent: f_agent, model: f_model, bot: f_bot, queue: f_queue, gateway: f_gateway, plugin: f_plugin, auth: f_auth,
};

/**
 * The factory twin of each circuit role part, by the review's factory picks: the same as the circuit's except telemetry
 * (a panel meter, C), vendored (a bought-in module in a shipping container, B), sensitive (a strong room, C) and
 * generated (a stamping press that says what it is made from, B).
 */
export const TWIN: Record<string, string> = {
  "role-pogo": "frole-pogo", "role-jtag": "frole-jtag", "role-dip": "frole-dip", "role-oled": "frole-oled",
  "role-opto": "frole-opto", "role-passives": "frole-passives", "role-relay": "frole-relay", "role-bargraph": "frole-dial",
  "role-socketed": "frole-canmodule", "role-secure": "frole-shieldcan", "role-shieldcan": "frole-shieldcan",
  "role-ghost": "frole-labelled", "role-heatsink": "frole-heatsink", "role-trigger": "frole-trigger",
  "role-core": "frole-core", "role-library": "frole-library", "role-driver": "frole-driver", "role-storage": "frole-storage",
  "role-agent": "frole-agent", "role-model": "frole-model", "role-bot": "frole-bot", "role-queue": "frole-queue",
  "role-gateway": "frole-gateway", "role-plugin": "frole-plugin", "role-auth": "frole-auth",
};
