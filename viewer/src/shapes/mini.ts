// A small model of what stands inside something, packed so it can travel as a
// shape param (params are scalars). A closed container drawn as glass over a
// model of its contents (the circuit's glass lid, the factory's glass hall)
// gets its model this way.

/** One thing in the model: a part (with a height) or the outline of an area (height 0). Places are relative to the holder's centre. */
export interface MiniItem {
  x: number;
  z: number;
  w: number;
  d: number;
  h: number;
  color: string;
}

/** Pack a model into one string, in hundredths of a unit. */
export function packMini(items: MiniItem[]): string {
  const n = (v: number) => Math.round(v * 100);
  return items.map((i) => `${n(i.x)},${n(i.z)},${n(i.w)},${n(i.d)},${n(i.h)},${i.color}`).join(";");
}

export function unpackMini(text: string): MiniItem[] {
  const out: MiniItem[] = [];
  for (const piece of text.split(";")) {
    const f = piece.split(",");
    if (f.length !== 6) continue;
    const [x, z, w, d, h] = f.slice(0, 5).map((v) => Number(v) / 100) as [number, number, number, number, number];
    if ([x, z, w, d, h].every(Number.isFinite) && /^#[0-9a-f]{6}$/i.test(f[5]!)) out.push({ x, z, w, d, h, color: f[5]! });
  }
  return out;
}
