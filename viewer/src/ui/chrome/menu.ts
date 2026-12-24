// The menu: what can be done with a thing, at the pointer. A right-click brings it up, and so does a click that has
// more than one meaning (a walker with several stories).
import { refKey, type DataRef } from "../../scene/dataref";
import type { Action } from "../describe";
import { add, clear, h } from "../dom";
import { onEscape } from "../escape";

export class Menu {
  readonly el = h("div", { class: "menu surface", role: "menu" });
  /** What it was opened on. Null when a click's own choice brought it up. */
  key: string | null = null;

  constructor(private readonly host: HTMLElement) {
    this.el.hidden = true;
    onEscape({ name: "menu", layer: "popup", el: this.el, isOpen: () => !this.el.hidden, close: () => (this.el.hidden = true) });
    this.el.addEventListener("keydown", (event) => this.steer(event));
  }

  /** `ref` undefined: brought up by a click's own choice (a walker's stories), not by a right-click. */
  show(actions: Action[], x: number, y: number, ref?: DataRef | null): void {
    const menu = this.el;
    menu.hidden = !actions.length;
    this.key = ref === undefined ? null : (refKey(ref) ?? "scene");
    if (!actions.length) return;
    this.fill(actions, null);
    const bounds = this.host.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x - bounds.left, bounds.width - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y - bounds.top, bounds.height - menu.offsetHeight - 8))}px`;
    // Focus goes in, so the arrow keys walk the items and Enter runs one.
    menu.querySelector<HTMLElement>(".menu-item")?.focus({ preventScroll: true });
  }

  /**
   * The menu's rows: a heading where the group changes, the shortcut on the right, and a folded list
   * ("Play a flow ▸ 10") opening in place with a way back. Right and Left open and close it from the keys.
   */
  private fill(actions: Action[], from: { label: string; actions: Action[] } | null): void {
    const menu = this.el;
    clear(menu);
    if (from) add(menu, h("button", { class: "menu-item menu-back", role: "menuitem", onclick: () => {
      this.fill(from.actions, null);
      // Back lands on the row it came from.
      [...menu.querySelectorAll<HTMLElement>(".menu-item")].find((item) => item.firstElementChild?.textContent === from.label)?.focus();
    } }, h("span", {}, `‹ ${from.label}`)));
    let group: string | undefined;
    for (const action of actions) {
      if (!from && action.group && action.group !== group) add(menu, h("div", { class: "menu-group", role: "presentation" }, action.group));
      group = action.group;
      const open = action.sub?.length ? () => (this.fill(action.sub!, { label: action.label, actions }), menu.querySelector<HTMLElement>(".menu-item:not(.menu-back)")?.focus()) : null;
      add(menu,
        h("button", { class: `menu-item${open ? " has-sub" : ""}`, role: "menuitem", title: action.hint, "aria-haspopup": open ? "menu" : undefined, onclick: () => (open ? open() : ((menu.hidden = true), action.run())) },
          h("span", {}, action.label),
          open ? h("span", { class: "menu-key" }, `${action.sub!.length} ▸`) : action.key ? h("kbd", { class: "menu-key" }, action.key) : null,
        ),
      );
    }
    if (from) menu.querySelector<HTMLElement>(".menu-item")?.focus();
  }

  /** Up and Down step through the menu and wrap; Home and End jump. The keys stop here, so the camera stays put. */
  private steer(event: KeyboardEvent): void {
    const items = [...this.el.querySelectorAll<HTMLElement>(".menu-item")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const current = items[at];
    if (event.key === "ArrowRight" && current?.classList.contains("has-sub")) return void (event.preventDefault(), event.stopPropagation(), current.click());
    if (event.key === "ArrowLeft" && items[0]?.classList.contains("menu-back")) return void (event.preventDefault(), event.stopPropagation(), items[0].click());
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[event.key];
    if (to === undefined || !items.length) return;
    event.preventDefault();
    event.stopPropagation();
    items[(to + items.length) % items.length]!.focus();
  }
}
