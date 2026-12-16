// The app's own chrome, round 22 rework (research reports 11 and 15): type, viewpoints and the shape key, in one
// knob set. Each knob is a row on the tuner (tuner/rows.ts). `TODAY` is how 0.4.0 behaved, `SUGGESTED` what the
// research points to, `PICKED` what ships. `UI` is the live object everything reads; a tuner or a test changes it
// in place and calls `debug().retune(true)`. Panel opacity is the look's `ui` knob (scene/look.ts).
import { knobs } from "../knobs";

export const TODAY = {
  /**
   * The type scale (ui/style.css `--ui-text-*`). `compact`: steps of 11, 12.5, 13.5, 15, 17, 20 and 26 px, close
   * to the sizes before the scale (some text was 9.5 to 11.5 px). `standard`: 12, 13, 14, 16, 18, 22 and 28 px,
   * nothing under 12 (Material, Carbon and the map-labelling guides' floor; report 15 E1).
   */
  type: "compact" as "compact" | "standard" | "large" | "tight" | "mono" | "editorial",
  /**
   * A viewpoint this map cannot answer (no tests recorded, no sensitive data marked). `show`: offered as if it
   * could. `disable`: greyed with the reason. `last`: greyed with the reason, after the rest. `note`: offered,
   * with a "nothing here" tag. `hide`: left out.
   */
  unavailable: "show" as "show" | "disable" | "last" | "note" | "hide",
  /**
   * The links a viewpoint does not ask about. `faint`: drawn quieter. `glass`: drawn as glass, as a filter's are.
   * `rest`: quieter, and so is every other link it does not stress. `off`: drawn as usual, so only the stressed
   * links change. `hide`: not drawn.
   */
  dim: "faint" as "faint" | "glass" | "rest" | "off" | "hide",
  /**
   * The bar along the foot. `labels`: its groups named (Go, Depth, Look, Read). `plain`: no names, a line between
   * groups. `pills`: each group a rounded block of its own, no names. `floating`: as wide as its buttons, centred.
   * `slim`: lower (40 px), smaller buttons, still 24 px targets.
   */
  bar: "labels" as "labels" | "plain" | "pills" | "floating" | "slim",
  /**
   * The shape key's rows. `glyph`: a plain mark, the name, how many, what it is. `swatch`: a square in the
   * family's colour in place of the mark. `chips`: one wrapped line of chips, what it is on hover. `grid`: two
   * columns of small cards. `bars`: a bar per shape as long as its count.
   */
  key: "swatch" as "glyph" | "swatch" | "chips" | "grid" | "bars",
  /**
   * The "why it looks like this" line under a selected part's name. `sentence`: both clauses on one line.
   * `stacked`: two lines, headed Shape and Colour. `chips`: two small pills. `fold`: folded under "Why it looks
   * like this". `off`: not shown.
   */
  why: "sentence" as "sentence" | "stacked" | "chips" | "fold" | "off",
  /**
   * The viewpoint picker. `cards`: a card each with its question and who it is for. `compact`: name and question
   * only. `list`: one column of rows. `chips`: a row of names, the question on hover. `count`: cards that say how
   * many things on this map answer them.
   */
  cards: "cards" as "cards" | "compact" | "list" | "chips" | "count",
};

export type UiLook = typeof TODAY;

/** What the round 22 research points to. */
export const SUGGESTED: UiLook = {
  type: "standard",
  unavailable: "disable",
  dim: "faint",
  bar: "labels",
  key: "glyph",
  why: "sentence",
  cards: "cards",
};

/** What ships: the suggestions, until picked on the tuner. */
/** The review's picks on the smart tuner (2026-12-16). */
export const PICKED: UiLook = { ...SUGGESTED, type: "standard", why: "fold", key: "swatch", cards: "chips", dim: "glass", bar: "slim" };

export const UI: UiLook = { ...PICKED };
knobs.register("ui", UI as unknown as Record<string, unknown>);

/** The knobs the style sheet reads, as `data-ui-*` on <html>. The frame reads `dim` itself; the panel, `why`. */
const ON_ROOT = ["type", "bar", "key", "why", "cards"] as const;

/** Put the knobs on <html>, where the style sheet reads them. Cheap; called with every chrome redraw. */
export function applyUiLook(root: HTMLElement | null = typeof document === "undefined" ? null : document.documentElement): void {
  if (!root) return;
  for (const name of ON_ROOT) {
    const key = `ui${name[0]!.toUpperCase()}${name.slice(1)}`;
    if (root.dataset[key] !== UI[name]) root.dataset[key] = UI[name];
  }
}
