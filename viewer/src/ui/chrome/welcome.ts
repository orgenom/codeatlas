// The welcome screen: no atlas is open yet, or the one given could not be shown.
import type { Problem } from "../../atlas/load";
import { add, clear, h } from "../dom";

export interface WelcomeOptions {
  problems: Problem[];
  fileName?: string;
  /** Not the atlas but the browser is the problem (no 3D graphics): this title and help replace the rest. */
  blocked?: { title: string; body: HTMLElement };
  onOpenFile(): void;
  onExample?: () => void;
}

export class Welcome {
  readonly el = h("div", { class: "welcome" });

  constructor() {
    this.el.hidden = true;
  }

  show(options: WelcomeOptions | null): void {
    const welcome = this.el;
    welcome.hidden = !options;
    clear(welcome);
    if (!options) return;
    const failed = options.problems.length > 0;
    if (options.blocked) {
      add(welcome, h("div", { class: "welcome-box surface", role: "alert" }, h("h1", {}, options.blocked.title), options.blocked.body));
      return;
    }
    add(welcome, 
      h(
        "div",
        { class: "welcome-box surface" },
        h("h1", {}, failed ? "This atlas could not be shown" : "CodeAtlas"),
        failed
          ? h("p", {}, `${options.fileName ?? "The file"} is not a valid atlas. Run codeatlas validate on it for the full report.`)
          : h("p", {}, "A 3D map of a codebase. Drop an atlas file anywhere on this page, or choose one."),
        failed &&
          h(
            "ul",
            { class: "problems" },
            options.problems.slice(0, 12).map((p) => h("li", { class: p.severity }, h("code", {}, p.code ? `${p.code} ${p.pointer}` : p.pointer), " ", p.message)),
            options.problems.length > 12 && h("li", {}, `and ${options.problems.length - 12} more`),
          ),
        h(
          "div",
          { class: "actions" },
          h("button", { onclick: options.onOpenFile }, "Choose a file…"),
          options.onExample && h("button", { class: "ghost", onclick: options.onExample }, "Open the example"),
        ),
        !failed && h("p", { class: "hint" }, "Atlas files end in .atlas.json. To include child atlases, drop them together."),
      ),
    );
  }
}
