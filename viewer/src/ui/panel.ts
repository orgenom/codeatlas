// The detail panel: depth three and four of the text budget. Nothing here is
// on screen until the reader selects something. The panel is a list of
// sections, each a registry entry, so a plugin can add its own.
//
// For a selected entity the panel has a top part and tabs:
//   top          the header (trail, name, summary, why, actions), the glance
//                tiles and, when a tile is opened, the live detail
//   Overview     who looks after it, notes, links, the team's words
//   Connections  what it touches, what it belongs to, loops
//   Work on it   run it, where things go, the code, its files
//   Numbers      measured
// `panelPlaces` says which part a section goes in; a section it does not name
// goes in Overview. Links, groups and flow steps have no tabs: one list.
import type { Note, SourceRef } from "../atlas/types";
import type { EntityNode, FlowNode, FlowStep, GroupNode, RelNode, World } from "../atlas/world";
import { Registry } from "../registry";
import type { Bundle } from "../view/edges";
import type { Api } from "./api";
import { h, pathText, safeUrl, scrollBack, scrollOf } from "./dom";
import { kindWords } from "./words";
import { later, notLater } from "./later";
import { ordinal, sparkline } from "./spark";
import { explainLook } from "./key";
import { UI } from "./uiLook";

export type PanelTarget =
  | { type: "entity"; entity: EntityNode }
  | { type: "edge"; bundle: Bundle; rels: RelNode[] }
  | { type: "group"; group: GroupNode }
  | { type: "step"; flow: FlowNode; step: FlowStep | null; index: number };

/** Returns a block for the panel, or null when it has nothing to say about the target. */
export type PanelSection = (target: PanelTarget, api: Api) => HTMLElement | null;

export const panelSections = new Registry<PanelSection>("panel section");

/** Buttons in the header's action row. Each returns a button, or null when it does not apply. */
export type PanelAction = (target: PanelTarget, api: Api) => HTMLElement | null;
export const panelActions = new Registry<PanelAction>("panel action");

export type PanelTab = "top" | "overview" | "connections" | "work" | "numbers";

/** The tabs, in order, with their labels. */
export const panelTabs: [Exclude<PanelTab, "top">, string][] = [
  ["overview", "Overview"],
  ["connections", "Connections"],
  ["work", "Work on it"],
  ["numbers", "Numbers"],
];

/**
 * Where each section goes, and in what order: within a part, sections follow
 * this map's order, then any others in the order they were registered. Set an
 * entry for a plugin's section to place it.
 */
export const panelPlaces = new Map<string, PanelTab>([
  ["header", "top"],
  ["step", "top"],
  ["glance", "top"],
  ["live", "top"],
  ["team", "overview"],
  ["notes", "overview"],
  ["team-links", "overview"],
  ["means", "overview"],
  ["decisions", "overview"],
  ["lifecycle", "overview"],
  ["relationships", "connections"],
  ["links", "connections"],
  ["ways-on", "connections"],
  ["health", "connections"],
  ["membership", "connections"],
  ["run-it", "work"],
  ["homes", "work"],
  ["where", "work"],
  ["code", "work"],
  ["files", "work"],
  ["gauges", "numbers"],
]);

/** What the reader chose in the panel, kept while the selection changes. */
export const panelView = {
  tab: "overview" as Exclude<PanelTab, "top">,
  /** Whether the live detail under the glance tiles is open. */
  liveOpen: false,
  /** A tab asked for by whatever opens the panel next (Show the answer, a decision), which beats the role lens once. */
  want: null as Exclude<PanelTab, "top"> | null,
};

export const tabOf = (section: string): PanelTab => panelPlaces.get(section) ?? "overview";

/** A titled block. A section that marks trouble sets `data-flag`, and its tab shows a flag. */
export const titled = (title: string, ...children: (Node | string | null | false | undefined)[]) =>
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
  // One source in the atlas: its name says nothing the path does not.
  const many = api.world.docs.some((d) => d.sources.size > 1) || api.world.docs.length > 1;
  return h(
    "div",
    { class: "ref", title: ref.note ?? undefined },
    many && h("span", { class: "ref-source" }, source?.name ?? ref.source),
    url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" } as never, pathText(text)) : pathText(text),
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

const KNOWN_ASPECTS = ["why", "how", "when", "rule", "risk", "history"];
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Notes as a tag, the sentence, and its sources one click away. A note
 * without evidence says so instead. `skip` leaves out notes shown elsewhere
 * (the header's why).
 */
function notes(api: Api, doc: number, list: Note[] | undefined, skip: Note | null = null): HTMLElement | null {
  if (!list?.length) return null;
  const shown = list.filter((n) => n !== skip);
  if (!shown.length) return null;
  const order = [...new Set([...KNOWN_ASPECTS, ...shown.map((n) => n.aspect)])];
  const sorted = [...shown].sort((a, b) => order.indexOf(a.aspect) - order.indexOf(b.aspect));
  return h(
    "section",
    { class: "panel-section notes" },
    h("h3", {}, skip ? "More notes" : "Notes"),
    sorted.map((note) => {
      const inferred = !note.evidence?.length;
      const refs = inferred ? null : evidence(api, doc, note.evidence);
      const aspect = note.aspect.replace(/[^a-z]/g, "");
      const el = h(
        "div",
        { class: `note aspect-${aspect}${inferred ? " inferred" : ""}` },
        h("span", { class: `aspect-tag aspect-${aspect}`, title: api.vocab.aspect(note.aspect)?.meaning }, capital(note.aspect)),
        h("p", {}, note.text),
        inferred
          ? h("span", { class: "mark", title: "No source was cited for this, so treat it as the explorer's inference." }, "inferred")
          : h(
              "details",
              { class: "sources" },
              h("summary", {}, note.evidence!.length === 1 ? "1 source" : `${note.evidence!.length} sources`),
              refs,
            ),
      );
      // So a pip in the scene can point at exactly this note.
      el.dataset.note = String(list.indexOf(note));
      return el;
    }),
  );
}

const chip = (text: string, title?: string, onclick?: () => void) =>
  onclick ? h("button", { class: "chip", title, onclick }, text) : h("span", { class: "chip", title }, text);

// -- numbers ----------------------------------------------------------------------------

interface MetricLike {
  label?: string | null;
  unit?: string | null;
  kind?: string | null;
}

/** A metric's value in words: ratios as a share, "1 day ago" not "1 days ago", no stray decimals. */
export function fmtMetric(value: number, def: MetricLike | undefined): string {
  if (def?.kind === "ratio") return `${Math.round(value * 100)}%`;
  const rounded = Math.abs(value) >= 100 || Number.isInteger(value) ? Math.round(value) : Math.round(value * 100) / 100;
  const unit = def?.unit ?? "";
  if (!unit) return rounded.toLocaleString("en");
  const one = rounded === 1 || rounded === -1;
  const word = one ? unit.replace(/^(\w+?)s\b/, "$1").replace(/^people\b/, "person") : unit;
  return `${rounded.toLocaleString("en")} ${word}`;
}

const peerCache = new WeakMap<World, { revision: number; values: Map<string, number[]> }>();

/** Every entity of the same kind's value of a metric, for ranks and strips. */
export function peerValues(world: World, entity: EntityNode, metric: string): number[] {
  let cache = peerCache.get(world);
  if (!cache || cache.revision !== world.revision) peerCache.set(world, (cache = { revision: world.revision, values: new Map() }));
  const key = `${entity.raw.kind}\u0000${metric}`;
  let values = cache.values.get(key);
  if (!values) {
    values = [...world.entities.values()]
      .filter((e) => e.raw.kind === entity.raw.kind)
      .map((e) => (e.raw.metrics as Record<string, unknown> | undefined)?.[metric])
      .filter((v): v is number => typeof v === "number");
    cache.values.set(key, values);
  }
  return values;
}

/** Where an entity ranks among its kind on a metric, highest first. Null when it has no peers. */
export function rankOf(world: World, entity: EntityNode, metric: string): { pos: number; of: number } | null {
  const value = (entity.raw.metrics as Record<string, unknown> | undefined)?.[metric];
  if (typeof value !== "number") return null;
  const peers = peerValues(world, entity, metric);
  if (peers.length < 3) return null;
  return { pos: peers.filter((v) => v > value).length + 1, of: peers.length };
}

/** "packages", "external services": a kind's name as a plural, for "3rd of 48 packages". */
export const kindPlural = (kind: string) => {
  const label = kind.replace(/_/g, " ");
  return /s$/.test(label) ? label : label.replace(/y$/, "ie") + "s";
};

// -- sections -----------------------------------------------------------------------

/** The first why note, which the header shows under the summary. */
export function leadNote(entity: EntityNode): Note | null {
  return (entity.raw.notes ?? []).find((n) => n.aspect === "why") ?? null;
}

function trail(api: Api, entity: EntityNode): HTMLElement | null {
  const up = api.world.ancestors(entity.id).reverse();
  if (!up.length) return null;
  return h(
    "nav",
    { class: "trail", "aria-label": "Where it sits" },
    up.map((id) => [h("button", { class: "ghost", title: "Select it", onclick: () => api.select({ type: "entity", id }) }, api.world.entities.get(id)?.raw.name ?? id), h("span", { "aria-hidden": "true" }, "›")]),
  );
}

/** The "why it looks like this" line, laid out by UI knob `why` (ui/uiLook.ts). */
function lookWhy({ shape, colour }: { shape: string; colour: string }): HTMLElement | null {
  switch (UI.why) {
    case "off":
      return null;
    case "stacked":
      return h("dl", { class: "hint look-why look-why-stacked" }, h("dt", {}, "Shape"), h("dd", {}, shape), h("dt", {}, "Colour"), h("dd", {}, colour.replace(/^Colour: /, "").replace(/^./, (c) => c.toUpperCase())));
    case "chips":
      return h("p", { class: "look-why look-why-chips" }, h("span", { class: "chip" }, shape), h("span", { class: "chip" }, colour));
    case "fold":
      return h("details", { class: "hint look-why look-why-fold" }, h("summary", {}, "Why it looks like this"), h("p", {}, `${shape}. ${colour}.`));
    default:
      return h("p", { class: "hint look-why" }, `${shape}. ${colour}.`);
  }
}

panelSections.register("header", (target, api) => {
  switch (target.type) {
    case "entity": {
      const { raw } = target.entity;
      const kind = api.vocab.kind("entities", raw.kind);
      const why = leadNote(target.entity);
      const tech = (raw.tech ?? []).slice(0, 2).join(", ");
      const actions = panelActions
        .entries()
        .map(([, action]) => action(target, api))
        .filter((el): el is HTMLElement => el != null);
      const whyLook = explainLook(target.entity, api.world, api.frame(), api.store.state.strategy, api.store.state.colorBy);
      return h(
        "header",
        { class: "panel-head" },
        // The trail and the name stay pinned while the rest scrolls.
        h(
          "div",
          { class: "panel-pin" },
          trail(api, target.entity),
          h(
            "div",
            { class: "name-row" },
            h("h2", {}, raw.name),
            h("span", { class: "kind", title: kind?.meaning }, [raw.kind.replace(/_/g, " "), tech && ` · ${tech}`, raw.origin && raw.origin !== "authored" && ` · ${raw.origin}`]),
          ),
        ),
        raw.summary && h("p", { class: "summary" }, raw.summary),
        lookWhy(whyLook),
        why &&
          h(
            "p",
            { class: `lead-why${why.evidence?.length ? "" : " inferred"}`, title: "Why it exists", "data-note": String((raw.notes ?? []).indexOf(why)) },
            why.text,
            h("span", { class: "lead-source" }, why.evidence?.length ? (why.evidence.length === 1 ? "1 source" : `${why.evidence.length} sources`) : "inferred"),
          ),
        actions.length > 0 && h("div", { class: "actions" }, actions),
        target.entity.look.requested &&
          h("p", { class: "hint" }, `Drawn as ${target.entity.look.shape}. This viewer has no builder for ${target.entity.look.requested}.`),
      );
    }
    case "edge": {
      const name = (id: string) => api.world.entities.get(id)?.raw.name ?? id;
      const kind = api.vocab.kind("relationships", target.bundle.kind);
      return h(
        "header",
        { class: "panel-head" },
        h("div", { class: "eyebrow" }, chip(target.bundle.kind.replace(/_/g, " "), kind?.meaning), target.rels.length > 1 && chip(`${target.rels.length} links`)),
        h("h2", {}, `${name(target.bundle.a)} → ${name(target.bundle.b)}`),
      );
    }
    case "group": {
      const { raw } = target.group;
      return h(
        "header",
        { class: "panel-head" },
        h("div", { class: "eyebrow" }, chip(kindWords(raw.kind), api.vocab.kind("groups", raw.kind)?.meaning)),
        h("h2", {}, raw.name),
        raw.summary && h("p", { class: "summary" }, raw.summary),
      );
    }
    case "step":
      return h(
        "header",
        { class: "panel-head" },
        h("div", { class: "eyebrow" }, chip("flow"), chip(target.index === 0 ? "trigger" : `step ${target.index} of ${target.flow.steps.length}`)),
        h("h2", {}, target.flow.raw.name),
        // The step's caption is on screen already, above the bar or in the Stories dock.
        target.index === 0 && target.flow.raw.summary && h("p", { class: "hint" }, target.flow.raw.summary),
      );
  }
});

panelActions.register("open", (target, api) => {
  if (target.type !== "entity") return null;
  const canOpen = target.entity.children.length > 0 || Boolean(target.entity.raw.child_atlas);
  if (!canOpen) return null;
  const open = api.store.state.open.has(target.entity.id);
  return h("button", { title: open ? "Fold what is inside back into it" : "Show what is inside it on the map", onclick: () => void api.toggleOpen(target.entity.id) }, open ? "Close inside" : "Open inside");
});
panelActions.register("centre", (target, api) =>
  target.type === "entity" ? h("button", { title: "Bring it to the middle of the view", onclick: () => api.reveal(target.entity.id) }, "Centre") : null,
);
panelActions.register("trace", (target, api) =>
  target.type === "entity"
    ? h("button", { title: "Follow its links downstream, as far as they go", onclick: () => api.store.set({ trace: { id: target.entity.id, dir: "down", hops: 0 } }) }, "Trace")
    : null,
);
panelActions.register("link", (target, api) =>
  target.type === "entity" ? h("button", { title: "Copy a link to this view with it selected", onclick: () => api.copyLink({ type: "entity", id: target.entity.id }) }, "Copy link") : null,
);

panelSections.register("step", (target, api) => {
  if (target.type !== "step" || !target.step) return null;
  const { raw } = target.step;
  const at = api.world.entities.get(target.step.at);
  return h(
    "div",
    { class: "panel-section" },
    raw.condition && titled("Only when", h("p", {}, raw.condition)),
    at && titled("Happens in", chip(at.raw.name, at.raw.summary ?? undefined, () => api.reveal(at.id))),
    notes(api, target.flow.doc, raw.notes),
    raw.evidence?.length ? titled("Evidence", evidence(api, target.flow.doc, raw.evidence)) : h("p", { class: "note inferred" }, h("span", { class: "mark" }, "inferred")),
  );
});

// Measured. The history overlay's numbers read as four lines (size, activity,
// people, age), each with its rank among things of the same kind; any other
// metric gets a line of its own.
const GROUPED = new Set(["loc", "churn", "churn_90d", "churn_1y", "authors", "owner_share", "age_days", "first_days", "growth", "hotspot"]);

panelSections.register("gauges", (target, api) => {
  if (target.type !== "entity") return null;
  const entity = target.entity;
  const m = Object.fromEntries(Object.entries((entity.raw.metrics ?? {}) as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === "number"));
  if (!Object.keys(m).length) return null;
  const def = (name: string) => api.world.metricDef(entity.doc, name);
  const peers = kindPlural(entity.raw.kind);
  const rank = (name: string, word: string) => {
    const r = rankOf(api.world, entity, name);
    return r ? h("span", { class: "rank", title: `Among the ${r.of} ${peers} on the map` }, ` · ${ordinal(r.pos)} ${word} of ${r.of}`) : null;
  };
  const line = (label: string, ...body: (Node | string | null | false)[]) => h("div", { class: "measure" }, h("span", { class: "measure-label" }, label), h("div", { class: "measure-body" }, body));
  const rows: HTMLElement[] = [];
  if (m.loc != null) rows.push(line("Size", fmtMetric(m.loc, def("loc") ?? { unit: "lines" }), " of code", rank("loc", "largest")));
  if (m.churn_90d != null || m.churn != null) {
    const series = api.world.seriesOf(entity.id)?.churn_90d ?? null;
    const dates = api.world.timeline?.dates ?? [];
    const spark = series
      ? sparkline(series, { width: 200, height: 18, color: "var(--warn)", label: (v, i) => `${v} commits in the 90 days to ${new Date((dates[i] ?? 0) * 1000).toLocaleDateString("en", { month: "short", year: "numeric" })}` })
      : null;
    const hot = rankOf(api.world, entity, "hotspot");
    rows.push(
      line(
        "Activity",
        m.churn_90d != null ? `${fmtMetric(m.churn_90d, { unit: "commits" })} in 90 days` : `${fmtMetric(m.churn!, { unit: "commits" })}`,
        m.churn_1y != null && `, ${m.churn_1y.toLocaleString("en")} in a year`,
        rank(m.churn_90d != null ? "churn_90d" : "churn", "busiest"),
        spark,
        spark && h("span", { class: "hint measure-note" }, "commits per quarter"),
        hot && hot.pos <= Math.ceil(hot.of * 0.1) && h("span", { class: "flag" }, `⚑ A hotspot: big and changing often (${ordinal(hot.pos)} of ${hot.of})`),
      ),
    );
  }
  if (m.authors != null) rows.push(line("People", fmtMetric(m.authors, { unit: "authors" }), m.owner_share != null && `; the main one made ${Math.round(m.owner_share * 100)}% of the changes`));
  if (m.first_days != null || m.age_days != null)
    rows.push(line("Age", [m.first_days != null && `${years(m.first_days)} old`, m.age_days != null && `changed ${ago(m.age_days)}`].filter(Boolean).join(", ")));
  if (m.growth != null) rows.push(line("Growth", `${m.growth >= 0 ? "+" : ""}${m.growth.toLocaleString("en")} lines over the history read`));
  for (const [name, value] of Object.entries(m)) {
    if (GROUPED.has(name)) continue;
    const d = def(name);
    rows.push(line(d?.label ?? name, fmtMetric(value, d), rank(name, "highest")));
  }
  const section = titled("Measured", h("div", { class: "measures" }, rows));
  const hot = rankOf(api.world, entity, "hotspot");
  if (hot && hot.pos <= Math.ceil(hot.of * 0.1)) section.dataset.flag = "hotspot";
  return section;
});

function ago(days: number): string {
  const d = Math.round(days);
  return d <= 0 ? "today" : d === 1 ? "1 day ago" : `${d.toLocaleString("en")} days ago`;
}
function years(days: number): string {
  if (days >= 365) return `${(Math.round((days / 365) * 10) / 10).toString()} years`;
  if (days >= 60) return `${Math.round(days / 30)} months`;
  return days === 1 ? "1 day" : `${Math.round(days)} days`;
}

panelSections.register("notes", (target, api) => {
  if (target.type === "entity") return notes(api, target.entity.doc, target.entity.raw.notes, leadNote(target.entity));
  if (target.type === "group") return notes(api, target.group.doc, target.group.raw.notes);
  return null;
});

panelSections.register("links", (target, api) => {
  if (target.type !== "edge") return null;
  const name = (id: string) => api.world.entities.get(id)?.raw.name ?? id;
  return h(
    "div",
    { class: "panel-section" },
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
  return titled("Code", evidence(api, doc, raw.source), chips.length ? h("div", { class: "chips" }, chips.map((c) => chip(c))) : null);
});

// -- connected to: a bow-tie -----------------------------------------------------------

/** One end of a link as the reader knows it: the thing beside the selection, and the part inside it the link names. */
export interface Neighbour {
  id: string;
  /** The part of it the link actually names, when that is something inside it. */
  via: string | null;
  kind: string;
  out: boolean;
  label: string | null;
}

/**
 * The things an entity is linked to, each named at the level a reader sees
 * beside it: a file inside another service is shown as that service, once
 * per verb and direction.
 */
export function neighbours(world: World, id: string): Neighbour[] {
  const inside = new Set([id, ...world.descendants(id)]);
  const mine = [...world.ancestors(id).reverse(), id];
  const out: Neighbour[] = [];
  const seen = new Map<string, Neighbour>();
  for (const rel of world.relationships) {
    const fromIn = inside.has(rel.from);
    if (fromIn === inside.has(rel.to)) continue;
    const other = fromIn ? rel.to : rel.from;
    const theirs = [...world.ancestors(other).reverse(), other];
    let k = 0;
    while (k < mine.length && k < theirs.length && mine[k] === theirs[k]) k++;
    // The first thing of theirs not shared with us, stepping past plain groupings (clusters).
    let at = Math.min(k, theirs.length - 1);
    while (at < theirs.length - 1 && world.entities.get(theirs[at]!)?.tier == null) at++;
    const rep = theirs[at]!;
    const key = `${fromIn}\u0000${rel.raw.kind}\u0000${rep}`;
    if (seen.has(key)) continue;
    const n: Neighbour = { id: rep, via: rep !== other ? other : null, kind: rel.raw.kind, out: fromIn, label: rel.raw.label ?? null };
    seen.set(key, n);
    out.push(n);
  }
  return out;
}

const VERB_IN: Record<string, string> = { calls: "called by", writes: "written by", reads: "read by", depends_on: "needed by", generates: "generated by", publishes: "published to by", subscribes: "subscribed to by" };
const verb = (n: Neighbour) => (n.out ? n.kind.replace(/_/g, " ") : (VERB_IN[n.kind] ?? `${n.kind.replace(/_/g, " ")} (in)`));
const VERB_COLOUR: Record<string, string> = { calls: "var(--accent-1)", writes: "var(--warn)", reads: "var(--accent-3)", depends_on: "var(--accent-2)" };
const BOW_SIDE = 12;

function bowtie(api: Api, entity: EntityNode, list: Neighbour[]): SVGSVGElement {
  const NS = "http://www.w3.org/2000/svg";
  const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, text?: string) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (text != null) e.textContent = text;
    return e;
  };
  const left = list.filter((n) => !n.out).slice(0, BOW_SIDE);
  const right = list.filter((n) => n.out).slice(0, BOW_SIDE);
  const W = 300;
  const row = 19;
  const rows = Math.max(left.length, right.length, 1);
  const H = rows * row + 14;
  const cy = H / 2;
  const box = { x: 122, w: 56 };
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, class: "bowtie", role: "img", "aria-label": `What ${entity.raw.name} is connected to` }) as SVGSVGElement;
  svg.style.height = `${H}px`;
  const yOf = (i: number, n: number) => cy + (i - (n - 1) / 2) * row;
  const short = (s: string) => (s.length > 17 ? `${s.slice(0, 16)}…` : s);
  const side = (items: Neighbour[], isLeft: boolean) =>
    items.forEach((n, i) => {
      const y = yOf(i, items.length);
      const x1 = isLeft ? 96 : box.x + box.w;
      const x2 = isLeft ? box.x : W - 96;
      const [a, b] = isLeft ? [x1, x2] : [x1, x2];
      const p = el("path", { d: `M${a},${isLeft ? y : cy} C${(a + b) / 2},${isLeft ? y : cy} ${(a + b) / 2},${isLeft ? cy : y} ${b},${isLeft ? cy : y}`, fill: "none", "stroke-width": 1.2, opacity: 0.75 });
      p.style.stroke = VERB_COLOUR[n.kind] ?? "var(--ui-muted)";
      svg.append(p);
      const name = api.world.entities.get(n.id)?.raw.name ?? n.id;
      const via = n.via ? api.world.entities.get(n.via)?.raw.name : null;
      const t = el("text", { x: isLeft ? 92 : W - 92, y: y + 4, "text-anchor": isLeft ? "end" : "start", class: "bow-name", tabindex: 0 }, short(name));
      t.append(el("title", {}, `${verb(n)} ${name}${via ? ` (${via})` : ""}${n.label ? `: ${n.label}` : ""}`));
      t.addEventListener("click", () => api.select({ type: "entity", id: n.id }));
      t.addEventListener("keydown", (e) => (e as KeyboardEvent).key === "Enter" && api.select({ type: "entity", id: n.id }));
      svg.append(t);
    });
  side(left, true);
  side(right, false);
  svg.append(el("rect", { x: box.x, y: cy - 13, width: box.w, height: 26, rx: 5, class: "bow-self" }));
  svg.append(el("text", { x: box.x + box.w / 2, y: cy + 4, "text-anchor": "middle", class: "bow-self-name" }, entity.raw.name.length > 9 ? `${entity.raw.name.slice(0, 8)}…` : entity.raw.name));
  return svg;
}

panelSections.register("relationships", (target, api) => {
  if (target.type !== "entity") return null;
  const list = neighbours(api.world, target.entity.id);
  if (!list.length) return null;
  const byVerb = new Map<string, Neighbour[]>();
  for (const n of list) byVerb.set(verb(n), [...(byVerb.get(verb(n)) ?? []), n]);
  const kinds = [...new Set(list.map((n) => n.kind))];
  const hidden = list.filter((n) => !n.out).length > BOW_SIDE || list.filter((n) => n.out).length > BOW_SIDE;
  // The same links as words, grouped by verb: for a screen reader, and for what the drawing leaves out.
  const words = h(
    "div",
    { class: "link-groups" },
    [...byVerb].map(([v, items]) =>
      h(
        "div",
        { class: "link-group" },
        h("span", { class: "hint" }, `${capital(v)} `, h("b", {}, String(items.length))),
        h(
          "div",
          { class: "chips" },
          items.map((n) => {
            const via = n.via ? api.world.entities.get(n.via)?.raw.name : null;
            return chip(`${api.world.entities.get(n.id)?.raw.name ?? n.id}${via ? ` · ${via}` : ""}`, n.label ?? undefined, () => api.select({ type: "entity", id: n.id }));
          }),
        ),
      ),
    ),
  );
  return titled(
    "Connected to",
    bowtie(api, target.entity, list),
    h(
      "p",
      { class: "hint bow-key" },
      kinds.map((k) => h("span", {}, h("i", { style: `background:${VERB_COLOUR[k] ?? "var(--ui-muted)"}` }), k.replace(/_/g, " "))),
      " · left reaches it, right it reaches",
    ),
    h("details", { class: "link-list", ...(hidden ? { open: "" } : {}) } as never, h("summary", {}, hidden ? "All of them, as a list" : "As a list"), words),
  );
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
    { class: "panel-section" },
    groups.length
      ? titled("Part of", h("div", { class: "chips" }, groups.map((g) => chip(`${kindWords(g.raw.kind)}: ${g.raw.name}`, g.raw.summary ?? undefined, () => api.select({ type: "group", id: g.id })))))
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

/** Sections in reading order: header first, then by place, then the role's picks first within a place. */
function panelOrder(entries: [string, PanelSection][], api: Api): [string, PanelSection][] {
  const placed = [...panelPlaces.keys()];
  const first = panelFirst.names(api).filter((name) => name !== "header");
  const rank = (name: string, i: number) => {
    if (name === "header") return -1e9;
    const lens = first.indexOf(name);
    const place = placed.indexOf(name);
    return (lens >= 0 ? -1e6 + lens : 0) + (place >= 0 ? place : placed.length + i);
  };
  return entries
    .map((e, i) => ({ e, r: rank(e[0], i) }))
    .sort((a, b) => a.r - b.r)
    .map(({ e }) => e);
}

const WIDTH_KEY = "codeatlas.panelWidth";
const MIN_W = 300;
const MAX_W = 680;

/**
 * The left edge: drag to widen the panel. The width is remembered in this browser. Listens on
 * the panel itself, once, because the panel's contents are rebuilt while live data arrives.
 */
function edgeDrag(root: HTMLElement): void {
  if (root.dataset.edge) return;
  root.dataset.edge = "1";
  const atEdge = (e: PointerEvent) => e.clientX - root.getBoundingClientRect().left < 7;
  let drag: { x: number; w: number } | null = null;
  root.addEventListener("pointermove", (e) => {
    if (drag) {
      const w = Math.max(MIN_W, Math.min(MAX_W, Math.round(drag.w + (drag.x - e.clientX))));
      document.documentElement.style.setProperty("--panel-w", `${w}px`);
    } else root.classList.toggle("at-edge", atEdge(e));
  });
  root.addEventListener("pointerleave", () => drag || root.classList.remove("at-edge"));
  root.addEventListener("pointerdown", (e) => {
    if (!atEdge(e)) return;
    e.preventDefault();
    root.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, w: root.getBoundingClientRect().width };
  });
  root.addEventListener("pointerup", () => {
    if (!drag) return;
    drag = null;
    try {
      localStorage.setItem(WIDTH_KEY, document.documentElement.style.getPropertyValue("--panel-w"));
    } catch {
      /* private mode: the width lasts until reload */
    }
  });
}

/**
 * Open the panel on a tab. Call before selecting, so the render the selection causes lands on
 * it; call `settle` after the store flushes in case nothing re-rendered (same thing, panel open).
 */
export const tabRequest = {
  ask(tab: Exclude<PanelTab, "top">): void {
    panelView.want = tab;
  },
  settle(api: Api): void {
    if (!panelView.want) return;
    const root = document.querySelector<HTMLElement>(".panel");
    if (root && !root.hidden) renderPanel(root, api);
  },
};

/**
 * Bring the panel up to date after a change. Whether it shows is settled now, because the map is
 * framed around it. Its contents are built once the map has been drawn (see later.ts): building
 * them was the dearest part of most clicks, and the map is what the click was on.
 */
export function refreshPanel(root: HTMLElement, api: Api, liveOnly = false): void {
  // Live data alone does not rebuild the panel under the reader's pointer or keyboard focus: a button
  // rebuilt twice a second is gone before it can be clicked. The first tick after they leave catches up.
  if (liveOnly && !root.hidden && (root.matches(":hover") || root.contains(document.activeElement))) return;
  const target = panelTarget(api);
  root.hidden = !target || !api.store.state.panel;
  if (root.hidden || !target) return notLater(PANEL_JOB);
  // Another thing was picked: what the panel says is about the old one, so it is emptied for the frame in between.
  if (root.dataset.key !== keyOf(target) && root.childElementCount) root.replaceChildren();
  later(PANEL_JOB, () => renderPanel(root, api));
}
const PANEL_JOB = "details panel";

/** Build the panel's contents now. Used for a change made inside the panel itself. */
export function renderPanel(root: HTMLElement, api: Api): void {
  notLater(PANEL_JOB);
  const target = panelTarget(api);
  root.hidden = !target || !api.store.state.panel;
  if (root.hidden || !target) return;
  if (!document.documentElement.style.getPropertyValue("--panel-w")) {
    try {
      const saved = localStorage.getItem(WIDTH_KEY);
      if (saved) document.documentElement.style.setProperty("--panel-w", saved);
    } catch {
      /* no storage */
    }
  }
  const key = keyOf(target);
  const same = root.dataset.key === key;
  const scroll = scrollOf(root);
  const built = panelOrder(panelSections.entries(), api)
    .map(([name, section]) => ({ name, el: section(target, api) }))
    .filter((s): s is { name: string; el: HTMLElement } => s.el != null);
  for (const s of built) s.el.dataset.section = s.name;
  const close = h("button", { class: "ghost close", "aria-label": "Close details", title: "Close (Esc)", onclick: () => api.store.set({ panel: false }) }, "×");
  let body: HTMLElement[];
  if (target.type !== "entity") {
    body = built.map((s) => s.el);
  } else {
    const top = built.filter((s) => tabOf(s.name) === "top");
    const tabs = panelTabs.map(([id, label]) => ({ id, label, sections: built.filter((s) => tabOf(s.name) === id) })).filter((t) => t.sections.length);
    if (panelView.want) {
      panelView.tab = panelView.want;
      panelView.want = null;
    } else if (!same) {
      // A new selection: start on the tab the reader's role cares about, else stay on the last one.
      const lens = panelFirst.names(api).find((n) => built.some((s) => s.name === n));
      if (lens && tabOf(lens) !== "top") panelView.tab = tabOf(lens) as typeof panelView.tab;
    }
    const active = tabs.find((t) => t.id === panelView.tab) ?? tabs[0];
    const bar =
      tabs.length > 1
        ? h(
            "div",
            { class: "panel-tabs", role: "tablist" },
            tabs.map((t) =>
              h(
                "button",
                {
                  role: "tab",
                  "aria-selected": String(t === active),
                  title: t.sections.some((s) => s.el.dataset.flag) ? "Something here needs a look" : undefined,
                  onclick: () => {
                    panelView.tab = t.id;
                    renderPanel(root, api);
                  },
                } as never,
                t.label,
                t.sections.some((s) => s.el.dataset.flag) && h("span", { class: "flag" }, " ⚑"),
              ),
            ),
          )
        : null;
    body = [...top.map((s) => s.el), ...(bar ? [bar] : []), ...(active ? active.sections.map((s) => s.el) : [])];
  }
  // The pin (trail and name) must be a child of the scrolling panel to stay put while it scrolls.
  const pin = body[0]?.querySelector<HTMLElement>(":scope > .panel-pin");
  if (pin) body.unshift(pin);
  // Live data re-renders the panel every few seconds: keep what the reader unfolded.
  const open = same ? openDetails(root) : new Set<string>();
  edgeDrag(root);
  root.replaceChildren(close, ...body);
  if (open.size) for (const d of detailsOf(root)) if (open.has(d.key)) d.el.open = true;
  scrollBack(root, same ? scroll : 0);
  root.dataset.key = key;
}

/** Each <details> in the panel, named by its section and place in it, so it can be found again after a render. */
function detailsOf(root: HTMLElement): { key: string; el: HTMLDetailsElement }[] {
  const seen = new Map<string, number>();
  return [...root.querySelectorAll("details")].map((el) => {
    const section = el.closest<HTMLElement>("[data-section]")?.dataset.section ?? "";
    const n = seen.get(section) ?? 0;
    seen.set(section, n + 1);
    return { key: `${section}:${el.dataset.home ?? n}`, el };
  });
}

function openDetails(root: HTMLElement): Set<string> {
  return new Set(detailsOf(root).filter((d) => d.el.open).map((d) => d.key));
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
