// The floor grid both grid routers search: belts (layout/routing.ts) and
// traces (circuit/router.ts). Each router keeps its own rules (which faces a
// link may use, what a turn or a shared lane costs, how a path is drawn); this
// file only knows cells, obstacles and how to find a cheap way between them.
//
// Why it is shaped like this, since it is where a big scene spends its time
// (a 1,500-entity factory spent 2 to 5 seconds here per explode step before):
//   - Every array is typed and made once per routing, then reused by every
//     search: nothing is allocated per step.
//   - The free floor is split into connected pieces once. A link whose ends are
//     in different pieces cannot be routed on the floor, and is known at once
//     instead of after searching the whole grid.
//   - The estimate of the cost still to go counts the turns still needed, and
//     for traces the level changes (off one board, onto another), not only the
//     distance. Turns and level changes are expensive, so without them the
//     search looked at every way of turning a little earlier or later.
//   - A search first looks in a window around its two ends, with a small
//     budget. Most links join neighbours and are found there in a few dozen
//     cells. The few that are not (long and crowded) get one bolder search over
//     the whole floor, which heads harder for the goal, instead of a careful
//     one that could look at every cell before giving up and going overhead.
//   - A bold search can come back with a staircase, so every path is
//     straightened afterwards, under the same costs, never made worse.
//   - Links of one group running the same way can be gathered into one trunk
//     (`bundle`), so parallel wires between the same parts read as one.
import type { RouteBox, RouteScene } from "./routing";

export const lo = (box: RouteBox, axis: number) => box.center[axis]! - box.size[axis]! / 2;
export const hi = (box: RouteBox, axis: number) => box.center[axis]! + box.size[axis]! / 2;
export const inside = (box: RouteBox, x: number, z: number, grow = 0) =>
  x > lo(box, 0) - grow && x < hi(box, 0) + grow && z > lo(box, 2) - grow && z < hi(box, 2) + grow;

/** Directions on the floor: +x, +z, -x, -z. */
export const DX = [1, 0, -1, 0] as const;
export const DZ = [0, 1, 0, -1] as const;

export interface GridRules {
  /** Smallest cell, in scene units, and about how many cells the floor may have. */
  minCell: number;
  cells: number;
  /** How far beyond a station's walls its cells are blocked, as a share of a cell. */
  clearance: number;
  /** Plate thickness of a floor that names none. */
  plate: number;
  /** Cost of a turn, in cells. */
  turn: number;
  /** Extra cost per link already in a cell (counted up to three). */
  shared: number;
  /**
   * How much cheaper a cell is when a link of the same group already runs
   * through it the same way. 0 keeps every link in a lane of its own (traces);
   * more gathers links that go the same way into one trunk (belts), so a dozen
   * parallel wires read as one.
   */
  bundle: number;
  /** Extra cost of a cell in a hall neither end stands in. */
  foreign: number;
  /** Extra cost of a step between floors of clearly different height. */
  level: number;
  /** Extra cost of a step in each direction, +x, +z, -x, -z. */
  heading: readonly [number, number, number, number];
  /** How strongly the search heads for the goal. 1 finds the cheapest way, more finds a good one sooner. */
  eager: number;
  /** Most cells one search may look at before the link is given up on the floor. */
  budget: number;
}

/** A cell next to a box that a link may leave or enter by, the way it faces there, and what using it costs. */
export interface Port {
  index: number;
  dir: number;
  cost: number;
}

/** What one search knows about its link: where it is at home, and the trunks of its group, if it may join them. */
interface Link {
  home: Uint8Array;
  lane: Uint8Array | null;
}

/** A small binary heap of (cost, item) pairs, on typed arrays that grow and are reused. */
export class Heap {
  private cost = new Float64Array(1024);
  private item = new Int32Array(1024);
  size = 0;
  clear(): void {
    this.size = 0;
  }
  push(cost: number, item: number): void {
    if (this.size === this.cost.length) {
      const c = new Float64Array(this.size * 2);
      const t = new Int32Array(this.size * 2);
      c.set(this.cost);
      t.set(this.item);
      this.cost = c;
      this.item = t;
    }
    const costs = this.cost;
    const items = this.item;
    let i = this.size++;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (costs[parent]! <= cost) break;
      costs[i] = costs[parent]!;
      items[i] = items[parent]!;
      i = parent;
    }
    costs[i] = cost;
    items[i] = item;
  }
  pop(): number {
    const costs = this.cost;
    const items = this.item;
    const top = items[0]!;
    const n = --this.size;
    if (n > 0) {
      const cost = costs[n]!;
      const item = items[n]!;
      let i = 0;
      for (;;) {
        let child = 2 * i + 1;
        if (child >= n) break;
        if (child + 1 < n && costs[child + 1]! < costs[child]!) child++;
        if (costs[child]! >= cost) break;
        costs[i] = costs[child]!;
        items[i] = items[child]!;
        i = child;
      }
      costs[i] = cost;
      items[i] = item;
    }
    return top;
  }
}

/** A step between floors more than this far apart in height changes level. */
const LEVEL_STEP = 0.1;
/** Cells a careful search may look at before a link counts as hard. */
const QUICK = 600;
/** How many cells to either side a straight stretch may move to join a trunk. */
const JOG = 8;
/** How much bolder the search for a hard link is. */
const BOLD = 2.5;

/** Counts across every grid since the last reset: searches, cells looked at, links known unreachable, windows widened, budgets run out. */
export const gridStats = { searches: 0, looked: 0, unreachable: 0, widened: 0, exhausted: 0 };

export class FloorGrid {
  readonly cell: number;
  readonly nx: number;
  readonly nz: number;
  readonly x0: number;
  readonly z0: number;
  /** The station standing in each cell, or -1. */
  readonly standing: Int32Array;
  /** The innermost floor each cell lies on, or -1. Indexes `floors`. */
  readonly hall: Int32Array;
  readonly floorY: Float32Array;
  /** How many links already run through each cell. */
  readonly used: Uint8Array;
  /** Which connected piece of free floor each cell is in, or -1 under a station. */
  readonly piece: Int32Array;
  /** Which stretch of floor at one level each cell is on, when the rules give levels a cost. */
  readonly plateau: Int32Array;
  /** Floors, biggest first. */
  readonly floors: RouteBox[];
  /** How hard the grid worked: for tests and the benchmark. Shared by every grid. */
  readonly stats = gridStats;

  private readonly best: Float32Array;
  private readonly parent: Int32Array;
  private readonly stamp: Uint32Array;
  private readonly closed: Uint32Array;
  private readonly goalStamp: Uint32Array;
  private readonly goalDir: Int8Array;
  private readonly goalCost: Float32Array;
  private readonly heap = new Heap();
  private readonly lanes = new Map<string, Uint8Array>();
  private round = 0;

  constructor(
    readonly scene: RouteScene,
    readonly rules: GridRules,
  ) {
    const all = [...scene.floors, ...scene.stations];
    const margin = 2;
    let [minX, minZ, maxX, maxZ, minY] = [Infinity, Infinity, -Infinity, -Infinity, Infinity];
    for (const b of all) {
      minX = Math.min(minX, lo(b, 0));
      minZ = Math.min(minZ, lo(b, 2));
      maxX = Math.max(maxX, hi(b, 0));
      maxZ = Math.max(maxZ, hi(b, 2));
      minY = Math.min(minY, lo(b, 1));
    }
    this.x0 = minX - margin;
    this.z0 = minZ - margin;
    const width = maxX + margin - this.x0;
    const depth = maxZ + margin - this.z0;
    // Small enough to pass between neighbours, coarse enough that a big scene stays quick.
    this.cell = Math.max(rules.minCell, Math.sqrt((width * depth) / rules.cells));
    this.nx = Math.max(2, Math.ceil(width / this.cell));
    this.nz = Math.max(2, Math.ceil(depth / this.cell));
    const n = this.nx * this.nz;
    this.standing = new Int32Array(n).fill(-1);
    this.hall = new Int32Array(n).fill(-1);
    this.floorY = new Float32Array(n).fill(minY);
    this.used = new Uint8Array(n);
    this.piece = new Int32Array(n).fill(-1);
    this.best = new Float32Array(n * 4);
    this.parent = new Int32Array(n * 4);
    this.stamp = new Uint32Array(n * 4);
    this.closed = new Uint32Array(n * 4);
    this.goalStamp = new Uint32Array(n);
    this.goalDir = new Int8Array(n);
    this.goalCost = new Float32Array(n);

    // Bigger floors first, so a cell ends up belonging to the innermost one.
    this.floors = [...scene.floors].sort((a, b) => b.size[0] * b.size[2] - a.size[0] * a.size[2]);
    this.floors.forEach((box, f) =>
      this.fill(box, 0, (index) => {
        this.hall[index] = f;
        this.floorY[index] = Math.max(this.floorY[index]!, lo(box, 1) + (box.plate ?? rules.plate));
      }),
    );
    scene.stations.forEach((box, s) => this.fill(box, this.cell * rules.clearance, (index) => (this.standing[index] = s)));
    // Pieces of floor a link can travel within at all, so an impossible link is known without a search.
    this.label(this.piece, () => true);
    // Where changing level costs something, also the stretches of floor at one level (a board, the
    // chassis), so the search knows from the start that a link between two boards must step off one and onto the other.
    this.plateau = new Int32Array(n).fill(-1);
    if (rules.level) this.label(this.plateau, (a, b) => Math.abs(this.floorY[a]! - this.floorY[b]!) <= LEVEL_STEP);
  }

  cx(i: number): number {
    return this.x0 + (i + 0.5) * this.cell;
  }
  cz(k: number): number {
    return this.z0 + (k + 0.5) * this.cell;
  }
  ix(x: number): number {
    return Math.min(this.nx - 1, Math.max(0, Math.floor((x - this.x0) / this.cell)));
  }
  iz(z: number): number {
    return Math.min(this.nz - 1, Math.max(0, Math.floor((z - this.z0) / this.cell)));
  }

  /** Visit every cell whose centre lies inside a box grown by `grow`. */
  fill(box: RouteBox, grow: number, visit: (index: number) => void): void {
    for (let i = this.ix(lo(box, 0) - grow); i <= this.ix(hi(box, 0) + grow); i++) {
      for (let k = this.iz(lo(box, 2) - grow); k <= this.iz(hi(box, 2) + grow); k++) {
        if (inside(box, this.cx(i), this.cz(k), grow)) visit(k * this.nx + i);
      }
    }
  }

  /** Number the connected regions of free floor, where `joins` says two neighbouring cells belong together. */
  private label(out: Int32Array, joins: (from: number, to: number) => boolean): void {
    const { nx, nz, standing } = this;
    const queue = new Int32Array(nx * nz);
    let next = 0;
    for (let seed = 0; seed < nx * nz; seed++) {
      if (standing[seed]! >= 0 || out[seed]! >= 0) continue;
      let head = 0;
      let tail = 0;
      queue[tail++] = seed;
      out[seed] = next;
      while (head < tail) {
        const index = queue[head++]!;
        const i = index % nx;
        const k = (index - i) / nx;
        for (let d = 0; d < 4; d++) {
          const ni = i + DX[d]!;
          const nk = k + DZ[d]!;
          if (ni < 0 || nk < 0 || ni >= nx || nk >= nz) continue;
          const nindex = nk * nx + ni;
          if (standing[nindex]! >= 0 || out[nindex]! >= 0 || !joins(index, nindex)) continue;
          out[nindex] = next;
          queue[tail++] = nindex;
        }
      }
      next++;
    }
  }

  /**
   * The cheapest way found from any start to any goal, as cells from start to
   * goal, or null if there is none within the budget. `home` says which floors
   * count as home ground for this link, and `group` which links it may share
   * a trunk with (see `bundle`). Count the cells in with `claim`.
   */
  search(starts: Port[], goals: Port[], home: Uint8Array, group?: string): number[] | null {
    const link: Link = { home, lane: this.rules.bundle && group != null ? this.lane(group) : null };
    if (!starts.length || !goals.length) return null;
    this.stats.searches++;
    // Ends in different pieces of floor: nothing to search.
    const reachable = new Set(goals.map((g) => this.piece[g.index]));
    if (!starts.some((s) => reachable.has(this.piece[s.index]))) {
      this.stats.unreachable++;
      return null;
    }
    // First a window around both ends, then, if that holds no way, the whole floor.
    let [i0, i1, k0, k1] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const p of [...starts, ...goals]) {
      const i = p.index % this.nx;
      const k = (p.index - i) / this.nx;
      [i0, i1, k0, k1] = [Math.min(i0, i), Math.max(i1, i), Math.min(k0, k), Math.max(k1, k)];
    }
    const pad = 8 + Math.round(0.5 * Math.max(i1 - i0, k1 - k0));
    const window = [i0 - pad, i1 + pad, k0 - pad, k1 + pad] as const;
    const all = [0, this.nx - 1, 0, this.nz - 1] as const;
    const { eager, budget } = this.rules;
    // Most links are found in a few hundred cells. The few that are not are long
    // and crowded, and a careful search for them could look at the whole floor.
    // They get a bolder search instead, then the straightening below.
    const quick = Math.min(budget, QUICK);
    const found = this.run(starts, goals, link, window, eager, quick);
    if (!found) this.stats.widened++;
    return found ?? this.run(starts, goals, link, all, eager * BOLD, budget);
  }

  /**
   * Mark a found path's cells as used, so later links of other groups keep to
   * lanes beside it and links of its own group can join it.
   */
  claim(cells: number[], group?: string): void {
    for (const index of cells) this.used[index] = Math.min(250, this.used[index]! + 1);
    if (!this.rules.bundle || group == null) return;
    const lane = this.lane(group);
    for (let n = 1; n < cells.length; n++) {
      // Bit 1: runs along x here. Bit 2: runs along z.
      const bit = Math.abs(cells[n]! - cells[n - 1]!) === 1 ? 1 : 2;
      lane[cells[n]!]! |= bit;
      lane[cells[n - 1]!]! |= bit;
    }
  }

  /** Which way links of one group run through each cell. */
  private lane(group: string): Uint8Array {
    let lane = this.lanes.get(group);
    if (!lane) this.lanes.set(group, (lane = new Uint8Array(this.nx * this.nz)));
    return lane;
  }

  private run(
    starts: Port[],
    goals: Port[],
    link: Link,
    window: readonly [number, number, number, number],
    EAGER: number,
    limit: number,
  ): number[] | null {
    const { nx, standing, used, hall, floorY, best, parent, stamp, closed, goalStamp, goalDir, goalCost, heap } = this;
    const { turn: TURN, shared: SHARED, foreign: FOREIGN, level: LEVEL, heading, bundle: BUNDLE } = this.rules;
    const { home, lane } = link;
    const [wi0, wi1, wk0, wk1] = [Math.max(0, window[0]), Math.min(nx - 1, window[1]), Math.max(0, window[2]), Math.min(this.nz - 1, window[3])];
    const round = ++this.round;

    for (const goal of goals) {
      if (goalStamp[goal.index] === round && goalCost[goal.index]! <= goal.cost) continue;
      goalStamp[goal.index] = round;
      goalDir[goal.index] = goal.dir;
      goalCost[goal.index] = goal.cost;
    }
    // The goal as a few points, or as the rectangle around many.
    const points = goals.length <= 8;
    const gi = goals.map((g) => g.index % nx);
    const gk = goals.map((g) => (g.index - (g.index % nx)) / nx);
    const [gi0, gi1, gk0, gk1] = [Math.min(...gi), Math.max(...gi), Math.min(...gk), Math.max(...gk)];
    /** Distance plus the turns still needed, to a rectangle of cells, facing `dir`. */
    const toward = (i: number, k: number, dir: number, ri0: number, ri1: number, rk0: number, rk1: number) => {
      const needX = i < ri0 ? 0 : i > ri1 ? 2 : -1;
      const needZ = k < rk0 ? 1 : k > rk1 ? 3 : -1;
      const distance = (i < ri0 ? ri0 - i : i > ri1 ? i - ri1 : 0) + (k < rk0 ? rk0 - k : k > rk1 ? k - rk1 : 0);
      let turns = 0;
      if (needX >= 0 && needZ >= 0) turns = dir === needX || dir === needZ ? 1 : 2;
      else if (needX >= 0 || needZ >= 0) {
        const need = needX >= 0 ? needX : needZ;
        turns = dir === need ? 0 : dir === (need + 2) % 4 ? 2 : 1;
      }
      return distance + turns * TURN;
    };
    // Level changes still needed: none on the goal's own stretch of floor, one from a
    // stretch at another height, two from another stretch at the same height (off it, then on).
    const plateau = this.plateau;
    const goalPlateaus = LEVEL ? [...new Set(goals.map((g) => plateau[g.index]!))] : [];
    const goalHeights = goalPlateaus.map((p) => floorY[goals.find((g) => plateau[g.index] === p)!.index]!);
    const levels = (index: number) => {
      if (!LEVEL) return 0;
      const here = plateau[index]!;
      let least = 2;
      for (let g = 0; g < goalPlateaus.length; g++) {
        if (goalPlateaus[g] === here) return 0;
        if (Math.abs(goalHeights[g]! - floorY[index]!) > LEVEL_STEP) least = 1;
      }
      return least * LEVEL;
    };
    const far = (index: number, dir: number) => {
      const i = index % nx;
      const k = (index - i) / nx;
      if (!points) return (toward(i, k, dir, gi0, gi1, gk0, gk1) + levels(index)) * EAGER;
      let least = Infinity;
      for (let g = 0; g < gi.length; g++) least = Math.min(least, toward(i, k, dir, gi[g]!, gi[g]!, gk[g]!, gk[g]!));
      return (least + levels(index)) * EAGER;
    };

    heap.clear();
    for (const start of starts) {
      const state = start.index * 4 + start.dir;
      if (stamp[state] === round && best[state]! <= start.cost) continue;
      stamp[state] = round;
      best[state] = start.cost;
      parent[state] = -1;
      heap.push(start.cost + far(start.index, start.dir), state);
    }
    let finish = Infinity;
    let found = -1;
    let budget = limit;
    while (heap.size && budget-- > 0) {
      const state = heap.pop();
      if (closed[state] === round) continue; // Reached more cheaply since it was queued.
      closed[state] = round;
      this.stats.looked++;
      const cost = best[state]!;
      const index = state >> 2;
      const dir = state & 3;
      if (goalStamp[index] === round) {
        const total = cost + goalCost[index]! + (dir === goalDir[index] ? 0 : TURN);
        if (total < finish) {
          finish = total;
          found = state;
        }
      }
      if (cost + far(index, dir) >= finish) break;
      const i = index % nx;
      const k = (index - i) / nx;
      for (let t = -1; t <= 1; t++) {
        const next = (dir + t + 4) & 3;
        const ni = i + DX[next]!;
        const nk = k + DZ[next]!;
        if (ni < wi0 || nk < wk0 || ni > wi1 || nk > wk1) continue;
        const nindex = nk * nx + ni;
        if (standing[nindex]! >= 0) continue;
        const h = hall[nindex]!;
        // Riding a trunk of its own group is cheaper. Anything else in the cell costs.
        let step = 1 + heading[next]!;
        if (lane && lane[nindex]! & (next & 1 ? 2 : 1)) step -= BUNDLE;
        else step += Math.min(3, used[nindex]!) * SHARED;
        if (t) step += TURN;
        if (h >= 0 && !home[h]) step += FOREIGN;
        if (LEVEL && Math.abs(floorY[nindex]! - floorY[index]!) > LEVEL_STEP) step += LEVEL;
        const nstate = nindex * 4 + next;
        const ncost = cost + step;
        if (stamp[nstate] === round && best[nstate]! <= ncost) continue;
        stamp[nstate] = round;
        best[nstate] = ncost;
        parent[nstate] = state;
        heap.push(ncost + far(nindex, next), nstate);
      }
    }
    if (found < 0) {
      if (budget < 0) this.stats.exhausted++;
      return null;
    }
    const cells: number[] = [];
    let first = found;
    for (let state = found; state >= 0; state = parent[state]!) {
      cells.push(state >> 2);
      first = state;
    }
    cells.reverse();
    const [startDir, endDir] = [first & 3, goalDir[cells[cells.length - 1]!]!];
    return this.straighten(this.join(cells, startDir, endDir, link), startDir, endDir, link);
  }

  /** What a run of cells costs under the rules, from facing `enter` at its first cell to facing `leave` after its last. */
  private costOf(cells: number[], enter: number, leave: number, { home, lane }: Link): number {
    const { nx, standing, used, hall, floorY } = this;
    const { turn, shared, foreign, level, heading, bundle } = this.rules;
    let cost = 0;
    let dir = enter;
    for (let n = 1; n < cells.length; n++) {
      const [from, to] = [cells[n - 1]!, cells[n]!];
      if (to < 0 || to >= standing.length || standing[to]! >= 0) return Infinity;
      const step = to - from;
      const next: number = step === 1 ? 0 : step === nx ? 1 : step === -1 ? 2 : step === -nx ? 3 : -1;
      if (next < 0) return Infinity;
      // A step of one along x must stay on the same row of cells.
      if ((next === 0 || next === 2) && Math.floor(from / nx) !== Math.floor(to / nx)) return Infinity;
      cost += 1 + heading[next]!;
      if (lane && lane[to]! & (next & 1 ? 2 : 1)) cost -= bundle;
      else cost += Math.min(3, used[to]!) * shared;
      if (next !== dir) cost += turn;
      const h = hall[to]!;
      if (h >= 0 && !home[h]) cost += foreign;
      if (level && Math.abs(floorY[to]! - floorY[from]!) > LEVEL_STEP) cost += level;
      dir = next;
    }
    return dir === leave ? cost : cost + turn;
  }

  /** The cells of an L from one cell to another: along x first, or along z first. */
  private elbow(from: number, to: number, xFirst: boolean): number[] {
    const nx = this.nx;
    const [i0, k0, i1, k1] = [from % nx, Math.floor(from / nx), to % nx, Math.floor(to / nx)];
    const cells = [from];
    let [i, k] = [i0, k0];
    const walkX = () => {
      while (i !== i1) cells.push(k * nx + (i += Math.sign(i1 - i)));
    };
    const walkZ = () => {
      while (k !== k1) cells.push((k += Math.sign(k1 - k)) * nx + i);
    };
    if (xFirst) (walkX(), walkZ());
    else (walkZ(), walkX());
    return cells;
  }

  /**
   * Move straight stretches onto a trunk of the link's own group that runs
   * alongside, a few cells to one side, when that costs less. The search heads
   * for its goal and does not go looking for trunks off to the side, because
   * its estimate cannot know that a trunk makes the way there cheaper. This
   * looks for them afterwards: for each straight stretch, each trunk lane a few
   * cells away, joined where the trunk starts and left where it ends.
   */
  private join(cells: number[], startDir: number, endDir: number, link: Link): number[] {
    const lane = link.lane;
    if (!lane) return cells;
    const { nx, nz, standing } = this;
    const dirOf = (from: number, to: number) => (to - from === 1 ? 0 : to - from === nx ? 1 : to - from === -1 ? 2 : 3);
    const line = (from: number, to: number) => this.elbow(from, to, true);
    for (let pass = 0; pass < 3; pass++) {
      const turns = [0];
      for (let n = 1; n < cells.length - 1; n++) if (dirOf(cells[n - 1]!, cells[n]!) !== dirOf(cells[n]!, cells[n + 1]!)) turns.push(n);
      turns.push(cells.length - 1);
      let best: { cells: number[]; gain: number } | null = null;
      for (let t = 0; t < turns.length - 1; t++) {
        const [u, v] = [turns[t]!, turns[t + 1]!];
        if (v - u < 6) continue;
        const along = dirOf(cells[u]!, cells[u + 1]!);
        const bit = along & 1 ? 2 : 1;
        // Sideways from a run along x is a step in z, and the other way round.
        const side = along & 1 ? 1 : nx;
        const enter = u === 0 ? startDir : dirOf(cells[u - 1]!, cells[u]!);
        const leave = v === cells.length - 1 ? endDir : dirOf(cells[v]!, cells[v + 1]!);
        let old = NaN; // Worked out only once there is a trunk to compare with.
        for (let d = -JOG; d <= JOG; d++) {
          if (!d) continue;
          let [f, l] = [-1, -1];
          for (let m = u + 1; m < v; m++) {
            const c = cells[m]!;
            const i = (c % nx) + (side === 1 ? d : 0);
            const k = Math.floor(c / nx) + (side === nx ? d : 0);
            if (i < 0 || k < 0 || i >= nx || k >= nz) continue;
            const o = k * nx + i;
            if (standing[o]! < 0 && lane[o]! & bit) {
              if (f < 0) f = m;
              l = m;
            }
          }
          if (f < 0 || l - f < 4) continue;
          const [p, q] = [cells[f]!, cells[l]!];
          const run = [
            ...cells.slice(u, f),
            ...line(p, p + d * side),
            ...line(p + d * side, q + d * side).slice(1),
            ...line(q + d * side, q).slice(1),
            ...cells.slice(l + 1, v + 1),
          ];
          if (Number.isNaN(old)) old = this.costOf(cells.slice(u, v + 1), enter, leave, link);
          const gain = old - this.costOf(run, enter, leave, link);
          if (gain > 1e-6 && (!best || gain > best.gain)) best = { cells: [...cells.slice(0, u), ...run, ...cells.slice(v + 1)], gain };
        }
      }
      if (!best) break;
      cells = best.cells;
    }
    return cells;
  }

  /**
   * Take out needless steps. A search that heads hard for its goal can come back
   * with a staircase where one corner would do, because each step of a staircase
   * looked like progress. Between any two corners a few apart, an L-shaped run is
   * tried instead, and kept when it costs no more under the same rules. So the
   * result is never worse than what the search found, and usually has fewer corners.
   */
  private straighten(cells: number[], startDir: number, endDir: number, link: Link): number[] {
    const nx = this.nx;
    const dirOf = (from: number, to: number) => (to - from === 1 ? 0 : to - from === nx ? 1 : to - from === -1 ? 2 : 3);
    for (let pass = 0; pass < 4; pass++) {
      // Where the path turns, with its two ends.
      const turns = [0];
      for (let n = 1; n < cells.length - 1; n++) if (dirOf(cells[n - 1]!, cells[n]!) !== dirOf(cells[n]!, cells[n + 1]!)) turns.push(n);
      turns.push(cells.length - 1);
      if (turns.length <= 3) break;
      let changed = false;
      for (let t = 0; t < turns.length - 2 && !changed; t++) {
        for (let u = Math.min(turns.length - 1, t + 4); u >= t + 2 && !changed; u--) {
          const [a, b] = [turns[t]!, turns[u]!];
          const enter = a === 0 ? startDir : dirOf(cells[a - 1]!, cells[a]!);
          const leave = b === cells.length - 1 ? endDir : dirOf(cells[b]!, cells[b + 1]!);
          const old = this.costOf(cells.slice(a, b + 1), enter, leave, link);
          for (const xFirst of [true, false]) {
            const run = this.elbow(cells[a]!, cells[b]!, xFirst);
            if (this.costOf(run, enter, leave, link) <= old) {
              cells = [...cells.slice(0, a), ...run, ...cells.slice(b + 1)];
              changed = true;
              break;
            }
          }
        }
      }
      if (!changed) break;
    }
    return cells;
  }

  /** Which floors either end stands on: home ground, free to cross. */
  homeFor(a: RouteBox, b: RouteBox): Uint8Array {
    const own = new Uint8Array(this.floors.length);
    this.floors.forEach((box, f) => {
      own[f] = inside(box, a.center[0], a.center[2], 1e-6) || inside(box, b.center[0], b.center[2], 1e-6) ? 1 : 0;
    });
    return own;
  }
}
