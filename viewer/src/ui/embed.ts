// Embed mode: `?embed=1` shows the map alone, for a frame on another page such as a
// portfolio. The toolbar, the breadcrumb and the minimap are left out; dragging, zooming,
// clicking a part to read it and a playing flow's caption strip stay; the depth control and the
// layout switch stand in the frame's top corners (ui/chrome/embedCorner.ts). One link in the corner
// opens the same view full screen in a new tab, unless `full=0` says the page around the frame
// has its own.
//
// The page around the frame steers it by changing the frame's hash (`#flow=<id>@0&play=1`,
// `#sel=entity:<id>`, ...): the app follows hash changes it did not make itself.
import { h } from "./dom";

/** Whether this page was opened in embed mode. */
export function isEmbedded(href: string = location.href): boolean {
  const value = new URL(href).searchParams.get("embed");
  return value !== null && value !== "0" && value !== "false";
}

/** Whether the frame shows its own full-screen link: yes, unless `full=0` (the page has one). */
export function showsFullLink(href: string = location.href): boolean {
  const value = new URL(href).searchParams.get("full");
  return value !== "0" && value !== "false";
}

/**
 * Whether the page around the frame draws the depth control and the layout switch itself: `corner=page`.
 * The frame then leaves its own corner controls out, at every width, and tells the page the levels and
 * layouts instead (story/host.ts `view`, which needs `stories=page` too).
 */
export function cornerOnPage(href: string = location.href): boolean {
  return isEmbedded(href) && new URL(href).searchParams.get("corner") === "page";
}

/** The same address without embed mode, keeping the view in its hash. */
export function fullAddress(href: string): string {
  const url = new URL(href);
  url.searchParams.delete("embed");
  url.searchParams.delete("full");
  url.searchParams.delete("corner");
  return url.href;
}

/** Turn embed mode on for this page when its address asks for it. Call before the app draws. */
export function mountEmbed(root: HTMLElement = document.body): void {
  if (!isEmbedded()) return;
  document.documentElement.classList.add("embed");
  if (!showsFullLink()) return;
  const link = h("a", { class: "embed-full surface", href: fullAddress(location.href), title: "Open this view full screen in a new tab" }, "Full screen ↗") as HTMLAnchorElement;
  link.target = "_blank";
  link.rel = "noopener";
  // The hash changes as the reader moves, so the link is worked out when it is used.
  const refresh = () => (link.href = fullAddress(location.href));
  link.addEventListener("pointerdown", refresh);
  link.addEventListener("focus", refresh);
  root.append(link);
}
