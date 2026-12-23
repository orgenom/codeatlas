// Viewpoints: one question asked of the same map ("What runs, and what talks to what?").
//
// A viewpoint is a starting view, never a wall. Picking one sets what colours the
// scene, which links are bright and which quiet, which things are always named,
// which layers and boundaries are on, a filter, how far it is opened, plain or code
// labels, which panel sections come first, and the questions it asks first. It never
// changes a shape, a size, a position or a link's pattern, so switching viewpoint
// moves nothing (the channel budget, round 22 research, report 11 §2.10.a).
// Everything stays reachable, and any control still changes the view.
//
// Viewpoints come from the vocabulary packs (seven in core, named by their question,
// with job titles only as examples) and from the atlas, where a team's own lens starts
// `from` a pack one and changes what it needs. The pick is remembered in the browser,
// and `viewpoint=` (or the older `role=`) in the address carries it in a shared link.
// In code a viewpoint is still a "lens" and the state key is still `role`.
import type { World } from "../atlas/world";
import type { Api } from "../ui/api";
import { bar, barTrays } from "../ui/answers";
import { add, h } from "../ui/dom";
import { isEmbedded } from "../ui/embed";
import { panelFirst } from "../ui/panel";
import { emphasisHooks, sceneNames, type Emphasis } from "../view/compose";
import { dominant, emptyLine, facet, populated } from "../view/facets";
import { matchFilter } from "../view/filter";
import { layers } from "../view/layers";
import type { ViewState } from "../view/state";
import type { LensDef } from "../vocab/vocab";
import { knowledge } from "./knowledge";
import { hasTeams } from "./model";
import { canonicalLens } from "./lensAlias";
import { plainName } from "./terms";
import { UI } from "../ui/uiLook";

export type ResolvedLens = LensDef & { id: string; name: string };

const viewpointTitle = (lens: ResolvedLens): string => lens.name;

const STORE_ROLE = "codeatlas.role";
const STORE_ASKED = "codeatlas.role-asked";

/** Every lens this atlas offers, by id: the packs', then the atlas's own built on them. */
export function lensesOf(api: Pick<Api, "vocab" | "world">): Map<string, ResolvedLens> {
  const out = new Map<string, ResolvedLens>();
  for (const [id, lens] of api.vocab.lenses()) out.set(id, { ...lens, id, name: lens.name ?? id });
  for (const lens of knowledge(api.world).lenses as LensDef[]) {
    if (!lens.id) continue;
    const base = lens.from ? out.get(canonicalLens(lens.from)) : undefined;
    const given = Object.fromEntries(Object.entries(lens).filter(([, v]) => v != null)) as LensDef;
    out.set(lens.id, { ...base, ...given, id: lens.id, name: lens.name ?? base?.name ?? lens.id });
  }
  return out;
}

export function currentLens(api: Pick<Api, "vocab" | "world" | "store">): ResolvedLens | null {
  const id = api.store.state.role;
  return id ? (lensesOf(api).get(id) ?? lensesOf(api).get(canonicalLens(id)) ?? null) : null;
}

/** What a lens sets. Everything else (the selection, a trace, the camera) it leaves alone. */
type Before = Pick<ViewState, "open" | "tierCap" | "colorBy" | "sizeBy" | "filter" | "lenses">;

/**
 * The view from before the first lens: each lens starts from it, so a lens looks the same whichever came before,
 * and "Just looking" puts it back. Kept with the layers the lens on screen turned on and off, so the reader's own
 * layers survive a switch.
 */
let before: Before | null = null;
let turned = { on: new Set<string>(), off: new Set<string>() };

/** Forget the view from before any lens: a new atlas starts clean. */
export function forgetLens(): void {
  before = null;
  turned = { on: new Set(), off: new Set() };
}

/**
 * Look through a lens, or through none. A lens is absolute for what it sets (colour, height, filter, layers it adds
 * or hides, depth) and neutral for the rest: what it does not set is as it was before any lens. A colour or height
 * nothing in the map has is not used, and the reader is told so in plain words.
 */
export function applyLens(api: Api, id: string | null, options: { remember?: boolean } = {}): void {
  const all = id ? lensesOf(api) : null;
  const lens = id ? (all!.get(id) ?? all!.get(canonicalLens(id))) : undefined;
  const world = api.world;
  const state = api.store.state;
  if (options.remember !== false) {
    try {
      if (lens) localStorage.setItem(STORE_ROLE, lens.id);
      else localStorage.removeItem(STORE_ROLE);
    } catch {
      // Storage may be off; the role still holds for this visit.
    }
  }
  if (!state.role || !before) {
    before = { open: new Set(state.open), tierCap: state.tierCap, colorBy: state.colorBy, sizeBy: state.sizeBy, filter: state.filter, lenses: new Set(state.lenses) };
    if (!state.role) turned = { on: new Set(), off: new Set() };
  }
  const base = before;
  // The reader's own layers: what is on, less what the lens on screen turned on, plus what it turned off.
  const own = new Set(state.show);
  for (const name of turned.on) own.delete(name);
  for (const name of turned.off) own.add(name);
  const depth = (n: number | null | undefined) => (n == null ? { open: new Set(base.open), tierCap: base.tierCap } : {});
  if (!lens) {
    api.store.set({ role: null, colorBy: base.colorBy, sizeBy: base.sizeBy, filter: base.filter, lenses: new Set(base.lenses), show: own, ...depth(null) });
    api.store.flush();
    forgetLens();
    return;
  }
  const usable = (name: string) => layers.get(name)?.available(world) ?? false;
  const show = new Set(own);
  turned = { on: new Set(), off: new Set() };
  for (const name of (lens.show ?? []).filter(usable)) if (!show.has(name)) (show.add(name), turned.on.add(name));
  for (const name of lens.hide ?? []) if (show.delete(name)) turned.off.add(name);
  const channel = (name: string | null | undefined, fallback: string) => {
    if (!name || !facet(world, name)) return fallback;
    // One team looking after nearly everything would paint the map one colour: the map's own colours say more.
    if (dominant(world, name)) return fallback;
    if (populated(world, name)) return name;
    api.notify(emptyLine(world, name));
    return fallback;
  };
  api.store.set({
    role: lens.id,
    colorBy: channel(lens.colour, base.colorBy),
    // Channel budget: a viewpoint never changes shape, position, size, or link pattern.
    sizeBy: base.sizeBy,
    filter: lens.filter && matchesSomething(world, lens.filter) ? lens.filter : base.filter,
    // Boundaries the viewpoint asks for, on top of the reader's own; only kinds this map has.
    lenses: new Set([...base.lenses, ...(lens.bounds ?? []).filter((kind) => world.groupKinds().includes(kind))]),
    show,
    ...depth(lens.depth),
  });
  api.store.flush();
  // The camera stays: a viewpoint promises that nothing moves, and its own tray is still over the map here.
  if (lens.depth != null) api.explodeTo(lens.depth, { still: true });
  if (lens.start && world.entities.has(lens.start)) api.reveal(lens.start);
}

/** A lens filter for a kind the atlas has none of would turn everything to glass. */
function matchesSomething(world: World, filter: string): boolean {
  const kind = /kind:([\w:-]+)/.exec(filter)?.[1];
  return !kind || [...world.entities.values()].some((e) => e.raw.kind.includes(kind));
}

/** A question with its gap filled from this atlas, so a click gives a real answer: "Where does … go?" → "Where does icon go?". */
export function fillQuestion(world: World, question: string): string {
  if (!question.includes("…")) return question;
  const k = knowledge(world);
  const name = (id: string | undefined) => (id ? world.entities.get(id)?.raw.name : undefined);
  const recipe = k.guides.find((g) => g.kind === "recipe");
  const pick =
    /go\?$/i.test(question) ? k.homes[0]?.for
    : /mean\?$/i.test(question) ? k.terms[0]?.term
    : /^how do i add/i.test(question) ? (recipe?.name.replace(/^(add|make|create)\s+(an?\s+)?/i, "") ?? k.homes[0]?.for)
    : name(worthAsking(world, /goes down\?$/i.test(question)));
  return pick ? question.replace("…", pick) : question;
}

/** The part a sample question is about: the busiest one with a name of its own, or the most used store or service. */
function worthAsking(world: World, runs: boolean): string | undefined {
  return world.keep(`worth-asking-${runs}`, () => {
    const names = new Map<string, number>();
    for (const e of world.entities.values()) names.set(e.raw.name, (names.get(e.raw.name) ?? 0) + 1);
    // A link counts for the part it touches and for what holds it, as in the answers.
    const links = new Map<string, number>();
    for (const r of world.relationships) for (const id of runs ? [r.to] : [r.from, r.to]) for (const at of [id, ...world.ancestors(id)]) links.set(at, (links.get(at) ?? 0) + 1);
    const kinds = runs ? ["datastore", "external_service"] : ["package", "module"];
    const fits = [...world.entities.values()].filter((e) => kinds.includes(e.raw.kind) && names.get(e.raw.name) === 1);
    return fits.sort((a, b) => (links.get(b.id) ?? 0) - (links.get(a.id) ?? 0) || a.id.length - b.id.length)[0]?.id ?? world.roots[0];
  });
}

/** The lenses of the atlas on screen, kept for the scene, which has no vocabulary to look them up in. */
let known = new Map<string, ResolvedLens>();

// Plain labels: the team's word in place of the code's name, where one term names it.
sceneNames.push((world, id, state) => (state.role && known.get(state.role)?.labels === "plain" ? plainName(world, id) : null));

panelFirst.names = (api) => currentLens(api)?.panels ?? [];

/**
 * Why a viewpoint has nothing to show on this map, or null when it has: its colour has values, or one of its
 * names or its filter matches something. Shown on its card, which stays (disabled) or goes (UI knob
 * `unavailable`), rather than offering a view that turns the map grey (round 22 research, report 15 D6).
 */
export function unanswered(world: World, lens: LensDef): string | null {
  const colour = lens.colour && facet(world, lens.colour) ? populated(world, lens.colour) : false;
  const named = (lens.names ?? []).some((q) => (matchFilter(world, q)?.size ?? 0) > 0);
  const filtered = lens.filter ? matchesSomething(world, lens.filter) : false;
  if (colour || named || filtered) return null;
  if (!lens.colour && !lens.names?.length && !lens.filter) return null;
  return lens.empty ?? (lens.colour ? emptyLine(world, lens.colour) : "Nothing in this map answers it.");
}

/** How many things on this map answer a viewpoint: what its names or filter match, or what its colour has a value for. */
export function answers(world: World, lens: LensDef): number {
  const ids = new Set<string>();
  for (const q of lens.names ?? []) for (const id of matchFilter(world, q) ?? []) ids.add(id);
  if (lens.filter) for (const id of matchFilter(world, lens.filter) ?? []) ids.add(id);
  if (!ids.size && lens.colour) {
    const f = facet(world, lens.colour);
    if (f) for (const e of world.entities.values()) if (f.value(e, world) != null) ids.add(e.id);
  }
  return ids.size;
}

/**
 * A viewpoint's card: its short name, its question, who it is for; greyed with the reason when the map cannot
 * answer it. UI knobs `unavailable` and `cards` (ui/uiLook.ts) choose how much it says and how it looks.
 */
function viewpointCard(api: Api, lens: ResolvedLens, now: ResolvedLens | null, close: () => void): { el: HTMLElement; empty: boolean } | null {
  const reason = UI.unavailable === "show" ? null : unanswered(api.world, lens);
  if (reason && UI.unavailable === "hide") return null;
  const greyed = reason != null && UI.unavailable !== "note";
  const [question, ...rest] = (lens.summary ?? "").split(/(?<=\?)\s+/);
  const n = UI.cards === "count" && !reason ? answers(api.world, lens) : 0;
  const el = h(
    "button",
    {
      class: "role",
      "aria-pressed": String(now?.id === lens.id),
      disabled: greyed ? true : undefined,
      title: reason ?? (UI.cards === "chips" ? lens.summary : undefined),
      onclick: () => (applyLens(api, lens.id), close()),
    },
    h("strong", {}, viewpointTitle(lens), n > 0 && h("span", { class: "role-count" }, String(n))),
    question && h("span", { class: "role-question" }, question),
    reason
      ? h("span", { class: `muted role-why${greyed ? "" : " role-note"}` }, greyed ? reason : "Nothing here yet")
      : rest.length > 0 && h("span", { class: "muted role-for" }, rest.join(" ")),
  );
  return { el, empty: reason != null };
}

function fillRoles(api: Api, tray: HTMLElement, close: () => void): void {
  const lenses = [...lensesOf(api).values()];
  const now = currentLens(api);
  const questions = (now?.questions ?? []).map((q) => fillQuestion(api.world, q)).filter((q) => !q.includes("…"));
  const cards = lenses.map((lens) => viewpointCard(api, lens, now, close)).filter((c) => c != null);
  // `last`: the ones this map cannot answer go after the rest.
  if (UI.unavailable === "last") cards.sort((a, b) => Number(a.empty) - Number(b.empty));
  add(
    tray,
    h("h3", {}, "Viewpoint"),
    h("p", { class: "hint" }, "Each asks one question of the map. It changes colours, which links stand out and what is named; nothing moves."),
    h(
      "div",
      { class: "role-list" },
      cards.map((c) => c.el),
      h("button", { class: "role", "aria-pressed": String(!now), onclick: () => (applyLens(api, null), close()) }, h("strong", {}, "Just looking"), h("span", { class: "muted role-for" }, "The map as drawn.")),
    ),
    now &&
      questions.length > 0 &&
      h(
        "section",
        { class: "role-questions" },
        h("h3", {}, `Ask (${viewpointTitle(now)})`),
        h("div", { class: "chips" }, questions.map((q) => h("button", { class: "chip", onclick: () => (close(), bar.find(q)) }, q))),
      ),
  );
}

/** Worth asking about roles: the atlas knows something about the team. */
function teamAware(world: World): boolean {
  const k = knowledge(world);
  return hasTeams(world) || k.homes.length > 0 || k.terms.length > 0 || k.guides.length > 0;
}

barTrays.register("role", {
  label: (api) => {
    const now = currentLens(api);
    return now ? `Viewpoint: ${viewpointTitle(now)}` : "Viewpoint";
  },
  title: "Viewpoint: ask the map one question, such as what runs or where sensitive data is",
  available: (api) => api.vocab.lenses().size > 0 || knowledge(api.world).lenses.length > 0,
  fill: fillRoles,
});

/** What the viewpoint on screen stresses, worked out once per world and viewpoint. */
let stressed: { world: World; id: string; emphasis: Emphasis } | null = null;
emphasisHooks.push((world, state) => {
  const lens = state.role ? (known.get(state.role) ?? known.get(canonicalLens(state.role))) : undefined;
  if (!lens || (!lens.links && !lens.names?.length)) return null;
  if (stressed?.world === world && stressed.id === lens.id) return stressed.emphasis;
  const bright = new Set(lens.links?.bright ?? []);
  const dim = new Set(lens.links?.dim ?? []);
  const named = new Set<string>();
  for (const query of lens.names ?? []) for (const id of matchFilter(world, query) ?? []) named.add(id);
  // With bright kinds given and no dim ones, every other kind is quieter.
  const quietRest = bright.size > 0 && dim.size === 0;
  const emphasis: Emphasis = {
    link: (kind) => (bright.has(kind) ? "bright" : dim.has(kind) || quietRest ? "dim" : null),
    named,
  };
  stressed = { world, id: lens.id, emphasis };
  return emphasis;
});

/** Remember this atlas's lenses for the scene's labels. */
export function knowLenses(api: Pick<Api, "vocab" | "world">): void {
  known = lensesOf(api);
  stressed = null;
}

/** What the address said on load: its `role=`, and whether it held any other view state (a selection, a filter...). */
export interface LinkRole {
  role: string | null;
  steered: boolean;
}

/**
 * What to do with the role on load. A link wins over the last visit: any view state in it keeps the remembered
 * role out (a shared selection or filter is never wiped). `role=` alone looks through that lens fully, in a
 * full page and an embed alike. A `role=` with more view state keeps the role's labels and panel order, and the
 * rest exactly as the link has it. With no link, the remembered role, or, once, an offer to pick one.
 */
export function rolePlan(link: LinkRole, known: (id: string) => boolean, remembered: string | null, embedded: boolean): { apply: string | null; drop: boolean; offer: boolean } {
  if (link.role) return known(link.role) ? { apply: link.steered ? null : link.role, drop: false, offer: false } : { apply: null, drop: true, offer: false };
  if (link.steered || embedded) return { apply: null, drop: false, offer: false };
  if (remembered && known(remembered)) return { apply: remembered, drop: false, offer: false };
  return { apply: null, drop: false, offer: true };
}

/** On load: take the role from the link or the last visit, or offer to pick one once the reader has started looking. */
export function mountRoles(api: Api, root: HTMLElement, link: LinkRole): void {
  knowLenses(api);
  forgetLens();
  let remembered: string | null = null;
  let asked = false;
  try {
    remembered = localStorage.getItem(STORE_ROLE);
    asked = localStorage.getItem(STORE_ASKED) != null;
  } catch {
    asked = true;
  }
  const lenses = lensesOf(api);
  // An old id (a link's `role=lead`, a pick remembered before the seven viewpoints) stands for the one it joined.
  const resolve = (id: string | null) => (id == null || lenses.has(id) ? id : canonicalLens(id));
  link = { ...link, role: resolve(link.role) };
  remembered = resolve(remembered);
  const plan = rolePlan(link, (id) => lenses.has(id), remembered, isEmbedded(location.href));
  if (plan.drop) api.store.set({ role: null });
  if (plan.apply) applyLens(api, plan.apply, { remember: plan.apply === remembered });
  if (plan.offer && !asked && teamAware(api.world)) offerRoles(api, root);
}

/**
 * The first visit's offer: a small chip by the bar, shown only after the reader's first click, drag, scroll or key,
 * so it never covers the map as it opens. It opens nothing by itself; × puts it away for good.
 */
function offerRoles(api: Api, root: HTMLElement): void {
  root.querySelector(".role-offer")?.remove();
  const started = new AbortController();
  const show = () => {
    started.abort();
    try {
      localStorage.setItem(STORE_ASKED, "1");
    } catch {
      // Then it may offer again next time.
    }
    const chip = h(
      "div",
      { class: "role-offer surface", role: "status" },
      h("button", { class: "ghost small role-offer-pick", onclick: () => (chip.remove(), bar.openTray("role")) }, "Here to answer a question? Pick a viewpoint ›"),
      h("button", { class: "ghost small", "aria-label": "No thanks", title: "No thanks: Viewpoint in the bar is always there", onclick: () => chip.remove() }, "×"),
    );
    root.append(chip);
    // Picking a role any other way answers it too.
    const off = api.store.subscribe((state, changed) => {
      if (changed.has("role") && state.role) (chip.remove(), off());
    });
  };
  for (const type of ["pointerdown", "wheel", "keydown"] as const) window.addEventListener(type, show, { once: true, passive: true, signal: started.signal });
}
