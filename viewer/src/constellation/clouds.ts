// The sky's open areas and the galaxy itself.
//
//   nebula  an open area: a soft glowing cloud in the area's hue round its
//           parts. Deeper areas are fainter, so nesting reads as cloud within cloud.
//   galaxy  the frame (the repository, or whatever wraps the whole map): dust
//           along the spiral arms the layout wound, a tall warm glow at the core
//           (the bulge) and a faint halo, following the warp of the disc.
//
// Both are cards of light (constellation/glow.ts), so even a galaxy of
// thousands of specks is a few draw calls.
import { group } from "../shapes/kit";
import { num, str, type EnclosureShape } from "../shapes/types";
import { mixHex } from "../style/themes";
import { card, seeded, specks, type Speck } from "./glow";

export const nebula: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, h, d] = ctx.size;
    const color = str(p, "color", "#8fb4ff");
    const fade = 1 / Math.sqrt(1 + Math.max(0, (ctx.depth ?? 1) - 1) * 0.8);
    const R = seeded(num(p, "seed", 0.5));
    const across = Math.max(w, d);
    const out = group(card("gas", color, across * 1.25, 0, 0.42 * fade));
    // Smaller puffs scattered through the area, so the cloud has texture and depth.
    const puffs = Math.min(12, 2 + Math.round(across * 0.7));
    for (let k = 0; k < puffs; k++) {
      const a = R() * Math.PI * 2;
      const r = Math.sqrt(R()) * across * 0.4;
      const c = card("gas", color, Math.max(1.4, across * (0.12 + R() * 0.14)), 0, 0.26 * fade);
      c.position.set(Math.cos(a) * r, (R() - 0.5) * h * 0.5, Math.sin(a) * r);
      out.add(c);
    }
    return out;
  },
};

/** Warm cream, a touch of blue, for dust: few colours, so the whole galaxy is few draws. */
const DUST = ["#fff3dd", "#ffe6c4", "#e8ecff", "#ffd9b0"];

export const galaxyDisc: EnclosureShape = {
  category: "enclosure",
  build(p, ctx) {
    const [w, , d] = ctx.size;
    const arms = Math.round(num(p, "arms", 0));
    const core = Math.max(1, num(p, "core", 2));
    const rim = num(p, "rim", Math.max(w, d) / 2);
    const [cx, cy, cz] = [num(p, "cx", 0), num(p, "cy", 0), num(p, "cz", 0)];
    const warpAt = num(p, "warp", 0);
    const wind = num(p, "wind", 1.25);
    const tint = str(p, "color", "#ffd9a0");
    const warp = (x: number, z: number) => (warpAt ? warpAt * Math.sin(Math.atan2(z, x) + 0.6) * Math.pow(Math.hypot(x, z) / rim, 1.6) : 0);
    const R = seeded(0.42);
    const gauss = () => (R() + R() + R() - 1.5) / 1.5;
    const out = group();
    const n = Math.min(9000, 1500 + Math.round(rim * rim * 3));
    const batch: Speck[][] = DUST.flatMap(() => [[], []]);
    for (let k = 0; k < n; k++) {
      let [x, y, z] = [0, 0, 0];
      if (arms && k % 5 !== 0) {
        // Along an arm, from the core out a little past the last area on it.
        const arm = k % arms;
        // Thinning toward the rim, so an arm fades out past its last area instead of ending in a streak.
        const rho = core * 0.6 + Math.pow(R(), 1.5) * (rim * 1.05 - core * 0.6);
        const phi = (arm / arms) * Math.PI * 2 + wind * Math.log(1 + rho / core) + gauss() * 0.2;
        const spread = 0.6 + rho * 0.12;
        x = Math.cos(phi) * rho + gauss() * spread;
        z = Math.sin(phi) * rho + gauss() * spread;
        y = gauss() * (warpAt ? 0.35 + 1.6 * Math.exp(-rho / (core * 1.5)) : 0.35);
      } else {
        // The bulge and a faint halo round the whole disc.
        const rr = k % 2 ? Math.abs(gauss()) * core * 1.3 : R() * rim;
        const a = R() * Math.PI * 2;
        x = Math.cos(a) * rr;
        z = Math.sin(a) * rr;
        y = gauss() * (warpAt ? (k % 2 ? rr * 0.75 + 0.4 : 0.3 + rr * 0.05) : 0.25 + rr * 0.03);
      }
      y += warp(x, z);
      const size = 0.12 + R() * 0.3;
      batch[(k % DUST.length) * 2 + (k % 3 ? 0 : 1)]!.push({ x: x + cx, y: y + cy, z: z + cz, size });
    }
    // One batch per colour and brightness: eight objects for the whole disc, not thousands.
    batch.forEach((list, i) => list.length && out.add(specks("halo", DUST[i >> 1]!, i & 1 ? 0.6 : 0.35, list)));
    // The core: a warm glow, taller where the bulge stands.
    const glow = mixHex(tint, "#ffd9a0", 0.7);
    for (const [size, opacity] of [[core * 2.6, 0.22], [core * 1.3, 0.3]] as const) {
      const c = card("halo", glow, size, 0, opacity);
      c.position.set(cx, cy + (warpAt ? core * 0.1 : 0), cz);
      out.add(c);
    }
    return out;
  },
};
