// How an embedded map behaves in a small frame (a phone, a narrow column), in one place.
//
// Each knob is a row on the embed-on-phones tuner page (round 20). The first value of each is how an
// embed behaved before that round (`TODAY`), so the page can show today beside each option.
// `SUGGESTED` is the set the page proposed, `PICKED` the set the maintainer chose; `EMBED` is the live object everything reads. A tuner (or a
// test) changes it in place and calls `debug().retune(true)`; nothing here needs the map laid out again.
//
// Most knobs are classes on <html> (`embed-corner-menu`, `embed-chip-short`, ...) that ui/style.css
// and story/story.css read. Only frames narrower than NARROW_FRAME take the small-frame choices,
// except `touch`, which follows the device.
import { knobs } from "../knobs";
import { TWO_FINGERS_EVENT, touchGestures } from "../scene/cameras";
import type { Api } from "./api";
import { h } from "./dom";
import { fullAddress, isEmbedded } from "./embed";

/** Below this frame width (CSS pixels) the small-frame choices apply. */
export const NARROW_FRAME = 600;

export const TODAY = {
  /**
   * The depth control and the layout switch. `today`: both stand in the top-left corner, one under the other.
   * `menu`: one small "View" button in the top-right corner opens them. `quiet`: as today, but folded away
   * while a story plays. `page`: left out of the frame; the page around it draws them (story/host.ts `view`).
   */
  corner: "today" as "today" | "menu" | "quiet" | "page",
  /** The depth control in a small frame. `today`: one button per level. `stepper`: − and + around the level's name. `list`: the levels one under the other. */
  depth: "today" as "today" | "stepper" | "list",
  /**
   * The chip that says what the map is narrowed to ("Showing only what story 1 reaches"). `today`: above the
   * missing bar, its width minus 360 px. `line`: one line along the frame's foot, cut with … when long.
   * `short`: "Story 1 only ×" along the foot. `off`: left out while the page draws the story.
   */
  chip: "today" as "today" | "line" | "short" | "off",
  /** The story's name card beside the ring. `today`: always to the right. `flip`: whichever side has room, never past an edge. `top`: along the frame's top. `off`: left out. */
  name: "today" as "today" | "flip" | "top" | "off",
  /**
   * Reading a part in a small frame. `today`: the side panel and its "‹ Details" tab on the right edge.
   * `sheet`: the panel rises from the frame's foot over most of it; no edge tab, the card's Details opens it.
   * `full`: Details opens the full-screen viewer at that part in a new tab.
   */
  details: "today" as "today" | "sheet" | "full",
  /**
   * Fingers on the map. `today`: one finger moves the map and the page cannot be scrolled past it; a pinch
   * zooms the whole page. `direct`: one finger moves, a pinch zooms the map, a twist turns it. `two`: one
   * finger scrolls the page, two fingers move, zoom and turn the map, and a one-finger drag says so.
   * `tap`: the map is still until tapped ("Tap to explore"), then as `direct` until it leaves the screen.
   */
  touch: "today" as "today" | "direct" | "two" | "tap",
};

export type EmbedLook = typeof TODAY;

/** What the tuner page proposes. */
export const SUGGESTED: EmbedLook = {
  corner: "menu",
  depth: "stepper",
  chip: "short",
  name: "flip",
  details: "sheet",
  touch: "two",
};

/** The review picks (2026-12-14): as suggested, but the chip is left out while the page draws the story. */
export const PICKED: EmbedLook = {
  corner: "menu",
  depth: "stepper",
  chip: "off",
  name: "flip",
  details: "sheet",
  touch: "two",
};

/** The knobs everything reads: the picks, until a tuner changes them in place. */
export const EMBED: EmbedLook = { ...PICKED };
knobs.register("embed", EMBED as unknown as Record<string, unknown>);

/** With EMBED.touch "tap": the map was tapped and takes fingers until it leaves the screen. */
let awake = false;

/** Put the knobs on <html> as classes, for the style sheets, and hand the fingers to the camera. Cheap: called with every redraw of the chrome. */
export function applyEmbedLook(root: HTMLElement = document.documentElement): void {
  for (const [knob, value] of Object.entries(EMBED)) {
    const prefix = `embed-${knob}-`;
    for (const name of [...root.classList]) if (name.startsWith(prefix) && name !== prefix + value) root.classList.remove(name);
    root.classList.add(prefix + value);
  }
  root.classList.toggle("embed-awake", awake);
  const touch = EMBED.touch === "tap" ? (awake ? "direct" : "asleep") : EMBED.touch;
  touchGestures.oneFinger = touch === "two" || touch === "asleep" ? "page" : "move";
  touchGestures.twoFingers = touch === "direct" || touch === "two" ? "map" : "page";
}

/**
 * The parts of the small-frame choices that act rather than draw: the "Tap to explore" cover, the "Use two
 * fingers" note, and Details opening the full viewer. Call once the chrome is up, in embed mode only.
 */
export function mountEmbedLook(root: HTMLElement, api: Api): void {
  if (!isEmbedded()) return;
  applyEmbedLook();
  const note = h("div", { class: "embed-note surface", role: "status" }, "Use two fingers to move the map");
  note.hidden = true;
  let noteTimer = 0;
  window.addEventListener(TWO_FINGERS_EVENT, () => {
    note.hidden = false;
    window.clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => (note.hidden = true), 1800);
  });
  const wake = h("button", { class: "embed-wake" }, h("span", { class: "embed-wake-label surface" }, "Tap to explore the map"));
  wake.onclick = () => {
    awake = true;
    applyEmbedLook();
  };
  // Asleep again once the map has left the screen (the reader scrolled on).
  if (typeof IntersectionObserver !== "undefined")
    new IntersectionObserver((seen) => {
      if (awake && seen.every((s) => !s.isIntersecting)) {
        awake = false;
        applyEmbedLook();
      }
    }).observe(document.body);
  root.append(note, wake);
  // EMBED.details "full": in a small frame, Details opens the full viewer at the part instead of the panel.
  api.store.subscribe((state, changed) => {
    if (EMBED.details !== "full" || !narrowFrame() || !changed.has("panel") || !state.panel || !state.selection) return;
    window.open(fullAddress(location.href), "_blank", "noopener");
    api.store.set({ panel: false });
  });
}

/** Whether the frame is small enough for the small-frame choices. */
export function narrowFrame(width: number = innerWidth): boolean {
  return width < NARROW_FRAME;
}
