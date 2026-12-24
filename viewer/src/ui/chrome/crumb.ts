// Top left: what this map is, and once something is picked, the path to it.
import { applyFirstView, countsLine, headerLine } from "../../view/firstView";
import type { Api } from "../api";
import { add, clear, h } from "../dom";
import type { Page } from "./page";

export class Crumb {
  readonly el = h("nav", { class: "crumb", "aria-label": "Where you are", "data-cover": "top" });
  /** The counts line, worked out once per atlas: it walks every entity. */
  private counted: { world: unknown; size: number; text: string } | null = null;

  constructor(private readonly page: Page) {}

  /** The atlas, and where the selection sits in it. Each name is a way back up. */
  render(api: Api): void {
    const crumb = this.el;
    const meta = api.world.root?.atlas.meta as { title?: string; description?: string } | undefined;
    const selection = api.store.state.selection;
    const id = selection?.type === "entity" ? selection.id : null;
    const path = id ? [...api.world.ancestors(id).reverse(), id] : [];
    const title = meta?.title ?? "Atlas";
    // A root part named like the atlas itself is the title: say it once, and the title goes there.
    const top = path[0] !== undefined && api.world.entities.get(path[0])?.raw.name === title ? path.shift() : undefined;
    clear(crumb);
    applyFirstView();
    // The header (view/firstView.ts): what this is, in one line, until something is picked and the line becomes the path to it.
    const line = !path.length ? headerLine(title, meta?.description) : null;
    const tip = line?.full ?? meta?.description ?? undefined;
    const name = line ? [h("strong", {}, line.title), line.rest ? h("span", { class: "crumb-about" }, line.rest) : null] : h("strong", {}, title);
    const row = h("div", { class: "crumb-row" },
      top !== undefined
        ? h("button", { class: "ghost crumb-title", title: tip, onclick: () => api.reveal(top) }, name)
        : h("span", { class: "crumb-name", title: tip }, name),
      path.map((at, i) => [this.hop(api, i ? path[i - 1]! : (top ?? null)), h("button", { class: `ghost${at === id ? " is-here" : ""}`, onclick: () => api.reveal(at) }, api.world.entities.get(at)?.raw.name ?? at)]),
      id && api.world.entities.get(id)?.children.length ? this.hop(api, id) : null,
    );
    add(crumb, row);
    crumb.classList.toggle("has-header", Boolean(line));
    const counts = this.countsOf(api);
    if (counts) add(crumb, h("div", { class: "crumb-counts" }, counts));
  }

  private countsOf(api: Api): string {
    const world = api.world;
    if (this.counted?.world !== world || this.counted.size !== world.entities.size)
      this.counted = { world, size: world.entities.size, text: countsLine([...world.entities.values()].map((e) => ({ kind: e.raw.kind, tags: e.raw.tags, leaf: !e.children.length }))) };
    return this.counted.text;
  }

  /**
   * The › between two names opens what is inside the name before it, so the reader can hop across to a
   * neighbour without going back up (UI study round 13, pick 13C). Null stands for the top of the atlas.
   */
  private hop(api: Api, parent: string | null): HTMLElement {
    const inside = parent ? (api.world.entities.get(parent)?.children ?? []) : api.world.roots;
    const where = parent ? (api.world.entities.get(parent)?.raw.name ?? parent) : "the atlas";
    if (inside.length < 2 && !(parent && inside.length)) return h("span", { class: "crumb-sep", "aria-hidden": "true" }, "›");
    return h("button", {
      class: "ghost crumb-sep crumb-hop",
      title: `What is in ${where}`,
      "aria-label": `What is in ${where}`,
      "aria-haspopup": "menu",
      onclick: (event) => {
        const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        const name = (id: string) => api.world.entities.get(id)?.raw.name ?? id;
        const sorted = [...inside].sort((a, b) => name(a).localeCompare(name(b)));
        this.page.menu(sorted.map((id) => ({ label: name(id), group: `In ${where}`, run: () => api.reveal(id) })), box.left, box.bottom + 4);
      },
    }, "›");
  }
}
