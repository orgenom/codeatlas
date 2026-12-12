// Trunks: where several routed links of one look run along the same stretch of
// floor, as the conveyor router gathers them (see `bundle` in layout/grid.ts).
//
// The router only hands back one path per link. A trunk is found afterwards,
// from the paths alone, so it works for any router that makes links share
// stretches: every straight stretch of every path is cut where another path
// joins or leaves the same line, each piece learns which links run along it,
// and touching pieces with the same riders are chained into one trunk. A trunk
// ends where its set of riders changes, so its two ends are exactly the split
// points: where a belt joins or leaves.
//
// This is data only. How a trunk and its splits are drawn belongs to the
// connector shapes (the "trunk with splits" look).
import type { Vec3 } from "../layout/types";

export interface FrameTrunk {
  /** Stable while the same links ride the same stretch. */
  key: string;
  /** The look group the links share, as the router was given it. */
  group: string;
  /** The stretch, corner to corner, from one split to the other. */
  points: Vec3[];
  /** The links that ride the whole stretch, two or more, sorted. */
  edges: string[];
  /** At each end, which riders leave or join there, and which carry on into another trunk. */
  ends: [TrunkEnd, TrunkEnd];
}

export interface TrunkEnd {
  at: Vec3;
  /** Riders whose path stops sharing here: they split off on their own (or end). */
  split: string[];
  /** Riders that carry on into a neighbouring trunk from here. */
  through: string[];
}

export interface TrunkInput {
  key: string;
  group: string;
  path: Vec3[] | null;
}

const EPS = 1e-4;
const q = (v: number) => Math.round(v / EPS);

interface Piece {
  line: string;
  axis: 0 | 2;
  fixed: [number, number];
  a: number;
  b: number;
  riders: string[];
  group: string;
}

/** Every trunk among the given routed links. */
/** A short stand-in for a long string (FNV-1a, 32 bits). */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

export function findTrunks(links: TrunkInput[]): FrameTrunk[] {
  // 1. Straight flat stretches, by the line they lie on.
  const lines = new Map<string, { axis: 0 | 2; fixed: [number, number]; group: string; spans: { a: number; b: number; key: string }[] }>();
  for (const link of links) {
    const path = link.path;
    if (!path) continue;
    for (let i = 1; i < path.length; i++) {
      const [p, r] = [path[i - 1]!, path[i]!];
      if (Math.abs(p[1] - r[1]) > EPS) continue; // A step up or down: a dock, not a stretch of floor.
      const alongX = Math.abs(p[2] - r[2]) < EPS && Math.abs(p[0] - r[0]) > EPS;
      const alongZ = Math.abs(p[0] - r[0]) < EPS && Math.abs(p[2] - r[2]) > EPS;
      if (!alongX && !alongZ) continue;
      const axis = alongX ? 0 : 2;
      const fixed: [number, number] = alongX ? [p[1], p[2]] : [p[0], p[1]];
      const id = `${link.group}|${axis}|${q(fixed[0])}|${q(fixed[1])}`;
      let line = lines.get(id);
      if (!line) lines.set(id, (line = { axis, fixed, group: link.group, spans: [] }));
      line.spans.push({ a: Math.min(p[axis], r[axis]), b: Math.max(p[axis], r[axis]), key: link.key });
    }
  }

  // 2. Cut each line where any stretch on it starts or ends, and keep pieces two or more links share.
  const pieces: Piece[] = [];
  for (const [id, line] of lines) {
    if (line.spans.length < 2) continue;
    const cuts = [...new Set(line.spans.flatMap((s) => [q(s.a), q(s.b)]))].sort((x, y) => x - y).map((v) => v * EPS);
    for (let c = 1; c < cuts.length; c++) {
      const [a, b] = [cuts[c - 1]!, cuts[c]!];
      const mid = (a + b) / 2;
      const riders = [...new Set(line.spans.filter((s) => s.a < mid && s.b > mid).map((s) => s.key))].sort();
      if (riders.length >= 2) pieces.push({ line: id, axis: line.axis, fixed: line.fixed, a, b, riders, group: line.group });
    }
  }

  // 3. Chain touching pieces that carry the same riders into trunks.
  const point = (piece: Piece, end: number): Vec3 =>
    piece.axis === 0 ? [end, piece.fixed[0], piece.fixed[1]] : [piece.fixed[0], piece.fixed[1], end];
  const at = (p: Vec3) => `${q(p[0])},${q(p[1])},${q(p[2])}`;
  const byEnd = new Map<string, Piece[]>();
  // Worked out once per piece: on a big map a piece has many riders and is asked many times.
  const ridersKeys = new Map<Piece, string>();
  const ridersKey = (piece: Piece): string => {
    let key = ridersKeys.get(piece);
    if (key === undefined) ridersKeys.set(piece, (key = `${piece.group}|${piece.riders.join(",")}`));
    return key;
  };
  for (const piece of pieces) {
    for (const end of [piece.a, piece.b]) {
      const k = `${ridersKey(piece)}@${at(point(piece, end))}`;
      const list = byEnd.get(k);
      if (list) list.push(piece);
      else byEnd.set(k, [piece]);
    }
  }
  const seen = new Set<Piece>();
  const trunks: FrameTrunk[] = [];
  // Every piece by the points it ends at, so each trunk end can tell which riders carry on into another trunk.
  const endingAt = new Map<string, Piece[]>();
  for (const piece of pieces) {
    for (const end of [piece.a, piece.b]) {
      const k = at(point(piece, end));
      const list = endingAt.get(k);
      if (list) list.push(piece);
      else endingAt.set(k, [piece]);
    }
  }
  for (const start of pieces) {
    if (seen.has(start)) continue;
    // Walk out from this piece both ways along pieces with the same riders.
    const key = ridersKey(start);
    const chain: Vec3[] = [point(start, start.a), point(start, start.b)];
    seen.add(start);
    for (const forward of [true, false]) {
      for (;;) {
        const tip = forward ? chain[chain.length - 1]! : chain[0]!;
        const next = (byEnd.get(`${key}@${at(tip)}`) ?? []).find((p) => !seen.has(p));
        if (!next) break;
        seen.add(next);
        const [p, r] = [point(next, next.a), point(next, next.b)];
        const far = at(p) === at(tip) ? r : p;
        if (forward) chain.push(far);
        else chain.unshift(far);
      }
    }
    const points = corners(chain);
    const end = (p: Vec3): TrunkEnd => {
      // A rider carries on where a piece with other riders, but with it among them, ends at this point too.
      const others = (endingAt.get(at(p)) ?? []).filter((piece) => ridersKey(piece) !== key);
      const through = start.riders.filter((r) => others.some((piece) => piece.riders.includes(r)));
      return { at: p, split: start.riders.filter((r) => !through.includes(r)), through };
    };
    trunks.push({
      // Short, whatever the number of riders: the scene keeps one entry per trunk under it.
      key: `${start.group}|${start.riders.length}|${hash(key)}|${at(points[0]!)}`,
      group: start.group,
      points,
      edges: start.riders,
      ends: [end(points[0]!), end(points[points.length - 1]!)],
    });
  }
  return trunks;
}

/** Drop the points in the middle of straight runs. */
function corners(points: Vec3[]): Vec3[] {
  return points.filter((p, i) => {
    if (i === 0 || i === points.length - 1) return true;
    const [a, b] = [points[i - 1]!, points[i + 1]!];
    const straightX = Math.abs(a[2] - p[2]) < EPS && Math.abs(b[2] - p[2]) < EPS;
    const straightZ = Math.abs(a[0] - p[0]) < EPS && Math.abs(b[0] - p[0]) < EPS;
    return !(straightX || straightZ);
  });
}
