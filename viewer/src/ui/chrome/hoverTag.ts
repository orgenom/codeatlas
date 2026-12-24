// One line beside the pointer naming what it is over (a link, a port, a mark).
import { h } from "../dom";
import type { ClickCard } from "./clickCard";
import type { Menu } from "./menu";

export class HoverTag {
  readonly el = h("div", { class: "hover-tag", "aria-hidden": "true" });

  constructor(
    private readonly host: HTMLElement,
    private readonly card: ClickCard,
    private readonly menu: Menu,
  ) {
    this.el.hidden = true;
  }

  show(text: string | null, x: number, y: number): void {
    const tag = this.el;
    // Over the spot the card is about, the line would only say what the click already did (a study defect).
    tag.hidden = !text || !this.menu.el.hidden || this.card.isAt(x, y);
    if (tag.hidden) return;
    if (tag.textContent !== text) tag.textContent = text;
    const bounds = this.host.getBoundingClientRect();
    const left = Math.max(8, Math.min(x - bounds.left + 14, bounds.width - tag.offsetWidth - 8));
    let top = Math.max(8, y - bounds.top + 16);
    // Never under the card (a study defect): above the pointer instead, or not at all.
    const card = this.card.el;
    if (!card.hidden) {
      const c = { left: card.offsetLeft - 4, top: card.offsetTop - 4, right: card.offsetLeft + card.offsetWidth + 4, bottom: card.offsetTop + card.offsetHeight + 4 };
      const hits = (t: number) => left < c.right && left + tag.offsetWidth > c.left && t < c.bottom && t + tag.offsetHeight > c.top;
      if (hits(top)) top = y - bounds.top - 12 - tag.offsetHeight;
      if (hits(top) || top < 8) {
        tag.hidden = true;
        return;
      }
    }
    tag.style.left = `${left}px`;
    tag.style.top = `${top}px`;
  }
}
