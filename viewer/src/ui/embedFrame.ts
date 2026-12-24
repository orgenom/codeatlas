// How an embedded map behaves in a frame: fingers, and what a small frame (a phone, a narrow column) changes.
//
// A small frame (under NARROW_FRAME) folds the depth control and the layout switch behind one "View" button, opens
// Details as a sheet from its foot, and leaves out the chip for a story's own filter while the page draws the story.
// The style sheet does that under `.embed` (ui/style/embed.css); chrome.ts asks `narrowFrame` for the rest.
import { TWO_FINGERS_EVENT, touchGestures } from "../scene/cameras";
import { h } from "./dom";
import { isEmbedded } from "./embed";

/** Below this frame width (CSS pixels) the small-frame choices apply. */
export const NARROW_FRAME = 600;

/** Whether the frame is small enough for the small-frame choices. */
export function narrowFrame(width: number = innerWidth): boolean {
  return width < NARROW_FRAME;
}

/** One finger scrolls the page around the map; two move, zoom and turn the map. */
export function giveFingersToPage(): void {
  touchGestures.oneFinger = "page";
  touchGestures.twoFingers = "map";
}

/** Set the fingers, and say "Use two fingers" to a one-finger drag. Call once the chrome is up; does nothing outside an embed. */
export function mountEmbedFrame(root: HTMLElement): void {
  if (!isEmbedded()) return;
  giveFingersToPage();
  const note = h("div", { class: "embed-note surface", role: "status" }, "Use two fingers to move the map");
  note.hidden = true;
  let noteTimer = 0;
  window.addEventListener(TWO_FINGERS_EVENT, () => {
    note.hidden = false;
    window.clearTimeout(noteTimer);
    noteTimer = window.setTimeout(() => (note.hidden = true), 1800);
  });
  root.append(note);
}
