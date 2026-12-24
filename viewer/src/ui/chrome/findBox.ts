// The Find box: names, flows and actions to go to, and filters such as `kind:service`. The box itself stands in the
// bar; what it finds is a tray. Other things to answer with come from the `findAnswers` registry (ui/answers.ts).
import { facetNames } from "../../view/facets";
import { unknownKeys } from "../../view/filter";
import { layers } from "../../view/layers";
import { openLevel } from "../../view/visible";
import { bar as barHooks, claimed, findAnswers } from "../answers";
import type { Api } from "../api";
import { add, h } from "../dom";
import { toggled } from "../show";
import { kindWords, tokenTitle, tokenWords } from "../words";
import { fillHelp } from "./helpTray";
import { PANELS, type Page } from "./page";
import { fillSettings } from "./settingsTray";

/** One thing the palette offers. */
interface Row {
  section: string;
  label: string;
  detail?: string;
  key?: string;
  run: () => void;
}

const isTerm = (t: string) => /^[a-z_][\w.-]*(>=|<=|:|=|>|<)/i.test(t);
const termsOf = (text: string) => text.match(/(?:[a-z_][\w.-]*(?:>=|<=|:|=|>|<))?(?:"[^"]*"|\S+)/gi) ?? [];

/** The parts a name finds, best first. */
export function findMatches(api: Api, text: string): string[] {
  // Only the plain words: `kind:module` narrows the scene, it is not a name.
  const words = text.toLowerCase().split(/\s+/).filter((w) => w && !/[:=<>]/.test(w));
  if (!words.length) return [];
  return [...api.world.entities.values()]
    .map((e) => {
      const name = e.raw.name.toLowerCase();
      const rest = [e.raw.kind, e.id, ...(e.raw.tags ?? []), ...(e.raw.tech ?? []), e.raw.summary ?? ""].join(" ").toLowerCase();
      const hit = words.every((w) => name.includes(w) || rest.includes(w));
      const score = words.every((w) => name.includes(w)) ? (name.startsWith(words[0]!) ? 0 : 1) : 2;
      return { id: e.id, hit, score };
    })
    .filter((m) => m.hit)
    .sort((a, b) => a.score - b.score || a.id.localeCompare(b.id))
    .slice(0, 10)
    .map((m) => m.id);
}

export class FindBox {
  readonly input = h("input", {
    class: "find",
    // Not type=search: there Esc empties the box, and so the filter, as it closes.
    type: "text",
    placeholder: "Find anything…  Ctrl K",
    title: "Find a part, a flow or an action, or filter with kind:service (/ or Ctrl K)",
    "aria-label": "Find or filter",
    autocomplete: "off",
  }) as HTMLInputElement;
  /** Keep what matches solid while typing. Off, the box only finds things to fly to. */
  private keep = true;
  private query = "";
  private matches: string[] = [];
  /** Every row the palette offers, in order: parts, then stories and flows, then actions. Up and Down walk them all. */
  private rows: Row[] = [];
  private cursor = 0;
  /** Filter terms the reader has finished typing (`kind:service `): kept as tokens before the box, removable one by one. */
  private tokens: string[] = [];

  constructor(private readonly page: Page) {
    barHooks.find = (text: string) => {
      if (!page.api) return;
      this.input.value = text;
      this.input.focus();
      this.input.dispatchEvent(new Event("input"));
    };
    this.input.addEventListener("focus", () => page.api && this.focused(page.api));
    this.input.addEventListener("input", () => page.api && this.typing(page.api));
    this.input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (page.api) this.pressed(page.api, event);
    });
  }

  focus(): void {
    this.input.focus();
    this.input.select();
  }

  /** The filter in force, split: its terms as tokens before the box, its plain words in it. Left alone while being typed in. */
  sync(api: Api): void {
    const { filter } = api.store.state;
    if (document.activeElement !== this.input) this.split(filter);
    this.input.classList.toggle("is-unknown", unknownKeys(api.world, filter).length > 0);
  }

  /** The finished terms, each with a way out. They stand before the box in the bar. */
  tokenChips(api: Api): HTMLElement[] {
    return this.tokens.map((t, i) =>
      h("span", { class: "find-token", title: tokenTitle(t, (id) => api.world.entities.get(id)?.raw.name ?? id) }, tokenWords(t),
        h("button", { class: "ghost small", "aria-label": `Remove ${tokenWords(t)}`, onclick: () => this.keepTokens(api, this.tokens.filter((_, j) => j !== i)) }, "×"),
      ),
    );
  }

  private split(text: string): void {
    const parts = termsOf(text);
    this.tokens = parts.filter(isTerm);
    this.input.value = parts.filter((t) => !isTerm(t)).join(" ");
  }

  private keepTokens(api: Api, tokens: string[]): void {
    this.tokens = tokens;
    api.store.set({ filter: this.typed(), selection: null, trace: null });
  }

  private typed(): string {
    return [...this.tokens, this.input.value].join(" ").trim();
  }

  private look(api: Api): void {
    this.query = this.input.value;
    this.matches = findMatches(api, this.query);
    this.rows = this.rowsFor(api, this.query);
  }

  private open(api: Api): void {
    this.page.trays.toggle("find", this.input, () => this.fill(api));
  }

  private leave(): void {
    this.page.trays.close();
    this.input.blur();
  }

  private focused(api: Api): void {
    this.look(api);
    if (this.page.trays.kind !== "find") this.open(api);
  }

  private typing(api: Api): void {
    // A finished term (a space after `kind:service`) moves out of the box into a token.
    if (/\s$/.test(this.input.value)) {
      const parts = termsOf(this.input.value);
      const done = parts.filter(isTerm);
      if (done.length) {
        this.tokens = [...this.tokens, ...done];
        this.input.value = parts.filter((t) => !isTerm(t)).join(" ");
        this.page.drawBar();
        this.input.focus();
      }
    }
    this.look(api);
    this.cursor = 0;
    // A question is answered, not used as a filter: its words would hide everything.
    if (this.keep) api.store.set({ filter: claimed(this.query) ? this.tokens.join(" ") : this.typed(), selection: null, trace: null });
    if (this.page.trays.kind !== "find") this.open(api);
    else this.page.trays.refill();
  }

  private pressed(api: Api, event: KeyboardEvent): void {
    const { rows, cursor, query } = this;
    if (event.key === "Escape") {
      this.leave();
    } else if (event.key === "Backspace" && !this.input.value && this.tokens.length) {
      // Backspace in an empty box takes the last token off.
      this.keepTokens(api, this.tokens.slice(0, -1));
      event.preventDefault();
    } else if (event.key === "Enter" && rows[cursor] && !claimed(query)) {
      rows[cursor]!.run();
    } else if (event.key === "Enter" && claimed(query)?.enter) {
      this.leave();
      claimed(query)!.enter!(api, query);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && rows.length) {
      this.cursor = (cursor + (event.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
      this.page.trays.refill();
      event.preventDefault();
    }
  }

  /** The palette's rows for what is typed (UI study round 13, pick 8D): names, flows and stories, and actions with their keys. */
  private rowsFor(api: Api, text: string): Row[] {
    const { trays } = this.page;
    const words = text.toLowerCase().split(/\s+/).filter((w) => w && !isTerm(w));
    const hits = (label: string) => words.length > 0 && words.every((w) => label.toLowerCase().includes(w));
    const parts = this.matches.map((id) => {
      const entity = api.world.entities.get(id)!;
      return { section: "Parts", label: entity.raw.name, detail: `${kindWords(entity.raw.kind)} · ${api.world.ancestors(id).reverse().map((a) => api.world.entities.get(a)!.raw.name).join(" / ")}`, run: () => this.fly(api, id) };
    });
    const flows = api.world.flows.filter((f) => hits(f.raw.name)).slice(0, 5).map((f) => ({ section: "Flows and stories", label: `▶ ${f.raw.name}`, detail: f.raw.trigger ?? undefined, run: () => (this.leave(), api.startFlow(f.id)) }));
    const selected = api.store.state.selection?.type === "entity" ? api.store.state.selection.id : null;
    const level = openLevel(api.world, api.store.state.open);
    const actions: { label: string; key?: string; run: () => void }[] = [
      { label: "Fit the map", key: "F", run: () => api.fit() },
      { label: "Explode one level more", key: "]", run: () => api.explodeTo(level + 1) },
      { label: "Explode one level less", key: "[", run: () => api.explodeTo(Math.max(0, level - 1)) },
      ...(selected ? [{ label: "X-ray the selection", key: "X", run: () => api.xray(selected) }] : []),
      { label: "Outline: everything as a tree", run: () => api.store.set({ outline: !api.store.state.outline }) },
      ...PANELS.filter(([name]) => layers.get(name)?.available(api.world)).map(([name, label, hint]) => ({ label: `${label}: ${hint.split(".")[0]!.toLowerCase()}`, run: () => api.store.set({ show: toggled(api.store.state.show, name, !api.store.state.show.has(name)) }) })),
      { label: "Settings", run: () => trays.toggle("settings", null, () => fillSettings(api, trays)) },
      { label: "Keys and mouse", key: "?", run: () => trays.toggle("help", null, () => fillHelp(trays.el, api.store.state.camera)) },
    ];
    const acts = actions.filter((a) => hits(a.label)).map((a) => ({ section: "Actions", label: a.label, key: a.key, run: () => (this.leave(), a.run()) }));
    return [...parts, ...flows, ...acts];
  }

  private fill(api: Api): void {
    const { rows, query, page } = this;
    const { state } = api.store;
    const frame = api.frame();
    const unknown = unknownKeys(api.world, state.filter);
    const example = (term: string) =>
      h("button", { class: "chip", onclick: () => api.store.set({ filter: term, selection: null, trace: null }) }, term);
    const answers = findAnswers.entries().filter(([, a]) => a.claims(query)).map(([, a]) => a.render(api, query, page.trays.close));
    add(page.trays.el,
      answers,
      rows.length > 0 &&
        h(
          "ul",
          { class: "results palette" },
          rows.map((row, i) => [
            (i === 0 || rows[i - 1]!.section !== row.section) && h("li", { class: "palette-section", role: "presentation" }, row.section),
            h(
              "li",
              { class: i === this.cursor ? "is-active" : "", onclick: () => row.run() },
              h("span", { class: "name" }, row.label),
              row.key ? h("kbd", { class: "palette-key" }, row.key) : h("span"),
              row.detail && h("span", { class: "path" }, row.detail),
            ),
          ]),
        ),
      query && !rows.length && !answers.some(Boolean) && h("p", { class: "hint" }, "Nothing by that name. Terms like kind:service still filter the map."),
      h(
        "div",
        { class: "setting" },
        h(
          "button",
          {
            "aria-pressed": String(this.keep),
            title: "While on, what you type keeps the matches solid and turns the rest to glass.",
            onclick: () => {
              this.keep = !this.keep;
              api.store.set({ filter: this.keep ? query : "" });
              page.trays.refill();
            },
          },
          "Keep only matches solid",
        ),
        state.filter && frame?.matched != null && h("span", { class: "hint" }, `${frame.matched} of ${api.world.entities.size}`),
      ),
      unknown.length > 0 &&
        h("p", { class: "hint warn" }, `Nothing here is called ${unknown.join(", ")}. Try ${facetNames(api.world).slice(0, 6).join(", ")}, tag, tech, name, in.`),
      h("h3", {}, "Try"),
      h("div", { class: "chips" }, ["kind:module", "risks>0", "tech:python", "flows>=2", "notes>0"].map(example)),
      h("p", { class: "hint" }, "Words match names and actions. key:value contains, key=value is exact, > < >= <= compare numbers; a finished term becomes a token. Ctrl K or / opens this."),
    );
  }

  /** Go to a thing found by name. Plain words were only a search, so they stop filtering once you arrive. */
  private fly(api: Api, id: string): void {
    this.leave();
    if (!/[:=<>]/.test(this.query)) {
      this.query = "";
      if (api.store.state.filter && !/[:=<>]/.test(api.store.state.filter)) api.store.set({ filter: "" });
    }
    api.reveal(id);
  }
}
