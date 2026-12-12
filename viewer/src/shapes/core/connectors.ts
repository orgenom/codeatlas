// The three connectors. Each says something different about a link:
// `line` is structure, `arc` jumps a boundary, `pipe` carries live traffic.
// On a factory floor (conveyor routing) each lies differently, so the kinds
// never look alike: a line is paint on the floor, an arc is a belt that goes
// through a lit portal where it crosses a boundary, a pipe is a railed
// conveyor that small loads ride (view/marks.ts).
import { bowed, buildPath, straight, type Pattern } from "../connectorKit";
import { flag, num, str, type ConnectorShape, type Params } from "../types";

/** The line's pattern: `paint`, or the older `dash` flag. */
const pattern = (p: Params): Pattern => {
  const paint = str(p, "paint", "solid");
  if (paint === "dashed" || paint === "double") return paint;
  return flag(p, "dash") ? "dashed" : "solid";
};

export const line: ConnectorShape = {
  category: "connector",
  build: (p, ctx) => buildPath(p, ctx, { radius: 0.018, pattern: pattern(p), floor: "paint", path: straight }),
};

export const arc: ConnectorShape = {
  category: "connector",
  build: (p, ctx) =>
    buildPath(p, ctx, {
      radius: 0.024,
      pattern: flag(p, "dash") ? "dashed" : "solid",
      floor: "belt",
      portals: true,
      path: bowed(num(p, "lift", 1)),
    }),
};

// What travels on a pipe is drawn by the scene: crates, one per flow that uses
// the link, and loads at the call rate (see view/marks.ts). The pipe itself is
// only the channel.
export const pipe: ConnectorShape = {
  category: "connector",
  build: (p, ctx) => buildPath(p, ctx, { radius: 0.045, floor: "railed", path: straight }),
};
