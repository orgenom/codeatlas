// The Constellation layout: the atlas drawn as a night sky (round 16).
//
//   the repository   a spiral galaxy, its busiest area at the core
//   a top area       a star cluster on an arm, in a nebula of its own hue
//   a part           a body for its kind: a star, a ringed planet, a portal...
//   a closed area    a ball of small stars, one per thing inside
//   a link           a star stream, bending through the areas it passes
//
// Everything it needs is in this folder and is added through the registries a
// plugin uses: a layout strategy, a skin, a router and the shapes. knobs.ts has
// the settings Chris picked, and `SKY.today` the layout as it was before.
import { cloud, ring, row, rows, stack } from "../layout/arrangements";
import { runLayout } from "../layout/engine";
import { strategies, type Fitting } from "../layout/types";
import { shapes } from "../shapes/types";
import { skins } from "../style/skins";
import { BARE_BELTS } from "../view/marks";
import { beacon, blackHole, cluster, farGalaxy, moon, nova, planet, portal, star, station } from "./bodies";
import { galaxyDisc, nebula } from "./clouds";
import { armsOf, galaxy } from "./galaxy";
import { SKY } from "./knobs";
import { skySkin } from "./skin";
import { streamLine } from "./streams";

shapes
  .register("star", star)
  .register("planet", planet)
  .register("portal", portal)
  .register("fargalaxy", farGalaxy)
  .register("station", station)
  .register("nova", nova)
  .register("blackhole", blackHole)
  .register("moon", moon)
  .register("cluster", cluster)
  .register("beacon-star", beacon)
  .register("nebula", nebula)
  .register("galaxy", galaxyDisc)
  .register("starstream", streamLine);

skins.register("sky", skySkin);
// A stream is light: no ports, hatches or crates on it (stories travel it as comets).
BARE_BELTS.add("starstream");

/** The galaxy's look with the arms it was laid out with, kept per look so an unchanged frame hands the scene the same object. */
const worn = new WeakMap<object, { arms: string; look: Fitting["enclosures"][number]["look"] }>();

const today = (input: Parameters<typeof galaxy>[0]) =>
  runLayout(input, {
    mode: "space",
    // `grid` and `free` carry no meaning of their own, so the cloud decides.
    // `layers` runs front to back, one sheet behind the next.
    arrangements: { grid: cloud, free: cloud, cloud, row, ring, layers: rows, stack },
    fallback: "cloud",
    rootArrangement: "cloud",
    gap: 0.5,
  });

/**
 * Names as on a star chart: the brightest stars are named, and more as you
 * come closer. Every bright star is asked to show its name; where names would
 * overlap the scene hides the extra ones, so from far away only a few stand
 * and coming closer spreads them apart until each shows. Only when names are
 * on at all (some part already has one) and never on glass.
 */
function nameStars(nodes: Fitting["nodes"]): void {
  if (!nodes.some((n) => n.label)) return;
  const bright = nodes.filter((n) => !n.label && !n.glass).sort((a, b) => Number(b.look?.params.mag ?? 0) - Number(a.look?.params.mag ?? 0));
  for (const node of bright.slice(0, SKY.names)) node.label = true;
}

strategies.register("constellation", {
  label: "Constellation",
  description: "A night sky. The repository is a spiral galaxy, each area a star cluster in its own nebula, each part a star or a body for its kind, and links run as star streams.",
  mode: "space",
  viewFrom: [0, 0.48, 1],
  get routing() {
    return SKY.today ? undefined : "stream";
  },
  get skin() {
    return SKY.today ? undefined : "sky";
  },
  get frameRoot() {
    return !SKY.today;
  },
  get smallRails() {
    return SKY.today ? undefined : SKY.railFrom;
  },
  layout: (input) => (SKY.today ? today(input) : galaxy(input)),
  fit(frame) {
    if (!SKY.today) nameStars(frame.nodes);
    for (const enclosure of frame.enclosures) {
      if (enclosure.look.shape !== "galaxy") continue;
      const arms = armsOf(enclosure.id);
      if (!arms) continue;
      const params = { arms: arms.count, core: +arms.core.toFixed(2), rim: +arms.radius.toFixed(2), cx: +arms.center[0].toFixed(2), cy: +arms.center[1].toFixed(2), cz: +arms.center[2].toFixed(2), warp: +arms.warp.toFixed(2), wind: arms.wind };
      const stamp = JSON.stringify(params);
      let kept = worn.get(enclosure.look);
      if (kept?.arms !== stamp) worn.set(enclosure.look, (kept = { arms: stamp, look: { ...enclosure.look, params: { ...enclosure.look.params, ...params } } }));
      enclosure.look = kept.look;
    }
  },
});
