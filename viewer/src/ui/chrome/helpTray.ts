// Everything the mouse and keys do, in one place.
import { cameras } from "../../scene/cameras";
import { add, h } from "../dom";

const KEYS: [string, string][] = [
  ["Hover", "Outline what a click would act on and say what the click does. The pointer is a hand only where something new happens"],
  ["Click", "Select it and show a card: what it is and what its colour, height and base stand for. Click it again to put the card away; a click on bare map only puts things away"],
  ["Enter", "Open or close the details of what is selected (or the Details tab on the right edge, or Details on the card)"],
  ["Double-click", "Open what has a seam: a closed container opens and the camera flies in, a part comes apart with its lid off. A part with nothing inside says so on its card"],
  ["Right-click", "Trace, isolate, centre, copy a link, play a flow"],
  ["o, m, n", "Outline, matrix, overview map: on and off"],
  ["Stories", "In the bar: stories and every flow, as a storyboard you can step through"],
  ["Drag", "Slide the view"],
  ["Right-drag", "Turn the camera"],
  ["Scroll", "Zoom towards the pointer"],
  ["W A S D, Q E", "Fly. Shift goes faster"],
  ["Home", "Turn back to straight on, where you are (or click the compass)"],
  ["Shift-drag", "Move a shape"],
  ["[ and ]", "Explode one level less or more"],
  ["Hold i", "Name everything and show every mark"],
  ["/ or Ctrl K", "Find anything: a name flies there, an action runs, kind:module keeps matches solid"],
  ["f", "Frame the whole scene"],
  ["x", "X-ray the selected station into its files and symbols"],
  [", and .", "Step the open timeline back and forward"],
  ["Alt ← and →", "Back and forward"],
  ["Esc", "Put away what is on top, one per press: a card or menu, a tray, then Stories, details, outline, matrix or timeline (last opened first), then an opened part, the selection, the flow, the trace and the filter"],
];
/** The keys grouped by task (pick 18B/C): what is near the pointer, reading, finding, moving. */
const KEY_GROUPS: [string, string[]][] = [
  ["Look", ["Hover", "Click", "Enter", "Double-click", "Right-click", "Hold i", "x", "[ and ]"]],
  ["Read", ["Stories", "o, m, n", ", and ."]],
  ["Find", ["/ or Ctrl K", "Esc", "Alt ← and →"]],
  ["Move", ["Drag", "Right-drag", "Scroll", "W A S D, Q E", "Home", "f", "Shift-drag"]],
];

/** `camera`: the camera scheme in use. It says what its own mouse buttons and keys do; the rest is the same for all. */
export function fillHelp(tray: HTMLElement, camera: string): void {
  const does = new Map([...KEYS, ...(cameras.get(camera)?.keys ?? [])]);
  add(tray,
    h("h3", {}, "Keys and mouse"),
    h("div", { class: "key-groups" },
      KEY_GROUPS.map(([group, keys]) =>
        h("section", {}, h("h4", {}, group), h("dl", { class: "keys" }, keys.filter((k) => does.has(k)).flatMap((k) => [h("dt", {}, h("kbd", {}, k)), h("dd", {}, does.get(k)!)]))),
      ),
    ),
    h("p", { class: "hint" }, "Every button's tooltip ends with its key, and the Find palette shows them too."),
  );
}
