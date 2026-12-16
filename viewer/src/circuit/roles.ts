// Parts by role (shape library round 21): what a module becomes on the board
// when the atlas says what it is for (a role:* tag, or tests, tooling, ci),
// how sensitive it is, how hot, whether it was generated or bought in.
// Picked on the shape library tuner; the skin chooses them
// (circuit/skin.ts `roleOf`). Every visible piece maps to a fact; the comment
// above each builder says which. A part whose fact is unknown stands still
// and dark rather than guess.
import type { LiveBeat } from "../live/beats";
import * as THREE from "three";
import { at, group, halo } from "../shapes/kit";
import { num, str, type BuildContext, type NodeShape, type Params } from "../shapes/types";
import { mixHex } from "../style/themes";
import { bodyColor, boxes, colored, COPPER, FR4, GOLD, mesh, PACKAGE, plain, TIN, type Box } from "./kit";
import { chip, type Face } from "./parts";
import { printed } from "./print";
import { heroDesign, styleOf, type Hero, type Palette } from "../shapes/heroStyles";

/** The circuit's materials for the further designs of a special part: a dark package, gold legs, tin. */
export const CIRCUIT_PALETTE: Palette = {
  base: PACKAGE,
  metal: GOLD,
  metal2: TIN,
  ink: "#07090c",
  body: (p, ctx) => colored(p, ctx),
  bodyDark: (p, ctx) => colored(p, ctx, bodyColor(p, 0.42)),
};
const designed = (hero: Hero, p: Params, ctx: BuildContext, size: [number, number, number]) => heroDesign(hero, styleOf(hero, p), p, ctx, size, CIRCUIT_PALETTE);

const clampInt = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
const LEG_H = 0.05;

function good(v: number, ctx: BuildContext): string {
  const t = ctx.theme.tokens;
  return v > 0.7 ? (t.good ?? "#4fd18b") : v > 0.4 ? (t.warn ?? "#ffc857") : (t.bad ?? "#ff6b6b");
}

/** A light with its own material, so it can blink. */
function light(geometry: THREE.BufferGeometry, color: string, opacity: number, ctx: BuildContext): THREE.Mesh {
  const m = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: ctx.theme.dark ? THREE.AdditiveBlending : THREE.NormalBlending }));
  m.userData.decoration = true;
  return m;
}
const setOpacity = (m: THREE.Mesh, v: number) => ((m.material as THREE.MeshBasicMaterial).opacity = v);

/**
 * How a part moves. `beat` takes the phase since the part's last event (0 just happened, near 1 long
 * ago): idle, events come at the part's recorded `rate`; live, an event is a call landing on it.
 * `spin` turns by an angle the caller integrates, `level` sets a meter. The page's motion row decides
 * which one feeds the part; `userData.tick` keeps the idle motion for anything that only knows ticks.
 */
export interface Motion { rate: number; schedule?: boolean; beat?(phase: number, live: boolean): void; spin?(angle: number): void; level?(v: number): void }
export function moves(out: THREE.Object3D, m: Motion): void {
  out.userData.motion = m;
  // Live traffic drives it when calls land on it (live/beats.ts, calm: at most three beats a second); else it idles at its
  // recorded rate, or stands still. A part on a schedule (a timer) keeps its schedule whatever the traffic.
  let angle = 0;
  let before = 0;
  let wasLive = false;
  const tick = (t: number, live?: LiveBeat | null) => {
    const dt = Math.max(0, Math.min(0.25, t - before));
    before = t;
    if (live && !m.schedule) {
      wasLive = true;
      m.level?.(live.level);
      if (m.spin) m.spin((angle -= dt * (0.15 + live.rate * 0.35) * Math.PI * 2));
      m.beat?.(live.steady ? 0.1 : live.phase, true);
      return;
    }
    if (wasLive && m.rate <= 0) {
      // Traffic stopped: back to standing still and dark.
      wasLive = false;
      m.beat?.(0.999, false);
      m.level?.(0);
    }
    if (m.rate > 0) {
      m.beat?.((t * m.rate) % 1, false);
      m.spin?.(-t * m.rate * Math.PI * 2);
    }
  };
  // With no rate of its own it moves only with live traffic, so it does not keep the scene drawing on its own.
  // `busy` holds the scene drawing until it has settled back after the traffic.
  out.userData.tick = Object.assign(tick, { liveOnly: m.rate <= 0 && !m.schedule, busy: () => wasLive });
}
/** A lit face: unshaded so it reads as glowing. */
const glow = (ctx: BuildContext, color: string, opacity = 1) => ctx.finish("solid", color, opacity, 1);
const dark = (p: Params, ctx: BuildContext) => plain(p, ctx, "#07090c");

/** Gull-wing legs down two sides of a w by d body standing at floor y. */
function sideLegs(w: number, d: number, y: number, n: number): Box[] {
  const out: Box[] = [];
  const pitch = Math.min(0.14, (w - 0.08) / Math.max(1, n));
  for (let i = 0; i < n; i++) {
    const x = (i - (n - 1) / 2) * pitch;
    for (const s of [-1, 1]) out.push([0.045, LEG_H, 0.1, x, y + LEG_H / 2, s * (d / 2 + 0.04)]);
  }
  return out;
}

function nameOn(_p: Params, _w: number, _d: number, _y: number, _z = 0, _color = ""): THREE.Object3D {
  // Names are printed by the marking layer (circuit/marking.ts), so a part does not print its own.
  return new THREE.Group();
}



/**
 * Test pads and probes. A strip of gold test pads with a spring probe standing over each in a clear jig bar:
 * one probe per suite (`n`). With a test report (`level` = share passing, 0 to 1) the probes light green
 * for passing and red for failing, in that share; without one they stay unlit metal.
 */
export const pogo: NodeShape = {
  category: "node",
  bounds: (p) => {
    const n = clampInt(num(p, "n", 3), 1, 12);
    return [Math.max(0.9, 0.16 * n + 0.3), 0.62, 0.7];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const n = clampInt(num(p, "n", 3), 1, 12);
    const level = num(p, "level", -1);
    const floor = -h / 2;
    const op = num(p, "opacity", 1);
    const pitch = (w - 0.3) / Math.max(1, n - 1 || 1);
    const xs = Array.from({ length: n }, (_, i) => (n === 1 ? 0 : -((w - 0.3) / 2) + i * pitch));
    const out = group();
    // Carrier: a low FR4 strip in the part's colour edge, pads on it.
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.06, d), colored(p, ctx, bodyColor(p, 0.55)), true), 0, floor + 0.03, 0));
    out.add(mesh(boxes(xs.map((x): Box => [0.11, 0.012, 0.11, x, floor + 0.066, 0.08])), plain(p, ctx, GOLD)));
    // The jig bar: clear acrylic on two posts.
    const barY = floor + 0.48;
    out.add(mesh(boxes([[0.06, 0.42, 0.06, -w / 2 + 0.06, floor + 0.27, -0.2], [0.06, 0.42, 0.06, w / 2 - 0.06, floor + 0.27, -0.2]]), plain(p, ctx, "#3a4150")));
    out.add(at(new THREE.Mesh(new THREE.BoxGeometry(w - 0.02, 0.07, 0.5), ctx.finish("solid", "#bfe3ff", op * 0.28).fill), 0, barY, -0.02));
    // Probes: a barrel through the bar, a plunger down to its pad.
    const barrels: Box[] = [];
    const tips: Box[] = [];
    for (const x of xs) {
      barrels.push([0.05, 0.2, 0.05, x, barY + 0.02, 0.08]);
      tips.push([0.022, 0.3, 0.022, x, floor + 0.22, 0.08]);
    }
    out.add(mesh(boxes(barrels), plain(p, ctx, TIN)));
    out.add(mesh(boxes(tips), plain(p, ctx, GOLD)));
    // Heads: lit by the report, unlit without one.
    const pass = level < 0 ? -1 : Math.round(level * n);
    xs.forEach((x, i) => {
      const c = pass < 0 ? "#5c6577" : i < pass ? (ctx.theme.tokens.good ?? "#4fd18b") : (ctx.theme.tokens.bad ?? "#ff6b6b");
      const head = mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 14), pass < 0 ? plain(p, ctx, c) : glow(ctx, c, op));
      out.add(at(head, x, barY + 0.145, 0.08));
    });
    out.add(nameOn(p, w - 0.1, 0.16, floor + 0.06, d / 2 - 0.1));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(g);
    return out;
  },
};

/**
 * A programming header with a debug pod plugged in: a shrouded 2-row header, one pin pair per tool or
 * workflow (`n`), a short ribbon to a small pod. The pod's lamp blinks once per run (`rate`, when CI
 * runs are known) and shows the last result (`level`: 1 passed, 0 failed); dark when neither is known.
 */
export const jtag: NodeShape = {
  category: "node",
  bounds: (p) => {
    const n = clampInt(num(p, "n", 3), 1, 10);
    return [Math.max(0.8, 0.12 * n + 0.3), 0.34, 1.25];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const n = clampInt(num(p, "n", 3), 1, 10);
    const floor = -h / 2;
    const op = num(p, "opacity", 1);
    const color = str(p, "color", "#888888");
    const out = group();
    const hz = -d / 2 + 0.2;
    // Shroud and pins.
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.2, 0.36), plain(p, ctx, "#1d2027"), true), 0, floor + 0.1, hz));
    const pins: Box[] = [];
    for (let i = 0; i < n; i++) for (const r of [-1, 1]) pins.push([0.035, 0.16, 0.035, (i - (n - 1) / 2) * 0.12, floor + 0.13, hz + r * 0.06]);
    out.add(mesh(boxes(pins), plain(p, ctx, GOLD)));
    // Ribbon to the pod (grey wires, first red).
    const len = d - 0.36 - 0.42;
    out.add(at(mesh(new THREE.BoxGeometry(w * 0.8, 0.02, len), plain(p, ctx, "#8e96a5")), 0, floor + 0.012, hz + 0.18 + len / 2));
    out.add(at(mesh(new THREE.BoxGeometry(0.04, 0.022, len), plain(p, ctx, ctx.theme.tokens.bad ?? "#ff6b6b")), -w * 0.4 + 0.02, floor + 0.013, hz + 0.18 + len / 2));
    // The pod: a small board in the part's colour with a lamp.
    const podZ = d / 2 - 0.21;
    out.add(at(mesh(new THREE.BoxGeometry(w * 0.95, 0.14, 0.42), colored(p, ctx, mixHex(color, "#0d3b8a", 0.35)), true), 0, floor + 0.07, podZ));
    out.add(nameOn(p, w * 0.75, 0.16, floor + 0.141, podZ + 0.06));
    const level = num(p, "level", -1);
    const rate = Math.max(0, num(p, "rate", 0));
    const lampColor = level < 0 ? mixHex(color, "#ffffff", 0.3) : good(level, ctx);
    const lamp = light(new THREE.SphereGeometry(0.045, 12, 8), lampColor, level < 0 && !rate ? 0.08 : op, ctx);
    out.add(at(lamp, w * 0.38, floor + 0.15, podZ - 0.12));
    moves(out, { rate, beat: (ph) => setOpacity(lamp, (ph < 0.2 ? 1 : 0.15) * op) });
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(g);
    return out;
  },
};

/**
 * DIP switch bank: one switch per setting or flag (`n`, up to 12). With live flag state (`on`, a bitmask
 * as a number) a switch that is on sits up and its tip is lit; without it every switch sits down in plain white.
 */
export const dip: NodeShape = {
  category: "node",
  bounds: (p) => {
    const n = clampInt(num(p, "n", 4), 1, 12);
    return [0.12 * n + 0.22, 0.26, 0.62];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const n = clampInt(num(p, "n", 4), 1, 12);
    const floor = -h / 2;
    const known = num(p, "on", -1) >= 0;
    const on = Math.max(0, num(p, "on", 0));
    const op = num(p, "opacity", 1);
    const out = group();
    const body = new THREE.BoxGeometry(w, 0.17, d - 0.12);
    out.add(at(mesh(body, colored(p, ctx, mixHex(str(p, "color", "#888888"), "#c0392b", 0.45)), true), 0, floor + 0.035 + 0.085, 0));
    out.add(mesh(boxes(sideLegs(w - 0.08, d - 0.12, floor, n)), plain(p, ctx, TIN)));
    const wells: Box[] = [];
    const ups: Box[] = [];
    const downs: Box[] = [];
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * 0.12;
      wells.push([0.08, 0.01, 0.3, x, floor + 0.206, 0]);
      const isOn = known && ((on >> i) & 1) === 1;
      (isOn ? ups : downs).push([0.06, 0.05, 0.1, x, floor + 0.225, isOn ? -0.08 : 0.08]);
    }
    out.add(mesh(boxes(wells), dark(p, ctx)));
    if (downs.length) out.add(mesh(boxes(downs), plain(p, ctx, "#f2f2ee")));
    if (ups.length) out.add(mesh(boxes(ups), glow(ctx, mixHex(str(p, "color", "#888888"), "#ffffff", 0.5), op)));
    // ON print at the far edge, numbers along the near edge.
    out.add(at(printed("ON", 0.3, 0.07, "#ffffffcc", { bold: true }), -w / 2 + 0.2, floor + 0.207, -d / 2 + 0.11));
    const g = halo(body, p);
    if (g) out.add(g);
    return out;
  },
};

/**
 * Display module: a small carrier board with a glass screen. The screen shows one lit window per page or
 * screen inside it (`n`), laid out like a sitemap. With traffic (`rate`) the screen brightens in time with views.
 */
export const oled: NodeShape = {
  category: "node",
  bounds: () => [1.45, 0.3, 1.05],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const n = clampInt(num(p, "n", 4), 1, 12);
    const floor = -h / 2;
    const op = num(p, "opacity", 1);
    const color = str(p, "color", "#888888");
    const out = group();
    // Carrier on four posts.
    out.add(mesh(boxes([-1, 1].flatMap((sx) => [-1, 1].map((sz): Box => [0.06, 0.14, 0.06, sx * (w / 2 - 0.08), floor + 0.07, sz * (d / 2 - 0.08)]))), plain(p, ctx, GOLD)));
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.05, d), plain(p, ctx, mixHex(color, "#0a2a6a", 0.6)), true), 0, floor + 0.165, 0));
    // Glass with a black panel.
    const sw = w - 0.16;
    const sd = d - 0.28;
    out.add(at(mesh(new THREE.BoxGeometry(sw, 0.05, sd), plain(p, ctx, "#05070a"), true), 0, floor + 0.215, -0.04));
    // Windows: one per page.
    const cols = Math.ceil(Math.sqrt(n * 1.6));
    const rows = Math.ceil(n / cols);
    const cw = (sw - 0.1) / cols;
    const cd = (sd - 0.1) / rows;
    const tiles: Box[] = [];
    const bars: Box[] = [];
    for (let i = 0; i < n; i++) {
      const x = -sw / 2 + 0.05 + cw * ((i % cols) + 0.5);
      const z = -0.04 - sd / 2 + 0.05 + cd * (Math.floor(i / cols) + 0.5);
      tiles.push([cw * 0.84, 0.004, cd * 0.8, x, floor + 0.242, z]);
      bars.push([cw * 0.84, 0.006, cd * 0.18, x, floor + 0.243, z - cd * 0.31]);
    }
    const screen = light(boxes(tiles), mixHex(color, "#ffffff", 0.15), op * 0.55, ctx);
    out.add(screen);
    out.add(light(boxes(bars), mixHex(color, "#ffffff", 0.6), op * 0.9, ctx));
    // Flex tail at the near edge.
    out.add(at(mesh(new THREE.BoxGeometry(0.4, 0.012, 0.16), plain(p, ctx, "#c98a2c")), 0, floor + 0.19, d / 2 - 0.12));
    const rate = Math.max(0, num(p, "rate", 0));
    moves(out, { rate, beat: (ph) => setOpacity(screen, op * (0.4 + 0.45 * Math.max(0, 1 - ph * 2.5))) });
    out.add(nameOn(p, w * 0.6, 0.1, floor + 0.19, d / 2 - 0.05 - 0.0, "#cfd6e2"));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(g);
    return out;
  },
};

/**
 * Isolator (an optocoupler): a package split by a clear window, the code's side and the far side's. One
 * channel per thing it talks to (`n`); when calls are known (`rate`) a light crosses the gap per call.
 */
export const opto: NodeShape = {
  category: "node",
  bounds: (p) => {
    const n = clampInt(num(p, "n", 1), 1, 6);
    return [1.3, 0.34, 0.24 * n + 0.32];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const n = clampInt(num(p, "n", 1), 1, 6);
    const floor = -h / 2;
    const op = num(p, "opacity", 1);
    const color = str(p, "color", "#888888");
    const out = group();
    const half = w * 0.38;
    const gap = w - half * 2;
    const bodyH = 0.24;
    for (const s of [-1, 1]) out.add(at(mesh(new THREE.BoxGeometry(half, bodyH, d - 0.06), colored(p, ctx, bodyColor(p, s < 0 ? 0.45 : 0.75)), true), s * (gap / 2 + half / 2), floor + 0.05 + bodyH / 2, 0));
    out.add(at(new THREE.Mesh(new THREE.BoxGeometry(gap, bodyH, d - 0.06), ctx.finish("solid", "#cfe6ff", op * 0.25).fill), 0, floor + 0.05 + bodyH / 2, 0));
    // Legs: the code's side on the left, the far side's on the right.
    const legs: Box[] = [];
    for (let i = 0; i < n; i++) {
      const z = (i - (n - 1) / 2) * 0.24;
      for (const s of [-1, 1]) legs.push([0.12, LEG_H, 0.06, s * (w / 2 + 0.03), floor + LEG_H / 2, z]);
    }
    out.add(mesh(boxes(legs), plain(p, ctx, TIN)));
    // Channels: an emitter dot each side of the gap and a beam between.
    const rate = Math.max(0, num(p, "rate", 0));
    const beams: THREE.Mesh[] = [];
    for (let i = 0; i < n; i++) {
      const z = (i - (n - 1) / 2) * 0.24;
      out.add(at(mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), plain(p, ctx, "#ff5544")), -gap / 2 + 0.02, floor + 0.17, z));
      out.add(at(mesh(new THREE.BoxGeometry(0.05, 0.05, 0.05), plain(p, ctx, "#2a2f3a")), gap / 2 - 0.02, floor + 0.17, z));
      const beam = light(new THREE.BoxGeometry(gap - 0.06, 0.02, 0.02), mixHex(color, "#ffffff", 0.5), rate > 0 ? op : 0.06, ctx);
      out.add(at(beam, 0, floor + 0.17, z));
      beams.push(beam);
    }
    // Idle, the channels take turns; live, a call lights them in a quick sweep.
    moves(out, { rate, beat: (ph, live) => beams.forEach((b, i) => { const q = live ? ph - i * 0.06 : (ph + i * 0.37) % 1; setOpacity(b, (q >= 0 && q < 0.25 ? 1 : 0.08) * op); }) });
    out.add(nameOn(p, half * 0.9, Math.min(0.14, d * 0.3), floor + 0.05 + bodyH, 0));
    out.children[out.children.length - 1]?.position.setX(-(gap / 2 + half / 2));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(g);
    return out;
  },
};

/**
 * Passive array: a tidy grid of small parts, one per model or type (`n`), shaped by kind as the symbol
 * parts are (a record is a two-ended part); public ones (`level` share) have gold ends.
 */
export const passives: NodeShape = {
  category: "node",
  bounds: (p) => {
    const n = clampInt(num(p, "n", 6), 1, 24);
    const cols = Math.min(6, Math.ceil(Math.sqrt(n * 2)));
    return [cols * 0.24 + 0.12, 0.16, Math.ceil(n / cols) * 0.18 + 0.14];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const n = clampInt(num(p, "n", 6), 1, 24);
    const cols = Math.min(6, Math.ceil(Math.sqrt(n * 2)));
    const rows = Math.ceil(n / cols);
    const pub = Math.round(Math.max(0, num(p, "level", 0)) * n);
    const floor = -h / 2;
    const out = group();
    // A silkscreen frame round the group.
    out.add(mesh(boxes([[w, 0.004, 0.02, 0, floor + 0.002, -d / 2], [w, 0.004, 0.02, 0, floor + 0.002, d / 2], [0.02, 0.004, d, -w / 2, floor + 0.002, 0], [0.02, 0.004, d, w / 2, floor + 0.002, 0]]), plain(p, ctx, "#e8edf6")));
    const bodies: Box[] = [];
    const tin: Box[] = [];
    const gold: Box[] = [];
    for (let i = 0; i < n; i++) {
      const x = ((i % cols) - (cols - 1) / 2) * 0.24;
      const z = (Math.floor(i / cols) - (rows - 1) / 2) * 0.18;
      bodies.push([0.12, 0.07, 0.09, x, floor + 0.04, z]);
      for (const s of [-1, 1]) (i < pub ? gold : tin).push([0.035, 0.08, 0.095, x + s * 0.075, floor + 0.04, z]);
    }
    out.add(mesh(boxes(bodies), colored(p, ctx, bodyColor(p, 0.3))));
    if (tin.length) out.add(mesh(boxes(tin), plain(p, ctx, TIN)));
    if (gold.length) out.add(mesh(boxes(gold), plain(p, ctx, GOLD)));
    return out;
  },
};

/**
 * Relay: a clear-cased relay; the coil and the moving contact inside are visible, and the contact snaps
 * across once per run (`rate`). Still when the rate is unknown.
 */
export const relay: NodeShape = {
  category: "node",
  bounds: () => [1.1, 0.6, 0.75],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const op = num(p, "opacity", 1);
    const color = str(p, "color", "#888888");
    const rate = Math.max(0, num(p, "rate", 0));
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.06, d), plain(p, ctx, "#1a1c22")), 0, floor + 0.03, 0));
    out.add(mesh(boxes(sideLegs(w - 0.3, d - 0.05, floor - 0.0, 3)), plain(p, ctx, TIN)));
    // Coil.
    const coilM = mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.4, 20), plain(p, ctx, COPPER));
    out.add(at(coilM, -0.18, floor + 0.28, 0));
    out.add(at(mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.04, 20), plain(p, ctx, "#2b2e35")), -0.18, floor + 0.5, 0));
    // Armature on a hinge and a fixed contact.
    out.add(at(mesh(new THREE.BoxGeometry(0.04, 0.4, 0.2), plain(p, ctx, TIN)), 0.3, floor + 0.26, 0));
    const arm = new THREE.Group();
    arm.position.set(0.3, floor + 0.5, 0);
    arm.add(at(mesh(new THREE.BoxGeometry(0.46, 0.03, 0.18), plain(p, ctx, TIN)), -0.23, 0, 0));
    out.add(arm);
    const spark = light(new THREE.SphereGeometry(0.04, 10, 8), mixHex(color, "#ffffff", 0.5), 0, ctx);
    out.add(at(spark, -0.18, floor + 0.53, 0));
    // Clear case in the part's colour.
    out.add(at(new THREE.Mesh(new THREE.BoxGeometry(w, h - 0.06, d), ctx.finish("solid", color, op * 0.22).fill), 0, floor + 0.06 + (h - 0.06) / 2, 0));
    arm.rotation.z = 0.12;
    moves(out, { rate, beat: (ph) => {
      const on = ph < 0.3;
      arm.rotation.z = on ? 0 : 0.12;
      setOpacity(spark, on ? op : 0);
    } });
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(g);
    return out;
  },
};

/**
 * Bar-graph meter: ten LED segments in a row, lit to its level (`level`: the share of its error or
 * latency budget in use, when live data is plugged in), green to amber to red. Dark when unknown.
 */
export const bargraph: NodeShape = {
  category: "node",
  bounds: () => [1.3, 0.3, 0.55],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const op = num(p, "opacity", 1);
    const level = num(p, "level", -1);
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.2, d), plain(p, ctx, "#15171c"), true), 0, floor + 0.14, 0));
    out.add(mesh(boxes(sideLegs(w - 0.2, d, floor, 5)), plain(p, ctx, TIN)));
    out.add(at(mesh(new THREE.BoxGeometry(0.05, 0.004, d * 0.9), colored(p, ctx)), -w / 2 + 0.05, floor + 0.242, 0));
    const t = ctx.theme.tokens;
    const segs: THREE.Mesh[] = [];
    for (let i = 0; i < 10; i++) {
      const c = i < 6 ? (t.good ?? "#4fd18b") : i < 8 ? (t.warn ?? "#ffc857") : (t.bad ?? "#ff6b6b");
      const b = new THREE.BoxGeometry(0.075, 0.012, d * 0.62);
      const x = -w / 2 + 0.16 + i * 0.112;
      out.add(at(mesh(b, plain(p, ctx, mixHex(c, "#0b0d11", 0.8))), x, floor + 0.246, -0.03));
      const seg = light(b, c, 0, ctx);
      out.add(at(seg, x, floor + 0.248, -0.03));
      segs.push(seg);
    }
    const show = (v: number) => segs.forEach((s, i) => setOpacity(s, i < Math.round(Math.max(0, Math.min(1, v)) * 10) ? op : 0));
    const rest = level < 0 ? 0 : level;
    show(rest);
    // Live data drives the meter (`LiveBeat.level`); when it stops, back to the recorded level, dark when unknown.
    moves(out, { rate: 0, level: (v) => show(v > 0 ? v : rest) });
    out.add(nameOn(p, w * 0.7, 0.08, floor + 0.241, d / 2 - 0.06, "#8d97a8"));
    return out;
  },
};

/**
 * Socketed chip: a DIP package seated in a turned-pin socket, so it reads as swappable, with a paper
 * label stuck on its top: the maker's name and the pinned version (`name`, `version`).
 */
export const socketed: NodeShape = {
  category: "node",
  bounds: () => [1.35, 0.36, 0.75],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.1, d), plain(p, ctx, "#16181d"), true), 0, floor + 0.05, 0));
    const pins: Box[] = [];
    for (let i = 0; i < 8; i++) for (const s of [-1, 1]) pins.push([0.06, 0.02, 0.06, -w / 2 + 0.14 + i * ((w - 0.28) / 7), floor + 0.1, s * (d / 2 - 0.1)]);
    out.add(mesh(boxes(pins), plain(p, ctx, GOLD)));
    const cw = w - 0.12;
    const cd = d - 0.22;
    out.add(at(mesh(new THREE.BoxGeometry(cw, 0.16, cd), colored(p, ctx, bodyColor(p, 0.6)), true), 0, floor + 0.12 + 0.08, 0));
    out.add(at(mesh(new THREE.BoxGeometry(cw * 0.75, 0.006, cd * 0.7), plain(p, ctx, "#f1ede1")), 0, floor + 0.283, 0));
    const name = str(p, "name", "");
    const version = str(p, "version", "");
    if (name || version) out.add(at(printed(`${name}${version ? "\n" + version : ""}`, cw * 0.7, cd * 0.62, "#2b2d33", { bold: true }), 0, floor + 0.288, 0));
    // Notch.
    out.add(at(mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.008, 16, 1, false, 0, Math.PI), plain(p, ctx, "#07090c")), -cw / 2 + 0.0, floor + 0.282, 0));
    return out;
  },
};

// ---------------------------------------------------------------------------
// Sensitive code
// ---------------------------------------------------------------------------

export const SENS: Record<string, string> = { secret: "#ff5a5f", payment: "#f2b632", pii: "#b07cff", "public-api": "#4fb3ff" };

/** The real chip, plus things on it. */
function onChip(p: Params, ctx: BuildContext): { out: THREE.Group; w: number; d: number; top: number; floor: number } {
  const base = chip.build(p, ctx) as THREE.Group;
  const [bw, bh, bd] = chip.bounds(p);
  return { out: base, w: bw - 0.2, d: bd - 0.2, top: bh / 2, floor: -bh / 2 };
}


const tagsOf = (p: Params) => {
  const t = str(p, "sens", "secret").split(",").filter((s) => SENS[s]);
  return t.length ? t : ["secret"];
};
/** A padlock lying flat: body and shackle, at (x, y, z), size s. */
function padlock(p: Params, ctx: BuildContext, color: string, s: number): THREE.Group {
  const g = new THREE.Group();
  g.add(mesh(new THREE.BoxGeometry(s, 0.012, s * 0.75), plain(p, ctx, color)));
  const shackle = mesh(new THREE.TorusGeometry(s * 0.3, s * 0.07, 6, 16, Math.PI).rotateX(-Math.PI / 2), plain(p, ctx, color));
  shackle.position.z = -s * 0.37;
  g.add(shackle);
  g.add(at(mesh(new THREE.BoxGeometry(s * 0.14, 0.014, s * 0.3), plain(p, ctx, "#0b0d11")), 0, 0.002, 0.02));
  return g;
}



/**
 * Tamper seal and keep-out: the chip keeps its look; a printed hatched keep-out frame goes round it on
 * the board and a seal sticker sits across its corner, one stripe per sensitivity tag it carries
 * (`sens`: comma list of secret, payment, pii, public-api), in that tag's colour.
 */
export const sealed: NodeShape = {
  category: "node",
  bounds: (p) => {
    const [w, h, d] = chip.bounds(p);
    return [w + 0.24, h, d + 0.24];
  },
  build(p, ctx) {
    const { out, w, d, top, floor } = onChip(p, ctx);
    const tags = str(p, "sens", "secret").split(",").filter((s) => SENS[s]);
    // Keep-out: hatched frame in the first tag's colour.
    const c = SENS[tags[0] ?? "secret"]!;
    const fw = w + 0.4;
    const fd = d + 0.4;
    const hatch: Box[] = [];
    for (let x = -fw / 2; x < fw / 2; x += 0.12) for (const s of [-1, 1]) hatch.push([0.06, 0.004, 0.06, x + 0.03, floor + 0.002, s * (fd / 2 - 0.03)]);
    for (let z = -fd / 2 + 0.12; z < fd / 2 - 0.1; z += 0.12) for (const s of [-1, 1]) hatch.push([0.06, 0.004, 0.06, s * (fw / 2 - 0.03), floor + 0.002, z + 0.03]);
    out.add(mesh(boxes(hatch), plain(p, ctx, c)));
    // Seal sticker across the near right corner: one stripe per tag.
    const seal = new THREE.Group();
    tags.forEach((t, i) => seal.add(at(mesh(new THREE.BoxGeometry(0.5, 0.006, 0.07), glow(ctx, SENS[t]!, num(p, "opacity", 1))), 0, 0, (i - (tags.length - 1) / 2) * 0.08)));
    seal.rotation.y = -Math.PI / 4;
    out.add(at(seal, w / 2 - 0.2, top + 0.008, d / 2 - 0.2));
    return out;
  },
};

/** Shield can: a tinned can closes over the part, stamped with the tags it carries. */
export const shieldcan: NodeShape = {
  category: "node",
  bounds: (p) => {
    const [w, h, d] = chip.bounds(p);
    return [w + 0.1, h + 0.08, d + 0.1];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const tags = str(p, "sens", "secret").split(",").filter((s) => SENS[s]);
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, h - 0.02, d), plain(p, ctx, "#c7ccd6"), true), 0, floor + (h - 0.02) / 2, 0));
    // Vent holes in a grid on the lid.
    const holes: Box[] = [];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) holes.push([0.05, 0.004, 0.05, -w / 2 + 0.2 + i * ((w - 0.4) / 5), h / 2 - 0.018, -d / 2 + 0.2 + j * ((d - 0.4) / 3)]);
    out.add(mesh(boxes(holes), plain(p, ctx, "#5a606c")));
    tags.forEach((t, i) => out.add(at(mesh(new THREE.BoxGeometry(w * 0.9, h * 0.6, 0.012), glow(ctx, SENS[t]!, num(p, "opacity", 1))), 0, floor + h * 0.4, d / 2 + 0.006 + i * 0.001).translateY(-i * 0.05)));
    out.add(at(printed(str(p, "name", ""), w * 0.7, 0.16, "#3b404a", { bold: true }), 0, h / 2 - 0.015, d / 2 - 0.16));
    return out;
  },
};

/**
 * Heatsink: a finned block on the chip. Fins stand taller the hotter the code is (`hot`, 0 to 1, from the
 * history overlay's hotspot score); there is one fin per band of complexity (`n`, 2 to 10).
 */
export const heatsink: NodeShape = {
  category: "node",
  bounds: (p) => {
    const [w, h, d] = chip.bounds(p);
    return [w, h + 0.1 + 0.5 * Math.max(0, num(p, "hot", 0.5)), d];
  },
  build(p, ctx) {
    const [bw, bh, bd] = chip.bounds(p);
    const [, h] = this.bounds(p);
    const base = chip.build(p, ctx) as THREE.Group;
    const shift = -(h - bh) / 2;
    base.position.y = shift;
    const out = group(base);
    const top = shift + bh / 2;
    const hot = Math.max(0, Math.min(1, num(p, "hot", 0.5)));
    const n = clampInt(num(p, "n", 6), 2, 10);
    const w = bw * 0.78;
    const d = bd * 0.78;
    const finH = 0.08 + 0.5 * hot;
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.05, d), plain(p, ctx, "#2a2d34")), 0, top + 0.025, 0));
    const fins: Box[] = [];
    for (let i = 0; i < n; i++) fins.push([w / n * 0.42, finH, d, -w / 2 + (w / n) * (i + 0.5), top + 0.05 + finH / 2, 0]);
    out.add(mesh(boxes(fins), plain(p, ctx, "#30343c"), true));
    // Fin tips warm with heat.
    const tips: Box[] = fins.map((f): Box => [f[0], 0.012, f[2], f[3], top + 0.05 + finH + 0.006, f[5]]);
    const t = ctx.theme.tokens;
    out.add(mesh(boxes(tips), glow(ctx, hot > 0.7 ? (t.bad ?? "#ff6b6b") : hot > 0.4 ? (t.warn ?? "#ffc857") : "#4b6a9a", num(p, "opacity", 1))));
    return out;
  },
};

/** Ghost package: generated code as a clear glass package showing its lead frame, outlined in dashed copper. */
export const ghost: NodeShape = {
  category: "node",
  bounds: (p) => chip.bounds(p),
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const out = group();
    const color = str(p, "color", "#888888");
    out.add(at(new THREE.Mesh(new THREE.BoxGeometry(w - 0.2, h * 0.85, d - 0.2), ctx.finish("solid", mixHex(color, "#cfe6ff", 0.6), num(p, "opacity", 1) * 0.28).fill), 0, floor + h * 0.45, 0));
    // Lead frame inside.
    const frame: Box[] = [];
    for (let i = 0; i < 8; i++) frame.push([0.05, 0.01, (d - 0.2) * 0.35, -w / 2 + 0.2 + i * ((w - 0.4) / 7), floor + h * 0.4, 0]);
    out.add(mesh(boxes(frame), plain(p, ctx, COPPER)));
    out.add(at(mesh(new THREE.BoxGeometry(w * 0.3, 0.03, d * 0.3), plain(p, ctx, "#5a6170")), 0, floor + h * 0.42, 0));
    // Dashed copper outline on the board.
    const dash: Box[] = [];
    for (let x = -w / 2; x < w / 2 - 0.05; x += 0.14) for (const s of [-1, 1]) dash.push([0.08, 0.004, 0.025, x + 0.04, floor + 0.002, s * (d / 2)]);
    for (let z = -d / 2; z < d / 2 - 0.05; z += 0.14) for (const s of [-1, 1]) dash.push([0.025, 0.004, 0.08, s * (w / 2), floor + 0.002, z + 0.04]);
    out.add(mesh(boxes(dash), plain(p, ctx, COPPER)));
    out.add(at(printed(str(p, "name", ""), (w - 0.3) * 0.9, 0.14, "#d9e6ff"), 0, floor + h * 0.88, 0));
    return out;
  },
};

/**
 * Chip, polished: a bevelled, semi-gloss package with the pin-1 dimple. `date` prints the date code of its
 * last change (from the history overlay) under the name, and a small dot by it ages from bright to dull.
 */
/** The chip, finished when the skin asks for it (`polish`): what is registered as "chip". */
export const finishedChip: NodeShape = {
  ...chip,
  // The polished body is the gull-wing chip's; a package family draws its own feet (circuit/parts.ts).
  build: (p, ctx) => (p.polish === true && (p.family == null || p.family === "gull") ? polished.build(p, ctx) : chip.build(p, ctx)),
};

export const polished: NodeShape = {
  category: "node",
  bounds: (p) => chip.bounds(p),
  build(p, ctx) {
    const [bw, bh, bd] = chip.bounds(p);
    const out = group();
    const w = bw - 0.2;
    const d = bd - 0.2;
    const h = bh - 0.035;
    const floor = -bh / 2;
    // Body with bevelled top edges: a box with a slightly smaller box on top.
    const bevel = Math.min(0.04, h * 0.25);
    const color = str(p, "color", "#888888");
    const fill = ctx.finish("solid", mixHex(color, PACKAGE, 0.62), num(p, "opacity", 1));
    (fill.fill as THREE.MeshStandardMaterial).roughness = 0.38;
    out.add(at(mesh(new THREE.BoxGeometry(w, h - bevel, d), fill, true), 0, floor + 0.035 + (h - bevel) / 2, 0));
    out.add(at(mesh(new THREE.BoxGeometry(w - bevel * 2, bevel, d - bevel * 2), fill), 0, floor + 0.035 + h - bevel / 2, 0));
    // Chamfer strips.
    out.add(mesh(boxes([[w - bevel, bevel * 0.7, bevel, 0, floor + 0.035 + h - bevel / 2, d / 2 - bevel * 0.75], [w - bevel, bevel * 0.7, bevel, 0, floor + 0.035 + h - bevel / 2, -d / 2 + bevel * 0.75], [bevel, bevel * 0.7, d - bevel, w / 2 - bevel * 0.75, floor + 0.035 + h - bevel / 2, 0], [bevel, bevel * 0.7, d - bevel, -w / 2 + bevel * 0.75, floor + 0.035 + h - bevel / 2, 0]]), fill));
    // Colour stripe and the gauge, as today.
    const stripe = Math.min(0.16, w * 0.14);
    out.add(mesh(boxes([[stripe, 0.012, d - bevel * 2, -w / 2 + bevel + stripe / 2, floor + 0.035 + h + 0.006, 0]]), colored(p, ctx)));
    // Pin-1 dimple.
    out.add(at(mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.006, 16), plain(p, ctx, mixHex(color, PACKAGE, 0.85))), -w / 2 + bevel + stripe + 0.08, floor + 0.035 + h + 0.003, -d / 2 + bevel + 0.08));
    // Gold corner pads.
    const foot = Math.min(0.12, Math.min(w, d) * 0.16);
    out.add(mesh(boxes([-1, 1].flatMap((sx) => [-1, 1].map((sz): Box => [foot, 0.025, foot, sx * (w / 2 - foot / 2), floor + 0.0125, sz * (d / 2 - foot / 2)]))), plain(p, ctx, GOLD)));
    const name = str(p, "name", "");
    const date = str(p, "date", "");
    const faceW = w - bevel * 2 - stripe - 0.1;
    const fx = -w / 2 + bevel + stripe + 0.05 + faceW / 2;
    // The name is printed by the marking layer (circuit/marking.ts), as on any chip.
    void name;
    if (date) {
      out.add(at(printed(date, faceW * 0.5, 0.1, "#9aa3b4", { mono: true }), fx - faceW * 0.15, floor + 0.035 + h + 0.004, 0.12));
      const age = Math.max(0, Math.min(1, num(p, "age", 0.2)));
      out.add(at(mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.006, 14), glow(ctx, mixHex("#7dffb0", "#3a404c", age), num(p, "opacity", 1))), fx + faceW * 0.25, floor + 0.035 + h + 0.004, 0.12));
    }
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(g);
    return out;
  },
};

/**
 * Entry by trigger: how work enters picks the part. `person` (someone runs it: a CLI, a page, a button) is
 * a tactile push button with a lit ring; `always` (a daemon or server) is a lit rocker power switch;
 * `event` (a message, a schedule, a hook) is a sensor dome. Each flashes once per run (`rate`).
 */
export const trigger: NodeShape = {
  category: "node",
  bounds: () => [0.8, 0.42, 0.8],
  build(p, ctx) {
    const [w, h] = this.bounds(p);
    const floor = -h / 2;
    const kind = str(p, "trigger", "person");
    const op = num(p, "opacity", 1);
    const color = str(p, "color", "#888888");
    const rate = Math.max(0, num(p, "rate", 0));
    const out = group();
    let lamp: THREE.Mesh;
    if (kind === "always") {
      out.add(at(mesh(new THREE.BoxGeometry(w * 0.8, 0.18, w * 0.5), plain(p, ctx, "#15171c"), true), 0, floor + 0.09, 0));
      const rocker = mesh(new THREE.BoxGeometry(w * 0.6, 0.1, w * 0.36), colored(p, ctx, mixHex(color, "#ff3b30", 0.2)));
      rocker.rotation.x = 0.18;
      out.add(at(rocker, 0, floor + 0.22, 0));
      out.add(at(printed("I  O", w * 0.5, 0.12, "#ffffffcc", { bold: true, mono: true }), 0, floor + 0.28, 0));
      lamp = light(new THREE.BoxGeometry(w * 0.58, 0.02, w * 0.34), mixHex(color, "#ffffff", 0.3), 0.3 * op, ctx);
      out.add(at(lamp, 0, floor + 0.285, 0));
    } else if (kind === "event") {
      out.add(at(mesh(new THREE.CylinderGeometry(w * 0.42, w * 0.46, 0.12, 32), plain(p, ctx, "#1c1f26"), true), 0, floor + 0.06, 0));
      out.add(at(new THREE.Mesh(new THREE.SphereGeometry(w * 0.34, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), ctx.finish("solid", mixHex(color, "#ffffff", 0.5), op * 0.5).fill), 0, floor + 0.12, 0));
      lamp = light(new THREE.SphereGeometry(w * 0.12, 16, 10), mixHex(color, "#ffffff", 0.4), 0.15 * op, ctx);
      out.add(at(lamp, 0, floor + 0.18, 0));
    } else {
      out.add(at(mesh(new THREE.BoxGeometry(w * 0.8, 0.14, w * 0.8), plain(p, ctx, "#1c1f26"), true), 0, floor + 0.07, 0));
      out.add(mesh(boxes([-1, 1].flatMap((s) => [[0.06, 0.04, 0.12, s * w * 0.3, floor + 0.02, w * 0.42], [0.06, 0.04, 0.12, s * w * 0.3, floor + 0.02, -w * 0.42]] as Box[])), plain(p, ctx, TIN)));
      lamp = light(new THREE.TorusGeometry(w * 0.27, 0.025, 8, 32).rotateX(Math.PI / 2), mixHex(color, "#ffffff", 0.35), 0.35 * op, ctx);
      out.add(at(lamp, 0, floor + 0.15, 0));
      out.add(at(mesh(new THREE.CylinderGeometry(w * 0.22, w * 0.24, 0.16, 28), colored(p, ctx)), 0, floor + 0.2, 0));
    }
    moves(out, { rate, beat: (ph) => setOpacity(lamp!, (ph < 0.15 ? 1 : 0.25) * op) });
    const g = halo(new THREE.BoxGeometry(w, h, w), p);
    if (g) out.add(g);
    return out;
  },
};

/**
 * Secure element: the chip wears a tamper mesh, a fine serpentine of trace across its top in the tags'
 * colours (one colour per band), a padlock etched in the corner, and a guard ring of copper round its
 * footprint on the board, one ring per tag, stitched to ground with vias. What a real secure chip does.
 */
export const secure: NodeShape = {
  category: "node",
  bounds: (p) => {
    const [w, h, d] = chip.bounds(p);
    const tags = tagsOf(p);
    return [w + 0.3 + tags.length * 0.16, h, d + 0.3 + tags.length * 0.16];
  },
  build(p, ctx) {
    const { out, w, d, top, floor } = onChip(p, ctx);
    const tags = tagsOf(p);
    const op = num(p, "opacity", 1);
    // Tamper mesh: a zigzag across the top, banded by tag.
    const mw = w * 0.82;
    const md = d * 0.6;
    const rows = 9;
    tags.forEach((t, k) => {
      const lines: Box[] = [];
      for (let r = k; r < rows; r += tags.length) {
        const z = -md / 2 + (md * r) / (rows - 1) - d * 0.12;
        lines.push([mw, 0.004, 0.018, 0, top + 0.006, z]);
        const end = r % 2 ? -mw / 2 : mw / 2;
        if (r < rows - 1) lines.push([0.018, 0.004, md / (rows - 1), end, top + 0.006, z + md / (rows - 1) / 2]);
      }
      out.add(mesh(boxes(lines), glow(ctx, SENS[t]!, op * 0.85)));
    });
    out.add(at(padlock(p, ctx, "#d8dde6", 0.16), w / 2 - 0.2, top + 0.008, d / 2 - 0.12));
    // Guard rings on the board, with via stitches on the outer one.
    tags.forEach((t, k) => {
      const gw = w + 0.3 + k * 0.16;
      const gd = d + 0.3 + k * 0.16;
      out.add(mesh(boxes([[gw, 0.004, 0.035, 0, floor + 0.002, -gd / 2], [gw, 0.004, 0.035, 0, floor + 0.002, gd / 2], [0.035, 0.004, gd, -gw / 2, floor + 0.002, 0], [0.035, 0.004, gd, gw / 2, floor + 0.002, 0]]), glow(ctx, mixHex(COPPER, SENS[t]!, 0.55), op)));
    });
    const gw = w + 0.3 + (tags.length - 1) * 0.16;
    const gd = d + 0.3 + (tags.length - 1) * 0.16;
    const vias: Box[] = [];
    for (let x = -gw / 2; x <= gw / 2; x += 0.18) for (const s of [-1, 1]) vias.push([0.04, 0.006, 0.04, x, floor + 0.004, s * (gd / 2 + 0.05)]);
    out.add(mesh(boxes(vias), plain(p, ctx, TIN)));
    return out;
  },
};

/**
 * Potted: the die sits under a glossy black epoxy blob on a small carrier, as security parts are potted so
 * nobody can probe them. A rim ring per tag in its colour, and a yellow and black "do not open" strip.
 */
export const potted: NodeShape = {
  category: "node",
  bounds: (p) => {
    const [w, , d] = chip.bounds(p);
    return [w + 0.1, 0.62, d + 0.1];
  },
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const op = num(p, "opacity", 1);
    const tags = tagsOf(p);
    const out = group();
    out.add(mesh(boxes([[w, 0.06, d, 0, floor + 0.03, 0]]), plain(p, ctx, mixHex(FR4, str(p, "color", "#888888"), 0.25)), true));
    out.add(mesh(boxes(sideLegs(w - 0.3, d - 0.05, floor - 0.0, 6)), plain(p, ctx, TIN)));
    const R = Math.min(w, d) * 0.44;
    const blob = new THREE.SphereGeometry(R, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2).scale(w / Math.min(w, d), (h - 0.08) / R, d / Math.min(w, d));
    const epoxy = new THREE.MeshStandardMaterial({ color: "#07080a", roughness: 0.12, metalness: 0.1, transparent: op < 1, opacity: op });
    out.add(at(new THREE.Mesh(blob, epoxy), 0, floor + 0.06, 0));
    tags.forEach((t, k) => {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(R * 1.02 + k * 0.05, 0.022, 6, 40).rotateX(Math.PI / 2).scale(w / Math.min(w, d), 1, d / Math.min(w, d)), glow(ctx, SENS[t]!, op).fill);
      out.add(at(ring, 0, floor + 0.07, 0));
    });
    // Do-not-open strip along the near edge.
    const strip: Box[] = [];
    const yel: Box[] = [];
    for (let i = 0; i < 10; i++) (i % 2 ? strip : yel).push([(w * 0.8) / 10, 0.006, 0.07, -w * 0.4 + (w * 0.8 * (i + 0.5)) / 10, floor + 0.063, d / 2 - 0.06]);
    out.add(mesh(boxes(yel), plain(p, ctx, "#f2c230")));
    out.add(mesh(boxes(strip), plain(p, ctx, "#111318")));
    const name = str(p, "name", "");
    if (name) out.add(at(printed(name, w * 0.6, 0.16, "#8d96a6", { bold: true }), 0, floor + h - 0.005, 0));
    return out;
  },
};

/**
 * Marked data paths: the part gets a padlock badge and a band in its tags' colours, and every link it
 * has is marked with a dashed stripe in those colours, with a small fuse where the link meets it: you
 * see where its data goes. The page draws the stripes and fuses from `userData.taint`.
 */
export const tainted: NodeShape = {
  category: "node",
  bounds: (p) => chip.bounds(p),
  build(p, ctx) {
    const { out, w, d, top } = onChip(p, ctx);
    const tags = tagsOf(p);
    const op = num(p, "opacity", 1);
    tags.forEach((t, k) => out.add(at(mesh(new THREE.BoxGeometry(w + 0.04, 0.05, 0.05), glow(ctx, SENS[t]!, op)), 0, top - 0.12 - k * 0.07, d / 2 + 0.11)));
    out.add(at(padlock(p, ctx, SENS[tags[0]!]!, 0.18), w / 2 - 0.2, top + 0.008, -d / 2 + 0.2));
    out.userData.taint = tags.map((t) => SENS[t]!);
    return out;
  },
};

/** A core: the package a system is built around. A ceramic carrier under a metal heat spreader, one gold pin per link
 * round the rim (`links`), and one bond via on the lid per part it holds (`n`). */
export const core: NodeShape = {
  category: "node",
  bounds: () => [1.9, 0.5, 1.9],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const links = clampInt(num(p, "links", 8), 0, 24);
    const n = clampInt(num(p, "n", 4), 1, 16);
    const out = group();
    // The carrier: a dark ceramic square in the part's colour, gold castellations round it.
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.2, d), colored(p, ctx, bodyColor(p, 0.4)), true), 0, floor + 0.1, 0));
    const pins: Box[] = [];
    const per = Math.ceil(links / 4);
    for (let i = 0; i < links; i++) {
      const side = i % 4;
      const t = per <= 1 ? 0 : Math.floor(i / 4) / (per - 1) - 0.5;
      if (side === 0) pins.push([0.07, 0.06, 0.05, t * (w - 0.3), floor + 0.03, -d / 2 + 0.025]);
      else if (side === 1) pins.push([0.05, 0.06, 0.07, w / 2 - 0.025, floor + 0.03, t * (d - 0.3)]);
      else if (side === 2) pins.push([0.07, 0.06, 0.05, t * (w - 0.3), floor + 0.03, d / 2 - 0.025]);
      else pins.push([0.05, 0.06, 0.07, -w / 2 + 0.025, floor + 0.03, t * (d - 0.3)]);
    }
    if (pins.length) out.add(mesh(boxes(pins), plain(p, ctx, GOLD)));
    // The heat spreader: a dark steel lid of the part's colour with a bright metal rim, and a pressed centre that
    // catches the light. Dark enough for the name printed across it to read.
    const lid = mixHex(bodyColor(p, 0.7), TIN, 0.14);
    const lw = w * 0.74;
    const ld = d * 0.74;
    out.add(mesh(boxes([[lw, 0.13, ld, 0, floor + 0.265, 0]]), plain(p, ctx, lid), true));
    const rim = 0.03;
    out.add(mesh(boxes([
      [lw, 0.01, rim, 0, floor + 0.334, -ld / 2 + rim / 2],
      [lw, 0.01, rim, 0, floor + 0.334, ld / 2 - rim / 2],
      [rim, 0.01, ld, -lw / 2 + rim / 2, floor + 0.334, 0],
      [rim, 0.01, ld, lw / 2 - rim / 2, floor + 0.334, 0],
    ]), plain(p, ctx, TIN)));
    out.add(mesh(boxes([[w * 0.42, 0.012, d * 0.42, 0, floor + 0.336, 0]]), plain(p, ctx, mixHex(lid, "#ffffff", 0.18))));
    // One via on the lid per part it holds.
    const vias: Box[] = [];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      vias.push([0.035, 0.01, 0.035, Math.cos(a) * w * 0.29, floor + 0.336, Math.sin(a) * d * 0.29]);
    }
    out.add(mesh(boxes(vias), plain(p, ctx, GOLD)));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

export function coreFace(_p: Params): Face {
  return { x0: -0.6, x1: 0.6, z0: -0.6, z1: 0.6, y: 0.098 };
}

/** A library: a socketed memory package. A socket with one gold contact per part it offers (`n`), the chip sitting in
 * it, a notch at pin one and a window for its label. */
export const library: NodeShape = {
  category: "node",
  bounds: () => [1.6, 0.5, 1.1],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 4), 1, 20);
    const out = group();
    // Socket rails down the two long sides, one contact per part offered.
    const contacts: Box[] = [];
    const pitch = Math.min(0.16, (w - 0.4) / n);
    for (let i = 0; i < n; i++) {
      const x = (i - (n - 1) / 2) * pitch;
      for (const s of [-1, 1]) contacts.push([0.06, 0.03, 0.08, x, floor + 0.07, s * (d / 2 - 0.08)]);
    }
    out.add(mesh(boxes([[w, 0.12, 0.14, 0, floor + 0.06, -d / 2 + 0.07], [w, 0.12, 0.14, 0, floor + 0.06, d / 2 - 0.07]]), plain(p, ctx, "#20242c"), true));
    out.add(mesh(boxes(contacts), plain(p, ctx, GOLD)));
    // The chip in the socket: a moulded body in the part's colour with a notch at pin one and a label window.
    out.add(at(mesh(new THREE.BoxGeometry(w * 0.82, 0.2, d * 0.6), colored(p, ctx, bodyColor(p, 0.45)), true), 0, floor + 0.22, 0));
    out.add(mesh(boxes([[0.1, 0.012, 0.1, -w * 0.32, floor + 0.326, -d * 0.18]]), plain(p, ctx, bodyColor(p, 0.62))));
    out.add(mesh(boxes([[w * 0.4, 0.006, d * 0.3, w * 0.08, floor + 0.323, 0]]), plain(p, ctx, mixHex(bodyColor(p, 0.5), "#ffffff", 0.1))));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

export function libraryFace(_p: Params): Face {
  return { x0: -0.5, x1: 0.5, z0: -0.16, z1: 0.16, y: 0.078 };
}

/** A driver: a power device on a metal tab. The tab and its fins take the heat (`hot`), one leg per link it drives
 * (`links`), and its body sits on a moulded carrier. */
export const driver: NodeShape = {
  category: "node",
  bounds: () => [1.1, 0.55, 0.9],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const hot = Math.max(0, Math.min(1, num(p, "hot", 0.5)));
    const links = clampInt(num(p, "links", 3), 0, 8);
    const out = group();
    // The body: a moulded DPAK block in the part's colour.
    out.add(at(mesh(new THREE.BoxGeometry(w * 0.72, 0.24, d * 0.9), colored(p, ctx, bodyColor(p, 0.4)), true), -w * 0.08, floor + 0.16, 0));
    // The tab: bright metal over the back, with fins that run warmer the hotter it runs.
    const tabColor = mixHex(TIN, "#ff6a3d", hot * 0.6);
    out.add(mesh(boxes([[w * 0.5, 0.06, d * 0.7, -w * 0.08, floor + 0.31, 0]]), plain(p, ctx, tabColor), true));
    const fins: Box[] = [];
    for (let i = 0; i < 5; i++) fins.push([0.02, 0.12, d * 0.6, -w * 0.26 + i * w * 0.09, floor + 0.39, 0]);
    out.add(mesh(boxes(fins), plain(p, ctx, tabColor)));
    // One leg per link it drives, off the far side.
    const legs: Box[] = [];
    const pitch = Math.min(0.16, (d * 0.8) / Math.max(1, links));
    for (let i = 0; i < links; i++) legs.push([0.12, 0.05, 0.05, w * 0.28, floor + 0.025, (i - (links - 1) / 2) * pitch]);
    if (legs.length) out.add(mesh(boxes(legs), plain(p, ctx, GOLD)));
    // The gauge stripe down the near edge, in the part's colour.
    out.add(mesh(boxes([[w * 0.72, 0.01, 0.04, -w * 0.08, floor + 0.282, d * 0.44]]), colored(p, ctx)));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

/** Storage: a card socket with the card in it. One gold contact per part stored (`n`), a write-protect notch and a
 * label strip the name is printed on. */
export const storage: NodeShape = {
  category: "node",
  bounds: () => [1.7, 0.4, 1.1],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const floor = -h / 2;
    const n = clampInt(num(p, "n", 4), 1, 16);
    const out = group();
    // The socket: a low frame open at the front, with gold contact fingers on its floor.
    out.add(mesh(boxes([[w, 0.08, d * 0.9, 0, floor + 0.04, -d * 0.02], [w * 0.12, 0.14, d * 0.9, -w / 2 + 0.06, floor + 0.07, 0], [w * 0.12, 0.14, d * 0.9, w / 2 - 0.06, floor + 0.07, 0]]), plain(p, ctx, "#1b1f26"), true));
    const contacts: Box[] = [];
    const pitch = Math.min(0.14, (w - 0.4) / n);
    for (let i = 0; i < n; i++) contacts.push([0.06, 0.012, 0.1, (i - (n - 1) / 2) * pitch, floor + 0.086, d / 2 - 0.12]);
    out.add(mesh(boxes(contacts), plain(p, ctx, GOLD)));
    // The card, in the part's colour, with a write-protect notch cut at the back corner and a label strip.
    out.add(at(mesh(new THREE.BoxGeometry(w * 0.8, 0.06, d * 0.68), colored(p, ctx, mixHex(str(p, "color", "#888888"), "#2e3440", 0.35)), true), 0, floor + 0.18, -d * 0.06));
    out.add(mesh(boxes([[w * 0.06, 0.02, d * 0.1, w * 0.32, floor + 0.18, -d * 0.3]]), plain(p, ctx, "#0b0f14")));
    out.add(mesh(boxes([[w * 0.5, 0.006, d * 0.2, -w * 0.05, floor + 0.213, 0]]), plain(p, ctx, mixHex(bodyColor(p, 0.55), "#ffffff", 0.14))));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

export function storageFace(_p: Params): Face {
  return { x0: -0.42, x1: 0.42, z0: -0.1, z1: 0.1, y: 0.016 };
}

/** BEAM robot on a chip base: capacitor torso, visor head (faces only on AI agent/actors), gold antennae. */
export const agent: NodeShape = {
  category: "node",
  bounds: () => [1.25, 0.92, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("agent", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const style = str(p, "agentStyle", "beam");
    const color = str(p, "color", "#888888");
    const out = group();
    // Chip base holding corner pads + torso capacitor + visor head.
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.14, d), colored(p, ctx, bodyColor(p, 0.42)), true), 0, floor + 0.07, 0));
    out.add(mesh(boxes([[-w * 0.44, 0.03, d * 0.85, -w * 0.44, floor + 0.015, 0], [w * 0.44, 0.03, d * 0.85, w * 0.44, floor + 0.015, 0]].map((b) => [0.09, b[1]!, 0.09, b[3]!, b[4]!, 0])), plain(p, ctx, GOLD)));
    if (style === "tower") {
      out.add(mesh(boxes([[w * 0.34, 0.44, d * 0.42, -w * 0.2, floor + 0.36, 0], [w * 0.34, 0.44, d * 0.42, w * 0.2, floor + 0.36, 0]]), colored(p, ctx), true));
      out.add(mesh(boxes([[w * 0.72, 0.12, d * 0.48, 0, floor + 0.64, 0]]), plain(p, ctx, "#161b24")));
      out.add(mesh(boxes([[w * 0.54, 0.06, 0.02, 0, floor + 0.64, d * 0.245]]), glow(ctx, "#38bdf8")));
    } else {
      const torsoR = style === "visor" ? 0.24 : 0.2;
      out.add(at(mesh(new THREE.CylinderGeometry(torsoR, torsoR, 0.34, 14), colored(p, ctx), true), 0, floor + 0.31, 0));
      const legOffsets: Box[] = style === "beam"
        ? [[-0.28, floor + 0.2, -0.2], [0.28, floor + 0.2, -0.2], [-0.28, floor + 0.2, 0.2], [0.28, floor + 0.2, 0.2]].map(([lx, ly, lz]) => [0.05, 0.26, 0.05, lx!, ly!, lz!])
        : [[0, floor + 0.19, 0] as [number, number, number]].map(([lx, ly, lz]) => [0.36, 0.08, 0.36, lx, ly, lz]);
      out.add(mesh(boxes(legOffsets), plain(p, ctx, GOLD)));
      out.add(mesh(boxes([[0.46, 0.22, 0.38, 0, floor + 0.59, 0]]), plain(p, ctx, mixHex(color, "#1b2230", 0.7))));
      // Visor + twin antennae.
      out.add(mesh(boxes([[0.36, 0.09, 0.03, 0, floor + 0.6, 0.195]]), glow(ctx, "#38bdf8")));
      out.add(mesh(boxes([[0.025, 0.18, 0.025, -0.14, floor + 0.79, 0], [0.025, 0.18, 0.025, 0.14, floor + 0.79, 0]]), plain(p, ctx, GOLD)));
    }
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

/** LLM/model provider: translucent neural-core jar on a gold-rimmed socket base. */
export const model: NodeShape = {
  category: "node",
  bounds: () => [1.1, 0.9, 1.1],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("model", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w * 0.9, 0.12, d * 0.9), colored(p, ctx, bodyColor(p, 0.4)), true), 0, floor + 0.06, 0));
    out.add(at(mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.06, 18), plain(p, ctx, GOLD)), 0, floor + 0.15, 0));
    out.add(at(mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.54, 18), ctx.finish("solid", "#c58cff", 0.35, 0.4), true), 0, floor + 0.45, 0));
    out.add(at(mesh(new THREE.SphereGeometry(0.18, 14, 10), glow(ctx, "#c58cff", 0.9)), 0, floor + 0.46, 0));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

/** Chat bot transceiver: angled dish plates + signal masts on a chip carrier. */
export const bot: NodeShape = {
  category: "node",
  bounds: () => [1.2, 0.75, 0.9],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("bot", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.16, d), colored(p, ctx, bodyColor(p, 0.4)), true), 0, floor + 0.08, 0));
    out.add(mesh(boxes([[w * 0.65, 0.24, d * 0.55, 0, floor + 0.28, 0]]), colored(p, ctx), true));
    out.add(mesh(boxes([[0.03, 0.32, 0.03, -0.28, floor + 0.52, -0.1], [0.03, 0.26, 0.03, 0.28, floor + 0.49, -0.1]]), plain(p, ctx, TIN)));
    out.add(mesh(boxes([[0.1, 0.06, 0.1, -0.28, floor + 0.68, -0.1]]), glow(ctx, "#4fd18b")));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

/** Queue/event bus: multi-slot FIFO buffer rack on a copper carrier. */
export const queue: NodeShape = {
  category: "node",
  bounds: () => [1.5, 0.48, 0.95],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("queue", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.1, d), colored(p, ctx, bodyColor(p, 0.45)), true), 0, floor + 0.05, 0));
    const slots: Box[] = [];
    for (let i = 0; i < 4; i++) slots.push([0.22, 0.22, d * 0.66, -w * 0.33 + i * w * 0.22, floor + 0.21, 0]);
    out.add(mesh(boxes(slots), colored(p, ctx), true));
    out.add(mesh(boxes([[w * 0.88, 0.025, 0.04, 0, floor + 0.33, -d * 0.36], [w * 0.88, 0.025, 0.04, 0, floor + 0.33, d * 0.36]]), plain(p, ctx, COPPER)));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

/** Gateway/proxy: shielded bridge across inlet/outlet bus bars. */
export const gateway: NodeShape = {
  category: "node",
  bounds: () => [1.4, 0.56, 1.0],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("gateway", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.1, d), plain(p, ctx, PACKAGE), true), 0, floor + 0.05, 0));
    out.add(mesh(boxes([[w * 0.72, 0.28, d * 0.42, 0, floor + 0.24, 0]]), colored(p, ctx), true));
    out.add(mesh(boxes([[0.08, 0.34, d * 0.78, -w * 0.4, floor + 0.27, 0], [0.08, 0.34, d * 0.78, w * 0.4, floor + 0.27, 0]]), plain(p, ctx, TIN)));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

/** Plugin host / extension: keyed cartridge bay with gold edge fingers. */
export const plugin: NodeShape = {
  category: "node",
  bounds: () => [1.35, 0.5, 0.9],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("plugin", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.12, d), plain(p, ctx, PACKAGE), true), 0, floor + 0.06, 0));
    out.add(mesh(boxes([[w * 0.68, 0.26, d * 0.62, 0, floor + 0.25, -0.04]]), colored(p, ctx), true));
    const fingers: Box[] = [];
    for (let i = 0; i < 4; i++) fingers.push([0.1, 0.02, 0.1, -0.3 + i * 0.2, floor + 0.13, d * 0.38]);
    out.add(mesh(boxes(fingers), plain(p, ctx, GOLD)));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

/** Auth/identity: shielded key isolator with stepped wafer contacts. */
export const auth: NodeShape = {
  category: "node",
  bounds: () => [1.25, 0.52, 0.9],
  build(p, ctx) {
    const [w, h, d] = this.bounds(p);
    const variant = designed("auth", p, ctx, [w, h, d]);
    if (variant) return variant;
    const floor = -h / 2;
    const out = group();
    out.add(at(mesh(new THREE.BoxGeometry(w, 0.12, d), plain(p, ctx, FR4), true), 0, floor + 0.06, 0));
    out.add(mesh(boxes([[w * 0.72, 0.24, d * 0.68, 0, floor + 0.24, 0]]), colored(p, ctx, bodyColor(p, 0.3)), true));
    out.add(mesh(boxes([[0.28, 0.08, 0.16, 0, floor + 0.4, 0]]), plain(p, ctx, GOLD)));
    const g = halo(new THREE.BoxGeometry(w, h, d), p);
    if (g) out.add(at(g, 0, floor + h / 2, 0));
    return out;
  },
};

/** Every part by role, registered by circuit/index.ts. */
export const ROLE_PARTS: Record<string, NodeShape> = {
  pogo, jtag, dip, oled, opto, passives, relay, bargraph, socketed, sealed, shieldcan, heatsink, ghost, polished, trigger, secure, potted, tainted,
  core, library, driver, storage,
  agent, model, bot, queue, gateway, plugin, auth,
};
