// The Constellation layout's settings, one place. Chris picked these on the
// round 16 tuner page (2026-12-13). Each says what was picked and what the
// other options were, so a later round can be tried by changing one line.
//
// `today` puts the layout back as it was before round 16 (a cloud of the
// factory's shapes in wire boxes), for comparing the two.

export const SKY = {
  /** true: the old cloud in boxes, drawn with the factory's shapes. */
  today: false,
  /**
   * How deep the sky is. `bulge` (picked): round lens-shaped clusters, a tall core
   * and arms warped up on one side and down on the other. Others tried: `flat`
   * (one plane), `lens` (round clusters only), `layers` (nesting floats up).
   */
  depth: "bulge" as "flat" | "lens" | "bulge" | "layers",
  /** Space between two things on the disc, in scene units. */
  gap: 0.35,
  /** How rounded a cluster is: its parts' height above and below its middle, as a share of the room there. The core is rounder. */
  round: 0.55,
  coreRound: 0.85,
  /** The arms' wind: angle gained per e-fold of distance from the core. */
  wind: 1.25,
  /** How far the disc warps, as a share of its radius. */
  warp: 0.14,
  /** On a small map, something this many others link to is a beacon: its links are not drawn (as the circuit's rails). */
  railFrom: 8,
  /** Most stars a closed area's cluster draws, one per thing inside. */
  clusterMax: 80,
  /** Dust specks per scene unit of link, and the most one link carries. */
  dust: 1.6,
  dustMax: 24,
  /**
   * Names (picked: chart type, more up close). The most stars asked to show
   * their name, brightest first; overlapping names are hidden by the scene, so
   * more show as the camera comes closer. Names are drawn in star chart type
   * (constellation/sky.css) while the layout is on.
   */
  names: 120,
};
