// The trays: a bigger choice (Colour, Show, Settings...) opens upward from its button in the bar, one at a time.
import { bar as barHooks, barTrays } from "../answers";
import { clear, h, scrollBack, scrollOf } from "../dom";
import { onEscape } from "../escape";
import type { Page } from "./page";

/**
 * A tray is filled again whenever the map changes, also under someone typing in it. Gives back the way to put
 * their words and the cursor into the new box, or null when nobody is typing.
 */
function typingIn(tray: HTMLElement): (() => void) | null {
  const box = document.activeElement;
  if (!(box instanceof HTMLInputElement) || box.type !== "text" || !tray.contains(box)) return null;
  const { value, selectionStart, selectionEnd, ariaLabel } = box;
  return () => {
    const again = [...tray.querySelectorAll<HTMLInputElement>('input[type="text"]')].find((b) => b.ariaLabel === ariaLabel);
    if (!again) return;
    again.value = value;
    again.focus({ preventScroll: true });
    again.setSelectionRange(selectionStart, selectionEnd);
  };
}

export class Trays {
  /** An open tray stands over the map's foot, so Fit with one open keeps the map clear of it. */
  readonly el = h("div", { class: "tray surface", "data-passing": "" });
  /** Which one is open. */
  kind: string | null = null;
  private anchor: HTMLElement | null = null;
  private trigger: HTMLElement | null = null;
  private fill: (() => void) | null = null;

  constructor(
    private readonly page: Page,
    private readonly bar: HTMLElement,
  ) {
    this.el.hidden = true;
    barHooks.openTray = (name: string) => {
      const api = page.api;
      const item = barTrays.get(name);
      if (!api || !item || this.kind === name) return;
      this.toggle(name, bar.querySelector<HTMLElement>(`[data-tray="${name}"]`), () => item.fill(api, this.el, this.close));
    };
    // A tray closes when you go back to the scene, or press Esc.
    page.root.addEventListener("pointerdown", (event) => {
      if (!this.el.hidden && !this.el.contains(event.target as Node) && !bar.contains(event.target as Node)) this.close();
    });
    page.host.addEventListener("pointerdown", (event) => {
      if (!this.el.hidden && !page.root.contains(event.target as Node)) this.close();
    });
    // Esc closes a tray before the panels beside the map (escape.ts); in the Find box it leaves the box too.
    onEscape({ name: "tray", layer: "tray", el: this.el, isOpen: () => !this.el.hidden, close: this.close });
  }

  /** Bound, because it is handed to whatever fills a tray. */
  readonly close = (): void => {
    if (!this.kind) return;
    const restoreFocus = this.el.contains(document.activeElement);
    this.el.hidden = true;
    this.kind = null;
    this.fill = null;
    const trigger = this.trigger;
    this.trigger = null;
    this.page.drawBar();
    this.page.drawLegend();
    if (restoreFocus) trigger?.focus({ preventScroll: true });
  };

  /** Fill the open tray again in place, keeping it over its button. */
  readonly refill = (): void => {
    if (!this.kind || !this.fill) return;
    const scroll = scrollOf(this.el);
    const typing = typingIn(this.el);
    clear(this.el);
    this.fill();
    scrollBack(this.el, scroll);
    typing?.();
    this.place();
  };

  /** Open this one, or put it away if it is the one that is open. */
  toggle(kind: string, anchor: HTMLElement | null, fill: () => void): void {
    if (this.kind === kind) return this.close();
    this.kind = kind;
    this.anchor = anchor;
    this.trigger = document.activeElement instanceof HTMLElement ? document.activeElement : anchor;
    this.fill = fill;
    this.el.hidden = false;
    this.el.dataset.kind = kind;
    this.el.setAttribute("role", "region");
    this.el.setAttribute("aria-label", `${kind} options`);
    this.refill();
    this.page.drawBar();
    this.page.drawLegend();
  }

  /** The bar's button for a tray. */
  button(kind: string, fill: () => void, label: (string | HTMLElement)[], props: Record<string, unknown> = {}): HTMLButtonElement {
    return h(
      "button",
      {
        class: "ghost",
        "data-tray": kind,
        "aria-expanded": String(this.kind === kind),
        "aria-pressed": String(this.kind === kind),
        ...props,
        onclick: (event: Event) => this.toggle(kind, event.currentTarget as HTMLElement, fill),
      },
      ...label,
    );
  }

  private place(): void {
    const { bar, el: tray } = this;
    let anchor = this.kind ? bar.querySelector<HTMLElement>(`[data-tray="${this.kind}"]`) ?? this.anchor : this.anchor;
    // A button folded into More opens its tray over More.
    if (anchor?.hidden) anchor = bar.querySelector<HTMLElement>('[data-tray="more"]') ?? anchor;
    if (!anchor) return;
    const bounds = this.page.root.getBoundingClientRect();
    const at = anchor.getBoundingClientRect();
    const width = tray.offsetWidth;
    tray.style.left = `${Math.max(12, Math.min(at.left - bounds.left, bounds.width - width - 12))}px`;
  }
}
