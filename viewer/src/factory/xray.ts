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
// What it is made of is the factory's, one knob per piece (`XCARD`, a row on
// the factory x-ray tuner page, round 18): the card (a workshop floor, a
// blueprint, a mezzanine deck), what lifts it (a scissor lift, a hose, crane
// chains), a file (a station, a pallet, a painted zone), a symbol (valves down
// a station's sides, or a parts list on its top), a link (a roller belt stub,
// a pipe, a painted arrow), the route in (painted lanes, an overhead rail, a
// little conveyor), a note (a stack light, a sign, a floor beacon), the name
// (stencilled on the floor, or on a raised name plate), a child (its map part
// on a painted pad, or a crate) and a part nobody measured (on a notice board,
// or words only). `card: "stack"` draws the stock stack of floors instead.
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import type { LayerContext } from "../view/layers";
import { ASPECT_TOKENS } from "../view/marks";
import { DECAP } from "../circuit/decap";
import { baseName, childAsPart, liftedCard, type Card, type CardSizes, type Dress, type Rect } from "../xray/card";
import { DENSE, SYMBOL_TOKENS, xrayStyles, type Floor } from "../xray/styles";
import { CONCRETE, SAFETY, STEEL, STEEL_DARK } from "./kit";

/** How the factory opens a part, today: the stock stack of floors. Each field is a row on the tuner page. */
export const XCARD_TODAY = {
  /** The card: the stock `stack` of floors, a workshop `floor` (painted bay on a slab), a `blueprint`, or a steel mezzanine `deck` with handrails. */
  card: "stack" as "stack" | "floor" | "blueprint" | "deck",
  /** What holds it up and joins it to the part: a `pole`, a `scissor` lift, a `hose` from the part's back, or crane `chains` to a hook above. */
  tie: "pole" as "pole" | "scissor" | "hose" | "chains",
  /** A file: a `station` (a small machine, its name painted on its guard), a `pallet` of cartons, or a painted floor `zone`. */
  files: "station" as "station" | "pallet" | "zone",
  /** A symbol: `valves` down the file's sides (public long and brass, private short and steel) named on its top, or a parts `list` on its top. */
  symbols: "valves" as "valves" | "list",
  /** A link: a roller `belt` stub with a tote on it, a `pipe` with flanges, or a painted floor `arrow`. */
  links: "belt" as "belt" | "pipe" | "arrow",
  /** The route from a link in to the file it cites: painted `lanes`, an overhead `rail`, a little `conveyor`, or `none`. */
  route: "lanes" as "lanes" | "rail" | "conveyor" | "none",
  /** A note: a `stack` light on the file, a `sign` on a post, or a round floor `beacon`. */
  notes: "stack" as "stack" | "sign" | "beacon",
  /** The part's name: `stencil`led on the floor, or on a raised name `plate`. */
  name: "stencil" as "stencil" | "plate",
  /** A child of a container: its map `part` on a painted pad, or a `crate` in its colour. */
  children: "part" as "part" | "crate",
  /** A part with nothing measured: itself on the card with what is known on a notice `board`, or `words` only. */
  plain: "board" as "board" | "words",
};
export type XCard = typeof XCARD_TODAY;

/** The tuner page's suggestion for every row. */
export const XCARD_SUGGESTED: XCard = { ...XCARD_TODAY, card: "floor", tie: "scissor", files: "station", symbols: "valves", links: "belt", route: "lanes", notes: "stack", name: "stencil", children: "part", plain: "board" };
/** The review picks (round 18): the workshop floor on crane chains, stations with a parts list, pipes and a little conveyor, signs on posts, a name plate. */
export const XCARD_PICKED: XCard = { ...XCARD_SUGGESTED, card: "deck", tie: "scissor", symbols: "list", links: "belt", route: "conveyor", notes: "beacon", name: "plate" };
/** The look in use: the picks. Change in place (or through the `knobs` registry, "factory-xray") and retune. */
export const XCARD: XCard = { ...XCARD_PICKED };

/** The circuit's sizes, with a little more height for a station and room at the back for a name plate. */
const SIZES: CardSizes = { ...DECAP, chip: 0.16, back: 0.86 };

const PAINT = "#eef1f5";
const BACKING = "#0b0d11";
const BRASS = "#c9a23a";
const RUBBER = "#1d2025";
const BLUE = "#173d6b";
const BLUE_LINE = "#cfe0ff";
const WOOD = "#8a6a43";
const CARTON = "#b48a58";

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

/** The dress for a set of knobs. */
export function factoryDress(x: XCard): Dress {
  const blueprint = x.card === "blueprint";
  const silk = blueprint ? BLUE_LINE : PAINT;
  const words: Record<string, string> = { belt: "belts: links", pipe: "pipes: links", arrow: "arrows: links", stack: "lights: notes", sign: "signs: notes", beacon: "beacons: notes", station: "stations: files", pallet: "pallets: files", zone: "zones: files" };
  /** The floor's paint under the die, by card. */
  const floorOf = (partColor: string) => (blueprint ? BLUE : x.card === "deck" ? mixHex(STEEL_DARK, "#0c0f14", 0.35) : mixHex(partColor, "#111419", 0.62));

  const dress: Dress = {
    sizes: SIZES,
    silk,
    backing: BACKING,
    faint: (partColor) => (blueprint ? mixHex(BLUE_LINE, BLUE, 0.35) : mixHex(PAINT, partColor, 0.45)),
    rimColor: (ink) => (blueprint ? mixHex(BLUE_LINE, BLUE, 0.2) : mixHex(ink, STEEL_DARK, 0.35)),
    bends: 90,
    plain: {
      showPart: x.plain === "board",
      backing:
        x.plain === "board"
          ? ({ key, push, own, surface }, r, tall) => {
              // A notice board under what the atlas says: dark, framed in safety yellow, pinned at its corners.
              const z0 = r.z + tall + 0.08;
              const d = Math.max(0.2, r.d - tall - 0.04);
              push({ kind: "box", key: key("board"), ref: own, center: [r.x + r.w / 2, surface + 0.01, z0 + d / 2], size: [r.w, 0.02, d], color: "#191c22", opacity: 1 });
              const t = 0.04;
              const bars: [number, number, number, number][] = [[r.x + r.w / 2, z0 + t / 2, r.w, t], [r.x + r.w / 2, z0 + d - t / 2, r.w, t], [r.x + t / 2, z0 + d / 2, t, d], [r.x + r.w - t / 2, z0 + d / 2, t, d]];
              bars.forEach(([bx, bz, w, dd], n) => push({ kind: "box", key: key(`board:edge:${n}`), ref: own, center: [bx, surface + 0.022, bz], size: [w, 0.006, dd], color: SAFETY, opacity: 1 }));
              // The words go on the board, over its frame (0.025 up), not on the floor under it.
              return 0.025;
            }
          : undefined,
    },
    keyWords: { links: words[x.links]!, notes: words[x.notes]!, files: words[x.files]!, parts: "parts: what is inside" },

    board({ key, push, own, partColor, sizes }, { x0, x1, z0, z1, CW, CD, CX, CZ, y0, top, cx, cz, W, D }) {
      const t = sizes.board;
      if (blueprint) {
        // A blueprint: a blue sheet, a double border, a faint grid, and a title block in the front right corner.
        push({ kind: "box", key: key("tray"), ref: own, center: [CX, y0 + t / 2, CZ], size: [CW, t, CD], color: BLUE, opacity: 1 });
        const lines: [number, number, number, number][] = [];
        for (const inset of [0.1, 0.16]) lines.push([CW - inset * 2, 0.012, CX, z0 + inset], [CW - inset * 2, 0.012, CX, z1 - inset], [0.012, CD - inset * 2, x0 + inset, CZ], [0.012, CD - inset * 2, x1 - inset, CZ]);
        lines.forEach(([w, d, bx, bz], n) => push({ kind: "box", key: key(`edge:${n}`), ref: own, center: [bx, top + 0.002, bz], size: [w, 0.004, d], color: BLUE_LINE, opacity: 0.85 }));
        const step = 0.5;
        let n = 0;
        for (let gx = x0 + 0.16 + step; gx < x1 - 0.16; gx += step) push({ kind: "box", key: key(`grid:x:${n++}`), ref: own, center: [gx, top + 0.001, CZ], size: [0.006, 0.002, CD - 0.32], color: BLUE_LINE, opacity: 0.16 });
        n = 0;
        for (let gz = z0 + 0.16 + step; gz < z1 - 0.16; gz += step) push({ kind: "box", key: key(`grid:z:${n++}`), ref: own, center: [CX, top + 0.001, gz], size: [CW - 0.32, 0.002, 0.006], color: BLUE_LINE, opacity: 0.16 });
        return;
      }
      if (x.card === "deck") {
        // A mezzanine deck: a steel grating plate, a kick plate round it, and a yellow handrail along the back and the front.
        push({ kind: "box", key: key("tray"), ref: own, center: [CX, y0 + t / 2, CZ], size: [CW, t, CD], color: mixHex(STEEL_DARK, "#0c0f14", 0.35), opacity: 1 });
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
        return;
      }
      // A workshop floor: a concrete slab, the die painted in the part's colour like a bay on the map, a tape line round it, and hatched corners.
      push({ kind: "box", key: key("tray"), ref: own, center: [CX, y0 + t / 2, CZ], size: [CW, t, CD], color: mixHex(CONCRETE, partColor, 0.12), opacity: 1 });
      const pad = 0.12;
      const px0 = cx - W / 2 - pad;
      const pz0 = cz - D / 2 - pad;
      const pw = W + pad * 2;
      const pd = D + pad * 2;
      push({ kind: "box", key: key("paint"), ref: own, center: [px0 + pw / 2, top + 0.001, pz0 + pd / 2], size: [pw, 0.002, pd], color: floorOf(partColor), opacity: 1 });
      const tape = 0.05;
      const ring: [number, number, number, number][] = [[pw, tape, px0 + pw / 2, pz0 + tape / 2], [pw, tape, px0 + pw / 2, pz0 + pd - tape / 2], [tape, pd, px0 + tape / 2, pz0 + pd / 2], [tape, pd, px0 + pw - tape / 2, pz0 + pd / 2]];
      ring.forEach(([w, d, bx, bz], n) => push({ kind: "box", key: key(`edge:${n}`), ref: own, center: [bx, top + 0.003, bz], size: [w, 0.004, d], color: mixHex(partColor, "#ffffff", 0.3), opacity: 1 }));
      // Hatching in the card's four corners: short black and yellow stripes at 45 degrees.
      [[x0, z0, 1, 1], [x1, z0, -1, 1], [x0, z1, 1, -1], [x1, z1, -1, -1]].forEach(([hx, hz, sx, sz], c) => {
        for (let s = 0; s < 4; s++) {
          const o = 0.1 + s * 0.09;
          push({ kind: "box", key: key(`hatch:${c}:${s}`), ref: own, center: [hx! + (sx! * o) / 2, top + 0.003, hz! + (sz! * o) / 2], size: [o * 1.41, 0.004, 0.035], color: s % 2 ? "#15171b" : SAFETY, opacity: 0.95, yaw: sx! * sz! > 0 ? Math.PI / 4 : -Math.PI / 4 });
        }
      });
    },

    tie({ key, push, own }, { cx, cz, partTop, part, y0, z0, x0, x1, z1 }) {
      const h = y0 - partTop;
      if (x.tie === "pole") {
        push({ kind: "box", key: key("tie"), ref: own, center: [cx, partTop + h / 2, cz], size: [0.08, h, 0.08], color: STEEL, opacity: 1 });
        return;
      }
      if (x.tie === "hose") {
        // A black hose with yellow bands from the part's back edge up into the card's underside: lifted, still connected.
        const wide = Math.min(part.size[0] * 0.5, 0.7);
        const back = cz - part.size[2] / 2;
        push({ kind: "ribbon", key: key("tie"), ref: own, points: [[cx, partTop + 0.012, back + 0.06], [cx, partTop + 0.1, back - 0.9], [cx, y0 - 0.25, z0 - 0.7], [cx, y0 - 0.006, z0 + 0.6]], width: wide, color: RUBBER, stripes: { count: 2, color: SAFETY }, opacity: 0.97 });
        push({ kind: "box", key: key("tie:part"), ref: own, center: [cx, partTop + 0.03, back + 0.08], size: [wide + 0.12, 0.06, 0.16], color: STEEL, opacity: 1 });
        push({ kind: "box", key: key("tie:board"), ref: own, center: [cx, y0 - 0.03, z0 + 0.62], size: [wide + 0.12, 0.06, 0.16], color: STEEL, opacity: 1 });
        return;
      }
      if (x.tie === "chains") {
        // Four chains from the card's corners up to a hook block high above it, and the crane's cable on up.
        const hook: Vec3 = [cx, y0 + 4, (z0 + z1) / 2];
        const corners: [number, number][] = [[x0 + 0.12, z0 + 0.12], [x1 - 0.12, z0 + 0.12], [x0 + 0.12, z1 - 0.12], [x1 - 0.12, z1 - 0.12]];
        corners.forEach(([x, z], n) => push({ kind: "tube", key: key(`tie:chain:${n}`), ref: own, points: [[x, y0 + 0.12, z], hook], radius: 0.014, color: STEEL, opacity: 0.85, dash: true }));
        push({ kind: "box", key: key("tie"), ref: own, center: [hook[0], hook[1] + 0.09, hook[2]], size: [0.22, 0.18, 0.12], color: SAFETY, opacity: 1 });
        push({ kind: "tube", key: key("tie:cable"), ref: own, points: [[hook[0], hook[1] + 0.18, hook[2]], [hook[0], hook[1] + 1.6, hook[2]]], radius: 0.012, color: STEEL_DARK, opacity: 1 });
        return;
      }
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
      if (x.name === "plate") {
        // A raised name plate: dark steel, a bolt in each corner, the name and facts on it.
        const w = Math.min(nameWidth + 0.2, Math.max(1.4, Math.max(name.length * 0.15, facts.length * 0.07) + 0.4));
        push({ kind: "box", key: key("plate"), ref: own, center: [x0 + 0.35 + w / 2, top + 0.04, z0 + 0.44], size: [w, 0.08, 0.66], color: "#20242b", opacity: 1 });
        [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b], n) => push({ kind: "disc", key: key(`plate:bolt:${n}`), ref: own, center: [x0 + 0.35 + w / 2 + a! * (w / 2 - 0.07), top + 0.083, z0 + 0.44 + b! * 0.26], radius: 0.025, height: 0.006, color: STEEL, opacity: 1 }));
        push({ kind: "print", key: key("lid"), ref: own, at: [x0 + 0.47, top + 0.086, z0 + 0.32], text: name, height: 0.24, width: w - 0.24, color: silk, opacity: 0.97, bold: true });
        push({ kind: "print", key: key("lid:facts"), ref: own, at: [x0 + 0.47, top + 0.086, z0 + 0.6], text: facts, height: 0.12, width: w - 0.24, color: faint, opacity: 0.92, mono: true });
      } else {
        // Stencilled on the floor in the back corner, as the map names a bay.
        push({ kind: "print", key: key("lid"), ref: own, at: [x0 + 0.45, top + 0.006, z0 + 0.3], text: name.toUpperCase(), height: 0.28, width: nameWidth, color: silk, opacity: 0.95, bold: true });
        push({ kind: "print", key: key("lid:facts"), ref: own, at: [x0 + 0.45, top + 0.006, z0 + 0.6], text: facts, height: 0.13, width: nameWidth, color: faint, opacity: 0.92, mono: true });
      }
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
        push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, 0.002), size: [r.w, 0.002, r.d], color: floorOf(partColor), opacity: 1 });
        if (r.w > 0.35 && r.d > 0.18) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.08, surface + 0.006, r.z + r.d / 2], text: baseName(f.path), height: Math.min(0.12, r.d * 0.3), width: r.w - 0.16, color: faint, opacity: 0.8, mono: true });
        return 0.004;
      }
      const heat = warmth(card, f, floor.measured, calm);
      let h = 0.004;
      let at = surface + 0.006;
      if (x.files === "zone") {
        // A painted zone: the floor painted in the file's heat, a tape line round it, its name stencilled.
        push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, 0.003), size: [r.w, 0.003, r.d], color: mixHex(heat, "#111419", 0.55), opacity: 1 });
        frame(`file:${i}`, ref, r, surface + 0.005, mixHex(heat, "#ffffff", 0.3), 0.9);
      } else if (x.files === "pallet") {
        // A pallet of cartons: the pallet as big as the file, more cartons the more lines, the top one labelled in its heat.
        push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, 0.05), size: [r.w, 0.05, r.d], color: WOOD, opacity: 1 });
        const layers = Math.max(1, Math.min(3, Math.round(Math.log10(Math.max(10, f.loc)) - 0.5)));
        const per = 0.07;
        push({ kind: "box", key: key(`file:${i}:load`), ref, center: [r.x + r.w / 2, surface + 0.05 + (layers * per) / 2, r.z + r.d / 2], size: [Math.max(0.02, r.w - 0.06), layers * per, Math.max(0.02, r.d - 0.06)], color: CARTON, opacity: 1 });
        for (let l = 1; l < layers; l++) push({ kind: "box", key: key(`file:${i}:seam:${l}`), ref, center: [r.x + r.w / 2, surface + 0.05 + l * per, r.z + r.d / 2], size: [Math.max(0.02, r.w - 0.05), 0.006, Math.max(0.02, r.d - 0.05)], color: mixHex(CARTON, "#000000", 0.35), opacity: 1 });
        h = 0.05 + layers * per;
        at = surface + h + 0.003;
        push({ kind: "box", key: key(`file:${i}:label`), ref, center: [r.x + r.w / 2, at - 0.002, r.z + Math.min(0.12, r.d * 0.2)], size: [Math.max(0.02, r.w - 0.12), 0.004, Math.min(0.14, r.d * 0.25)], color: heat, opacity: 1 });
        frame(`file:${i}`, ref, { x: r.x + 0.03, z: r.z + 0.03, w: r.w - 0.06, d: r.d - 0.06 }, at);
      } else {
        // A station: a steel body tinted by the part, a stripe in its heat down the front, a dark guard on top with its name painted.
        h = SIZES.chip;
        push({ kind: "box", key: key(`file:${i}`), ref, center: centre(r, h), size: [r.w, h, r.d], color: mixHex(STEEL, partColor, 0.28), opacity: 1 });
        push({ kind: "box", key: key(`file:${i}:stripe`), ref, center: [r.x + r.w / 2, surface + h * 0.55, r.z + r.d + 0.004], size: [r.w * 0.86, h * 0.35, 0.01], color: heat, opacity: 1 });
        const guard: Rect = { x: r.x + 0.03, z: r.z + 0.03, w: Math.max(0.02, r.w - 0.06), d: Math.max(0.02, r.d - 0.06) };
        push({ kind: "box", key: key(`file:${i}:guard`), ref, center: centre(guard, 0.012, surface + h), size: [guard.w, 0.012, guard.d], color: "#1b1e24", opacity: 1 });
        at = surface + h + 0.015;
        frame(`file:${i}`, ref, r, at);
      }
      const symbols = f.symbols ?? [];
      const along = r.w < 0.9 && r.d > r.w * 1.8 && r.w > 0.16;
      const named = along || (r.w > 0.35 && r.d > 0.18);
      const title = Math.min(0.14, r.d * 0.3);
      const nameColor = x.files === "pallet" ? "#1a1408" : silk;
      if (along) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + r.w / 2, at + 0.002, r.z + r.d - 0.1], text: baseName(f.path), height: Math.min(0.14, r.w * 0.45), width: r.d - 0.2, color: nameColor, opacity: 0.95, mono: true, turned: true });
      else if (named) push({ kind: "print", key: key(`file:${i}:name`), ref, at: [r.x + 0.05, at + 0.002, r.z + title * 0.75], text: baseName(f.path), height: title, width: r.w - 0.1, color: nameColor, opacity: 0.95, mono: true });
      if (!floor.measured && named && !along && r.d > title * 3) {
        const cited = f.loc > 1 ? `cited · ${f.loc.toLocaleString("en")} lines` : "cited · not measured";
        push({ kind: "print", key: key(`file:${i}:said`), ref, at: [r.x + 0.05, at + 0.002, r.z + title * 2.1], text: cited, height: title * 0.8, width: r.w - 0.1, color: faint, opacity: 0.85, mono: true });
      }
      if (symbols.length) {
        let subs = symbols.map((_, sub) => sub);
        const span = (sub: number) => Math.max(1, (symbols[sub]!.end ?? symbols[sub]!.line) - symbols[sub]!.line + 1);
        if (subs.length > SIZES.pins) subs = subs.sort((a, b) => span(b) - span(a)).slice(0, SIZES.pins).sort((a, b) => a - b);
        if (x.symbols === "list") {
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
            if (th >= 0.04) push({ kind: "print", key: key(`sym:${floor.index}:${sub}:name`), ref: sref, at: [sx + 0.1, at + 0.004, z], text: s.name, height: th, width: colW - 0.14, color: s.public ? nameColor : mixHex(nameColor, x.files === "pallet" ? CARTON : "#1b1e24", 0.45), opacity: 0.95, mono: true });
            row(`sym:${floor.index}:${sub}:row`, sref, sx, sx + colW - 0.04, z, pitch * 0.8, at + 0.002, 0.035);
          });
        } else {
          // Valves down its sides in line order, left side first: public ones long and brass, private ones short and steel, a handwheel in its kind's colour.
          const half = Math.ceil(subs.length / 2);
          const pitch = Math.min(0.22, (r.d - 0.12) / Math.max(1, half));
          const y = surface + Math.min(h, 0.08) / 2 + 0.01;
          subs.forEach((sub, j) => {
            const s = symbols[sub]!;
            const left = j < half;
            const n = left ? j : j - half;
            const z = r.z + 0.06 + (n + 0.5) * pitch + (r.d - 0.12 - half * pitch) / 2;
            const len = s.public ? 0.16 : 0.08;
            const sref: DataRef = { type: "symbol", id, index: floor.index, sub };
            const legX = left ? r.x - len / 2 : r.x + r.w + len / 2;
            push({ kind: "box", key: key(`sym:${floor.index}:${sub}`), ref: sref, center: [legX, y, z], size: [len, 0.035, Math.min(0.05, pitch * 0.45)], color: s.public ? BRASS : STEEL, opacity: 1 });
            push({ kind: "disc", key: key(`sym:${floor.index}:${sub}:dot`), ref: sref, center: [left ? r.x - len + 0.025 : r.x + r.w + len - 0.025, y + 0.03, z], radius: Math.min(0.04, pitch * 0.35), height: 0.02, color: token(SYMBOL_TOKENS[s.kind] ?? "accent-1"), opacity: 1 });
            const th = Math.min(0.11, pitch * 0.62);
            const printed = th >= 0.05 && r.w > 0.5 && !along;
            if (printed) push({ kind: "print", key: key(`sym:${floor.index}:${sub}:name`), ref: sref, at: [left ? r.x + 0.09 : r.x + r.w - 0.09, at + 0.002, z], text: s.name, height: th, width: r.w / 2 - 0.12, color: s.public ? nameColor : faint, opacity: 0.95, align: left ? "left" : "right", mono: true });
            row(`sym:${floor.index}:${sub}:row`, sref, left ? r.x - len : r.x + r.w + len, left ? r.x + (printed ? r.w / 2 : 0.05) : r.x + r.w - (printed ? r.w / 2 : 0.05), z, pitch * 0.8, at, 0.035);
          });
        }
      }
      for (let k = 0; k < Math.min(8, f.todos ?? 0); k++) {
        push({ kind: "box", key: key(`todo:${i}:${k}`), ref, center: [r.x + 0.07 + k * 0.1, at + 0.02, r.z + r.d - 0.05], size: [0.06, 0.04, 0.06], color: token("warn"), opacity: 1 });
      }
      return h;
    },

    child(card, floor, r) {
      if (x.children === "part") return childAsPart(card, floor, r, silk, floorOf(card.partColor));
      // A crate in the child's colour, its name stencilled on the lid, its size and what is inside under it.
      const { world, key, push, surface, ctx } = card;
      const child = world.entities.get(floor.id);
      const ref: DataRef = { type: "entity", id: floor.id, part: "floor" };
      card.spots.add("parts");
      const color = String(ctx.lookOf?.(floor.id)?.params.color ?? card.calm);
      const tall = Math.min(0.35, Math.max(0.12, Math.min(r.w, r.d) * 0.25));
      push({ kind: "box", key: key(`floor:${floor.id}`), ref, center: card.centre(r, tall), size: [r.w, tall, r.d], color: mixHex(color, "#2a2116", 0.35), opacity: 1 });
      for (const [n, f] of [0.25, 0.75].entries()) push({ kind: "box", key: key(`floor:${floor.id}:band:${n}`), ref, center: [r.x + r.w * f, surface + tall / 2, r.z + r.d / 2], size: [0.04, tall + 0.004, r.d + 0.004], color: mixHex(color, "#000000", 0.45), opacity: 1 });
      card.frame(`floor:${floor.id}`, ref, r, surface + tall + 0.004);
      const title = Math.min(0.3, Math.max(0.1, Math.min(r.d * 0.22, r.w * 0.09)));
      if (r.w > 0.35 && r.d > title * 2) push({ kind: "print", key: key(`floor:${floor.id}:name`), ref, at: [r.x + 0.08, surface + tall + 0.006, r.z + title * 0.9], text: ctx.nameOf?.(floor.id) ?? child?.raw.name ?? floor.id, height: title, width: r.w - 0.16, color: PAINT, opacity: 0.95, bold: true });
      const loc = Number((child?.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);
      const inside = (child?.children.length ?? 0) + (world.files.get(floor.id)?.length ?? 0);
      const about = [child?.raw.kind.replace(/_/g, " ") ?? "part", loc ? `${loc.toLocaleString("en")} lines` : "", inside ? `▸ ${inside} inside` : ""].filter(Boolean).join(" · ");
      if (r.w > 0.35 && r.d > title * 4) push({ kind: "print", key: key(`floor:${floor.id}:facts`), ref, at: [r.x + 0.08, surface + tall + 0.006, r.z + title * 2], text: about, height: title * 0.55, width: r.w - 0.16, color: mixHex(PAINT, color, 0.4), opacity: 0.9, mono: true });
    },

    note({ key, push }, n, x0, y, z, color, ref) {
      if (x.notes === "sign") {
        // A sign on a post in the note's colour, edged dark.
        push({ kind: "box", key: key(`note:${n}:base`), ref, center: [x0, y + 0.13, z], size: [0.025, 0.26, 0.025], color: STEEL, opacity: 1 });
        push({ kind: "box", key: key(`note:${n}`), ref, center: [x0, y + 0.3, z], size: [0.16, 0.13, 0.02], color, opacity: 1 });
        push({ kind: "box", key: key(`note:${n}:edge`), ref, center: [x0, y + 0.3, z - 0.004], size: [0.18, 0.15, 0.012], color: "#15171b", opacity: 1 });
        return { center: [x0, y + 0.03, z], size: [0.16, 0.06, 0.06] };
      }
      if (x.notes === "beacon") {
        // A round beacon on the floor: a dark base, a dome in the note's colour, its glow round it.
        push({ kind: "disc", key: key(`note:${n}:base`), ref, center: [x0, y + 0.015, z], radius: 0.07, height: 0.03, color: "#1b1e24", opacity: 1 });
        push({ kind: "disc", key: key(`note:${n}`), ref, center: [x0, y + 0.06, z], radius: 0.05, height: 0.06, color: mixHex(color, "#ffffff", 0.2), opacity: 1 });
        push({ kind: "disc", key: key(`note:${n}:glow`), ref, center: [x0, y + 0.004, z], radius: 0.18, height: 0.002, color, opacity: 0.3 });
        return { center: [x0, y + 0.04, z], size: [0.14, 0.08, 0.14] };
      }
      // A stack light: a thin post, a dark cap, and the lamp lit in the note's colour with its glow.
      push({ kind: "box", key: key(`note:${n}:base`), ref, center: [x0, y + 0.1, z], size: [0.03, 0.2, 0.03], color: STEEL_DARK, opacity: 1 });
      push({ kind: "box", key: key(`note:${n}`), ref, center: [x0, y + 0.24, z], size: [0.08, 0.09, 0.08], color: mixHex(color, "#ffffff", 0.25), opacity: 1 });
      push({ kind: "box", key: key(`note:${n}:cap`), ref, center: [x0, y + 0.295, z], size: [0.085, 0.02, 0.085], color: "#15171b", opacity: 1 });
      push({ kind: "disc", key: key(`note:${n}:glow`), ref, center: [x0, y + 0.004, z], radius: 0.13, height: 0.002, color, opacity: 0.3 });
      return { center: [x0, y + 0.03, z], size: [0.1, 0.06, 0.1] };
    },

    linkEnd(card, { top }, s, outer, inner, z, ref, b) {
      const { key, push, ctx } = card;
      const sign = s === 0 ? -1 : 1;
      const color = String(ctx.bundles.find((bundle) => bundle.key === b)?.look.params.color ?? card.calm);
      const end = outer + sign * 0.3;
      if (x.links === "pipe") {
        // A pipe along the floor from the die out over the edge, down, and out, a flange at each end and a band in the link's colour.
        push({ kind: "tube", key: key(`leg:${b}:0`), ref, points: [[inner, top + 0.04, z], [outer + sign * 0.12, top + 0.04, z]], radius: 0.03, color: STEEL, opacity: 1 });
        push({ kind: "tube", key: key(`leg:${b}:1`), ref, points: [[outer + sign * 0.12, top + 0.04, z], [outer + sign * 0.16, top - 0.06, z], [end, top - 0.13, z]], radius: 0.03, color: STEEL, opacity: 1 });
        push({ kind: "box", key: key(`leg:${b}:flange`), ref, center: [inner, top + 0.04, z], size: [0.03, 0.1, 0.1], color: STEEL_DARK, opacity: 1 });
        push({ kind: "box", key: key(`pad:${b}`), ref, center: [(outer + inner) / 2, top + 0.04, z], size: [0.08, 0.075, 0.075], color, opacity: 1 });
        return;
      }
      if (x.links === "arrow") {
        // A painted arrow on the floor: in from the left edge towards the die, out from the die to the right edge.
        const from = s === 0 ? outer : inner;
        const to = s === 0 ? inner : outer;
        const dir = Math.sign(to - from);
        bar(card, `pad:${b}`, [from, z], [to - dir * 0.1, z], top, 0.06, 0.004, color, ref);
        for (const k of [1, -1]) push({ kind: "box", key: key(`leg:${b}:${k}`), ref, center: [to - dir * 0.07, top + 0.002, z + k * 0.04], size: [0.15, 0.004, 0.05], color, opacity: 1, yaw: (dir * k * Math.PI) / 4 });
        push({ kind: "box", key: key(`leg:${b}:0`), ref, center: [outer + sign * 0.15, top - 0.06, z], size: [0.3, 0.12, 0.012], color: SAFETY, opacity: 0.9 });
        return;
      }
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

    lane(card, k, a, c, y, ref) {
      if (x.route === "none") return;
      if (x.route === "rail") return bar(card, `trace:${k}`, a, c, y + 0.34, 0.03, 0.03, STEEL, ref);
      if (x.route === "conveyor") return bar(card, `trace:${k}`, a, c, y, 0.07, 0.025, mixHex(STEEL_DARK, STEEL, 0.4), ref);
      bar(card, `trace:${k}`, a, c, y - 0.002, 0.035, 0.003, SAFETY, ref, 0.9);
    },
    laneEnd(card, k, x0, z, y, ref) {
      const { key, push } = card;
      if (x.route === "none") return;
      if (x.route === "rail") {
        // The trolley drops its hook to the file.
        push({ kind: "box", key: key(`via:${k}`), ref, center: [x0, y + 0.19, z], size: [0.012, 0.3, 0.012], color: STEEL_DARK, opacity: 1 });
        return;
      }
      push({ kind: "box", key: key(`via:${k}`), ref, center: [x0, y + (x.route === "conveyor" ? 0.05 : 0.002), z], size: [0.07, x.route === "conveyor" ? 0.05 : 0.004, 0.07], color: x.route === "conveyor" ? SAFETY : "#15171b", opacity: 1 });
    },
  };
  return dress;
}

xrayStyles.register("factory", (ctx: LayerContext, id: string, floors: Floor[]) => (XCARD.card === "stack" ? null : liftedCard(ctx, id, floors, factoryDress(XCARD))));
