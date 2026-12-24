// The Show tray: what is drawn, one switch per kind of thing. It writes
// `state.hide`, `state.isolate`, `state.show`, `state.lenses` and
// `state.labels`; view/visibility.ts and the layers registry read them.
//
// Rows, top to bottom:
//   Views       built-in presets (view/presets.ts) and the reader's own, saved per atlas
//   Parts       each repository or board: show or hide it, or show only it
//   Links       one switch per relationship kind drawn, and unproven links
//   Marks       one switch per kind of small mark, and the start pins
//   Overlays    switchable layers, history for the selection or everything,
//               and always-on layers (story figures, X-ray...) that can be turned off
//   Boundaries  group lenses, and open containers' floors
//   Names       off, few, more
// A chip that is pressed is drawn. Counts are how many of that kind this view has.
import type { Api } from "./api";
import { add, h } from "./dom";
import { layers } from "../view/layers";
import { HISTORY_ALL, type ViewState } from "../view/state";
import { partsOf } from "../view/visibility";
import { presets, restore, savedViews, saveViews, snapshot, type ViewChoices } from "../view/presets";

/** Friendly names for mark kinds. A plugin's own kinds show as they are named. */
export const MARK_LABELS: Record<string, [string, string]> = {
  pip: ["Notes", "Small pips for notes, risks and todos on a part."],
  crate: ["Flow trains", "The flows that use a belt, a car per step."],
  gate: ["Conditions", "Barriers where a step only happens if something holds."],
  port: ["Ports", "Where a belt leaves a part."],
  hatch: ["Hatches", "Where a belt goes into a part."],
  lamp: ["Lamps", "Halo segments for state a part keeps."],
  switch: ["Switches", "Points levers where a flow forks."],
  load: ["Loads", "Live traffic riding the belts."],
  spark: ["Sparks", "Calls crossing a wall, at their rate."],
};

export const toggled = (s: ReadonlySet<string>, key: string, on: boolean): Set<string> => {
  const next = new Set(s);
  if (on) next.add(key);
  else next.delete(key);
  return next;
};

const chip = (on: boolean, label: string, hint: string | undefined, run: () => void, extra: Record<string, string> = {}) =>
  h("button", { class: "chip", title: hint, "aria-pressed": String(on), onclick: run, ...extra }, label);

const counted = (label: string, n: number | undefined) => (n ? `${label} ${n}` : label);

/** How many Show choices differ from drawing everything: for the bar button. */
export function hiddenCount(state: ViewState): number {
  return state.hide.size + (state.isolate ? 1 : 0);
}

/** The atlas's title, which keys the reader's saved views. */
const atlasName = (api: Api) => (api.world.root?.atlas.meta as { title?: string } | undefined)?.title ?? "atlas";

/** Which Show sections the reader has unfolded. */
const unfolded = new Set<string>();

export function fillShow(api: Api, tray: HTMLElement, panels: readonly string[], refill: () => void): void {
  const { state } = api.store;
  const world = api.world;
  const inv = api.frame()?.inventory;
  const hide = (key: string, off: boolean) => api.store.set({ hide: toggled(state.hide, key, off) });
  // Views first as cards, then one folded line per section saying what is on (UI study round 13, pick 11B).
  const fold = (label: string, hint: string, says: string, ...content: unknown[]) => {
    const details = h(
      "details",
      { class: "show-fold" },
      h("summary", { title: hint }, h("span", { class: "show-fold-name" }, label), says && h("span", { class: "hint" }, ` · ${says}`)),
      h("div", { class: "chips" }, ...(content as never[])),
    );
    // The tray is built again on every change, so a section stays open across a click inside it.
    details.open = unfolded.has(label);
    details.addEventListener("toggle", () => (details.open ? unfolded.add(label) : unfolded.delete(label)));
    return details;
  };
  const onOff = (total: number, off: number, noun: string) => `${total} ${noun}${total === 1 ? "" : "s"}, ${off ? `${off} off` : "all on"}`;

  // Views.
  const current: ViewChoices = { hide: state.hide, show: state.show, lenses: state.lenses, labels: state.labels, isolate: state.isolate };
  const mine = savedViews(atlasName(api));
  const nameInput = h("input", { class: "view-name", type: "text", placeholder: "Name this view", "aria-label": "Name for this view", autocomplete: "off" }) as HTMLInputElement;
  const save = () => {
    const name = nameInput.value.trim();
    if (!name) return nameInput.focus();
    saveViews(atlasName(api), [...mine.filter((v) => v.name !== name), snapshot(name, current)]);
    refill();
  };
  nameInput.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") save();
  });
  const cards = h(
    "div",
    { class: "view-cards" },
    presets.entries().map(([name, p]) => h("button", { class: "view-card", "data-view": name, title: p.title, onclick: () => api.store.set(p.apply(current, world)) }, h("strong", {}, p.label), h("span", {}, p.title))),
  );
  const views = [
    mine.map((v) =>
      h(
        "span",
        { class: "chip-pair" },
        chip(false, v.name, "Your saved view", () => api.store.set(restore(v))),
        h("button", { class: "ghost small", title: `Forget ${v.name}`, "aria-label": `Forget ${v.name}`, onclick: () => { saveViews(atlasName(api), mine.filter((x) => x !== v)); refill(); } }, "×"),
      ),
    ),
    nameInput,
    h("button", { class: "ghost small", title: "Save what is shown now under this name", onclick: save }, "Save"),
  ];

  // Parts: repositories, boards, top-level systems.
  const parts = partsOf(world).filter((id) => world.entities.has(id));
  const partsOff = parts.filter((id) => state.hide.has(`root:${id}`) || (state.isolate && state.isolate !== id)).length;
  const partRow = parts.length > 1 &&
    fold(
      "Parts",
      "Show or hide a whole repository or board. The dot shows only that one.",
      onOff(parts.length, partsOff, "part"),
      parts.map((id) => {
        const name = world.entities.get(id)!.raw.name;
        const shown = !state.hide.has(`root:${id}`) && (!state.isolate || state.isolate === id);
        return h(
          "span",
          { class: "chip-pair" },
          chip(shown, name, shown ? `Hide ${name}` : `Show ${name}`, () => {
            if (state.isolate) api.store.set({ isolate: state.isolate === id ? null : state.isolate, hide: toggled(state.hide, `root:${id}`, false) });
            else hide(`root:${id}`, shown);
          }),
          h(
            "button",
            { class: "ghost small", "aria-pressed": String(state.isolate === id), title: state.isolate === id ? "Show every part again" : `Show only ${name}`, "aria-label": `Only ${name}`, onclick: () => api.store.set({ isolate: state.isolate === id ? null : id }) },
            "◉",
          ),
        );
      }),
    );

  // Links: every kind this view draws, plus the kinds already switched off.
  const kinds = new Set([...(inv?.edgeKinds.keys() ?? []), ...[...state.hide].filter((k) => k.startsWith("edge:") && k !== "edge:inferred").map((k) => k.slice(5))]);
  const linksOff = [...kinds].filter((k) => state.hide.has(`edge:${k}`)).length + (state.hide.has("edge:inferred") ? 1 : 0);
  const linkRow = (kinds.size > 0 || (inv?.inferred ?? 0) > 0) &&
    fold(
      "Links",
      "Each kind of link. Pressed is drawn.",
      onOff(kinds.size, linksOff, "kind"),
      [...kinds].sort().map((kind) =>
        chip(!state.hide.has(`edge:${kind}`), counted(kind, inv?.edgeKinds.get(kind)), api.vocab.kind("relationships", kind)?.meaning, () => hide(`edge:${kind}`, !state.hide.has(`edge:${kind}`))),
      ),
      ((inv?.inferred ?? 0) > 0 || state.hide.has("edge:inferred")) &&
        chip(!state.hide.has("edge:inferred"), counted("unproven", inv?.inferred), "Links nothing in the evidence backs, drawn faint or dashed.", () => hide("edge:inferred", !state.hide.has("edge:inferred"))),
    );

  // Marks and start pins.
  const markKinds = new Set([...(inv?.markKinds.keys() ?? []), ...[...state.hide].filter((k) => k.startsWith("mark:")).map((k) => k.slice(5))]);
  const marksOff = [...markKinds].filter((k) => state.hide.has(`mark:${k}`)).length + (state.hide.has("starts") ? 1 : 0);
  const markRow = (markKinds.size > 0 || (inv?.starts ?? 0) > 0) &&
    fold(
      "Marks",
      "Small marks on parts and belts. Pressed is drawn.",
      onOff(markKinds.size + ((inv?.starts ?? 0) > 0 ? 1 : 0), marksOff, "kind"),
      ((inv?.starts ?? 0) > 0 || state.hide.has("starts")) && chip(!state.hide.has("starts"), "Starts", "Green pins where flows begin.", () => hide("starts", !state.hide.has("starts"))),
      [...markKinds].sort().map((kind) => {
        const [label, hint] = MARK_LABELS[kind] ?? [kind, undefined];
        return chip(!state.hide.has(`mark:${kind}`), counted(label, inv?.markKinds.get(kind)), hint, () => hide(`mark:${kind}`, !state.hide.has(`mark:${kind}`)));
      }),
    );

  // Overlays: switchable ones by `show`, always-on ones by `hide`.
  const available = layers.entries().filter(([name, layer]) => !panels.includes(name) && layer.available(world));
  const switchable = available.filter(([name]) => !name.startsWith("+"));
  const always = available.filter(([name, layer]) => name.startsWith("+") && layer.compose);
  const historyOn = state.show.has("history");
  const overlaysOn = switchable.filter(([name]) => state.show.has(name)).length + always.filter(([name]) => !state.hide.has(`layer:${name}`)).length;
  const overlayRow = (switchable.length > 0 || always.length > 0) &&
    fold(
      "Overlays",
      "Extra layers over the map. Pressed is drawn.",
      overlaysOn ? `${overlaysOn} on` : "none on",
      switchable.map(([name, layer]) => chip(state.show.has(name), layer.label, layer.meaning, () => api.store.set({ show: toggled(state.show, name, !state.show.has(name)) }))),
      historyOn &&
        layers.get("history")?.available(world) &&
        h(
          "span",
          { class: "chip-pair", title: "Which history arcs are drawn" },
          chip(!state.show.has(HISTORY_ALL), "for selection", "Only the arcs of what is selected or in focus.", () => api.store.set({ show: toggled(state.show, HISTORY_ALL, false) })),
          chip(state.show.has(HISTORY_ALL), "all", "Every arc at once. Busy on a big codebase.", () => api.store.set({ show: toggled(state.show, HISTORY_ALL, true) })),
        ),
      always.map(([name, layer]) => chip(!state.hide.has(`layer:${name}`), layer.label, layer.meaning, () => hide(`layer:${name}`, !state.hide.has(`layer:${name}`)))),
    );

  // Boundaries: group lenses and container floors.
  const groupKinds = world.groupKinds();
  const boundariesOn = groupKinds.filter((k) => state.lenses.has(k)).length;
  const boundaryRow = fold(
    "Boundaries",
    "Group boundaries, and the floors of open containers.",
    `${boundariesOn ? `${boundariesOn} on` : "none on"}${state.hide.has("enclosures") ? ", floors off" : ""}`,
    groupKinds.map((kind) => chip(state.lenses.has(kind), kind, api.vocab.kind("groups", kind)?.meaning, () => api.store.set({ lenses: toggled(state.lenses, kind, !state.lenses.has(kind)) }))),
    ((inv?.enclosures ?? 0) > 0 || state.hide.has("enclosures")) &&
      chip(!state.hide.has("enclosures"), "floors", "The floor and walls of each open container. What is inside stays.", () => hide("enclosures", !state.hide.has("enclosures"))),
  );

  const namesRow = fold(
    "Names",
    "How many names the scene shows.",
    ({ off: "off", few: "few", more: "more" } as Record<string, string>)[state.labels] ?? state.labels,
    ([["off", "Off", "Only what you hover or select."], ["few", "Few", "Landmarks and whatever is in focus."], ["more", "More", "Most things, up to a limit."]] as const).map(([value, label, hint]) =>
      chip(state.labels === value, label, hint, () => api.store.set({ labels: value })),
    ),
  );

  add(
    tray,
    h("h3", {}, "Views"),
    cards,
    h("div", { class: "chips view-saved" }, ...(views as never[])),
    h("div", { class: "show-folds" }, partRow, linkRow, markRow, overlayRow, boundaryRow, namesRow),
    h(
      "p",
      { class: "hint" },
      inv?.hidden ? `${inv.hidden} things hidden. ` : "",
      hiddenCount(state) > 0 && h("button", { class: "ghost small", onclick: () => api.store.set({ hide: new Set(), isolate: null }) }, "Show everything"),
      " Hold i to name everything at once.",
    ),
  );
}
