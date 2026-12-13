// Space is shared. A tap plays or pauses (a flow, the story dock), and Space
// held while scrolling slides the board (the map camera, pick 4C). So a tap is
// only a tap when the key comes up with no scrolling in between, and the
// keydown is left to reach the camera.
//
// Whoever wants taps registers one; the latest that is active takes each tap.

export interface SpaceTap {
  /** Whether this one wants a tap now (a story is open, a flow is playing). */
  active(): boolean;
  run(): void;
}

const taps: SpaceTap[] = [];
let held = false;
let scrolled = false;

const typing = (event: Event) => /^(INPUT|SELECT|TEXTAREA)$/.test((event.target as HTMLElement | null)?.tagName ?? "");
const mine = (event: KeyboardEvent) => event.key === " " && !event.metaKey && !event.ctrlKey && !event.altKey && !typing(event);
const taker = () => [...taps].reverse().find((t) => t.active());

let bound = false;
function bind(): void {
  if (bound) return;
  bound = true;
  window.addEventListener("keydown", (event) => {
    if (!mine(event)) return;
    if (!event.repeat) {
      held = true;
      scrolled = false;
    }
    // Keep a focused button from being pressed, and the page from scrolling.
    if (taker()) event.preventDefault();
  }, true);
  window.addEventListener("wheel", () => (scrolled = held || scrolled), { capture: true, passive: true });
  window.addEventListener("keyup", (event) => {
    if (event.key !== " ") return;
    const tap = held && !scrolled && mine(event);
    held = false;
    const take = tap ? taker() : undefined;
    if (!take) return;
    event.preventDefault();
    take.run();
  }, true);
  window.addEventListener("blur", () => (held = false));
}

/** Take Space taps while `tap.active()`. Returns a function that gives them up. */
export function onSpaceTap(tap: SpaceTap): () => void {
  bind();
  taps.push(tap);
  return () => {
    const i = taps.indexOf(tap);
    if (i >= 0) taps.splice(i, 1);
  };
}
