import type { Covers } from "../scene/framing";

/**
 * How far in from each edge of `host` the page's bars and panels reach. An
 * element says which edge it sits on with `data-cover="top|right|bottom|left"`;
 * Fit then frames the map in what is left. A plugin's own panel can do the same.
 */
export function readCovers(host: HTMLElement): Covers {
  const covers: Covers = { top: 0, right: 0, bottom: 0, left: 0 };
  const box = host.getBoundingClientRect();
  for (const el of document.querySelectorAll<HTMLElement>("[data-cover]")) {
    if (el.closest("[hidden]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.right <= box.left || r.left >= box.right || r.bottom <= box.top || r.top >= box.bottom) continue;
    const side = el.dataset.cover;
    if (side === "top") covers.top = Math.max(covers.top, r.bottom - box.top);
    else if (side === "bottom") covers.bottom = Math.max(covers.bottom, box.bottom - r.top);
    else if (side === "right") covers.right = Math.max(covers.right, box.right - r.left);
    else if (side === "left") covers.left = Math.max(covers.left, r.right - box.left);
  }
  return covers;
}
