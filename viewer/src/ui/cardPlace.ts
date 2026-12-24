// Where the click card stands: beside the part it is about, not on it.
//
// Beside the pointer is the usual place. When that would cover the part, the card goes to whichever side of the part
// has room for it, and when no side has (a part as big as the view) to the place that covers least of it.
import type { Rect } from "../scene/pinSlots";

/** Which side of the clicked spot, or of the part, the card stands on. */
export type CardSide = { of: "spot"; right: boolean; below: boolean } | { of: "part"; side: "right" | "left" | "below" | "above" };

export interface CardRoom {
  width: number;
  height: number;
  /** What is free of bars and panels. */
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Room between the card and the spot, or the part. */
const GAP = { x: 16, y: 18 };

const hold = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(v, hi));

/** The card's top left corner on a side, kept inside what is free. */
export function cardCorner(side: CardSide, spot: { x: number; y: number }, part: Rect | null, room: CardRoom): { left: number; top: number } {
  const { width: w, height: h } = room;
  let left: number;
  let top: number;
  if (side.of === "spot" || !part) {
    const { right, below } = side.of === "spot" ? side : { right: true, below: true };
    left = right ? spot.x + GAP.x : spot.x - GAP.x - w;
    top = below ? spot.y + GAP.y : spot.y - GAP.y - h;
  } else {
    left = side.side === "right" ? part.right + GAP.x : side.side === "left" ? part.left - GAP.x - w : spot.x - w / 2;
    top = side.side === "below" ? part.bottom + GAP.y : side.side === "above" ? part.top - GAP.y - h : spot.y - h / 3;
  }
  return { left: hold(left, room.left, room.right - w), top: hold(top, room.top, room.bottom - h) };
}

/** The side to put the card on. Chosen once per click, so the card does not hop about as the camera moves. */
export function cardSide(spot: { x: number; y: number }, part: Rect | null, room: CardRoom): CardSide {
  const usual: CardSide = { of: "spot", right: spot.x + GAP.x + room.width <= room.right, below: spot.y + GAP.y + room.height <= room.bottom };
  if (!part) return usual;
  const covered = (side: CardSide) => {
    const at = cardCorner(side, spot, part, room);
    return Math.max(0, Math.min(at.left + room.width, part.right) - Math.max(at.left, part.left)) * Math.max(0, Math.min(at.top + room.height, part.bottom) - Math.max(at.top, part.top));
  };
  const sides: CardSide[] = [usual, ...(["right", "left", "below", "above"] as const).map((side) => ({ of: "part", side }) as const)];
  return sides.reduce((best, side) => (covered(side) < covered(best) - 1 ? side : best));
}
