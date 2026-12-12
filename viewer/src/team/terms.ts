// The team's words. A term maps a word people say ("Reminder") to the parts
// of the code it names ("mailer"). The panel shows it right under the name, so
// a reader who knows the word and not the code, or the code and not the word,
// meets both, after who looks after it. Plain labels (a lens with `labels: "plain"`) use it too.
import type { World } from "../atlas/world";
import { h } from "../ui/dom";
import { panelSections } from "../ui/panel";
import { knowledge, STATUS, type Status, type TermNode } from "./knowledge";

/** Terms that name a thing itself (not what it sits in), surest first. */
export function termsFor(world: World, id: string): TermNode[] {
  const rank: Record<string, number> = { agreed: 0, read: 1, proposed: 2 };
  return [...(knowledge(world).termsOf.get(id) ?? [])].sort((a, b) => (rank[a.status ?? "proposed"] ?? 3) - (rank[b.status ?? "proposed"] ?? 3));
}

/** The word a team uses for a thing, when one term names it alone. */
export function plainName(world: World, id: string): string | null {
  const found = termsFor(world, id).filter((t) => t.status !== "proposed");
  return found.length === 1 ? found[0]!.term : null;
}

panelSections.registerAfter("run-it", "means", (target, api) => {
  const id = target.type === "entity" ? target.entity.id : target.type === "group" ? target.group.id : null;
  if (!id) return null;
  const found = termsFor(api.world, id);
  if (!found.length) return null;
  return h(
    "section",
    { class: "panel-section team-section terms" },
    h("h3", {}, "In the team's words"),
    found.map((term) => {
      const status = (term.status ?? "proposed") as Status;
      return h(
        "div",
        { class: "term" },
        h("strong", {}, term.term),
        term.aliases?.length ? h("span", { class: "muted" }, ` (${term.aliases.join(", ")})`) : null,
        " ",
        h("span", { class: `chip origin origin-${status}`, title: STATUS[status].meaning }, STATUS[status].label),
        h("p", { class: "hint" }, term.means),
      );
    }),
  );
});
