// Where the words of a scene stand, so they never cover each other or the map's own name pins.
//
// Pure: rectangles in, places out. A label belongs to a point on the map (a part). It takes the
// nearest free spot round that point, and once it has one it keeps it for as long as the point
// stays where it is: the camera is still during a scene, so words that moved would read as news.

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Label {
  id: string;
  /** The point it belongs to, and how far from it the label stands (the part itself stays visible). */
  x: number;
  y: number;
  gap: number;
  w: number;
  h: number;
  /** The side tried first. */
  side: "above" | "below";
}

/** Something already on the screen. `weight` is how bad covering it is: 1 for a name pin. */
export interface Blocked extends Rect {
  weight: number;
}

export interface Spot extends Rect {
  /** The point it was placed for: it is placed again once the point moves. */
  x: number;
  y: number;
}

/** A gap kept between two labels, in pixels. */
const AIR = 4;
/** How far a point may drift before its label is placed again. */
const DRIFT = 1.5;

export const overlap = (a: Rect, b: Rect, air = 0): number => {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left) + air;
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + air;
  return w > 0 && h > 0 ? w * h : 0;
};

/** The spots round a point, nearest first: straight above or below, to a side, then further out. */
function* spots(label: Label): Generator<{ rect: Rect; far: number }> {
  const { x, y, gap, w, h } = label;
  const make = (left: number, top: number): Rect => ({ left, top, right: left + w, bottom: top + h });
  const first = label.side === "above" ? -1 : 1;
  for (let ring = 0; ring < 7; ring++) {
    const out = gap + ring * (Math.min(h, 24) + AIR);
    for (const dir of [first, -first]) {
      const top = dir < 0 ? y - out - h : y + out;
      for (const shift of [0, 0.42, -0.42, 0.85, -0.85]) yield { rect: make(x - w / 2 + shift * w, top), far: ring * 26 + Math.abs(shift) * w * 0.35 + (dir === first ? 0 : 14) };
    }
    if (ring < 5) for (const dir of [1, -1]) yield { rect: make(dir > 0 ? x + gap + 8 + ring * 30 : x - gap - 8 - ring * 30 - w, y - h / 2), far: 18 + ring * 30 };
  }
}

/** Moved by as little as possible to stand inside `bounds`. */
function inside(rect: Rect, bounds: Rect): Rect {
  const dx = Math.max(bounds.left - rect.left, Math.min(0, bounds.right - rect.right));
  const dy = Math.max(bounds.top - rect.top, Math.min(0, bounds.bottom - rect.bottom));
  return { left: rect.left + dx, right: rect.right + dx, top: rect.top + dy, bottom: rect.bottom + dy };
}

/**
 * Places for `labels`, most important first. `kept` holds the places from the last call and is brought up to
 * date: a label no longer asked for is forgotten. Labels that keep their place are laid down before new ones,
 * so what is being read stays and what arrives goes round it. A name pin that has come to stand under a label
 * (the map puts its pins out once the camera has stopped) sends that label looking again.
 */
export function settle(labels: Label[], blocked: Blocked[], bounds: Rect, kept: Map<string, Spot>): Map<string, Spot> {
  const asked = new Set(labels.map((l) => l.id));
  for (const id of [...kept.keys()]) if (!asked.has(id)) kept.delete(id);
  const down: Blocked[] = [...blocked];
  const fresh: Label[] = [];
  for (const label of labels) {
    const spot = kept.get(label.id);
    if (spot && Math.abs(spot.x - label.x) < DRIFT && Math.abs(spot.y - label.y) < DRIFT && !blocked.some((b) => overlap(spot, b))) down.push({ ...spot, weight: 3 });
    else fresh.push(label);
  }
  for (const label of fresh) {
    let best: Rect | null = null;
    let least = Infinity;
    for (const { rect, far } of spots(label)) {
      if (far >= least) continue;
      const at = inside(rect, bounds);
      let cost = far + Math.hypot(at.left - rect.left, at.top - rect.top);
      // Pushed back over its own point by the edge of the screen: the part would be hidden by its own words.
      if (at.left < label.x && at.right > label.x && at.top < label.y && at.bottom > label.y) cost += 120;
      for (const b of down) {
        if (cost >= least) break;
        const area = overlap(at, b, AIR);
        if (area) cost += b.weight * (90 + area * 0.3);
      }
      if (cost < least) {
        least = cost;
        best = at;
      }
    }
    if (!best) continue;
    const spot: Spot = { ...best, x: label.x, y: label.y };
    kept.set(label.id, spot);
    down.push({ ...spot, weight: 3 });
  }
  return kept;
}

/** Where a line from a point to its label ends: the nearest point of the label's edge. Null when they all but touch. */
export function tether(spot: Spot, reach = 6): { x: number; y: number } | null {
  const x = Math.max(spot.left + 8, Math.min(spot.right - 8, spot.x));
  const y = Math.max(spot.top, Math.min(spot.bottom, spot.y));
  return Math.hypot(x - spot.x, y - spot.y) > reach ? { x, y } : null;
}
