/**
 * The outline as a flat list of rows, and which of them are in view.
 *
 * The outline shows every thing on the map as a tree, with what is open unfolded. Built as one
 * element per thing, a big map opened wide (14,000 things on show) took 1.6 s to put on the page,
 * and again on every press while the outline stayed open. So the tree is kept as a list of rows
 * with a depth each, and the page holds only the rows in view and a few either side.
 */
import type { World } from "../atlas/world";

export interface OutlineRow {
  id: string;
  /** 0 for a root. */
  depth: number;
}

/** A row's height in pixels. The same number is in ui/style/lists.css (`.outline-row`). */
export const OUTLINE_ROW = 23;
/** Rows kept above and below what is in view, so a scroll has rows to show at once. */
export const OUTLINE_SPARE = 12;
/** Up to this many rows are all put on the page, so Tab runs through a small map's whole outline. */
export const OUTLINE_ALL = 300;

/** Every thing the outline shows, top to bottom: the roots, and the children of whatever is open. */
export function outlineRows(world: World, open: ReadonlySet<string>): OutlineRow[] {
  const rows: OutlineRow[] = [];
  const walk = (id: string, depth: number): void => {
    const entity = world.entities.get(id);
    if (!entity) return;
    rows.push({ id, depth });
    if (open.has(id)) for (const child of entity.children) walk(child, depth + 1);
  };
  for (const root of world.roots) walk(root, 0);
  return rows;
}

/**
 * The rows to put on the page: `first` up to but not including `end`. `top` is how far the outline
 * is scrolled and `tall` how much of it shows, both in pixels.
 */
export function outlineWindow(count: number, top: number, tall: number): { first: number; end: number } {
  if (count <= OUTLINE_ALL) return { first: 0, end: count };
  // Rows may have gone since the outline was scrolled: never past the last screenful.
  const from = Math.max(0, Math.min(top, count * OUTLINE_ROW - tall));
  const first = Math.max(0, Math.floor(from / OUTLINE_ROW) - OUTLINE_SPARE);
  const end = Math.min(count, Math.ceil((from + tall) / OUTLINE_ROW) + OUTLINE_SPARE);
  return { first, end };
}
