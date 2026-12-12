// Zoom opens zones: on a planned board, what is open follows the camera.
//
// A board with tens of thousands of parts cannot show them all at once and
// stay readable, and an explode level opens every zone of a depth whether or
// not the reader is looking at it. On a planned board (circuit/floorplan.ts) a
// closed folder is a package that fills the outline its parts will stand in,
// so opening one moves nothing. That makes it safe to open by looking: a
// package that has grown big on screen opens, and a zone opened this way
// closes again once it is small or out of view. The explode level stays the
// floor: this only ever adds to it, and gives back only what it added.
//
// The rule is a pure function of the outlines, what is open, and where the
// eye is, so it can be tested without a renderer. Outlines come from the plan
// and exist for closed zones too, so one call opens every level that is big
// enough, not one level per look. The app asks whenever the camera has come
// to rest (app.ts).
import type { Tree, Vec3 } from "../layout/types";

export const ZOOM_OPEN = {
  /** A closed container opens once its shorter side is this many pixels on screen. */
  openAt: 70,
  /** One opened by zooming closes below this. Lower than `openAt`, so it does not flicker at the edge. */
  closeAt: 40,
  /** Most containers held open by zooming at once: the shallowest first, and the biggest on screen first within a depth. */
  held: 600,
};

export interface Box {
  id: string;
  center: Vec3;
  size: Vec3;
}

/** Where the reader looks from. The app builds one from the camera; a test builds one by hand. */
export interface Eye {
  position: Vec3;
  /** Pixels one unit covers at distance 1: viewport height / (2 tan(fov / 2)). */
  scale: number;
  /** Whether any of a box is in view. */
  sees(box: Box): boolean;
}

/** How many pixels a box's shorter side on the floor covers, measured at its nearest point to the eye. */
export function pixels(box: Box, eye: Eye): number {
  let d2 = 0;
  for (let i = 0; i < 3; i++) {
    const gap = Math.max(0, Math.abs(eye.position[i]! - box.center[i]!) - box.size[i]! / 2);
    d2 += gap * gap;
  }
  return (Math.min(box.size[0]!, box.size[2]!) * eye.scale) / Math.max(1e-3, Math.sqrt(d2));
}

/**
 * What should be open now. `zoomed` is what an earlier call opened and is
 * still responsible for; everything else in `open` is the reader's and is
 * never closed here. `outline` gives a container's box whether it is open or
 * not, or null when it has none. Returns null when nothing changes.
 */
export function zoomOpen(
  tree: Tree,
  outline: (id: string) => Box | null,
  open: ReadonlySet<string>,
  zoomed: ReadonlySet<string>,
  eye: Eye,
  rule = ZOOM_OPEN,
): { open: Set<string>; zoomed: Set<string> } | null {
  const kept = (id: string) => open.has(id) && !zoomed.has(id);
  const mine = new Set<string>();
  // Level by level from the top: a container is looked at only once everything above it is open.
  let level = tree.roots.filter((id) => tree.children(id).length);
  while (level.length) {
    const ready: { id: string; px: number }[] = [];
    const below: string[] = [];
    for (const id of level) {
      if (kept(id)) {
        below.push(id);
        continue;
      }
      const box = outline(id);
      if (!box || !eye.sees(box)) continue;
      const px = pixels(box, eye);
      if (px >= (zoomed.has(id) ? rule.closeAt : rule.openAt)) ready.push({ id, px });
    }
    ready.sort((a, b) => b.px - a.px || (a.id < b.id ? -1 : 1));
    for (const { id } of ready.slice(0, Math.max(0, rule.held - mine.size))) {
      mine.add(id);
      below.push(id);
    }
    level = below.flatMap((id) => tree.children(id).filter((child) => tree.children(child).length));
  }
  if (mine.size === zoomed.size && [...mine].every((id) => zoomed.has(id) && open.has(id))) return null;
  const next = new Set([...open].filter((id) => !zoomed.has(id)));
  for (const id of mine) next.add(id);
  return { open: next, zoomed: mine };
}
