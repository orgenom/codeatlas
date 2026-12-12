// Questions typed into Find are answered above the names that match, as a
// card that ends in a place, a person and a next step, with buttons that go
// there. Enter does the first of them.
import type { Api } from "../ui/api";
import { findAnswers } from "../ui/answers";
import { h } from "../ui/dom";
import { storyDock } from "../story/dock";
import { answer, isQuestion, type Answer } from "./ask";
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

const row = (label: string, ...value: (string | Node | null)[]) => h("div", { class: "answer-row" }, h("span", { class: "kind" }, label), h("span", {}, ...value));

export function answerCard(api: Api, a: Answer, done: () => void): HTMLElement {
  const placeName = a.entity ? (api.world.entities.get(a.entity)?.raw.name ?? a.entity) : null;
  const canGo = Boolean(a.home || (a.entity && api.world.entities.has(a.entity)));
  return h(
    "section",
    { class: `answer${a.found ? "" : " is-unknown"}` },
    !a.found && h("p", { class: "hint" }, "No answer in this atlas yet.", ...a.more.map((m) => h("span", {}, ` ${m}`))),
    a.found && (a.path || placeName) && row("Place", a.path ? h("code", {}, a.path) : null, placeName && a.path ? ` in ${placeName}` : (placeName ?? "")),
    a.found && a.nameIt && row("Name", h("code", {}, a.nameIt)),
    a.found && a.then.length > 0 && h("div", { class: "answer-row" }, h("span", { class: "kind" }, a.shape === "add" ? "Steps" : "Then"), h("ol", {}, a.then.slice(0, 8).map((t) => h("li", {}, t)))),
    a.found && a.ask.length > 0 && row("Ask", a.ask.join("; ")),
    a.found && a.health && row("Health", a.health),
    a.found && a.checked && row("Sure?", a.checked),
    a.found && a.more.length > 0 && h("p", { class: "hint" }, a.more.join(" · ")),
    a.found &&
      (canGo || a.guide) &&
      h(
        "div",
        { class: "chips" },
        canGo && h("button", { class: "chip", onclick: () => (done(), go(api, a)) }, "Show me"),
        a.guide && h("button", { class: "chip", onclick: () => (done(), follow(a)) }, "▶ Follow the recipe"),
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
