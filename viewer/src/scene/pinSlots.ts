// Where a name sits when its usual place is taken.
//
// A name normally stands centred above its anchor. When a more important name
// is already there it tries the other slots in turn, and is hidden only when
// every one of them clashes. The choice is plain arithmetic on rectangles the
// scene has already measured, so it costs no extra reads of the page.

/** A slot is how far the name is shifted, in multiples of its own width and height. */
export interface Slot {
  x: number;
  y: number;
}

/** Centred above, leaning right, leaning left, then the same three one line higher. Add a slot here to give names another place to go. */
export const SLOTS: Slot[] = [
  { x: -0.5, y: -1 },
  { x: -0.12, y: -1 },
  { x: -0.88, y: -1 },
  { x: -0.5, y: -2.15 },
  { x: -0.12, y: -2.15 },
  { x: -0.88, y: -2.15 },
];

/** Room kept clear between two names, in pixels. */
export const CLEAR = { x: 4, y: 2 };

/** Side of a grid cell, in pixels. */
const CELL = 160;

export interface Name {
  /** The anchor on the page. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Lower is more important. */
  rank: number;
  /** The slot it had last time, or -1 if it was hidden. */
  was: number;
}

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What names keep clear of besides each other. */
export interface Taken {
  /** The part of the view a name can be read in: inside the window, clear of bars and panels. */
  within?: Rect;
  /** Whether something else is written where a name would stand: print on the board. */
  over?: (rect: Rect) => boolean;
}

const rectOf = (n: Name, s: Slot): Rect => {
  const left = n.x + s.x * n.width;
  const top = n.y + s.y * n.height;
  return { left, top, right: left + n.width, bottom: top + n.height };
};

const clash = (a: Rect, b: Rect) =>
  a.left < b.right + CLEAR.x && a.right > b.left - CLEAR.x && a.top < b.bottom + CLEAR.y && a.bottom > b.top - CLEAR.y;

/**
 * A slot for every name, or -1 for one that has nowhere to go. More important
 * names choose first. A name takes the centre when it is free, otherwise the
 * slot it had last time, otherwise the first free one, so it does not hop
 * about while the camera moves.
 *
 * A name of rank 0 is one the reader asked for (the selection): it keeps clear of what is `taken` when it can, and
 * shows all the same when it cannot. Any other gives way.
 */
export function seat(names: Name[], slots: Slot[] = SLOTS, taken: Taken = {}): number[] {
  const order = names.map((_, i) => i).sort((a, b) => names[a]!.rank - names[b]!.rank || a - b);
  // Placed names are kept in a coarse grid, so a name is only tested against
  // those near it however many names are on show.
  const grid = new Map<number, Rect[]>();
  const cells = (r: Rect, visit: (key: number) => boolean): boolean => {
    for (let cx = Math.floor((r.left - CLEAR.x) / CELL); cx <= Math.floor((r.right + CLEAR.x) / CELL); cx++)
      for (let cy = Math.floor((r.top - CLEAR.y) / CELL); cy <= Math.floor((r.bottom + CLEAR.y) / CELL); cy++)
        if (visit(cx * 65536 + cy)) return true;
    return false;
  };
  const out = new Array<number>(names.length).fill(-1);
  for (const i of order) {
    const n = names[i]!;
    const tries = [0, ...(n.was > 0 && n.was < slots.length ? [n.was] : []), ...slots.map((_, s) => s)];
    const free = (rect: Rect) => {
      const w = taken.within;
      return (!w || (rect.left >= w.left && rect.right <= w.right && rect.top >= w.top && rect.bottom <= w.bottom)) && !taken.over?.(rect);
    };
    const places = [...new Set(tries)];
    // Tried in order for a place that is free of everything; the reader's own pick then settles for free of other names.
    for (const [s, strict] of [...places.map((s) => [s, true] as const), ...(n.rank === 0 ? places.map((s) => [s, false] as const) : [])]) {
      const rect = rectOf(n, slots[s]!);
      if (strict && !free(rect)) continue;
      if (cells(rect, (key) => grid.get(key)?.some((k) => clash(rect, k)) ?? false)) continue;
      out[i] = s;
      cells(rect, (key) => {
        const list = grid.get(key);
        if (list) list.push(rect);
        else grid.set(key, [rect]);
        return false;
      });
      break;
    }
  }
  return out;
}
