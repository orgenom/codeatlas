// Changes on the map (`codeatlas changes`). Importing this module registers it all:
//
//   facet    `change` colours parts New, Gone, Changed or Affected; `change:affected` in Find
//   tray     "Changes" in the bar: the branch, the work not committed, a pull request
//   panel    the change listed beside the map, and "In this change" in a part's details
//   notice   one line when the code has moved on since the map was made
//
// Where the changes come from is the host's: the server of `codeatlas view` works them out from
// git, and a page published with `--changes` holds one.
import type { Api } from "../ui/api";
import "./facet";
import "./tray";
import "./changes.css";
import { CHANGE } from "./facet";
import { changesOn } from "./model";
import { drawNotice } from "./notice";
import { askOffers } from "./offers";
import { mountPanel } from "./panel";
import { onChanges, openChanges } from "./show";
export { showChanges, hideChanges } from "./show";

/** How long an answer about freshness is good for when the reader comes back to the page. */
const AGAIN_MS = 30_000;

let unmount: (() => void) | null = null;

export interface Page {
  /** Draw the bar again: there is now something to offer. */
  redraw(): void;
  /** Fit the map in what the panel leaves free, unless the reader has moved the camera. */
  refit(): void;
}

/** Once an atlas is on screen. */
export function mountChanges(root: HTMLElement, api: Api, page: Page): void {
  unmount?.();
  unmount = null;
  // A link that says "colour by change" on a page that has none on the map.
  if (api.store.state.colorBy === CHANGE && !changesOn(api.world)) api.store.set({ colorBy: "atlas" });
  const source = api.host.changes;
  if (!source) return;
  const drop = mountPanel(root, api);
  const settle = onChanges(page.refit);
  let gone = false;
  let asked = 0;
  const ask = async () => {
    asked = Date.now();
    const offers = await askOffers(api);
    if (gone || !offers) return;
    drawNotice(root, api, offers.fresh);
    page.redraw();
  };
  const back = () => {
    if (document.visibilityState === "visible" && Date.now() - asked > AGAIN_MS) void ask();
  };
  window.addEventListener("focus", back);
  document.addEventListener("visibilitychange", back);
  void ask();
  if (source.open !== null) void openChanges(api, source.open);
  unmount = () => {
    gone = true;
    drop();
    settle();
    root.querySelector(".fresh-notice")?.remove();
    window.removeEventListener("focus", back);
    document.removeEventListener("visibilitychange", back);
  };
}
