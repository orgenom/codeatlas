// An embedded map has no bar, so its depth control and its layout switch stand in the frame's top corners. In a small
// frame both fold behind one "View" button (ui/style/embed.css); otherwise the box is not drawn (display: contents) and the two
// keep their corners.
import type { Api } from "../api";
import { setCover } from "../covers";
import { depthControl } from "../depth";
import { h } from "../dom";
import { cornerOnPage } from "../embed";
import { narrowFrame } from "../embedFrame";
import { onEscape } from "../escape";
import { layoutSwitch } from "../layoutSwitch";

export class EmbedCorner {
  private readonly depth = h("div", { class: "embed-depth surface", role: "toolbar", "aria-label": "Depth" });
  private readonly layout = h("div", { class: "embed-layout surface", role: "toolbar", "aria-label": "Layout" });
  private readonly button = h("button", { class: "embed-view-button surface", "aria-haspopup": "true", "aria-expanded": "false", title: "How far it is opened, and the layout" }, "View ▾");
  readonly el = h("div", { class: "embed-view" }, this.button, this.depth, this.layout);
  private readonly onPage = cornerOnPage();

  constructor(private readonly embedded: boolean) {
    this.depth.hidden = true;
    this.layout.hidden = true;
    this.button.onclick = () => this.unfold(!this.isOpen());
    onEscape({ name: "embed-view", layer: "popup", el: this.el, isOpen: () => this.isOpen(), close: () => this.unfold(false) });
  }

  private isOpen(): boolean {
    return this.el.classList.contains("is-open");
  }

  private unfold(open: boolean): void {
    this.el.classList.toggle("is-open", open);
    this.button.setAttribute("aria-expanded", String(open));
  }

  render(api: Api): void {
    if (this.embedded) {
      const depth = depthControl(api, narrowFrame() ? "stepper" : undefined);
      this.depth.replaceChildren(...(depth ? [depth] : []));
      this.depth.hidden = !depth;
      const layouts = layoutSwitch(api);
      this.layout.replaceChildren(...(layouts ? [layouts] : []));
      this.layout.hidden = !layouts;
      // `corner=page`: the page around the frame draws both (ui/embed.ts), so the corners stay empty.
      this.el.hidden = this.onPage || (this.depth.hidden && this.layout.hidden);
    }
    // They stand over the map's top edge, so Fit frames the map below them.
    for (const el of [this.depth, this.layout, this.button]) setCover(el, "top");
  }
}
