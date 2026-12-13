// Where a ray meets a box that stands square to the axes, as plain arithmetic.
//
// The camera asks what lies under a screen point on every frame of a wheel or
// key move, over every part of the map. On a map of tens of thousands of parts
// that is no place to make or call an object per part (THREE.Box3 and
// Ray.intersectBox), so the test is written out on numbers.

/**
 * How far along the ray (`o` + t × `d`) it meets the box with centre `c` and
 * size `s`, or -1 when it misses or the box lies behind. From inside the box
 * the answer is where the ray leaves it, as THREE.Ray.intersectBox has it.
 */
export function rayBox(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): number {
  // Where the ray is inside the box's span on each axis; it meets the box where the three overlap.
  let enter = -Infinity;
  let leave = Infinity;
  let half = sx / 2;
  if (dx !== 0) {
    const t1 = (cx - half - ox) / dx;
    const t2 = (cx + half - ox) / dx;
    enter = Math.min(t1, t2);
    leave = Math.max(t1, t2);
  } else if (ox < cx - half || ox > cx + half) return -1;
  half = sy / 2;
  if (dy !== 0) {
    const t1 = (cy - half - oy) / dy;
    const t2 = (cy + half - oy) / dy;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
  } else if (oy < cy - half || oy > cy + half) return -1;
  if (enter > leave) return -1;
  half = sz / 2;
  if (dz !== 0) {
    const t1 = (cz - half - oz) / dz;
    const t2 = (cz + half - oz) / dz;
    enter = Math.max(enter, Math.min(t1, t2));
    leave = Math.min(leave, Math.max(t1, t2));
  } else if (oz < cz - half || oz > cz + half) return -1;
  if (enter > leave || leave < 0) return -1;
  return enter >= 0 ? enter : leave;
}
