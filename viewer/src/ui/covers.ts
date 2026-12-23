import type { Covers } from "../scene/framing";

type Side = "top" | "right" | "bottom" | "left";

/**
 * How far in from each edge of `host` the page's bars and panels reach. An
 * element says which edge it sits on with `data-cover="top|right|bottom|left"`;
 * Fit then frames the map in what is left. A plugin's own panel can do the same.
 * `data-cover="corner"` is a box in a corner (the mini-map): it is listed in `corners`, and Fit counts it on whichever
 * of its edges costs less (`withCorner`) only when the map would run under it.
 *
 * A side panel that runs the page's width (Details on a phone) covers the edge it lies along instead, and one that
 * fills the page covers none: there is nothing left to frame the map in.
 */
export function readCovers(host: HTMLElement): Covers {
  const covers: Covers = { top: 0, right: 0, bottom: 0, left: 0 };
  const box = host.getBoundingClientRect();
  for (const el of document.querySelectorAll<HTMLElement>("[data-cover]")) {
    if (el.closest("[hidden]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.right <= box.left || r.left >= box.right || r.bottom <= box.top || r.top >= box.bottom) continue;
    if (el.dataset.cover === "corner") {
      (covers.corners ??= []).push({ left: r.left - box.left, top: r.top - box.top, right: r.right - box.left, bottom: r.bottom - box.top, ...(el.dataset.passing !== undefined ? { passing: true } : {}) });
      continue;
    }
    const side = sideCovered(el.dataset.cover as Side, r, box);
    if (side === "top") covers.top = Math.max(covers.top, r.bottom - box.top);
    else if (side === "bottom") covers.bottom = Math.max(covers.bottom, box.bottom - r.top);
    else if (side === "right") covers.right = Math.max(covers.right, box.right - r.left);
    else if (side === "left") covers.left = Math.max(covers.left, r.right - box.left);
  }
  return covers;
}

/** The edge a bar or panel really covers, whatever it says: see `readCovers`. */
export function sideCovered(says: Side, r: Pick<DOMRect, "top" | "bottom" | "width" | "height">, box: Pick<DOMRect, "top" | "bottom" | "width" | "height">): Side | null {
  if ((says !== "left" && says !== "right") || r.width < box.width * 0.7) return says;
  if (r.height > box.height * 0.8) return null;
  return r.top + r.bottom > box.top + box.bottom ? "bottom" : "top";
}

/** Say which edge an element covers, or that it covers none (null). */
export function setCover(el: HTMLElement, side: Side | "corner" | null): void {
  // Only when it changes: callers run this on every draw, and setting an attribute is a change to the page even when equal.
  if (side) {
    if (el.dataset.cover !== side) el.dataset.cover = side;
  } else if (el.dataset.cover !== undefined) delete el.dataset.cover;
}
