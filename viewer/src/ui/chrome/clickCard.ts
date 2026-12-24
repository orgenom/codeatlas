// The card that says what a clicked thing is, beside the click.
//
// Part card study, round 17 (picks 1C 2C 3B 4B 5B 6B 7B 8B 9B 10B 11A 12C): three bands with the kind's colour down
// the left edge; an icon and the name; warnings in a strip; numbers as tiles; Details first along the foot, filled,
// every button with its key. What it says comes from the thing's describer (ui/describe.ts).
import { DETAILS_KEY, isDetailsKey } from "../../keys";
import { refKey, type DataRef } from "../../scene/dataref";
import type { Api } from "../api";
import { channelGlyphs, familyOf, isTileValue, noticesOf, splitLabel, TILES } from "../cardLook";
import { cardCorner, cardSide, type CardSide } from "../cardPlace";
import { readCovers } from "../covers";
import { describer, type Card } from "../describe";
import { add, clear, h } from "../dom";
import { onEscape } from "../escape";
import type { Menu } from "./menu";
import type { CardSpot } from "./page";

interface CardButton {
  label: string;
  key?: string;
  hint?: string;
  primary: boolean;
  run(): void;
}

const keyChip = (k?: string) => (k ? h("kbd", { class: "card-key" }, k === DETAILS_KEY.key ? DETAILS_KEY.cap : k) : null);

/** The buttons along the foot: Details first, then the thing's own. */
function buttonsOf(api: Api, content: Card): CardButton[] {
  const plain = (label: string) => label.replace(/\s*›$/, "");
  // Details: the card's own way in when it has one (a note opens at itself), else the panel for what is picked.
  const own = content.buttons?.find((b) => b.details);
  const hint = `Details (${DETAILS_KEY.label})`;
  const details = own
    ? { label: "Details", key: DETAILS_KEY.key, hint: own.hint ?? hint, run: own.run }
    : api.store.state.selection && !api.store.state.panel
      ? { label: "Details", key: DETAILS_KEY.key, hint, run: () => api.store.set({ panel: true }) }
      : null;
  return [...(details ? [{ ...details, primary: true }] : []), ...(content.buttons ?? []).filter((b) => !b.details).map((b) => ({ ...b, label: plain(b.label), primary: false }))];
}

/** A row's label, with the picture of the channel it is drawn as in place of the channel's name. */
function labelOf(text: string): (string | HTMLElement)[] {
    const { channel, measure } = splitLabel(text);
    const glyph = channel ? channelGlyphs.get(channel) : undefined;
    if (!glyph) return [text];
    const pic = h("span", { class: "glyph-at", title: `Drawn as ${channel!.toLowerCase()} on the map` });
    pic.innerHTML = glyph; // A registered picture (code, not data).
    return [pic, measure];
}

/** Warnings, the summary, numbers as tiles, then the other rows. */
function bodyOf(content: Card, text: HTMLElement | null): HTMLElement {
  const { notices, rows } = noticesOf(content);
  const tiles = rows.filter((r) => isTileValue(r.value)).slice(0, TILES);
  const rest = rows.filter((r) => !tiles.includes(r));
  return h(
    "div",
    { class: "card-body" },
    notices.map((n) =>
      h(
        "div",
        { class: `card-notice is-${n.tone ?? "info"}` },
        h("span", { class: "dot", "aria-hidden": "true" }),
        h("span", {}, n.text),
        n.copy
          ? h("button", {
              title: n.copy,
              onclick: (event: Event) => {
                const button = event.currentTarget as HTMLButtonElement;
                void navigator.clipboard?.writeText(n.copy!).then(() => (button.textContent = "Copied"), () => (button.textContent = "Select it in Details"));
              },
            }, n.copyLabel ?? "Copy")
          : null,
      ),
    ),
    text,
    tiles.length ? h("dl", { class: "card-tiles" }, tiles.map((r) => h("div", {}, h("dd", {}, r.value), h("dt", {}, ...labelOf(r.label))))) : null,
    rest.length ? h("dl", {}, rest.map((r) => [h("dt", {}, ...labelOf(r.label)), h("dd", {}, r.value)])) : null,
  );
}

export class ClickCard {
  readonly el = h("div", { class: "card surface" });
  /** What it was brought up for. */
  key: string | null = null;
  /** What opened the details panel from a card, so the same gesture can close it. */
  panelFrom: string | null = null;
  /** The card's buttons by the key printed on them. */
  private readonly keys = new Map<string, () => void>();
  /** Where the card's spot is on the page now, and which side of it the card chose. */
  private anchor: (() => CardSpot | null) | null = null;
  private at: CardSpot = { x: 0, y: 0 };
  private side: CardSide = { of: "spot", right: true, below: true };
  private hostBox = { left: 0, top: 0 };
  /** The page around the card, read when it is placed and kept while it follows its spot (no layout read per frame). */
  private around = { width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 };

  constructor(
    private readonly host: HTMLElement,
    private readonly menu: Menu,
    /** The Details tab on the right edge: the card is never over it. */
    private readonly detailsTab: HTMLElement,
    /** Runs when Esc puts the card away. */
    onEsc: () => void,
  ) {
    const card = this.el;
    card.hidden = true;
    onEscape({ name: "card", layer: "popup", el: card, isOpen: () => !card.hidden, close: () => ((card.hidden = true), onEsc()) });
    // While the card is up, the keys printed on its buttons press them (part card pick 4B). Esc is escape.ts's.
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape" || card.hidden || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test((event.target as HTMLElement).tagName)) return;
      // Enter belongs to a focused button first (keys.ts).
      if (event.key === DETAILS_KEY.key && !isDetailsKey(event)) return;
      const run = this.keys.get(event.key.toUpperCase());
      if (!run) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      run();
    }, true);
  }

  show(api: Api | null, ref: DataRef | null, x: number, y: number, anchor?: () => CardSpot | null): void {
    const card = this.el;
    // A click that brought up a choice (a walker with several stories) shows the choice, not the card.
    const content = api && ref && this.menu.el.hidden ? (describer(ref)?.card(ref, api) ?? null) : null;
    card.hidden = !content;
    this.keys.clear();
    this.anchor = null;
    if (!api || !ref || !content) return;
    this.key = refKey(ref);
    this.anchor = anchor ?? null;
    this.at = { x, y };
    const key = this.key;
    /** A button on the card: it runs, the card goes, and a panel it opened is remembered as the card's. */
    const press = (run: () => void) => () => {
      const had = api.store.state.panel;
      card.hidden = true;
      run();
      if (!had && api.store.state.panel) this.panelFrom = key;
    };
    const buttons = buttonsOf(api, content);
    for (const b of buttons) if (b.key) this.keys.set(b.key.toUpperCase(), press(b.run));

    const family = familyOf(ref, content);
    card.style.setProperty("--family", family.colour);
    const head = h(
      "div",
      { class: "card-head" },
      h("span", { class: "card-icon", "aria-hidden": "true" }, family.icon),
      h("strong", { title: content.kind }, content.title),
      h("span", { class: "kind" }, content.kind),
      h("button", { class: "card-close", title: "Close (Esc)", "aria-label": "Close", onclick: () => (card.hidden = true) }, "×"),
    );
    const text = content.text ? h("p", { class: "card-text" }, content.text) : null;
    const body = bodyOf(content, text);
    const foot = buttons.length
      ? h("div", { class: "card-buttons" }, buttons.map((b) => h("button", { class: b.primary ? "card-details" : "", title: b.hint ?? (b.key ? `${b.label} (${b.key})` : undefined), onclick: press(b.run) }, b.label, keyChip(b.key))))
      : null;
    clear(card);
    add(card, head, body.childNodes.length ? body : null, foot);
    // Two lines of summary, then "more" opens the rest in place (pick 5B). The panel always has all of it.
    if (text) {
      text.classList.add("is-clamped");
      if (text.scrollHeight > text.clientHeight + 1) {
        const more = h("button", { class: "card-more", onclick: () => (text.classList.remove("is-clamped"), more.remove(), this.place()) }, "more");
        text.after(more);
      } else text.classList.remove("is-clamped");
    }
    // The card comes after the click, so its "Click to …" hint has already happened.
    // Placed once the click's own changes are drawn (a panel may have opened), clear of every bar and panel.
    this.place();
    requestAnimationFrame(() => requestAnimationFrame(() => this.place()));
  }

  /** The camera moved: keep the card beside the spot it is about. */
  follow(): void {
    if (this.el.hidden || !this.anchor) return;
    const at = this.anchor();
    if (!at) return;
    this.at = at;
    this.put();
  }

  /** Whether this point is the spot the card is about. */
  isAt(x: number, y: number): boolean {
    return !this.el.hidden && Math.hypot(x - this.at.x, y - this.at.y) < 10;
  }

  /** Put the details panel away if a card opened it. */
  closePanel(api: Api): void {
    if (this.panelFrom && api.store.state.panel) api.store.set({ panel: false });
    this.panelFrom = null;
  }

  private place(): void {
    const bounds = this.host.getBoundingClientRect();
    this.hostBox = { left: bounds.left, top: bounds.top };
    this.measureAround();
    this.at = this.anchor?.() ?? this.at;
    this.put(true);
  }

  private measureAround(): void {
    const bounds = this.host.getBoundingClientRect();
    const cover = readCovers(this.host);
    // Never over the Details tab on the right edge (a study defect): it is the other way into the panel.
    const tab = this.detailsTab.hidden ? null : this.detailsTab.getBoundingClientRect();
    this.around = {
      width: this.el.offsetWidth,
      height: this.el.offsetHeight,
      left: cover.left + 8,
      top: cover.top + 8,
      right: Math.min(bounds.width - cover.right, tab ? tab.left - bounds.left : Infinity) - 8,
      bottom: bounds.height - cover.bottom - 8,
    };
  }

  /** Put the card beside its spot, on the side it chose (or chooses now), clear of its part and of every bar and panel. */
  private put(choose = false): void {
    const [dx, dy] = [this.hostBox.left, this.hostBox.top];
    const spot = { x: this.at.x - dx, y: this.at.y - dy };
    const b = this.at.part;
    const part = b ? { left: b.left - dx, top: b.top - dy, right: b.right - dx, bottom: b.bottom - dy } : null;
    if (choose) this.side = cardSide(spot, part, this.around);
    const at = cardCorner(this.side, spot, part, this.around);
    this.el.style.left = `${at.left}px`;
    this.el.style.top = `${at.top}px`;
  }
}
