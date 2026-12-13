// The bus router: how links run on a big board.
//
// On a small board every link is a trace searched on a fine grid
// (circuit/router.ts). A big board cannot be searched that way: at the size of
// the Linux kernel a grid cell is wider than a chip. A board designer does not
// route such a board wire by wire either. Zones are joined by buses that run
// in the channels between them, and a wire joins the bus at the edge of its
// zone. This router does the same:
//
//   - Every zone has a port on its edge for each place its links go: the point
//     of its edge nearest the zone they are going to. All links from inside
//     zone A to zone B leave A through the same port, so they are one bus.
//   - Between two ports the bus runs in the channels: along the lines halfway
//     between neighbouring zones, turning only where channels cross, never
//     through a zone or over a closed package.
//   - Inside a zone the same happens one level down: a link runs from its part
//     to the zone's port in that zone's own channels. So a link's path follows
//     the folder tree up to where its two ends meet and down again, and links
//     that share a stretch lie on top of each other (hierarchical edge
//     bundling, Holten 2006, with the channels of a floorplan as the routes).
//
// It needs only the boxes, like any router: which zone holds which is read
// from the boxes themselves.
import { PLATE } from "../layout/engine";
import { hi, lo } from "../layout/grid";
import { clean, type RouteBox, type Router } from "../layout/routing";
import type { Vec3 } from "../layout/types";

const LIFT = 0.012;
/** A turn costs this many units of length, so a bus prefers a longer straight run to a staircase. */
const TURN = 2;
/** On a big board a thing wider than this on either side is an obstacle a bus goes round. Smaller things (chips in rows) are passed under. */
const OBSTACLE = 2.6;
/** A board with fewer parts than this goes round every part: there a link under a chip is seen. Above it only big things are gone round, to keep the search small. */
const FINE_BELOW = 2000;
/** A zone with more obstacles than this is crossed with one elbow, not searched. */
const SEARCH_MAX = 500;

interface Zone {
  box: RouteBox;
  parent: number;
  kids: number[];
  floor: boolean;
  net?: Net | null;
}

/** The channels of one zone: the lines halfway between its obstacles, and which stretches of them are shut. */
interface Net {
  xs: number[];
  zs: number[];
  /** Per crossing: 1 when it lies inside an obstacle. */
  inside: Uint8Array;
  /** Per crossing: 1 when the stretch to the next crossing along x (east) or z (south) runs through an obstacle. */
  east: Uint8Array;
  south: Uint8Array;
  /** The obstacles themselves, on a board where every part is one: the step on and off the channels goes round them too. */
  obstacles: RouteBox[] | null;
  /** Search state, kept between searches and told apart by `stamp`. */
  cost: Float64Array;
  prev: Int32Array;
  seen: Uint32Array;
  stamp: number;
}

type Pt = [x: number, z: number];

/** Whether a straight stretch runs through a box or along its edge. Touching a box at one point (a link leaving its own part) does not count. */
function crosses(obstacles: RouteBox[], a: Pt, b: Pt): boolean {
  const [ax, bx, az, bz] = [Math.min(a[0], b[0]), Math.max(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[1], b[1])];
  for (const o of obstacles) {
    const lx = Math.min(bx, hi(o, 0)) - Math.max(ax, lo(o, 0));
    const lz = Math.min(bz, hi(o, 2)) - Math.max(az, lo(o, 2));
    if (lx >= -1e-6 && lz >= -1e-6 && Math.max(lx, lz) > 0.02) return true;
  }
  return false;
}

function nearest(list: number[], v: number): number {
  let a = 0;
  let b = list.length - 1;
  while (b - a > 1) {
    const mid = (a + b) >> 1;
    if (list[mid]! <= v) a = mid;
    else b = mid;
  }
  return Math.abs(list[a]! - v) <= Math.abs(list[b]! - v) ? a : b;
}

export const busRouter: Router = (requests, scene) => {
  const out = new Map<string, Vec3[]>();
  const zones: Zone[] = [];
  const index = new Map<string, number>();
  const area = (b: RouteBox) => b.size[0] * b.size[2];
  const within = (b: RouteBox, x: number, z: number) => x >= lo(b, 0) && x <= hi(b, 0) && z >= lo(b, 2) && z <= hi(b, 2);

  // The board: one box round everything, so several roots still share a floor.
  let [x0, x1, z0, z1, top] = [Infinity, -Infinity, Infinity, -Infinity, -Infinity];
  for (const b of [...scene.floors, ...scene.stations]) {
    x0 = Math.min(x0, lo(b, 0));
    x1 = Math.max(x1, hi(b, 0));
    z0 = Math.min(z0, lo(b, 2));
    z1 = Math.max(z1, hi(b, 2));
    top = Math.min(top === -Infinity ? Infinity : top, lo(b, 1));
  }
  if (x0 === Infinity) return out;
  zones.push({ box: { id: "", center: [(x0 + x1) / 2, top, (z0 + z1) / 2], size: [x1 - x0 + 2, 0, z1 - z0 + 2], plate: 0 }, parent: -1, kids: [], floor: true });

  // Which zone holds which: each box goes down from the board into the smallest floor round its centre.
  const settle = (box: RouteBox, floor: boolean) => {
    let at = 0;
    for (;;) {
      let next = -1;
      for (const k of zones[at]!.kids) {
        const zone = zones[k]!;
        if (zone.floor && zone.box !== box && within(zone.box, box.center[0], box.center[2]) && area(zone.box) >= area(box)) {
          next = k;
          break;
        }
      }
      if (next < 0) break;
      at = next;
    }
    index.set(box.id, zones.length);
    zones[at]!.kids.push(zones.length);
    zones.push({ box, parent: at, kids: [], floor });
  };
  for (const box of [...scene.floors].sort((a, b) => area(b) - area(a))) settle(box, true);
  for (const box of scene.stations) settle(box, false);

  const fine = scene.stations.length < FINE_BELOW;
  const floorY = (zone: Zone) => lo(zone.box, 1) + (zone.box.plate ?? PLATE) + LIFT;

  /** The channels inside a zone, worked out the first time a link crosses it. */
  const netOf = (zone: Zone): Net | null => {
    if (zone.net !== undefined) return zone.net;
    const p = zone.box;
    const obstacles = zone.kids.map((k) => zones[k]!.box).filter((b) => fine || b.size[0] > OBSTACLE || b.size[2] > OBSTACLE);
    if (!obstacles.length || obstacles.length > SEARCH_MAX) return (zone.net = null);
    // Half a channel: how far the obstacles stand from this zone's own edge.
    let margin = Infinity;
    for (const b of obstacles) {
      for (const gap of [lo(b, 0) - lo(p, 0), hi(p, 0) - hi(b, 0), lo(b, 2) - lo(p, 2), hi(p, 2) - hi(b, 2)]) if (gap > 1e-3) margin = Math.min(margin, gap);
    }
    margin = Math.max(0.05, Math.min(1.5, margin === Infinity ? 0.3 : margin));
    const lines = (axis: 0 | 2): number[] => {
      const [a, b] = [lo(p, axis), hi(p, axis)];
      const set = new Set<number>();
      const add = (v: number) => set.add(Math.round(Math.min(b, Math.max(a, v)) * 1000) / 1000);
      add(a + margin / 2);
      add(b - margin / 2);
      // A line on each side of every obstacle, half a channel out: the middle of the channel.
      for (const o of obstacles) {
        add(lo(o, axis) - margin);
        add(hi(o, axis) + margin);
      }
      // Two obstacles closer than a channel is wide: the lines above fall inside the neighbour, so the
      // gap would have no channel at all and its links would go round the whole zone. It gets its middle line.
      const sides = obstacles.flatMap((o) => [{ at: lo(o, axis), far: false }, { at: hi(o, axis), far: true }]).sort((u, v) => u.at - v.at || +u.far - +v.far);
      for (let k = 1; k < sides.length; k++) {
        const [u, v] = [sides[k - 1]!, sides[k]!];
        if (u.far && !v.far && v.at - u.at > 1e-3 && v.at - u.at < margin * 2) add((u.at + v.at) / 2);
      }
      return [...set].sort((u, v) => u - v);
    };
    const xs = lines(0);
    const zs = lines(2);
    const nx = xs.length;
    const nz = zs.length;
    const inside = new Uint8Array(nx * nz);
    const east = new Uint8Array(nx * nz);
    const south = new Uint8Array(nx * nz);
    /** Indexes of the lines strictly between two values. */
    const between = (list: number[], a: number, b: number): [number, number] => {
      let i0 = nearest(list, a);
      while (i0 < list.length && list[i0]! <= a + 1e-3) i0++;
      let i1 = nearest(list, b);
      while (i1 >= 0 && list[i1]! >= b - 1e-3) i1--;
      return [i0, i1];
    };
    for (const o of obstacles) {
      const [i0, i1] = between(xs, lo(o, 0), hi(o, 0));
      const [j0, j1] = between(zs, lo(o, 2), hi(o, 2));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) inside[j * nx + i] = 1;
      // A stretch is shut when it has any length inside the obstacle: from the crossing before the first inside one to the last inside one.
      for (let j = j0; j <= j1; j++) for (let i = Math.max(0, i0 - 1); i <= Math.min(nx - 2, i1); i++) east[j * nx + i] = 1;
      for (let i = i0; i <= i1; i++) for (let j = Math.max(0, j0 - 1); j <= Math.min(nz - 2, j1); j++) south[j * nx + i] = 1;
    }
    return (zone.net = { xs, zs, inside, east, south, obstacles: fine ? obstacles : null, cost: new Float64Array(nx * nz * 4), prev: new Int32Array(nx * nz * 4), seen: new Uint32Array(nx * nz * 4), stamp: 0 });
  };

  const memo = new Map<string, Pt[]>();
  /** A path inside a zone between two points, along its channels. Always answers: one elbow when there is nothing to search. */
  const cross = (zi: number, from: Pt, to: Pt): Pt[] => {
    const key = `${zi}|${from[0].toFixed(2)},${from[1].toFixed(2)}|${to[0].toFixed(2)},${to[1].toFixed(2)}`;
    const kept = memo.get(key);
    if (kept) return kept;
    const net = netOf(zones[zi]!);
    const elbow: Pt[] = [from, [to[0], from[1]], to];
    if (!net) {
      memo.set(key, elbow);
      return elbow;
    }
    // On a board where every part is an obstacle, two points with nothing between them are joined by one elbow:
    // the channels are for going round things, and a detour onto them and back reads as a knot.
    if (net.obstacles) {
      const hits = (a: Pt, b: Pt) => crosses(net.obstacles!, a, b);
      for (const corner of [[to[0], from[1]], [from[0], to[1]]] as Pt[]) {
        if (!hits(from, corner) && !hits(corner, to)) {
          const direct: Pt[] = [from, corner, to];
          memo.set(key, direct);
          return direct;
        }
      }
    }
    const { xs, zs, inside, east, south, cost, prev, seen } = net;
    const nx = xs.length;
    const nz = zs.length;
    /** Whether the stretch of line from crossing (i, j) one step along `dir` is shut. */
    const blocked = (i: number, j: number, dir: number): boolean => {
      if (dir === 0) return i >= nx - 1 || east[j * nx + i] === 1;
      if (dir === 2) return i <= 0 || east[j * nx + i - 1] === 1;
      if (dir === 1) return j >= nz - 1 || south[j * nx + i] === 1;
      return j <= 0 || south[(j - 1) * nx + i] === 1;
    };
    const free = (i: number, j: number) => inside[j * nx + i] === 0;
    /** The channel crossing nearest a point that is not inside an obstacle. */
    const snap = (p: Pt): number => {
      const [ci, cj] = [nearest(xs, p[0]), nearest(zs, p[1])];
      for (let ring = 0; ring < 6; ring++) {
        let best = -1;
        let near = Infinity;
        for (let j = Math.max(0, cj - ring); j <= Math.min(nz - 1, cj + ring); j++) {
          for (let i = Math.max(0, ci - ring); i <= Math.min(nx - 1, ci + ring); i++) {
            if (!free(i, j)) continue;
            const d = Math.abs(xs[i]! - p[0]) + Math.abs(zs[j]! - p[1]);
            if (d < near) {
              near = d;
              best = j * nx + i;
            }
          }
        }
        if (best >= 0) return best;
      }
      return -1;
    };
    const start = snap(from);
    const goal = snap(to);
    if (start < 0 || goal < 0) {
      memo.set(key, elbow);
      return elbow;
    }
    // Shortest path over (crossing, heading), with a price on turning. The search arrays are the zone's own,
    // reused: a state counts as untouched until this search's stamp is on it.
    const stamp = ++net.stamp;
    const costOf = (state: number) => (seen[state] === stamp ? cost[state]! : Infinity);
    const heap: number[] = [];
    const keys: number[] = [];
    const [gx, gz] = [xs[goal % nx]!, zs[Math.floor(goal / nx)]!];
    /** Queue a state by its cost so far plus the straight distance still to go, so the search heads for the goal. */
    const push = (state: number) => {
      const key = cost[state]! + Math.abs(xs[(state >> 2) % nx]! - gx) + Math.abs(zs[Math.floor((state >> 2) / nx)]! - gz);
      let i = heap.length;
      heap.push(state);
      keys.push(key);
      while (i > 0) {
        const up = (i - 1) >> 1;
        if (keys[up]! <= key) break;
        heap[i] = heap[up]!;
        keys[i] = keys[up]!;
        i = up;
      }
      heap[i] = state;
      keys[i] = key;
    };
    const pop = (): number => {
      const first = heap[0]!;
      const state = heap.pop()!;
      const key = keys.pop()!;
      const n = heap.length;
      if (n) {
        let i = 0;
        for (;;) {
          let child = i * 2 + 1;
          if (child >= n) break;
          if (child + 1 < n && keys[child + 1]! < keys[child]!) child++;
          if (keys[child]! >= key) break;
          heap[i] = heap[child]!;
          keys[i] = keys[child]!;
          i = child;
        }
        heap[i] = state;
        keys[i] = key;
      }
      return first;
    };
    for (let d = 0; d < 4; d++) {
      cost[start * 4 + d] = 0;
      seen[start * 4 + d] = stamp;
      prev[start * 4 + d] = -1;
      push(start * 4 + d);
    }
    let end = -1;
    const DX = [1, 0, -1, 0];
    const DZ = [0, 1, 0, -1];
    while (heap.length) {
      const s = pop();
      const node = s >> 2;
      if (node === goal) {
        end = s;
        break;
      }
      const dir = s & 3;
      const [i, j] = [node % nx, Math.floor(node / nx)];
      for (let d = 0; d < 4; d++) {
        if (d === (dir + 2) % 4 || blocked(i, j, d)) continue;
        const [ni, nj] = [i + DX[d]!, j + DZ[d]!];
        const step = Math.abs(xs[ni]! - xs[i]!) + Math.abs(zs[nj]! - zs[j]!) + (d === dir ? 0 : TURN);
        const t = (nj * nx + ni) * 4 + d;
        if (cost[s]! + step < costOf(t)) {
          cost[t] = cost[s]! + step;
          seen[t] = stamp;
          prev[t] = s;
          push(t);
        }
      }
    }
    if (end < 0) {
      memo.set(key, elbow);
      return elbow;
    }
    const nodes: Pt[] = [];
    for (let s = end; s >= 0; s = prev[s]!) nodes.push([xs[(s >> 2) % nx]!, zs[Math.floor((s >> 2) / nx)]!]);
    nodes.reverse();
    // From the point onto the channels and off again, square. Of the two ways to square a step, the one that does not
    // run along or through a part is taken: a link leaves the edge it starts on straight out, not along it.
    const first = nodes[0]!;
    const last = nodes[nodes.length - 1]!;
    const along = (a: Pt, b: Pt): boolean => net.obstacles != null && crosses(net.obstacles, a, b);
    const step = (point: Pt, node: Pt): Pt => {
      const [a, b]: [Pt, Pt] = [[node[0], point[1]], [point[0], node[1]]];
      const bad = (corner: Pt) => along(point, corner) || along(corner, node);
      return bad(a) && !bad(b) ? b : a;
    };
    const path: Pt[] = [from, step(from, first), ...nodes, step(to, last), to];
    memo.set(key, path);
    return path;
  };

  /** Where a box's links leave it for a point: on the side facing the point, as near it as the side allows. */
  const port = (box: RouteBox, towards: Pt): Pt => {
    const [ax, bx, az, bz] = [lo(box, 0), hi(box, 0), lo(box, 2), hi(box, 2)];
    const over = [towards[0] - bx, ax - towards[0], towards[1] - bz, az - towards[1]];
    let side = 0;
    for (let s = 1; s < 4; s++) if (over[s]! > over[side]!) side = s;
    const inset = (a: number, b: number, v: number) => Math.min(b - Math.min(0.3, (b - a) / 4), Math.max(a + Math.min(0.3, (b - a) / 4), v));
    if (side === 0) return [bx, inset(az, bz, towards[1])];
    if (side === 1) return [ax, inset(az, bz, towards[1])];
    if (side === 2) return [inset(ax, bx, towards[0]), bz];
    return [inset(ax, bx, towards[0]), az];
  };

  const chainUp = (i: number): number[] => {
    const list: number[] = [];
    for (let at = i; at >= 0; at = zones[at]!.parent) list.push(at);
    return list;
  };

  for (const request of [...requests].sort((p, q) => (p.key < q.key ? -1 : 1))) {
    const ia = index.get(request.a);
    const ib = index.get(request.b);
    if (ia == null || ib == null || ia === ib) continue;
    const ua = chainUp(ia);
    const ub = chainUp(ib);
    while (ua.length > 1 && ub.length > 1 && ua[ua.length - 1] === ub[ub.length - 1] && ua[ua.length - 2] === ub[ub.length - 2]) {
      ua.pop();
      ub.pop();
    }
    // Now the last of each is where they meet, and the one before it is the zone on each side.
    const meet = ua[ua.length - 1]!;
    if (ua.length < 2 || ub.length < 2) continue; // One holds the other.
    const sideA = zones[ua[ua.length - 2]!]!.box;
    const sideB = zones[ub[ub.length - 2]!]!.box;
    const centre = (b: RouteBox): Pt => [b.center[0], b.center[2]];
    /** The ports up one side, from the zone at the meeting place down to the end itself, each aimed at the port above it. */
    const ports = (chain: number[], aim: Pt): Pt[] => {
      const list: Pt[] = new Array(chain.length - 1);
      let towards = aim;
      for (let k = chain.length - 2; k >= 0; k--) {
        list[k] = port(zones[chain[k]!]!.box, towards);
        towards = list[k]!;
      }
      return list;
    };
    const pa = ports(ua, centre(sideB));
    const pb = ports(ub, centre(sideA));
    /** The path up one side: from the end's own port, through each zone it is inside, to the port of the zone at the meeting place. */
    const climb = (chain: number[], list: Pt[]): Vec3[] => {
      const points: Vec3[] = [];
      for (let k = 0; k < chain.length - 2; k++) {
        const zone = zones[chain[k + 1]!]!;
        const y = floorY(zone);
        for (const p of cross(chain[k + 1]!, list[k]!, list[k + 1]!)) points.push([p[0], y, p[1]]);
      }
      return points;
    };
    const y = floorY(zones[meet]!);
    const across: Vec3[] = cross(meet, pa[pa.length - 1]!, pb[pb.length - 1]!).map((p) => [p[0], y, p[1]]);
    const path = clean([...climb(ua, pa), ...across, ...climb(ub, pb).reverse()]);
    if (path.length >= 2) out.set(request.key, path);
  }
  return out;
};
