// Seams: which parts open, shown on the parts themselves (opening-up study, round 14, pick 12C).
//
// Nothing used to say a part could be opened until you tried. A part that has
// something inside (parts, files, notes to read) now carries a fine seam
// across its top, near its front edge, and a small tab at the seam's right
// end: the lid that comes off. A part with nothing inside (a person, a part
// the atlas knows only by name) has no seam, and its card says so.
//
// It is a layer like `+marking` (circuit/marking.ts): it reads the frame's
// boxes and adds two thin boxes per part, each answering for the part itself.
import { mixHex } from "../style/themes";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import { opensTo } from "../xray/styles";

export const SEAM = {
  /** How far in from the front edge the seam runs, as a share of the part's depth. */
  at: 0.2,
  /** The seam's width and the tab's size, in scene units, and never more than this share of the part. */
  line: 0.022,
  tab: 0.16,
  share: 0.3,
  /** Past this many parts on screen no seams are drawn: the map is read by area there, not part by part. */
  most: 2500,
};

/** Shapes that are people or bus bars, not packages with a lid. */
const LIDLESS = new Set(["standee", "rail"]);
/** Round parts: a straight seam would run off their edge, so they carry the tab alone, in the middle. */
const ROUND = new Set(["led", "crystal", "jack", "smd"]);

function compose(ctx: LayerContext): { extras: FrameExtra[] } {
  const { world, boxes, lookOf, state, tokens } = ctx;
  if (state.strategy !== "circuit" || !lookOf) return { extras: [] };
  let stations = 0;
  for (const box of boxes.values()) if (box.station) stations++;
  if (stations > SEAM.most) return { extras: [] };
  const extras: FrameExtra[] = [];
  const dark = mixHex(tokens.bg ?? "#0b0f16", "#000000", 0.4);
  const light = mixHex(tokens.ink ?? "#e6ecf5", "#ffffff", 0.2);
  for (const [id, box] of boxes) {
    if (!box.station || id === state.xray || LIDLESS.has(lookOf(id).shape) || !opensTo(world, id)) continue;
    const [w, h, d] = box.size;
    if (w < 0.3 || d < 0.3) continue;
    const top = box.center[1] + h / 2 + 0.006;
    const z = box.center[2] + d / 2 - d * SEAM.at;
    const fade = box.glass ? 0.25 : 1;
    const ref = { type: "entity" as const, id };
    const line = Math.min(SEAM.line, d * 0.05);
    const tab = Math.min(SEAM.tab, w * SEAM.share, d * SEAM.share);
    if (ROUND.has(lookOf(id).shape)) {
      extras.push({ kind: "box", key: `seam:${id}:tab`, ref, center: [box.center[0], top + 0.004, box.center[2]], size: [tab * 0.8, 0.012, tab * 0.8], color: light, opacity: 0.8 * fade });
      continue;
    }
    extras.push({ kind: "box", key: `seam:${id}`, ref, center: [box.center[0], top, z], size: [w * 0.92, 0.008, line], color: dark, opacity: 0.85 * fade });
    extras.push({ kind: "box", key: `seam:${id}:tab`, ref, center: [box.center[0] + w * 0.46 - tab / 2, top + 0.004, z + tab / 2], size: [tab, 0.012, tab], color: light, opacity: 0.8 * fade });
  }
  return { extras };
}

// Always on ("+"), and only in the circuit layout.
layers.register("+seams", {
  label: "Seams on parts that open",
  meaning: "A fine seam and a tab across the top of every part that has something inside.",
  available: () => true,
  compose,
});
