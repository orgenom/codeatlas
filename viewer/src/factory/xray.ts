// A factory part opened up: the factory's dress for the lifted card (xray/card.ts).
//
// The card's layout and everything that can be clicked are the circuit's
// (round 15 and round 14 picks): the card floats over the part, bigger than
// it so names fit; what uses the part comes in on the left and what it uses
// leaves on the right, busiest first, each named on a dark backing; a route
// runs in to the file the link's evidence cites; notes light up on that file;
// a container shows each child as its part on the map; a part nobody measured
// shows itself and what the atlas says of it; a tab puts the part back.
//
// What it is made of is the factory's: a steel mezzanine deck with handrails on
// a scissor lift, a small station per file with its symbols listed on top, a
// roller belt stub per link, a little conveyor for the route in, a floor beacon
// per note, a raised name plate, a child as its part on a painted pad, and a
// notice board for a part nobody measured. To dress it another way, spread
// `factoryDress`, replace a piece and register it as an x-ray style.
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import type { LayerContext } from "../view/layers";
import { ASPECT_TOKENS } from "../view/marks";
import { DECAP } from "../circuit/decap";
import { baseName, childAsPart, liftedCard, type Card, type CardSizes, type Dress, type Rect } from "../xray/card";
import { DENSE, SYMBOL_TOKENS, xrayStyles, type Floor } from "../xray/styles";
import { SAFETY, STEEL, STEEL_DARK } from "./kit";

/** The circuit's sizes, with a little more height for a station and room at the back for a name plate. */
const SIZES: CardSizes = { ...DECAP, chip: 0.16, back: 0.86 };

const PAINT = "#eef1f5";
const BACKING = "#0b0d11";

/** Branch density on the stock X-ray's fixed scale: calm, amber at half of DENSE, red at DENSE. */
function warmth(card: Card, file: { loc: number; complexity?: number; test?: boolean }, measured: boolean, calm: string): string {
  const { token } = card;
  if (file.test) return token(ASPECT_TOKENS.how ?? "accent-3");
  if (!measured || !file.loc) return calm;
  const t = Math.min(1, (100 * (file.complexity ?? 0)) / file.loc / DENSE);
  return t < 0.5 ? mixHex(calm, token("warn"), t * 2) : mixHex(token("warn"), token("bad"), t * 2 - 1);
}

/** A flat bar from a to c on the floor, `wide` across: a painted line, a rail, a conveyor run. */
function bar(card: Card, k: string, a: [number, number], c: [number, number], y: number, wide: number, tall: number, color: string, ref: DataRef, opacity = 1): void {
  const dx = c[0] - a[0];
  const dz = c[1] - a[1];
  const len = Math.hypot(dx, dz);
  if (len < 1e-3) return;
  card.push({ kind: "box", key: card.key(k), ref, center: [(a[0] + c[0]) / 2, y + tall / 2, (a[1] + c[1]) / 2], size: [len + wide, tall, wide], color, opacity, yaw: -Math.atan2(dz, dx) });
}

/** The deck's plate, under everything on the card. */
const PLATE = mixHex(STEEL_DARK, "#0c0f14", 0.35);

/** The factory's card: what each piece of a part opened up is made of. */
export const factoryDress: Dress = {
  sizes: SIZES,
  silk: PAINT,
  backing: BACKING,
  faint: (partColor) => mixHex(PAINT, partColor, 0.45),
  rimColor: (ink) => mixHex(ink, STEEL_DARK, 0.35),
  bends: 90,
  plain: {
    showPart: true,
    backing: ({ key, push, own, surface }, r, tall) => {
      // A notice board under what the atlas says: dark, framed in safety yellow, pinned at its corners.
      const z0 = r.z + tall + 0.08;
      const d = Math.max(0.2, r.d - tall - 0.04);
      push({ kind: "box", key: key("board"), ref: own, center: [r.x + r.w / 2, surface + 0.01, z0 + d / 2], size: [r.w, 0.02, d], color: "#191c22", opacity: 1 });
      const t = 0.04;
      const bars: [number, number, number, number][] = [[r.x + r.w / 2, z0 + t / 2, r.w, t], [r.x + r.w / 2, z0 + d - t / 2, r.w, t], [r.x + t / 2, z0 + d / 2, t, d], [r.x + r.w - t / 2, z0 + d / 2, t, d]];
      bars.forEach(([bx, bz, w, dd], n) => push({ kind: "box", key: key(`board:edge:${n}`), ref: own, center: [bx, surface + 0.022, bz], size: [w, 0.006, dd], color: SAFETY, opacity: 1 }));
      // The words go on the board, over its frame (0.025 up), not on the floor under it.
      return 0.025;
    },
  },
  keyWords: { links: "belts: links", notes: "beacons: notes", files: "stations: files", parts: "parts: what is inside" },

  board({ key, push, own, sizes }, { x0, x1, z0, z1, CW, CD, CX, CZ, y0, top }) {
    const t = sizes.board;
    // A mezzanine deck: a steel grating plate, a kick plate round it, and a yellow handrail along the back and the front.
    push({ kind: "box", key: key("tray"), ref: own, center: [CX, y0 + t / 2, CZ], size: [CW, t, CD], color: PLATE, opacity: 1 });
    let n = 0;
    for (let gz = z0 + 0.14; gz < z1 - 0.1; gz += 0.14) push({ kind: "box", key: key(`grate:${n++}`), ref: own, center: [CX, top + 0.002, gz], size: [CW - 0.12, 0.004, 0.025], color: STEEL, opacity: 0.35 });
    const kick: [number, number, number, number][] = [[CW, 0.04, CX, z0 + 0.02], [CW, 0.04, CX, z1 - 0.02], [0.04, CD, x0 + 0.02, CZ], [0.04, CD, x1 - 0.02, CZ]];
    kick.forEach(([w, d, bx, bz], k) => push({ kind: "box", key: key(`edge:${k}`), ref: own, center: [bx, top + 0.04, bz], size: [w, 0.08, d], color: SAFETY, opacity: 1 }));
    for (const [z, side] of [[z0 + 0.04, "back"], [z1 - 0.04, "front"]] as const) {
      const posts = Math.max(2, Math.round(CW / 1.2) + 1);
      for (let p = 0; p < posts; p++) {
        const px = x0 + 0.04 + ((CW - 0.08) * p) / (posts - 1);
        push({ kind: "box", key: key(`rail:${side}:post:${p}`), ref: own, center: [px, top + 0.22, z], size: [0.035, 0.44, 0.035], color: SAFETY, opacity: 1 });
      }
      push({ kind: "tube", key: key(`rail:${side}`), ref: own, points: [[x0 + 0.04, top + 0.44, z], [x1 - 0.04, top + 0.44, z]], radius: 0.022, color: SAFETY, opacity: 1 });
      push({ kind: "tube", key: key(`rail:${side}:mid`), ref: own, points: [[x0 + 0.04, top + 0.24, z], [x1 - 0.04, top + 0.24, z]], radius: 0.014, color: SAFETY, opacity: 1 });
    }
  },

  tie({ key, push, own }, { cx, cz, partTop, part, y0 }) {
    // A scissor lift standing on the part: a base, crossed yellow arms in two planes, a platform under the card.
    const w = Math.min(1.3, Math.max(0.5, part.size[0] * 0.8));
    const d = Math.min(0.9, Math.max(0.35, part.size[2] * 0.6));
    push({ kind: "box", key: key("tie:base"), ref: own, center: [cx, partTop + 0.03, cz], size: [w + 0.1, 0.06, d + 0.1], color: STEEL_DARK, opacity: 1 });
    push({ kind: "box", key: key("tie"), ref: own, center: [cx, y0 - 0.03, cz], size: [w + 0.1, 0.06, d + 0.1], color: STEEL_DARK, opacity: 1 });
    const lo = partTop + 0.06;
    const hi = y0 - 0.06;
    const stages = Math.max(1, Math.round((hi - lo) / 0.45));
    const step = (hi - lo) / stages;
    for (let s = 0; s < stages; s++) {
      const a = lo + s * step;
      const b = a + step;
      for (const [side, z] of [[0, cz - d / 2], [1, cz + d / 2]] as const) {
        push({ kind: "tube", key: key(`tie:arm:${s}:${side}:0`), ref: own, points: [[cx - w / 2, a, z], [cx + w / 2, b, z]], radius: 0.025, color: SAFETY, opacity: 1 });
        push({ kind: "tube", key: key(`tie:arm:${s}:${side}:1`), ref: own, points: [[cx + w / 2, a, z], [cx - w / 2, b, z]], radius: 0.025, color: SAFETY, opacity: 1 });
      }
    }
  },

  title({ key, push, own, id, faint, ink, token }, { x0, x1, z0, CW, top }, name, facts) {
    const tab = SIZES.tab;
    const nameWidth = CW - 0.9 - tab - SIZES.tabGap - SIZES.details - 0.3;
    // A raised name plate: dark steel, a bolt in each corner, the name and facts on it.
    const w = Math.min(nameWidth + 0.2, Math.max(1.4, Math.max(name.length * 0.15, facts.length * 0.07) + 0.4));
    push({ kind: "box", key: key("plate"), ref: own, center: [x0 + 0.35 + w / 2, top + 0.04, z0 + 0.44], size: [w, 0.08, 0.66], color: "#20242b", opacity: 1 });
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b], n) => push({ kind: "disc", key: key(`plate:bolt:${n}`), ref: own, center: [x0 + 0.35 + w / 2 + a! * (w / 2 - 0.07), top + 0.083, z0 + 0.44 + b! * 0.26], radius: 0.025, height: 0.006, color: STEEL, opacity: 1 }));
    push({ kind: "print", key: key("lid"), ref: own, at: [x0 + 0.47, top + 0.086, z0 + 0.32], text: name, height: 0.24, width: w - 0.24, color: PAINT, opacity: 0.97, bold: true });
    push({ kind: "print", key: key("lid:facts"), ref: own, at: [x0 + 0.47, top + 0.086, z0 + 0.6], text: facts, height: 0.12, width: w - 0.24, color: faint, opacity: 0.92, mono: true });
    // The tab that puts the part back: a yellow and black safety plate.
    const close: DataRef = { type: "entity", id, part: "close" };
    const tabAt: Vec3 = [x1 - 0.42 - tab / 2, top + 0.03, z0 + 0.38];
    push({ kind: "box", key: key("close"), ref: close, center: tabAt, size: [tab, 0.06, 0.42], color: SAFETY, opacity: 1 });
    push({ kind: "print", key: key("close:name"), ref: close, at: [tabAt[0], tabAt[1] + 0.033, tabAt[2]], text: "× PUT BACK", height: 0.15, width: tab - 0.1, color: "#15171b", opacity: 0.95, align: "center", mono: true, bold: true });
    // Beside it, the way into the part's details (part card pick 13B), on a steel plate in the accent colour.
    const details: DataRef = { type: "entity", id, part: "details" };
    const detailsAt: Vec3 = [tabAt[0] - tab / 2 - SIZES.tabGap - SIZES.details / 2, tabAt[1], tabAt[2]];
    push({ kind: "box", key: key("details"), ref: details, center: detailsAt, size: [SIZES.details, 0.06, 0.42], color: mixHex(token("accent-1"), STEEL_DARK, 0.5), opacity: 1 });
    push({ kind: "print", key: key("details:name"), ref: details, at: [detailsAt[0], detailsAt[1] + 0.033, detailsAt[2]], text: "DETAILS · ENTER", height: 0.15, width: SIZES.details - 0.1, color: ink, opacity: 0.97, align: "center", mono: true, bold: true });
  },

  file(card, floor, i, r) {
    const { id, key, push, frame, row, surface, partColor, faint, token, centre, calm } = card;
    const f = floor.file;
    const ref: DataRef = { type: "file", id, index: floor.measured ? floor.index : -1 - floor.index };
    // An empty file: a spot marked out on the floor with nothing installed.
    if (floor.measured && !f.loc) {
      frame(`file:${i}`, ref, r, surface + 0.004, SAFETY, 0.6);
      push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, 0.002), size: [r.w, 0.002, r.d], color: PLATE, opacity: 1 });
      if (r.w > 0.35 && r.d > 0.18) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.08, surface + 0.006, r.z + r.d / 2], text: baseName(f.path), height: Math.min(0.12, r.d * 0.3), width: r.w - 0.16, color: faint, opacity: 0.8, mono: true });
      return 0.004;
    }
    const heat = warmth(card, f, floor.measured, calm);
    // A station: a steel body tinted by the part, a stripe in its heat down the front, a dark guard on top with its name painted.
    const h = SIZES.chip;
    push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, h), size: [r.w, h, r.d], color: mixHex(STEEL, partColor, 0.28), opacity: 1 });
    push({ kind: "box", key: key(`file:${i}:stripe`), ref, center: [r.x + r.w / 2, surface + h * 0.55, r.z + r.d + 0.004], size: [r.w * 0.86, h * 0.35, 0.01], color: heat, opacity: 1 });
    const guard: Rect = { x: r.x + 0.03, z: r.z + 0.03, w: Math.max(0.02, r.w - 0.06), d: Math.max(0.02, r.d - 0.06) };
    push({ kind: "box", key: key(`file:${i}:guard`), ref, center: centre(guard, 0.012, surface + h), size: [guard.w, 0.012, guard.d], color: "#1b1e24", opacity: 1 });
    const at = surface + h + 0.015;
    frame(`file:${i}`, ref, r, at);
    const symbols = f.symbols ?? [];
    const along = r.w < 0.9 && r.d > r.w * 1.8 && r.w > 0.16;
    const named = along || (r.w > 0.35 && r.d > 0.18);
    const title = Math.min(0.14, r.d * 0.3);
    if (along) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + r.w / 2, at + 0.002, r.z + r.d - 0.1], text: baseName(f.path), height: Math.min(0.14, r.w * 0.45), width: r.d - 0.2, color: PAINT, opacity: 0.95, mono: true, turned: true });
    else if (named) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.05, at + 0.002, r.z + title * 0.75], text: baseName(f.path), height: title, width: r.w - 0.1, color: PAINT, opacity: 0.95, mono: true });
    if (!floor.measured && named && !along && r.d > title * 3) {
      const cited = f.loc > 1 ? `cited · ${f.loc.toLocaleString("en")} lines` : "cited · not measured";
      push({ kind: "print", key: key(`file:${i}:said`), ref, at: [r.x + 0.05, at + 0.002, r.z + title * 2.1], text: cited, height: title * 0.8, width: r.w - 0.1, color: faint, opacity: 0.85, mono: true });
    }
    if (symbols.length) {
      let subs = symbols.map((_, sub) => sub);
      const span = (sub: number) => Math.max(1, (symbols[sub]!.end ?? symbols[sub]!.line) - symbols[sub]!.line + 1);
      if (subs.length > SIZES.pins) subs = subs.sort((a, b) => span(b) - span(a)).slice(0, SIZES.pins).sort((a, b) => a - b);
      // A parts list on its top: a row per symbol, in line order, in two columns when wide, a square in its kind's colour.
      const cols = r.w > 1.6 ? 2 : 1;
      const head = named && !along ? title * 1.5 + (r.d > title * 3 && !floor.measured ? title : 0) : 0.06;
      const rowsPer = Math.ceil(subs.length / cols);
      const pitch = Math.min(0.2, (r.d - head - 0.06) / Math.max(1, rowsPer));
      const colW = (r.w - 0.1) / cols;
      subs.forEach((sub, j) => {
        const s = symbols[sub]!;
        const c = Math.floor(j / rowsPer);
        const n = j % rowsPer;
        const z = r.z + head + (n + 0.5) * pitch;
        const sx = r.x + 0.05 + c * colW;
        const sref: DataRef = { type: "symbol", id, index: floor.index, sub };
        push({ kind: "box", key: key(`sym:${floor.index}:${sub}`), ref: sref, center: [sx + 0.04, at + 0.006, z], size: [Math.min(0.07, pitch * 0.6), 0.008, Math.min(0.07, pitch * 0.6)], color: token(SYMBOL_TOKENS[s.kind] ?? "accent-1"), opacity: s.public ? 1 : 0.5 });
        const th = Math.min(0.11, pitch * 0.62);
        if (th >= 0.04) push({ kind: "print", key: key(`sym:${floor.index}:${sub}:name`), ref: sref, at: [sx + 0.1, at + 0.004, z], text: s.name, height: th, width: colW - 0.14, color: s.public ? PAINT : mixHex(PAINT, "#1b1e24", 0.45), opacity: 0.95, mono: true });
        row(`sym:${floor.index}:${sub}:row`, sref, sx, sx + colW - 0.04, z, pitch * 0.8, at + 0.002, 0.035);
      });
    }
    for (let k = 0; k < Math.min(8, f.todos ?? 0); k++) {
      push({ kind: "box", key: key(`todo:${i}:${k}`), ref, center: [r.x + 0.07 + k * 0.1, at + 0.02, r.z + r.d - 0.05], size: [0.06, 0.04, 0.06], color: token("warn"), opacity: 1 });
    }
    return h;
  },

  child: (card, floor, r) => childAsPart(card, floor, r, PAINT, PLATE),

  note({ key, push }, n, x0, y, z, color, ref) {
    // A round beacon on the floor: a dark base, a dome in the note's colour, its glow round it.
    push({ kind: "disc", key: key(`note:${n}:base`), ref, center: [x0, y + 0.015, z], radius: 0.07, height: 0.03, color: "#1b1e24", opacity: 1 });
    push({ kind: "disc", key: key(`note:${n}`), ref, center: [x0, y + 0.06, z], radius: 0.05, height: 0.06, color: mixHex(color, "#ffffff", 0.2), opacity: 1 });
    push({ kind: "disc", key: key(`note:${n}:glow`), ref, center: [x0, y + 0.004, z], radius: 0.18, height: 0.002, color, opacity: 0.3 });
    return { center: [x0, y + 0.04, z], size: [0.14, 0.08, 0.14] };
  },

  linkEnd(card, { top }, s, outer, inner, z, ref, b) {
    const { key, push, ctx } = card;
    const sign = s === 0 ? -1 : 1;
    const color = String(ctx.bundles.find((bundle) => bundle.key === b)?.look.params.color ?? card.calm);
    // A roller belt stub: two side rails from the die out past the edge and down to the name, rollers across, a tote in the link's colour on it.
    const w = 0.12;
    for (const side of [-1, 1]) bar(card, `leg:${b}:rail:${side}`, [inner, z + side * (w / 2)], [outer + sign * 0.05, z + side * (w / 2)], top, 0.016, 0.04, color, ref);
    const len = Math.abs(outer - inner);
    const rollers = Math.max(2, Math.floor(len / 0.08));
    for (let k = 0; k < rollers; k++) {
      const rx = inner + sign * (0.04 + (k * (len - 0.04)) / rollers);
      push({ kind: "box", key: key(`leg:${b}:roll:${k}`), ref, center: [rx, top + 0.018, z], size: [0.025, 0.02, w], color: STEEL, opacity: 1 });
    }
    push({ kind: "box", key: key(`leg:${b}:0`), ref, center: [outer + sign * 0.15, top - 0.05, z], size: [0.3, 0.012, w], color: STEEL_DARK, opacity: 1, yaw: 0 });
    // Totes ride towards the die on the left (in), away from it on the right (out).
    const toteX = s === 0 ? inner - 0.14 : outer - 0.14;
    push({ kind: "box", key: key(`pad:${b}`), ref, center: [toteX, top + 0.065, z], size: [0.1, 0.07, 0.085], color, opacity: 1 });
  },

  lane: (card, k, a, c, y, ref) => bar(card, `trace:${k}`, a, c, y, 0.07, 0.025, mixHex(STEEL_DARK, STEEL, 0.4), ref),
  laneEnd: ({ key, push }, k, x0, z, y, ref) => push({ kind: "box", key: key(`via:${k}`), ref, center: [x0, y + 0.05, z], size: [0.07, 0.05, 0.07], color: SAFETY, opacity: 1 }),
};

xrayStyles.register("factory", (ctx: LayerContext, id: string, floors: Floor[]) => liftedCard(ctx, id, floors, factoryDress));
