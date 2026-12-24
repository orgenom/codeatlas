// The change beside the map: its parts and their files, files the map does not know, and what
// it reaches. Pointing at a line outlines the part; a click goes there.
import { sectionRows } from "../team/answer";
import type { Section } from "../team/ask";
import type { Api } from "../ui/api";
import { setCover } from "../ui/covers";
import { h } from "../ui/dom";
import { onEscape } from "../ui/escape";
import { panelPlaces, panelSections, titled } from "../ui/panel";
import { CHANGE } from "./facet";
import { MARKS, changesOn, markOf, type FileChange, type Mark, type PartChange } from "./model";
import { hideChanges, onChanges } from "./show";

/** The sections of the answer this panel draws itself, with files under each part. */
const OWN = new Set(["Changed", "New", "Gone", "Not on the map"]);
const SIGN: Record<FileChange["status"], [string, string]> = {
  added: ["+", "new"],
  removed: ["−", "removed"],
  moved: ["→", "moved"],
  changed: ["", ""],
};

/** How many files a part's details list. The panel beside the map has them all. */
const FILES = 6;

const lines = (x: { added?: number; removed?: number }) =>
  x.added || x.removed
    ? h("span", { class: "change-lines" }, x.added ? h("i", { class: "is-more" }, `+${x.added}`) : null, x.added && x.removed ? " " : null, x.removed ? h("i", { class: "is-less" }, `−${x.removed}`) : null)
    : null;

const dot = (mark: Mark) => h("i", { class: "change-dot", style: `--mark: var(--change-${mark.toLowerCase()})`, title: mark });

/** A changed file: opens in the editor when its source is on this machine. */
function fileRow(api: Api, f: FileChange, counted = true): HTMLElement {
  const [sign, word] = SIGN[f.status];
  const what = [sign && h("b", { title: word }, sign), h("span", { class: "change-path", title: f.was ? `${f.path}, was ${f.was}` : f.path }, h("bdi", {}, f.path)), counted && lines(f)];
  if (f.status === "removed" || !api.host.hasRoot(f.source)) return h("li", { class: "change-file" }, what);
  const open = () => void api.host.openInEditor(f.source, f.path, 1).then((error) => error && api.notify(error));
  return h("li", {}, h("button", { class: "change-file", title: "Open in your editor", onclick: open }, what));
}

function partRow(api: Api, part: PartChange): HTMLElement {
  const entity = api.world.entities.get(part.id);
  if (!entity) return h("li", {}, part.id);
  const where = entity.parent && api.world.entities.get(entity.parent)?.raw.name;
  return h(
    "li",
    { class: "change-part", onpointerenter: () => api.highlight([{ id: part.id }]), onpointerleave: () => api.highlight(null) },
    h(
      "div",
      { class: "change-head" },
      dot(markOf(api.world, part.id) ?? "Changed"),
      h("button", { class: "answer-line", onclick: () => api.reveal(part.id) }, h("strong", {}, entity.raw.name), where && h("span", { class: "muted" }, ` in ${where}`)),
      lines(part),
    ),
    part.files.length === 1
      ? h("ul", { class: "change-only" }, fileRow(api, part.files[0]!, false))
      : h("details", {}, h("summary", {}, `${part.files.length} files`), h("ul", {}, part.files.map((f) => fileRow(api, f)))),
  );
}

export function mountPanel(root: HTMLElement, api: Api): () => void {
  const title = h("h3", {});
  const body = h("div", { class: "changes-body" });
  const el = h(
    "section",
    { class: "changes surface", "aria-label": "Changes" },
    h("header", {}, title, h("button", { class: "ghost small", title: "Take the change off the map (Esc)", "aria-label": "Close", onclick: () => hideChanges(api) }, "✕")),
    body,
  );
  el.hidden = true;
  root.append(el);
  const dropEscape = onEscape({ name: "changes", layer: "dock", el, isOpen: () => !el.hidden, close: () => hideChanges(api) });

  // In a narrow window the panel is a sheet at the foot (changes.css), so that is the edge it covers.
  const narrow = window.matchMedia("(max-width: 720px)");
  const side = () => setCover(el, narrow.matches ? "bottom" : "left");
  narrow.addEventListener("change", side);
  side();

  const render = () => {
    const set = changesOn(api.world);
    el.hidden = !set;
    root.classList.toggle("has-changes", Boolean(set));
    if (!set) return;
    const { answer } = set;
    const there = new Set([...api.world.entities.keys()].map((id) => markOf(api.world, id)));
    const list = (name: string, items: HTMLElement[]) => items.length > 0 && h("div", { class: "answer-section" }, h("h4", { class: "kind" }, name), h("ul", {}, items));
    title.textContent = set.title;
    body.replaceChildren();
    for (const child of [
      h("p", { class: "hint" }, answer.then?.[0] ?? ""),
      h("p", { class: "changes-key hint" }, MARKS.filter(([mark]) => there.has(mark)).map(([mark]) => h("span", {}, dot(mark), mark === "Affected" ? "uses or tests what changed" : mark.toLowerCase()))),
      list("Parts", set.parts.map((p) => partRow(api, p))),
      list("Not on the map", set.unmapped.map((f) => fileRow(api, f))),
      ...(answer.sections ?? []).filter((s) => !OWN.has(s.title)).map((s) => sectionRows(api, { ...s, total: s.total ?? s.lines.length } as Section, () => undefined)),
      ...(answer.more ?? []).map((m) => h("p", { class: "hint" }, m)),
      answer.ask?.length ? h("p", { class: "hint" }, `Ask ${answer.ask.join("; ")}.`) : null,
      answer.checked ? h("p", { class: "hint muted" }, `What it reaches is ${answer.checked}.`) : null,
    ])
      if (child) body.append(child);
    body.scrollTop = 0;
  };
  // The panel has its own key, so the legend in the corner stands aside while the map wears these colours.
  const keyed = () => void root.classList.toggle("changes-keyed", Boolean(changesOn(api.world)) && api.store.state.colorBy === CHANGE);
  const offStore = api.store.subscribe(keyed);
  const off = onChanges(() => (keyed(), render()));
  return () => {
    off();
    offStore();
    root.classList.remove("has-changes", "changes-keyed");
    narrow.removeEventListener("change", side);
    dropEscape();
    el.remove();
  };
}

// A part's own details say what the change did to it.
panelSections.registerAfter("header", "change", (target, api) => {
  const set = changesOn(api.world);
  if (!set || target.type !== "entity") return null;
  const inside = new Set([target.entity.id, ...api.world.descendants(target.entity.id)]);
  const files = set.parts.filter((p) => inside.has(p.id)).flatMap((p) => p.files);
  if (files.length) return titled("In this change", h("ul", { class: "change-files" }, files.slice(0, FILES).map((f) => fileRow(api, f)), files.length > FILES && h("li", { class: "hint" }, `and ${files.length - FILES} more, listed on the left`)));
  if (!set.reached.includes(target.entity.id)) return null;
  const changed = new Set(set.parts.map((p) => p.id));
  const uses = [...new Set(api.world.relationships.filter((r) => inside.has(r.from) && changed.has(r.to)).map((r) => r.to))];
  return titled(
    "In this change",
    h("p", {}, "It did not change, but it uses or tests what did. ", uses.length ? "Worth a check against:" : ""),
    uses.length > 0 && h("div", { class: "chips" }, uses.map((id) => h("button", { class: "chip", onclick: () => api.reveal(id) }, api.world.entities.get(id)!.raw.name))),
  );
});
panelPlaces.set("change", "top");
