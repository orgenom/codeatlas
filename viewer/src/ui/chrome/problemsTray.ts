// What the validator found in the map file.
import type { Problem } from "../../atlas/load";
import { add, h } from "../dom";

export function fillProblems(tray: HTMLElement, problems: Problem[]): void {
  add(
    tray,
    h("h3", {}, "What to check in the map file"),
    h(
      "ul",
      { class: "problems" },
      problems.slice(0, 80).map((p) => h("li", { class: p.severity }, h("code", {}, p.code ? `${p.code} ${p.pointer}` : p.pointer), " ", p.message)),
    ),
  );
}
