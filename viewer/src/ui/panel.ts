// The detail panel: depth three and four of the text budget. Nothing here is
// on screen until the reader selects something. The panel is a list of
// sections, each a registry entry, so a plugin can add its own.
import type { Note, SourceRef } from "../atlas/types";
import type { EntityNode, FlowNode, FlowStep, GroupNode, RelNode } from "../atlas/world";
import { Registry } from "../registry";
import type { Bundle } from "../view/edges";
import type { Api } from "./api";
import { h, safeUrl } from "./dom";

export type PanelTarget =
  | { type: "entity"; entity: EntityNode }
  | { type: "edge"; bundle: Bundle; rels: RelNode[] }
  | { type: "group"; group: GroupNode }
  | { type: "step"; flow: FlowNode; step: FlowStep | null; index: number };

/** Returns a block for the panel, or null when it has nothing to say about the target. */
export type PanelSection = (target: PanelTarget, api: Api) => HTMLElement | null;

export const panelSections = new Registry<PanelSection>("panel section");

const titled = (title: string, ...children: (Node | null)[]) =>
  h("section", { class: "panel-section" }, h("h3", {}, title), children);

/** One source reference: a link to the hosted file, and to the local editor when a root is known. */
export function reference(api: Api, doc: number, ref: SourceRef): HTMLElement {
  const source = api.world.source(doc, ref.source);
  const lines = Array.isArray(ref.lines) ? (ref.lines as [number, number]) : null;
  const text = `${ref.path}${lines ? `:${lines[0]}${lines[1] !== lines[0] ? `-${lines[1]}` : ""}` : ""}`;
  let url: string | null = null;
  if (source?.url && source.url_template) {
    const template = lines ? source.url_template : source.url_template.split("#")[0]!;
    url = safeUrl(
      template
        .replaceAll("{url}", source.url)
        .replaceAll("{revision}", encodeURIComponent(source.revision ?? ""))
        .replaceAll("{path}", ref.path.split("/").map(encodeURIComponent).join("/"))
        .replaceAll("{start}", String(lines?.[0] ?? ""))
        .replaceAll("{end}", String(lines?.[1] ?? "")),
    );
  }
  const local = api.host.hasRoot(ref.source) && !/[*?]/.test(ref.path);
  return h(
    "div",
    { class: "ref", title: ref.note ?? undefined },
    h("span", { class: "ref-source" }, source?.name ?? ref.source),
    url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" } as never, text) : h("span", {}, text),
    local &&
      h(
        "button",
        {
          class: "ghost small",
          title: "Open in your editor",
          onclick: async () => {
            const error = await api.host.openInEditor(ref.source, ref.path, lines?.[0] ?? 1);
            if (error) api.notify(error);
          },
        },
        "open",
      ),
  );
}

function evidence(api: Api, doc: number, refs: SourceRef[] | undefined): HTMLElement | null {
  return refs?.length ? h("div", { class: "refs" }, refs.map((r) => reference(api, doc, r))) : null;
}

/** Notes grouped by aspect. A note without evidence is marked as inferred. */
function notes(api: Api, doc: number, list: Note[] | undefined): HTMLElement | null {
  if (!list?.length) return null;
  const known = ["why", "how", "when", "rule", "risk", "history"];
  const aspects = [...new Set([...known, ...list.map((n) => n.aspect)])].filter((a) => list.some((n) => n.aspect === a));
  return h(
    "div",
    { class: "notes" },
    aspects.map((aspect) =>
      h(
        "div",
        { class: `aspect aspect-${aspect.replace(/[^a-z]/g, "")}` },
        h("h4", { title: api.vocab.aspect(aspect)?.meaning }, aspect),
        list
          .filter((n) => n.aspect === aspect)
          .map((note) => {
            const inferred = !note.evidence?.length;
            const el = h(
              "div",
              { class: `note${inferred ? " inferred" : ""}` },
              h("p", {}, note.text),
              inferred
                ? h("span", { class: "mark", title: "No source was cited for this, so treat it as the explorer's inference." }, "inferred")
                : evidence(api, doc, note.evidence),
            );
            // So a pip in the scene can point at exactly this note.
            el.dataset.note = String(list.indexOf(note));
            return el;
          }),
      ),
    ),
  );
}

const chip = (text: string, title?: string, onclick?: () => void) =>
  onclick ? h("button", { class: "chip", title, onclick }, text) : h("span", { class: "chip", title }, text);

// -- sections -----------------------------------------------------------------------

panelSections.register("header", (target, api) => {
  switch (target.type) {
    case "entity": {
      const { raw } = target.entity;
      const kind = api.vocab.kind("entities", raw.kind);
      const state = api.store.state;
      const canOpen = target.entity.children.length > 0 || Boolean(raw.child_atlas);
      return h(
        "header",
        {},
        h("div", { class: "eyebrow" }, chip(raw.kind, kind?.meaning), raw.origin && raw.origin !== "authored" && chip(raw.origin)),
        h("h2", {}, raw.name),
        raw.summary && h("p", { class: "summary" }, raw.summary),
        h(
          "div",
          { class: "actions" },
          canOpen && h("button", { onclick: () => void api.toggleOpen(target.entity.id) }, state.open.has(target.entity.id) ? "Close" : "Open"),
          h("button", { class: "ghost", onclick: () => api.reveal(target.entity.id) }, "Centre"),
        ),
        target.entity.look.requested &&
          h("p", { class: "hint" }, `Drawn as ${target.entity.look.shape}. This viewer has no builder for ${target.entity.look.requested}.`),
      );
    }
    case "edge": {
      const name = (id: string) => api.world.entities.get(id)?.raw.name ?? id;
      const kind = api.vocab.kind("relationships", target.bundle.kind);
      return h(
        "header",
        {},
        h("div", { class: "eyebrow" }, chip(target.bundle.kind, kind?.meaning), target.rels.length > 1 && chip(`${target.rels.length} links`)),
        h("h2", {}, `${name(target.bundle.a)} → ${name(target.bundle.b)}`),
      );
    }
    case "group": {
      const { raw } = target.group;
      return h(
        "header",
        {},
        h("div", { class: "eyebrow" }, chip(raw.kind, api.vocab.kind("groups", raw.kind)?.meaning)),
        h("h2", {}, raw.name),
        raw.summary && h("p", { class: "summary" }, raw.summary),
      );
    }
    case "step":
      return h(
        "header",
        {},
        h("div", { class: "eyebrow" }, chip("flow"), chip(target.index === 0 ? "trigger" : `step ${target.index} of ${target.flow.steps.length}`)),
        h("h2", {}, target.flow.raw.name),
        // The step's caption is on screen already, above the bar or in the Stories dock.
        target.index === 0 && target.flow.raw.summary && h("p", { class: "hint" }, target.flow.raw.summary),
      );
  }
});

panelSections.register("step", (target, api) => {
  if (target.type !== "step" || !target.step) return null;
  const { raw } = target.step;
  const at = api.world.entities.get(target.step.at);
  return h(
    "div",
    {},
    raw.condition && titled("Only when", h("p", {}, raw.condition)),
    at && titled("Happens in", chip(at.raw.name, at.raw.summary ?? undefined, () => api.reveal(at.id))),
    notes(api, target.flow.doc, raw.notes),
    raw.evidence?.length ? titled("Evidence", evidence(api, target.flow.doc, raw.evidence)) : h("p", { class: "note inferred" }, h("span", { class: "mark" }, "inferred")),
  );
});

// Gauges: one small bar per metric, filled relative to that metric's range across the scene.
panelSections.register("gauges", (target, api) => {
  if (target.type !== "entity") return null;
  const metrics = Object.entries((target.entity.raw.metrics ?? {}) as Record<string, unknown>).filter(
    (entry): entry is [string, number] => typeof entry[1] === "number",
  );
  if (!metrics.length) return null;
  return titled(
    "Measured",
    h(
      "div",
      { class: "gauges" },
      metrics.map(([name, value]) => {
        const def = api.world.metricDef(target.entity.doc, name);
        const [min, max] = api.world.metricRange(name);
        // Everything equal: a full bar for a shared non-zero value, an empty one for all zeros.
        const fill = max > min ? (value - Math.min(0, min)) / (max - Math.min(0, min)) : value > 0 ? 1 : 0;
        return h(
          "div",
          { class: "gauge", title: def?.description ?? undefined },
          h("span", { class: "gauge-label" }, def?.label ?? name),
          h("span", { class: "gauge-bar" }, h("i", { style: `width:${Math.round(Math.max(0.03, fill) * 100)}%` })),
          h("span", { class: "gauge-value" }, `${value.toLocaleString()}${def?.unit ? ` ${def.unit}` : ""}`),
        );
      }),
    ),
  );
});

panelSections.register("notes", (target, api) => {
  if (target.type === "entity") return notes(api, target.entity.doc, target.entity.raw.notes);
  if (target.type === "group") return notes(api, target.group.doc, target.group.raw.notes);
  return null;
});

panelSections.register("links", (target, api) => {
  if (target.type !== "edge") return null;
  const name = (id: string) => api.world.entities.get(id)?.raw.name ?? id;
  return h(
    "div",
    {},
    target.rels.map((rel) => {
      const inferred = !rel.raw.evidence?.length;
      return h(
        "section",
        { class: `panel-section link${inferred ? " inferred" : ""}` },
        h("h3", {}, `${name(rel.from)} → ${name(rel.to)}`),
        rel.raw.label && h("p", { class: "label" }, rel.raw.label),
        rel.raw.summary && h("p", {}, rel.raw.summary),
        notes(api, rel.doc, rel.raw.notes),
        inferred ? h("span", { class: "mark", title: "No source was cited for this link." }, "inferred") : evidence(api, rel.doc, rel.raw.evidence),
      );
    }),
  );
});

panelSections.register("where", (target, api) => {
  if (target.type !== "entity") return null;
  const { raw, doc } = target.entity;
  const chips = [...(raw.tech ?? []), ...(raw.tags ?? []).map((t) => `#${t}`)];
  if (!raw.source?.length && !chips.length) return null;
  return titled("Where", evidence(api, doc, raw.source), chips.length ? h("div", { class: "chips" }, chips.map((c) => chip(c))) : null);
});

panelSections.register("relationships", (target, api) => {
  if (target.type !== "entity") return null;
  const id = target.entity.id;
  // Include links that belong to things inside a container, since they are drawn on it when it is closed.
  const inside = new Set([id, ...api.world.descendants(id)]);
  const rels = api.world.relationships.filter((r) => inside.has(r.from) !== inside.has(r.to));
  if (!rels.length) return null;
  const row = (rel: RelNode) => {
    const outgoing = inside.has(rel.from);
    const other = api.world.entities.get(outgoing ? rel.to : rel.from)!;
    return h(
      "button",
      { class: "row", title: rel.raw.label ?? other.raw.summary ?? undefined, onclick: () => api.reveal(other.id) },
      h("span", { class: "dir" }, outgoing ? "→" : "←"),
      h("span", { class: "kind" }, rel.raw.kind.replace("_", " ")),
      h("span", { class: "name" }, other.raw.name),
    );
  };
  return titled("Connected to", h("div", { class: "rows" }, rels.slice(0, 40).map(row)), rels.length > 40 ? h("p", { class: "hint" }, `and ${rels.length - 40} more`) : null);
});

panelSections.register("membership", (target, api) => {
  if (target.type === "group") {
    const members = target.group.members.map((m) => api.world.entities.get(m)).filter((e) => e != null);
    return titled("Members", h("div", { class: "chips" }, members.map((e) => chip(e.raw.name, e.raw.summary ?? undefined, () => api.reveal(e.id)))));
  }
  if (target.type !== "entity") return null;
  const groups = api.world.groupsOf(target.entity.id);
  const flows = api.world.flows.filter((f) => f.steps.some((s) => s.at === target.entity.id));
  if (!groups.length && !flows.length) return null;
  return h(
    "div",
    {},
    groups.length
      ? titled("Part of", h("div", { class: "chips" }, groups.map((g) => chip(`${g.raw.kind}: ${g.raw.name}`, g.raw.summary ?? undefined, () => api.select({ type: "group", id: g.id })))))
      : null,
    flows.length
      ? titled("Appears in", h("div", { class: "rows" }, flows.map((f) => h("button", { class: "row", title: f.raw.trigger, onclick: () => api.startFlow(f.id) }, h("span", { class: "dir" }, "▶"), h("span", { class: "name" }, f.raw.name)))))
      : null,
  );
});

/** What the panel should describe right now, or null for nothing. */
export function panelTarget(api: Api): PanelTarget | null {
  const { selection, flow } = api.store.state;
  if (selection?.type === "entity") {
    const entity = api.world.entities.get(selection.id);
    if (entity) return { type: "entity", entity };
  }
  if (selection?.type === "edge") {
    const bundle = api.frame()?.bundles.find((b) => b.key === selection.key);
    if (bundle) return { type: "edge", bundle, rels: bundle.rels.map((i) => api.world.relationships[i]!) };
  }
  if (selection?.type === "group") {
    const group = api.world.groups.get(selection.id);
    if (group) return { type: "group", group };
  }
  if (flow) {
    const node = api.world.flows.find((f) => f.id === flow.id);
    if (node) return { type: "step", flow: node, step: flow.step > 0 ? (node.steps[flow.step - 1] ?? null) : null, index: flow.step };
  }
  return null;
}

/** Sections a reader's role puts first, right after the header. Set by team/lens.ts. */
export const panelFirst: { names: (api: Api) => string[] } = { names: () => [] };

function panelOrder(entries: [string, PanelSection][], api: Api): [string, PanelSection][] {
  const first = panelFirst.names(api).filter((name) => name !== "header");
  if (!first.length) return entries;
  const rank = (name: string) => (name === "header" ? -1 : first.includes(name) ? first.indexOf(name) : first.length);
  // A stable sort keeps every other section in its registered order.
  return entries.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e[0]) - rank(b.e[0]) || a.i - b.i).map(({ e }) => e);
}

export function renderPanel(root: HTMLElement, api: Api): void {
  const target = panelTarget(api);
  root.hidden = !target || !api.store.state.panel;
  if (root.hidden || !target) return;
  const scroll = root.scrollTop;
  root.replaceChildren(
    h("button", { class: "ghost close", "aria-label": "Close details", onclick: () => api.store.set({ panel: false }) }, "×"),
    ...panelOrder(panelSections.entries(), api)
      .map(([, section]) => section(target, api))
      .filter((el): el is HTMLElement => el != null),
  );
  root.scrollTop = root.dataset.key === keyOf(target) ? scroll : 0;
  root.dataset.key = keyOf(target);
}

function keyOf(target: PanelTarget): string {
  switch (target.type) {
    case "entity":
      return `e:${target.entity.id}`;
    case "edge":
      return `r:${target.bundle.key}`;
    case "group":
      return `g:${target.group.id}`;
    case "step":
      return `f:${target.flow.id}:${target.index}`;
  }
}
