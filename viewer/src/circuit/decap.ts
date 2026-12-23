// A chip with its lid off: the circuit's way to pull one thing apart.
//
// The stock X-ray (xray/index.ts) stacks a thing's files as floors above it,
// which on a board reads as a tower standing on a chip. A chip is opened the
// other way: above the part floats a small breakout board, the part's insides
// laid out on it the way the map lays out parts (x-ray card study, round 15:
// 1B 2C 3B 4B 5B 6B 7C 8B 9B 10B 11B 12B):
//
//   the board    in the part's own colour, darkened, with plated edges and a
//                mounting hole in each corner; its name printed in the back
//                corner and its kind, technology and size under it (3B)
//   chips        one per file, its area the file's lines of code, a black
//                package with its name on top (4B). An empty file is an
//                unfitted footprint. A long thin chip has its name along it
//   pins         one leg per symbol down the file's sides in line order (5B):
//                public ones long and gold, private ones short and tin, each
//                with a dot in its kind's colour and its name beside it (6B:
//                the metals carry the look, colour is kept for kinds)
//   parts        a container shows each child as the part it is on the map,
//                named, with its size and what is inside it (11B)
//   LEDs         one lit per note on the file its evidence cites (12B)
//   legs         one gull-wing leg per link out of the board's sides (7C):
//                what uses the part on the left, what it uses on the right,
//                the busiest first, each named past its leg's tip on a dark
//                backing. A copper trace with 45° bends runs from the leg to
//                the file the link's evidence cites (8B)
//   flex         an amber flex cable from the part's back edge up to the
//                board, as a lifted board stays connected (9B)
//
// Most atlases have no measured files, only the paths they cite. Such a part
// shows itself, drawn as on the map, with what the atlas does know printed
// under it: the paths it cites, what the part is for, then each note behind
// its LED (10B). A thing with nothing inside at all opens the same way.
//
// The board is bigger than the part (2C), so names fit, and its sides are only
// as wide as the legs need. It stands clear of anything taller under it, and
// things under it go unnamed while it is open (view/compose.ts). Every piece
// answers to the pointer as in the stock X-ray: the same refs, so the same cards.
//
// What a click does is shown before the click (opening-up study, round 14,
// pick 2B): every spot that acts has a fine light rim, a link's whole row (leg
// and name) answers for it, and the board's front edge prints the key. A tab
// at the back right corner puts the part back together (pick 9B).
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import { BOARD } from "../view/board";
import type { LayerContext } from "../view/layers";
import { ASPECT_TOKENS } from "../view/marks";
import { baseName, childAsPart, liftedCard, type Dress } from "../xray/card";
import { SYMBOL_TOKENS, xrayStyles, type Floor } from "../xray/styles";
import { COPPER, GOLD, PACKAGE, TIN } from "./kit";

// The card's layout and what can be clicked are shared with every layout (xray/card.ts); this is its dress.
export { share, wrap } from "../xray/card";

export const DECAP = {
  /** How far above the part the board floats. */
  lift: 0.7,
  /** The die: the part's size times `grow`, at least `least`, at most `most` (or the part's longer side), never more oblong than `oblong` to one. */
  grow: 1.7,
  least: 2.6,
  most: 7,
  oblong: 1.5,
  /** Then drawn `bigger` again, so file and symbol names fit (round 15, 2C): never under `smallest` nor over `largest`. */
  bigger: 1.5,
  smallest: 3.6,
  largest: 9,
  /** A part the atlas has no measured files for gets a die this wide (before `bigger`): there is less to lay out on it. */
  plain: 3.2,
  /** The board's thickness, and its margins: behind the die for the name, in front for the key, beside it for the legs. */
  board: 0.08,
  back: 0.78,
  front: 0.2,
  key: 0.26,
  legs: 0.42,
  bare: 0.3,
  /** Room one link takes down a side, at most and at least. Past the least, the rest are counted. */
  pitch: 0.34,
  tight: 0.2,
  /** Between chips, so their legs fit. */
  gap: 0.16,
  /** A chip's height, and the most legs one chip carries (the biggest symbols are kept). */
  chip: 0.09,
  pins: 40,
  /** The tab at the back right corner that puts the part back. */
  tab: 0.95,
  /** The tab beside it that opens the part's details (part card pick 13B), and the gap between them. */
  details: 1.2,
  tabGap: 0.12,
  /** How far a rim stands out round what it marks. */
  rim: 0.035,
  /** The smallest share of the die a file gets, so a tiny file can still be pointed at. */
  floor: 0.03,
};

/** The colours of a breakout board: the silkscreen, its fainter second line, the flex cable, the backing behind leg names. */
const SILK = "#eef2f8";
const FLEX = "#c8882a";
const FLEX_LINE = "#e0a54a";
const BACKING = "#0a0c10";
const HOLE = "#050608";
const CHIP_BODY = "#15171c";
const CHIP_NAME = "#c9ced8";
const CHIP_FACTS = "#8d94a1";

const span = (file: Extract<Floor, { kind: "file" }>["file"], sub: number) => Math.max(1, (file.symbols![sub]!.end ?? file.symbols![sub]!.line) - file.symbols![sub]!.line + 1);

/** The breakout board. */
export const BREAKOUT: Dress = {
  sizes: DECAP,
  silk: SILK,
  backing: BACKING,
  faint: (partColor) => mixHex(SILK, partColor, 0.45),
  rimColor: (ink) => mixHex(ink, PACKAGE, 0.35),
  bends: 45,
  plain: { showPart: true },
  keyWords: { links: "legs: links", notes: "lights: notes", files: "chips: files", parts: "parts: what is inside" },

  board({ key, push, own, partColor }, { x0, x1, z0, z1, CW, CD, CX, CZ, y0, top }) {
    push({ kind: "box", key: key("tray"), ref: own, center: [CX, y0 + DECAP.board / 2, CZ], size: [CW, DECAP.board, CD], color: mixHex(partColor, "#05070a", 0.72), opacity: 1 });
    // Plated edges and a mounting hole in each corner.
    const plated: [number, number, number, number][] = [[CW, 0.05, CX, z0 + 0.025], [CW, 0.05, CX, z1 - 0.025], [0.05, CD, x0 + 0.025, CZ], [0.05, CD, x1 - 0.025, CZ]];
    plated.forEach(([w, d, x, z], n) => push({ kind: "box", key: key(`edge:${n}`), ref: own, center: [x, top + 0.003, z], size: [w, 0.006, d], color: GOLD, opacity: 1 }));
    [[x0 + 0.22, z0 + 0.22], [x1 - 0.22, z0 + 0.22], [x0 + 0.22, z1 - 0.22], [x1 - 0.22, z1 - 0.22]].forEach(([x, z], n) => {
      push({ kind: "disc", key: key(`hole:${n}`), ref: own, center: [x!, top + 0.006, z!], radius: 0.11, height: 0.012, color: GOLD, opacity: 1 });
      push({ kind: "disc", key: key(`hole:${n}:in`), ref: own, center: [x!, top + 0.008, z!], radius: 0.065, height: 0.016, color: HOLE, opacity: 1 });
    });
  },

  tie({ key, push, own }, { cx, cz, partTop, part, y0, z0 }) {
    // The flex cable: from the part's back edge, back and up, into the board's underside behind the die.
    const flexW = Math.min(part.size[0] * 0.7, 1.1);
    const partBack = cz - part.size[2] / 2;
    push({
      kind: "ribbon",
      key: key("tie"),
      ref: own,
      points: [[cx, partTop + 0.012, partBack + 0.06], [cx, partTop + 0.1, partBack - 0.9], [cx, y0 - 0.25, z0 - 0.7], [cx, y0 - 0.006, z0 + 0.6]],
      width: flexW,
      color: FLEX,
      stripes: { count: 5, color: FLEX_LINE },
      opacity: 0.95,
    });
    push({ kind: "box", key: key("tie:part"), ref: own, center: [cx, partTop + 0.025, partBack + 0.08], size: [flexW + 0.1, 0.05, 0.16], color: "#22252b", opacity: 1 });
    push({ kind: "box", key: key("tie:board"), ref: own, center: [cx, y0 - 0.025, z0 + 0.62], size: [flexW + 0.1, 0.05, 0.16], color: "#22252b", opacity: 1 });
  },

  title({ key, push, own, id, faint, ink, token }, { x0, x1, z0, CW, top }, name, facts) {
    // The name, printed in the back corner, its facts under it; the tab that puts it back in the other corner.
    const nameWidth = CW - 0.9 - DECAP.tab - DECAP.tabGap - DECAP.details - 0.3;
    push({ kind: "print", key: key("lid"), ref: own, at: [x0 + 0.45, top + 0.006, z0 + 0.3 * BOARD.cardPrint], text: name, height: 0.28 * BOARD.cardPrint, width: nameWidth, color: SILK, opacity: 0.97, bold: true });
    push({ kind: "print", key: key("lid:facts"), ref: own, at: [x0 + 0.45, top + 0.006, z0 + 0.6 * BOARD.cardPrint], text: facts, height: 0.13 * BOARD.cardPrint, width: nameWidth, color: faint, opacity: 0.92, mono: true });
    const close: DataRef = { type: "entity", id, part: "close" };
    const tabAt: Vec3 = [x1 - 0.42 - DECAP.tab / 2, top + 0.025, z0 + 0.38];
    push({ kind: "box", key: key("close"), ref: close, center: tabAt, size: [DECAP.tab, 0.05, 0.42], color: mixHex(ink, PACKAGE, 0.72), opacity: 1 });
    push({ kind: "print", key: key("close:name"), ref: close, at: [tabAt[0], tabAt[1] + 0.03, tabAt[2]], text: "× PUT BACK", height: 0.15, width: DECAP.tab - 0.1, color: ink, opacity: 0.95, align: "center", mono: true, bold: true });
    // Beside it, the way into the part's details, said on the part itself (part card pick 13B).
    const details: DataRef = { type: "entity", id, part: "details" };
    const detailsAt: Vec3 = [tabAt[0] - DECAP.tab / 2 - DECAP.tabGap - DECAP.details / 2, tabAt[1], tabAt[2]];
    push({ kind: "box", key: key("details"), ref: details, center: detailsAt, size: [DECAP.details, 0.05, 0.42], color: mixHex(token("accent-1"), PACKAGE, 0.55), opacity: 1 });
    push({ kind: "print", key: key("details:name"), ref: details, at: [detailsAt[0], detailsAt[1] + 0.03, detailsAt[2]], text: "DETAILS · ENTER", height: 0.15, width: DECAP.details - 0.1, color: ink, opacity: 0.97, align: "center", mono: true, bold: true });
  },

  /** A file's chip: a black package, its name on top, and its symbols as legs down its sides. */
  file({ id, key, push, frame, row, surface, partColor, faint, token, centre }, floor, i, r) {
    const f = floor.file;
    const ref: DataRef = { type: "file", id, index: floor.measured ? floor.index : -1 - floor.index };
    // An empty file: a footprint with nothing fitted, as on a board where a part is left off.
    if (floor.measured && !f.loc) {
            frame(`file:${i}`, ref, r, surface + 0.004, SILK, 0.45);
      [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], n) =>
        push({ kind: "box", key: key(`file:${i}:pad:${n}`), ref, center: [r.x + r.w / 2 + a! * (r.w / 2 - 0.06), surface + 0.002, r.z + r.d / 2 + b! * (r.d / 2 - 0.06)], size: [0.06, 0.004, 0.06], color: TIN, opacity: 1 }),
      );
      push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, 0.002), size: [r.w, 0.002, r.d], color: mixHex(partColor, "#05070a", 0.78), opacity: 1 });
      if (r.w > 0.35 && r.d > 0.18) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.08, surface + 0.006, r.z + r.d / 2], text: baseName(f.path), height: Math.min(0.12, r.d * 0.3), width: r.w - 0.16, color: faint, opacity: 0.8, mono: true });
      return 0.004;
    }
    const h = DECAP.chip;
    const chipTop = surface + h;
        const fill = f.test ? mixHex(mixHex(token(ASPECT_TOKENS.how ?? "accent-3"), "#1b1e24", 0.7), "#0b0d12", 0.35) : CHIP_BODY;
    push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, h), size: [r.w, h, r.d], color: fill, opacity: 1 });
    frame(`file:${i}`, ref, r, chipTop + 0.003);
    push({ kind: "disc", key: key(`file:${i}:pin1`), ref, center: [r.x + r.w - 0.07, chipTop + 0.003, r.z + r.d - 0.07], radius: 0.03, height: 0.004, color: "#0a0b0d", opacity: 1 });
    const symbols = f.symbols ?? [];
    // A long thin chip has its name printed along its length, as real chips do.
    const along = r.w < 0.9 && r.d > r.w * 1.8 && r.w > 0.16;
    const named = along || (r.w > 0.35 && r.d > 0.18);
    const title = Math.min(0.14 * BOARD.cardPrint, r.d * 0.3);
    if (along) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + r.w / 2, chipTop + 0.006, r.z + r.d - 0.1], text: baseName(f.path), height: Math.min(0.14 * BOARD.cardPrint, r.w * 0.45), width: r.d - 0.2, color: CHIP_NAME, opacity: 0.95, mono: true, turned: true });
    else if (named) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.05, chipTop + 0.006, r.z + title * 0.75], text: baseName(f.path), height: title, width: r.w - 0.1, color: CHIP_NAME, opacity: 0.95, mono: true });
    // A file the atlas only cites: say so, and how much of it.
    if (!floor.measured && named && !along && r.d > title * 3) {
      const cited = f.loc > 1 ? `cited · ${f.loc.toLocaleString("en")} lines` : "cited · not measured";
      push({ kind: "print", key: key(`file:${i}:said`), ref, at: [r.x + 0.05, chipTop + 0.006, r.z + title * 2.1], text: cited, height: title * 0.8, width: r.w - 0.1, color: CHIP_FACTS, opacity: 0.85, mono: true });
    }
    if (!symbols.length) {
      // Plain legs along its sides, so it reads as a chip.
      const n = Math.max(2, Math.min(10, Math.floor(r.d / 0.14)));
      for (let k = 0; k < n; k++) {
        const z = r.z + ((k + 0.5) * r.d) / n;
        for (const [s, x] of [[0, r.x - 0.04], [1, r.x + r.w + 0.04]] as const) push({ kind: "box", key: key(`file:${i}:leg:${k}:${s}`), ref, center: [x, surface + 0.0125, z], size: [0.08, 0.025, 0.04], color: TIN, opacity: 1 });
      }
    } else {
      // Its symbols: a leg each down its sides in line order, left side first. The biggest are kept.
      let subs = symbols.map((_, sub) => sub);
      const pins = BOARD.cardPrint > 1 ? Math.round(16 / BOARD.cardPrint) : DECAP.pins; // Larger print has room for the longest few.
      if (subs.length > pins) subs = subs.sort((a, b) => span(f, b) - span(f, a)).slice(0, pins).sort((a, b) => a - b);
      const half = Math.ceil(subs.length / 2);
      const pitch = Math.min(0.22 * BOARD.cardPrint, (r.d - 0.12) / Math.max(1, half));
      subs.forEach((sub, j) => {
        const s = symbols[sub]!;
        const left = j < half;
        const n = left ? j : j - half;
        const z = r.z + 0.06 + (n + 0.5) * pitch + (r.d - 0.12 - half * pitch) / 2;
        const len = s.public ? 0.16 : 0.08;
        const sref: DataRef = { type: "symbol", id, index: floor.index, sub };
        const legX = left ? r.x - len / 2 : r.x + r.w + len / 2;
        push({ kind: "box", key: key(`sym:${floor.index}:${sub}`), ref: sref, center: [legX, surface + 0.0125, z], size: [len, 0.025, Math.min(0.06, pitch * 0.5)], color: s.public ? GOLD : TIN, opacity: 1 });
        push({ kind: "box", key: key(`sym:${floor.index}:${sub}:dot`), ref: sref, center: [left ? r.x - len + 0.02 : r.x + r.w + len - 0.02, surface + 0.04, z], size: [0.035, 0.03, 0.035], color: token(SYMBOL_TOKENS[s.kind] ?? "accent-1"), opacity: 1 });
        const th = Math.min(0.11 * BOARD.cardPrint, pitch * 0.62);
        const printed = th >= 0.05 && r.w > 0.5 && !along;
        if (printed) push({ kind: "print", key: key(`sym:${floor.index}:${sub}:name`), ref: sref, at: [left ? r.x + 0.09 : r.x + r.w - 0.09, chipTop + 0.006, z], text: s.name, height: th, width: r.w / 2 - 0.12, color: s.public ? "#e6e9ef" : CHIP_FACTS, opacity: 0.95, align: left ? "left" : "right", mono: true });
        // The leg and its name answer together.
        row(`sym:${floor.index}:${sub}:row`, sref, left ? r.x - len : r.x + r.w + len, left ? r.x + (printed ? r.w / 2 : 0.05) : r.x + r.w - (printed ? r.w / 2 : 0.05), z, pitch * 0.8, chipTop + 0.004, 0.035);
      });
    }
    for (let k = 0; k < Math.min(8, f.todos ?? 0); k++) {
      push({ kind: "box", key: key(`todo:${i}:${k}`), ref, center: [r.x + 0.07 + k * 0.1, chipTop + 0.02, r.z + r.d - 0.05], size: [0.06, 0.04, 0.06], color: token("warn"), opacity: 1 });
    }
    return h;
  },

  child: (card, floor, r) => childAsPart(card, floor, r, SILK, mixHex(card.partColor, "#05070a", 0.8)),

  /** A lit LED: a pale body, the light in the note's colour, and its glow on the board. */
  note({ key, push }, n, x, y, z, color, ref) {
    push({ kind: "box", key: key(`note:${n}:base`), ref, center: [x, y + 0.015, z], size: [0.12, 0.03, 0.08], color: "#e9e4d8", opacity: 1 });
    push({ kind: "box", key: key(`note:${n}`), ref, center: [x, y + 0.0375, z], size: [0.07, 0.035, 0.06], color: mixHex(color, "#ffffff", 0.2), opacity: 1 });
    push({ kind: "disc", key: key(`note:${n}:glow`), ref, center: [x, y + 0.058, z], radius: 0.13, height: 0.002, color, opacity: 0.28 });
    return { center: [x, y + 0.03, z], size: [0.12, 0.06, 0.08] };
  },

  /** A gull-wing leg out of the board's edge, and its gold lead in towards the die: the pad that answers for the link. */
  linkEnd({ key, push }, { top }, s, outer, inner, z, ref, b) {
    const sign = s === 0 ? -1 : 1;
    push({ kind: "box", key: key(`leg:${b}:0`), ref, center: [outer + sign * 0.09, top - 0.045, z], size: [0.18, 0.03, 0.07], color: TIN, opacity: 1 });
    push({ kind: "box", key: key(`leg:${b}:1`), ref, center: [outer + sign * 0.18, top - 0.11, z], size: [0.03, 0.1, 0.07], color: TIN, opacity: 1 });
    push({ kind: "box", key: key(`leg:${b}:2`), ref, center: [outer + sign * 0.25, top - 0.175, z], size: [0.14, 0.03, 0.07], color: TIN, opacity: 1 });
    push({ kind: "box", key: key(`pad:${b}`), ref, center: [(outer + inner) / 2, top + 0.0025, z], size: [Math.abs(outer - inner), 0.005, 0.05], color: GOLD, opacity: 1 });
  },

  /** Copper, with 45° bends, and a gold via where it reaches the file. */
  lane({ key, push }, k, a, c, y, ref) {
    const dx = c[0] - a[0];
    const dz = c[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-3) return;
    push({ kind: "box", key: key(`trace:${k}`), ref, center: [(a[0] + c[0]) / 2, y, (a[1] + c[1]) / 2], size: [len + 0.035, 0.006, 0.035], color: COPPER, opacity: 1, yaw: -Math.atan2(dz, dx) });
  },
  laneEnd: ({ key, push }, k, x, z, y, ref) => push({ kind: "disc", key: key(`via:${k}`), ref, center: [x, y + 0.004, z], radius: 0.035, height: 0.01, color: GOLD, opacity: 1 }),
};

xrayStyles.register("circuit", (ctx: LayerContext, id: string, floors: Floor[]) => liftedCard(ctx, id, floors, BREAKOUT));
