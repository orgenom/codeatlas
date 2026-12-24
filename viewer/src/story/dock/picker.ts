// Choosing a story: what the dock shows while none is open.
import { canonicalLens } from "../../team/lensAlias";
import { add, h } from "../../ui/dom";
import { blueprint, emptyRoute, flowsIn, homeOf, loneStory, sequence, type Story } from "../model";
import { pace } from "../pace";
import { hasPeople, peopleOf } from "../people";
import { sceneSeconds, scenesOf } from "../scenes";
import type { Desk } from "./desk";
import { clip, minutes } from "./svg";

export class Picker {
  private query = "";
  /** Chapters and minutes for a story card, worked out once. */
  private readonly shapes = new Map<string, { chapters: number; seconds: number }>();

  constructor(private readonly desk: Desk) {}

  /** Stories are told another way now, so their cards say another length. */
  forget(): void {
    this.shapes.clear();
  }

  /**
   * Choosing a story, people first: a row per person with the stories they live
   * through, then what runs by itself, then guides, then every single flow.
   */
  render(): void {
    const { desk } = this;
    const { api, world } = desk;
    const words = this.query.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (...text: (string | null | undefined)[]) => words.every((w) => text.join(" ").toLowerCase().includes(w));
    const shown = desk.stories.filter((s) => hit(s.name, s.actor, s.summary));
    const rows: { name: string; title: string; stories: Story[] }[] = [];
    const placed = new Set<string>();
    if (hasPeople(world)) {
      for (const person of peopleOf(world).values()) {
        // Matched by id: the people are worked out from their own reading of the atlas.
        const mine = person.stories.flatMap((s) => shown.filter((t) => t.id === s.id && !placed.has(t.id)));
        for (const s of mine) placed.add(s.id);
        if (mine.length) rows.push({ name: person.name, title: "Stories this person lives through", stories: mine });
      }
    } else {
      // No people drawn on the map: the story's own words for who lives through it.
      for (const s of shown) {
        const who = s.actor?.trim() || "Someone";
        const row = rows.find((r) => r.name.toLowerCase() === who.toLowerCase());
        if (row) row.stories.push(s);
        else rows.push({ name: who, title: "Who lives through these", stories: [s] });
        placed.add(s.id);
      }
    }
    const others = shown.filter((s) => !placed.has(s.id));
    if (others.length) rows.push({ name: "Others", title: "Stories no one on the map was matched to", stories: others });

    // Flows nobody sets off: they run on a clock, a queue or another flow.
    const inStories = new Set(desk.stories.flatMap((s) => flowsIn(s).map((f) => f.id)));
    const started = new Set([...peopleOf(world).values()].flatMap((p) => p.flows));
    const byItself = hasPeople(world) ? world.flows.filter((f) => !started.has(f.id) && !inStories.has(f.id) && hit(f.raw.name, f.raw.trigger)) : [];
    // The reader's role first: a designer sees the recipes for designers at the front.
    const role = api.store.state.role;
    const forRole = (g: Story) => Boolean(role && g.for?.some((who) => canonicalLens(who) === canonicalLens(role)));
    const guidesShown = desk.guides.filter((g) => hit(g.name, g.summary)).sort((a, b) => Number(forRole(b)) - Number(forRole(a)));
    const byHome = new Map<string, typeof world.flows>();
    for (const flow of world.flows) {
      if (!hit(flow.raw.name, flow.raw.trigger)) continue;
      const home = homeOf(world, flow.steps[0]!.at);
      const label = home ? world.entities.get(home)!.raw.name : "Outside";
      byHome.set(label, [...(byHome.get(label) ?? []), flow]);
    }
    const flowChip = (flow: (typeof world.flows)[number]) =>
      h("button", { class: `chip flow-chip${inStories.has(flow.id) ? " in-story" : ""}`, title: `${flow.raw.trigger}${inStories.has(flow.id) ? "\nPart of a story" : ""}`, onclick: () => desk.openStory(loneStory(flow)) }, flow.raw.name);
    const singles = h(
      "details",
      { class: "flow-singles" },
      h("summary", { class: "muted" }, `Every single flow (${[...byHome.values()].reduce((n, f) => n + f.length, 0)})`),
      [...byHome].map(([label, flows]) =>
        h("div", { class: "flow-group" }, h("span", { class: "muted flow-group-name", title: "Flows that begin in this codebase" }, label), h("div", { class: "chips" }, flows.map(flowChip))),
      ),
    );
    // Searching shows what matched without a click.
    singles.open = words.length > 0 || !desk.stories.length;
    add(
      desk.body,
      h(
        "div",
        { class: "stories-picker" },
        world.flows.length > 8 &&
          h("input", {
            class: "stories-search",
            type: "search",
            value: this.query,
            placeholder: "Find a story or a flow",
            "aria-label": "Find a story or a flow",
            oninput: (event) => {
              this.query = (event.target as HTMLInputElement).value;
              const caret = (event.target as HTMLInputElement).selectionStart;
              desk.render();
              const again = desk.body.querySelector<HTMLInputElement>(".stories-search");
              again?.focus();
              again?.setSelectionRange(caret, caret);
            },
            onkeydown: (event) => event.stopPropagation(),
          }),
        rows.map((row) =>
          h(
            "div",
            { class: "person-row" },
            h("span", { class: "person-name", title: row.title }, h("span", { class: "person-glyph", "aria-hidden": "true" }, "◉"), row.name),
            h("div", { class: "story-cards" }, row.stories.map((s) => this.storyCard(s))),
          ),
        ),
        !desk.stories.length && h("p", { class: "muted" }, world.flows.length ? "This atlas has no stories yet, only single flows. Each one opens the same way." : "This map has no stories or flows. They say how the code behaves, and an agent writes them: ask one to map this repository with CodeAtlas."),
        byItself.length > 0 &&
          h(
            "div",
            { class: "person-row" },
            h("span", { class: "person-name", title: "Flows no person sets off: a clock, a queue or another flow starts them" }, h("span", { class: "person-glyph", "aria-hidden": "true" }, "⟳"), "Runs by itself"),
            h("div", { class: "chips" }, byItself.map(flowChip)),
          ),
        guidesShown.length > 0 &&
          h(
            "div",
            { class: "person-row" },
            h("span", { class: "person-name", title: "Tours of the code, and recipes for common jobs" }, h("span", { class: "person-glyph", "aria-hidden": "true" }, "☰"), "Guides"),
            h("div", { class: "story-cards" }, guidesShown.map((g) => this.storyCard(g, " guide-card"))),
          ),
        byHome.size > 0 && singles,
      ),
    );
  }

  private storyCard(s: Story, extra = ""): HTMLElement {
    const { desk } = this;
    const { world } = desk;
    const scenes = desk.scenesFor(s) ? scenesOf(world, s, emptyRoute()) : null;
    const shape = scenes ? { chapters: scenes.length, seconds: sceneSeconds(scenes) } : this.shapeOf(s);
    const unit = scenes ? (shape.chapters === 1 ? "scene" : "scenes") : "chapters";
    const length = scenes ? `about ${Math.max(5, Math.round(shape.seconds / pace.speed / 5) * 5)} s` : minutes(shape.seconds / pace.speed);
    return h(
      "button",
      { class: `story-card${extra}`, title: s.summary ?? undefined, onclick: () => desk.openStory(s) },
      h("strong", {}, s.name),
      h("span", { class: "muted" }, [s.guide ? (s.guide === "recipe" ? "Recipe" : "Tour") : null, `${shape.chapters} ${unit}`, length].filter(Boolean).join(" · ")),
      s.summary && h("span", { class: "story-card-summary" }, clip(s.summary, 120)),
    );
  }

  private shapeOf(s: Story): { chapters: number; seconds: number } {
    const { reader, world } = this.desk;
    let shape = this.shapes.get(s.id);
    if (!shape) {
      const list = sequence(s, emptyRoute(), true);
      const b = blueprint(world, s, list);
      this.shapes.set(s.id, (shape = { chapters: b.parts.length, seconds: reader.storySeconds(b, list) }));
    }
    return shape;
  }
}
