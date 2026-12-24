// The outline: every part as a tree. The rows are listed again only when what is open changes; a pick or a scroll
// only redraws the ones in view.
import type { Api } from "../api";
import { h, scrollOf } from "../dom";
import { onEscape } from "../escape";
import { OUTLINE_ROW, outlineRows, outlineWindow, type OutlineRow } from "../outlineRows";
import { kindWords } from "../words";
import type { Page } from "./page";

export class Outline {
  readonly el = h("nav", { class: "outline surface", "aria-label": "Outline", "data-cover": "left" });
  private readonly tree = h("div", { class: "tree", role: "tree" });
  private listed: { world: Api["world"]; open: ReadonlySet<string>; size: number; rows: OutlineRow[] } | null = null;
  private scrolling = 0;

  constructor(page: Page) {
    const outline = this.el;
    outline.hidden = true;
    outline.append(this.tree);
    scrollOf(outline);
    outline.addEventListener(
      "scroll",
      () => {
        // One redraw a frame, however many scroll events the wheel sends.
        this.scrolling ||= requestAnimationFrame(() => {
          this.scrolling = 0;
          if (page.api && !outline.hidden) this.draw(page.api);
        });
      },
      { passive: true },
    );
    onEscape({ name: "outline", layer: "dock", el: outline, isOpen: () => !outline.hidden, close: () => page.api?.store.set({ outline: false }) });
  }

  render(api: Api): void {
    const { state } = api.store;
    this.el.hidden = !state.outline;
    if (!state.outline) return;
    if (this.listed?.world !== api.world || this.listed.open !== state.open || this.listed.size !== api.world.entities.size) {
      this.listed = { world: api.world, open: state.open, size: api.world.entities.size, rows: outlineRows(api.world, state.open) };
    }
    this.draw(api);
  }

  private draw(api: Api): void {
    if (!this.listed) return;
    const { state } = api.store;
    const rows = this.listed.rows;
    const selected = state.selection?.type === "entity" ? state.selection.id : null;
    // The outline is never taller than the window, and the window's height is known without laying the page out.
    const { first, end } = outlineWindow(rows.length, scrollOf(this.el), window.innerHeight);
    const drawn: HTMLElement[] = [];
    for (let i = first; i < end; i++) {
      const { id, depth } = rows[i]!;
      const entity = api.world.entities.get(id)!;
      const open = state.open.has(id);
      const expandable = entity.children.length > 0 || Boolean(entity.raw.child_atlas);
      drawn.push(
        h(
          "div",
          {
            class: `outline-row${selected === id ? " is-selected" : ""}`,
            role: "treeitem",
            "aria-level": String(depth + 1),
            "aria-expanded": expandable ? String(open) : undefined,
            style: `top:${i * OUTLINE_ROW}px;padding-left:${depth * 14}px`,
          },
          expandable
            ? h("button", { class: "twist", "aria-label": open ? "Close" : "Open", onclick: () => void api.toggleOpen(id) }, open ? "▾" : "▸")
            : h("span", { class: "twist" }),
          h("button", { class: "outline-name", title: entity.raw.summary ?? undefined, onclick: () => api.reveal(id) }, entity.raw.name),
          h("span", { class: "outline-kind" }, kindWords(entity.raw.kind)),
        ),
      );
    }
    this.tree.style.height = `${rows.length * OUTLINE_ROW}px`;
    this.tree.replaceChildren(...drawn);
  }
}
