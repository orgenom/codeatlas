// Questions typed into Find are answered above the names that match, as a
// card that ends in a place, a person and a next step, with buttons that go
// there. Enter does the first of them. In the longer answers (what uses it,
// what breaks, how it works) each line goes to the part it names, and a line
// about a flow opens that flow.
import type { Api } from "../ui/api";
import { findAnswers } from "../ui/answers";
import { h } from "../ui/dom";
import { storyDock } from "../story/dock";
import { answer, isQuestion, type Answer, type Line, type Section } from "./ask";
import { showHome } from "./homes";
import { knowledge } from "./knowledge";

function go(api: Api, a: Answer): void {
  const home = a.home ? knowledge(api.world).homes.find((x) => x.id === a.home) : undefined;
  if (home) showHome(api, home);
  else if (a.entity && api.world.entities.has(a.entity)) api.reveal(a.entity);
}

function follow(a: Answer): void {
  if (a.guide) storyDock()?.open(`guide:${a.guide}`);
}

/** Does what a line is about: opens its flow, or shows its part. Null when it is only words. */
function act(api: Api, line: Line): (() => void) | null {
  const { flow, entity } = line;
  if (flow && storyDock()) return () => storyDock()?.open(`flow:${flow}`);
  return entity && api.world.entities.has(entity) ? () => api.reveal(entity) : null;
}

/** A section's lines, each a way to what it names. In a list of steps the part matters more than the flow. */
export function sectionRows(api: Api, section: Section, done: () => void): HTMLElement {
  const steps = section.lines.every((l) => l.flow && l.text.startsWith(`${l.step}. `));
  const left = section.total - section.lines.length;
  const items = section.lines.map((line) => {
    const run = act(api, steps ? { ...line, flow: undefined } : line);
    return run ? h("button", { class: "answer-line", onclick: () => (done(), run()) }, line.text) : h("span", {}, line.text);
  });
  return h(
    "div",
    { class: `answer-section${section.inline ? " is-inline" : ""}` },
    h("h4", { class: "kind" }, section.title),
    h("ul", {}, items.map((item) => h("li", {}, item)), left > 0 && h("li", { class: "muted" }, `and ${left} more`)),
  );
}

const row = (label: string, ...value: (string | Node | null)[]) => h("div", { class: "answer-row" }, h("span", { class: "kind" }, label), h("span", {}, ...value));

export function answerCard(api: Api, a: Answer, done: () => void): HTMLElement {
  const placeName = a.entity ? (api.world.entities.get(a.entity)?.raw.name ?? a.entity) : null;
  const canGo = Boolean(a.home || (a.entity && api.world.entities.has(a.entity)));
  return h(
    "section",
    { class: `answer${a.found ? "" : " is-unknown"}` },
    !a.found && (a.more.length > 0 || !a.sections.length) && h("p", { class: "hint" }, "No answer in this atlas yet.", ...a.more.map((m) => h("span", {}, ` ${m}`))),
    a.found && (a.path || placeName) && row("Place", a.path ? h("code", {}, a.path) : null, placeName && a.path ? ` in ${placeName}` : (placeName ?? "")),
    a.found && a.nameIt && row("Name", h("code", {}, a.nameIt)),
    a.found && a.then.length === 1 && row(a.shape === "add" ? "Steps" : "Then", a.then[0]!),
    a.found && a.then.length > 1 && h("div", { class: "answer-row" }, h("span", { class: "kind" }, a.shape === "add" ? "Steps" : "Then"), h("ol", {}, a.then.slice(0, 8).map((t) => h("li", {}, t)))),
    a.sections.map((s) => sectionRows(api, s, done)),
    a.found && a.ask.length > 0 && row("Ask", a.ask.join("; ")),
    a.found && a.health && row("Health", a.health),
    a.found && a.checked && row("Sure?", a.checked),
    a.found && a.more.length > 0 && h("p", { class: "hint" }, a.more.join(" · ")),
    a.found &&
      (canGo || a.guide || a.flow) &&
      h(
        "div",
        { class: "chips" },
        canGo && h("button", { class: "chip", onclick: () => (done(), go(api, a)) }, "Show me"),
        a.flow && h("button", { class: "chip", onclick: () => (done(), storyDock()?.open(`flow:${a.flow}`)) }, "▶ Play it"),
        a.guide && h("button", { class: "chip", onclick: () => (done(), follow(a)) }, a.shape === "start" ? "▶ Follow the tour" : "▶ Follow the recipe"),
      ),
  );
}

findAnswers.register("team-ask", {
  claims: isQuestion,
  render: (api, text, done) => answerCard(api, answer(api.world, text), done),
  enter(api, text) {
    const a = answer(api.world, text);
    if (a.guide && a.shape === "add") follow(a);
    else go(api, a);
  },
});
