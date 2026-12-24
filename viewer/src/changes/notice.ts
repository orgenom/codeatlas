// One line at the top when the code has moved on since the map was made, with a way to see
// where. Put away, it stays away until the code moves again.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import type { Fresh } from "./model";
import { openChanges } from "./show";

/** The sources that are not what the map was made from. A source that cannot be read says nothing. */
export const moved = (fresh: Fresh[]): Fresh[] => fresh.filter((f) => f.state === "behind" || f.state === "older");

/** The same words for the same commits, so a notice put away comes back only when there is news. */
export const newsOf = (fresh: Fresh[]): string => moved(fresh).map((f) => `${f.source}@${f.code}`).join(" ");

const putAway = new Set<string>();

export function drawNotice(root: HTMLElement, api: Api, fresh: Fresh[]): void {
  root.querySelector(".fresh-notice")?.remove();
  const behind = moved(fresh);
  const news = newsOf(fresh);
  if (!behind.length || putAway.has(news)) return;
  const older = behind.every((f) => f.state === "older");
  const name = (f: Fresh) => api.world.source(0, f.source)?.name ?? f.source;
  const away = () => {
    putAway.add(news);
    notice.remove();
  };
  const notice = h(
    "div",
    { class: "site-notice fresh-notice surface", role: "status" },
    h(
      "span",
      {},
      older ? "This code is older than the map. " : "The code has moved on since this map was made. ",
      h("span", { class: "muted" }, behind.map((f) => (behind.length > 1 ? `${name(f)}: ${f.words}` : f.words)).join("; ")),
    ),
    !older && h("button", { class: "small", onclick: () => void openChanges(api, "map").then((shown) => shown && away()) }, "Show where"),
    h("button", { class: "ghost small", "aria-label": "Dismiss", title: "Put this away until the code moves again", onclick: away }, "×"),
  );
  root.append(notice);
}
