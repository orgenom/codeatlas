// What each drawn thing says and does. Every DataRef the scene can pick has an
// entry here, keyed by its type and part, that answers three questions:
//
//   card     what the hover card shows: what it is, and the values it encodes
//   click    what a click does
//   open     what a double click does
//   actions  what the right-click menu offers
//   verb     what a click will do, said before it (ui/affordance.ts)
//
// Entries are a registry, so a plugin that draws a new kind of part describes
// it the same way the core does.
import type { DataRef } from "../scene/dataref";
import { Registry } from "../registry";
import { counts } from "../view/facets";
import { flowsOnBelts } from "../view/marks";
import { storyDock } from "../story/dock";
import { registerFigures } from "../story/figures";
import { flowsIn, storiesOf } from "../story/model";
import { opensTo } from "../xray/styles";
import { DETAILS_KEY } from "../keys";
import type { Api } from "./api";
import { kindWords } from "./words";

export interface Card {
  title: string;
  /** A short word for what kind of thing this is. */
  kind: string;
  text?: string;
  /** Channel readouts: "Height · Lines of code · 1,240". */
  rows?: { label: string; value: string }[];
  /** What a click will do, when that is not obvious. */
  hint?: string;
  /**
   * Onward moves, as buttons along the card's foot: "Go to grafana". The card goes when one is pressed.
   * `key` is printed on the button and presses it while the card is up ("E"). One marked `details` is the
   * card's way into the panel: it takes the place of the plain Details button, under that name and key D.
   */
  buttons?: { label: string; run(): void; hint?: string; key?: string; details?: boolean }[];
  /** Warnings, said in a strip under the head, each with a fix to copy when there is one (ui/cardLook.ts adds two more). */
  notices?: Notice[];
  /** The colour edge and icon, when the default for the kind of ref does not fit (ui/cardLook.ts cardFamilies). */
  family?: { colour: string; icon: string };
}

export interface Notice {
  /** Says the same thing twice only once. */
  id: string;
  text: string;
  tone?: "info" | "warn" | "bad";
  /** Text the strip's Copy button puts on the clipboard: a command that fixes it. */
  copy?: string;
  copyLabel?: string;
}

export interface Action {
  label: string;
  hint?: string;
  run(): void;
  /** The heading it sits under in a menu. Consecutive actions with one group share one heading. */
  group?: string;
  /** Its shortcut, shown on the right: "X", "Double-click". */
  key?: string;
  /** A folded list: the menu shows this one row with a count, and opens the list in its place. */
  sub?: Action[];
}

export interface Describer {
  card(ref: DataRef, api: Api): Card | null;
  click(ref: DataRef, api: Api): void;
  open?(ref: DataRef, api: Api): void;
  actions?(ref: DataRef, api: Api): Action[];
  /**
   * The chip at the pointer before a click: "Click · read the note". Null says a click here does
   * nothing new (the pointer stays an arrow). Undefined, or leaving it out, gives the default (ui/affordance.ts).
   */
  verb?(ref: DataRef, api: Api): string | null | undefined;
  /**
   * A click on this spot while it is inside the opened (X-rayed) part. The card shows either way and the
   * part stays selected (pick 4B), so most spots need nothing here. Leave it out to only show the card.
   */
  clickInside?(ref: DataRef, api: Api): void;
}

export const describers = new Registry<Describer>("describer");

export function describer(ref: DataRef): Describer | undefined {
  return describers.get(`${ref.type}.${ref.part}`) ?? describers.get(ref.type);
}

/**
 * Wrap a registered describer so its card gains rows, leaving click, open and
 * the menu as they were. How a structure or a plugin adds to a card the core
 * already shows, without replacing it.
 */
export function extendCard(key: string, more: (ref: DataRef, api: Api, card: Card) => Card): void {
  const base = describers.get(key);
  if (!base) return;
  describers.register(key, {
    ...base,
    card: (ref, api) => {
      const card = base.card(ref, api);
      return card ? more(ref, api, card) : card;
    },
  });
}

const name = (api: Api, id: string) => api.world.entities.get(id)?.raw.name ?? id;
/** Leave the opened part, then do something: the onward moves on a card inside an X-ray. */
const leaving = (api: Api, then: () => void) => () => {
  if (api.store.state.xray) api.xray(null);
  then();
};
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
const CHANNEL: Record<string, string> = { height: "Height", color: "Colour", base: "Base", width: "Width", depth: "Depth" };

/** Play a flow from one of its steps. */
function playFrom(api: Api, flow: string, step: number): void {
  api.startFlow(flow);
  api.store.flush();
  api.setStep(step);
}

function flowActions(api: Api, flows: { id: string; step?: number }[]): Action[] {
  return flows.slice(0, 10).map(({ id, step }) => {
    const flow = api.world.flows.find((f) => f.id === id);
    return { label: `▶ ${flow?.raw.name ?? id}`, hint: flow?.raw.trigger, run: () => (step ? playFrom(api, id, step) : api.startFlow(id)) };
  });
}

/** A folded row for many flows: "Play a flow ▸ 10". One flow stays a row of its own. */
function playRow(flows: Action[], group: string): Action[] {
  if (flows.length <= 1) return flows.map((f) => ({ ...f, group }));
  return [{ label: "Play a flow", group, run: () => {}, sub: flows }];
}

// Grouped, with the traces and the flows folded (UI study round 13, pick 6B): seven short rows, not seventeen.
function entityActions(ref: DataRef, api: Api): Action[] {
  const entity = api.world.entities.get(ref.id);
  if (!entity) return [];
  const { state } = api.store;
  const canOpen = entity.children.length > 0 || Boolean(entity.raw.child_atlas);
  const flows = api.world.flows.filter((f) => f.steps.some((s) => s.at === ref.id || api.world.isAncestor(ref.id, s.at)));
  return [
    // Double-click opens (and flies in) but never closes, so only Open names it.
    ...(canOpen ? [{ label: state.open.has(ref.id) ? "Close" : "Open", group: "Look", ...(state.open.has(ref.id) ? {} : { key: "Double-click" }), run: () => void api.toggleOpen(ref.id) }] : []),
    state.xray === ref.id
      ? { label: "Put back together", group: "Look", key: "X", hint: "Esc or X", run: () => api.xray(null) }
      : { label: "X-ray", group: "Look", key: "X", hint: "Pull it apart into its files and symbols (X).", run: () => api.xray(ref.id) },
    { label: "Centre", group: "Look", run: () => api.reveal(ref.id) },
    {
      label: "Trace",
      group: "Narrow",
      run: () => {},
      sub: [
        { label: "Trace what this feeds", hint: "Follow links downstream, as far as they go.", run: () => api.store.set({ trace: { id: ref.id, dir: "down", hops: 0 } }) },
        { label: "Trace what feeds this", hint: "Follow links upstream, as far as they go.", run: () => api.store.set({ trace: { id: ref.id, dir: "up", hops: 0 } }) },
      ],
    },
    { label: "Isolate", group: "Narrow", hint: "Everything outside it turns to glass.", run: () => api.store.set({ filter: `in:${ref.id}`, selection: null, trace: null }) },
    ...playRow(flowActions(api, flows.map((f) => ({ id: f.id }))), "Read"),
    { label: "Copy link", group: "Share", hint: "A link to this view with this selected.", run: () => api.copyLink({ type: "entity", id: ref.id }) },
  ];
}

/**
 * Double-click (camera pick 9C): a closed container opens and the camera flies
 * in so all of it is in view; an open one is flown to and stays open. A station
 * with nothing inside opens into its X-ray instead, which frames it the same way.
 */
async function openAndFly(id: string, api: Api): Promise<void> {
  const entity = api.world.entities.get(id);
  if (!entity) return;
  // Nothing inside: the double-click does not pretend (pick 14C). The card says so instead (app.ts).
  if (!opensTo(api.world, id)) return;
  if (!entity.children.length && !entity.raw.child_atlas) {
    api.xray(api.store.state.xray === id ? null : id);
    return;
  }
  // A long thin container (the kernel's include/, 146 by 8) would open into slivers nobody can point at.
  // Its contents lift into a tray above the board instead, the way a part's lid comes off (pick 13C).
  if (!api.store.state.open.has(id) && longAndThin(api, id)) {
    api.xray(id);
    return;
  }
  if (!api.store.state.open.has(id)) await api.toggleOpen(id);
  api.diveTo?.(id);
}

/** How oblong a closed container may be drawn and still open in place. */
export const OPEN_IN_PLACE = { oblong: 6 };

function longAndThin(api: Api, id: string): boolean {
  const node = api.frame()?.nodes.find((n) => n.id === id);
  if (!node) return false;
  const [w, , d] = node.size;
  return Math.max(w, d) / Math.max(0.01, Math.min(w, d)) >= OPEN_IN_PLACE.oblong;
}

/** "Nothing inside: a person", and who it talks to, for a part that has nothing to open (pick 14C). */
function nothingInside(ref: DataRef, api: Api, card: Card): Card {
  const entity = api.world.entities.get(ref.id)!;
  const uses = new Set<string>();
  const usedBy = new Set<string>();
  for (const rel of api.world.relationshipsOf(ref.id)) {
    if (rel.from === ref.id && rel.to !== ref.id) uses.add(name(api, rel.to));
    if (rel.to === ref.id && rel.from !== ref.id) usedBy.add(name(api, rel.from));
  }
  const list = (names: Set<string>) => [...names].slice(0, 4).join(", ") + (names.size > 4 ? ` and ${names.size - 4} more` : "");
  const kind = kindWords(entity.raw.kind);
  return {
    ...card,
    rows: [
      { label: "Inside", value: `nothing: ${/^[aeiou]/i.test(kind) ? "an" : "a"} ${kind}` },
      ...(uses.size ? [{ label: "Uses", value: list(uses) }] : []),
      ...(usedBy.size ? [{ label: "Used by", value: list(usedBy) }] : []),
      ...(card.rows ?? []),
    ],
  };
}

describers.register("entity", {
  card(ref, api) {
    const entity = api.world.entities.get(ref.id);
    if (!entity) return null;
    const rows = api.frame()?.encoding.channels(ref.id).map((c) => ({ label: `${CHANNEL[c.channel] ?? c.channel} · ${c.label}`, value: c.value })) ?? [];
    const c = counts(api.world).get(ref.id);
    if (c?.notes) rows.push({ label: "Notes", value: [...c.byAspect].map(([aspect, n]) => `${n} ${aspect}`).join(", ") });
    const card: Card = { title: entity.raw.name, kind: kindWords(entity.raw.kind), text: entity.raw.summary ?? undefined, rows };
    return opensTo(api.world, ref.id) ? card : nothingInside(ref, api, card);
  },
  click: (ref, api) => api.select({ type: "entity", id: ref.id }),
  open: (ref, api) => void openAndFly(ref.id, api),
  actions: entityActions,
});

describers.register("entity.badge", {
  card(ref, api) {
    const entity = api.world.entities.get(ref.id);
    if (!entity) return null;
    const kinds = new Map<string, number>();
    for (const id of api.world.descendants(ref.id)) {
      const kind = api.world.entities.get(id)!.raw.kind;
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    const inside = [...kinds].sort((a, b) => b[1] - a[1]).map(([kind, n]) => plural(n, kind)).join(", ");
    return {
      title: entity.raw.name,
      kind: "inside",
      text: inside || (entity.raw.child_atlas ? "A separate atlas, loaded when opened." : undefined),
      hint: "Click to open",
    };
  },
  click: (ref, api) => void api.toggleOpen(ref.id),
  open: (ref, api) => void openAndFly(ref.id, api),
  actions: entityActions,
});

// A note's square: the card is the note, whole, with its sources (pick 6C). The panel is one button away.
describers.register("entity.pip", {
  card(ref, api) {
    const entity = api.world.entities.get(ref.id);
    const note = entity?.raw.notes?.[ref.index ?? -1];
    if (!entity || !note) return null;
    const sources = (note.evidence ?? []).map((e) => `${e.path}${e.lines ? `:${e.lines[0]}` : ""}`);
    return {
      title: entity.raw.name,
      kind: `${note.aspect} note`,
      text: note.text,
      rows: sources.length
        ? sources.slice(0, 4).map((source, i) => ({ label: i ? "" : sources.length > 1 ? "Sources" : "Source", value: source })).concat(sources.length > 4 ? [{ label: "", value: `and ${sources.length - 4} more` }] : [])
        : [{ label: "Sources", value: "none cited: inferred" }],
      // The way into the panel is the note itself, opened there (part card pick 3B): one button, not two.
      buttons: [{ label: "Details", details: true, hint: "Open this note in the details", run: () => api.showNote(ref.id, ref.index ?? 0) }],
    };
  },
  click: (ref, api) => api.select({ type: "entity", id: ref.id }),
  open: (ref, api) => api.showNote(ref.id, ref.index ?? 0),
  actions: entityActions,
  verb: () => "Click · read the note",
});

// The tab beside it that opens the part's details (part card pick 13B): what the details key does, said on the part.
describers.register("entity.details", {
  card: () => null,
  click: (ref, api) => api.store.set({ selection: { type: "entity", id: ref.id }, panel: true }),
  clickInside: (ref, api) => api.store.set({ selection: { type: "entity", id: ref.id }, panel: true }),
  verb: () => `Click · its details (${DETAILS_KEY.label})`,
});

// The tab on an opened part's lid that puts it back together (pick 9B).
describers.register("entity.close", {
  card: () => null,
  click: (_ref, api) => api.xray(null),
  clickInside: (_ref, api) => api.xray(null),
  verb: () => "Click · put it back together (Esc)",
});

/** The flows that use a belt as drawn, by flow id, with the first step of each. */
function beltFlows(api: Api, key: string): { id: string; step: number }[] {
  const frame = api.frame();
  if (!frame) return [];
  const seen = new Map<string, number>();
  for (const use of flowsOnBelts(api.world, frame.bundles, frame.visible).get(key) ?? []) {
    if (!seen.has(use.flow)) seen.set(use.flow, use.step);
  }
  return [...seen].map(([id, step]) => ({ id, step }));
}

function edgeActions(ref: DataRef, api: Api): Action[] {
  const bundle = api.frame()?.bundles.find((b) => b.key === ref.id);
  if (!bundle) return [];
  return [
    { label: "Show its links", group: "Look", run: () => api.select({ type: "edge", key: ref.id }) },
    { label: `Go to ${name(api, bundle.a)}`, group: "Go", run: () => api.reveal(bundle.a) },
    { label: `Go to ${name(api, bundle.b)}`, group: "Go", run: () => api.reveal(bundle.b) },
    { label: `Trace what ${name(api, bundle.b)} feeds`, group: "Narrow", run: () => api.store.set({ trace: { id: bundle.b, dir: "down", hops: 0 } }) },
    ...playRow(flowActions(api, beltFlows(api, ref.id)), "Read"),
  ];
}

/** Inside an opened part a gold pad stands for a link: the far end and the way there (pick 5B). */
function padFar(ref: DataRef, api: Api): { far: string; out: boolean } | null {
  const xray = api.store.state.xray;
  const bundle = xray ? api.frame()?.bundles.find((b) => b.key === ref.id) : undefined;
  if (!xray || !bundle) return null;
  const mine = (id: string) => id === xray || api.world.isAncestor(xray, id);
  if (mine(bundle.a) && !mine(bundle.b)) return { far: bundle.b, out: true };
  if (mine(bundle.b) && !mine(bundle.a)) return { far: bundle.a, out: false };
  return null;
}

describers.register("edge", {
  verb(ref, api) {
    const pad = padFar(ref, api);
    return pad ? `Click · the link ${pad.out ? "to" : "from"} ${name(api, pad.far)}` : undefined;
  },
  clickInside(ref, api) {
    const pad = padFar(ref, api);
    if (pad) api.highlight([{ id: pad.far, role: pad.out ? "uses" : "usedBy" }]);
  },
  card(ref, api) {
    const bundle = api.frame()?.bundles.find((b) => b.key === ref.id);
    if (!bundle) return null;
    const rels = bundle.rels.map((i) => api.world.relationships[i]!);
    const labels = [...new Set(rels.map((r) => r.raw.label ?? r.raw.summary).filter((t): t is string => Boolean(t)))];
    const flows = beltFlows(api, ref.id);
    const cited = rels.reduce((n, r) => n + (r.raw.evidence?.length ?? 0), 0);
    const pad = padFar(ref, api);
    return {
      title: `${name(api, bundle.a)} → ${name(api, bundle.b)}`,
      kind: bundle.kind.replace("_", " "),
      text: labels.slice(0, 3).join(" · ") + (labels.length > 3 ? ` · and ${labels.length - 3} more` : ""),
      rows: [
        { label: "Width · Links", value: String(rels.length) },
        { label: "Crates · Flows", value: flows.length ? String(flows.length) : "none recorded" },
        { label: cited ? "Evidence" : "See-through · Evidence", value: cited ? plural(cited, "source pointer") : "inferred" },
      ],
      ...(pad
        ? {
            buttons: [
              { label: `Go to ${name(api, pad.far)}`, key: "G", run: leaving(api, () => api.reveal(pad.far)) },
              { label: "Show the link", run: leaving(api, () => api.select({ type: "edge", key: ref.id })) },
            ],
          }
        : {}),
    };
  },
  click: (ref, api) => api.select({ type: "edge", key: ref.id }),
  actions: edgeActions,
});

// A trunk: the stretch several belts of one look share. Its width is how many ride it.
describers.register("edge.trunk", {
  card(ref, api) {
    const frame = api.frame();
    const trunk = frame?.trunks.find((t) => t.key === ref.id);
    if (!frame || !trunk) return null;
    const bundles = trunk.edges.map((k) => frame.bundles.find((b) => b.key === k)).filter((b) => b !== undefined);
    const kind = bundles[0]?.kind.replace("_", " ") ?? "link";
    const shown = bundles.slice(0, 4).map((b) => `${name(api, b.a)} → ${name(api, b.b)}`);
    return {
      title: `${plural(bundles.length, "belt")} share this stretch`,
      kind: `${kind} trunk`,
      text: shown.join(" · ") + (bundles.length > 4 ? ` · and ${bundles.length - 4} more` : ""),
      rows: [
        { label: "Width · Belts riding it", value: String(bundles.length) },
        { label: "Splits", value: String(trunk.ends.reduce((n, e) => n + e.split.length, 0)) },
      ],
      hint: "Click to show the links riding it",
    };
  },
  click(ref, api) {
    const trunk = api.frame()?.trunks.find((t) => t.key === ref.id);
    if (trunk?.edges[0]) api.select({ type: "edge", key: trunk.edges[0] });
  },
  actions(ref, api) {
    const trunk = api.frame()?.trunks.find((t) => t.key === ref.id);
    return (trunk?.edges ?? []).slice(0, 8).flatMap((key) => {
      const bundle = api.frame()?.bundles.find((b) => b.key === key);
      return bundle ? [{ label: `Show ${name(api, bundle.a)} → ${name(api, bundle.b)}`, run: () => api.select({ type: "edge", key }) }] : [];
    });
  },
});

describers.register("edge.load", {
  card(ref, api) {
    const bundle = api.frame()?.bundles.find((b) => b.key === ref.id);
    if (!bundle) return null;
    const edge = api.frame()?.edges.find((e) => e.key === ref.id);
    const flow = String(edge?.look.params.flow ?? "forward");
    return {
      title: `${name(api, bundle.a)} → ${name(api, bundle.b)}`,
      kind: "traffic",
      text: flow === "both" ? "Requests and answers both ride this belt." : "Requests ride this belt the way it points.",
      rows: [{ label: "Loads and speed · Call rate", value: String(edge?.look.params.flow_speed ?? 1) }],
    };
  },
  click: (ref, api) => api.select({ type: "edge", key: ref.id }),
  actions: edgeActions,
});

describers.register("edge.spark", {
  card(ref, api) {
    const bundle = api.frame()?.bundles.find((b) => b.key === ref.id);
    if (!bundle) return null;
    const edge = api.frame()?.edges.find((e) => e.key === ref.id);
    return {
      title: `${name(api, bundle.a)} → ${name(api, bundle.b)}`,
      kind: "publishes",
      text: "Each spark is something published across the boundary.",
      rows: [{ label: "Sparks · Publish rate", value: `${edge?.look.params.rate ?? 0} a second` }],
    };
  },
  click: (ref, api) => api.select({ type: "edge", key: ref.id }),
  actions: edgeActions,
});

describers.register("edge.port", {
  card(ref, api) {
    const bundle = api.frame()?.bundles.find((b) => b.key === ref.id);
    if (!bundle) return null;
    const out = ref.end === "a";
    const n = plural(bundle.rels.length, `${bundle.kind.replace("_", " ")} link`);
    return {
      title: name(api, out ? bundle.a : bundle.b),
      kind: out ? "way out" : "way in",
      text: out ? `${n} to ${name(api, bundle.b)}` : `${n} from ${name(api, bundle.a)}`,
      rows: [{ label: "Size · Links", value: String(bundle.rels.length) }],
    };
  },
  click: (ref, api) => api.select({ type: "edge", key: ref.id }),
  open(ref, api) {
    const bundle = api.frame()?.bundles.find((b) => b.key === ref.id);
    if (bundle) api.reveal(ref.end === "a" ? bundle.b : bundle.a); // Follow the belt to its other end.
  },
  actions: edgeActions,
});

function stepCard(api: Api, flowId: string, index: number, kind: string, hint: string): Card | null {
  const flow = api.world.flows.find((f) => f.id === flowId);
  const step = flow?.steps[index - 1];
  if (!flow || !step) return null;
  return {
    title: flow.raw.name,
    kind,
    text: step.raw.caption,
    rows: [
      { label: "Step", value: `${index} of ${flow.steps.length}` },
      ...(step.raw.condition ? [{ label: "Only when", value: step.raw.condition }] : []),
    ],
    hint,
  };
}

describers.register("edge.crate", {
  card: (ref, api) => stepCard(api, ref.flow!, ref.index ?? 1, "flow", "Click to play from here"),
  click: (ref, api) => playFrom(api, ref.flow!, ref.index ?? 1),
  actions: (ref, api) => [...flowActions(api, [{ id: ref.flow!, step: ref.index }]), ...edgeActions(ref, api)],
});

describers.register("step", {
  card: (ref, api) => stepCard(api, ref.id, ref.index ?? 1, ref.part === "gate" ? "condition" : "current step", ref.part === "gate" ? "Click to go to this step" : "Click for its notes and sources"),
  click(ref, api) {
    if (api.store.state.flow?.id === ref.id && api.store.state.flow.step === ref.index) api.store.set({ panel: true, selection: null });
    else playFrom(api, ref.id, ref.index ?? 1);
  },
  actions: (ref, api) => flowActions(api, [{ id: ref.id, step: ref.index }]),
});

describers.register("group", {
  card(ref, api) {
    const group = api.world.groups.get(ref.id);
    if (!group) return null;
    return {
      title: group.raw.name,
      kind: kindWords(group.raw.kind),
      text: group.raw.summary ?? undefined,
      rows: [{ label: "Members", value: String(group.members.length) }],
    };
  },
  click: (ref, api) => api.select({ type: "group", id: ref.id }),
  actions(ref, api) {
    const group = api.world.groups.get(ref.id);
    if (!group) return [];
    const { lenses } = api.store.state;
    return [
      { label: "Show its members", run: () => api.select({ type: "group", id: ref.id }) },
      { label: "Isolate", run: () => api.store.set({ filter: `group=${ref.id}`, selection: null, trace: null }) },
      {
        label: lenses.has(group.raw.kind) ? `Hide every ${group.raw.kind}` : `Show every ${group.raw.kind}`,
        run: () => {
          const next = new Set(lenses);
          if (!next.delete(group.raw.kind)) next.add(group.raw.kind);
          api.store.set({ lenses: next });
        },
      },
    ];
  },
});

/** The flows that begin at a start marker, which may stand for starts inside a closed container. */
function startFlows(api: Api, id: string): { id: string }[] {
  return api.world.flows.filter((f) => f.steps[0] && (f.steps[0].at === id || api.world.isAncestor(id, f.steps[0].at))).map((f) => ({ id: f.id }));
}

/** The stories that pass through a start: the ones playing a flow that begins there. Each opens in the Stories dock. */
function startStories(api: Api, id: string): Action[] {
  const begins = new Set(startFlows(api, id).map((f) => f.id));
  return storiesOf(api.world)
    .filter((story) => flowsIn(story).some((f) => begins.has(f.id)))
    .map((story) => ({ label: `◆ ${story.name}`, hint: story.summary ?? story.actor ?? undefined, run: () => storyDock()?.open(story.id) }));
}

describers.register("start", {
  card(ref, api) {
    const flows = startFlows(api, ref.id);
    const stories = startStories(api, ref.id);
    const names = [...stories.map((s) => s.label), ...flows.map((f) => api.world.flows.find((x) => x.id === f.id)!.raw.name)];
    return {
      title: name(api, ref.id),
      kind: "start",
      text: names.length ? names.slice(0, 4).join(" · ") + (names.length > 4 ? ` · and ${names.length - 4} more` : "") : "Nothing feeds this, so reading starts here.",
      rows: [
        ...(stories.length ? [{ label: "Stories through here", value: String(stories.length) }] : []),
        ...(flows.length ? [{ label: "Flows that begin here", value: String(flows.length) }] : []),
      ],
      hint: names.length === 1 ? "Click to play it" : names.length ? "Click to choose a story or a flow" : undefined,
    };
  },
  click(ref, api) {
    const flows = startFlows(api, ref.id);
    const stories = startStories(api, ref.id);
    // The choice comes up where the reader clicked: stories first, then the single flows.
    if (stories.length + flows.length > 1) api.menu([...stories, ...flowActions(api, flows)]);
    else if (flows.length) api.startFlow(flows[0]!.id);
    else api.select({ type: "entity", id: ref.id });
  },
  actions: (ref, api) => [...startStories(api, ref.id), ...flowActions(api, startFlows(api, ref.id)), ...entityActions({ type: "entity", id: ref.id }, api)],
});

// The little person standing where each story begins (story/figures.ts).
registerFigures(describers);
