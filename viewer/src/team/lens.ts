// Role lenses: the same map, started from where each role starts.
//
// A lens is a starting view, never a wall. Picking one sets what colours the
// scene, which layers are on, a filter, how far it is opened, plain or code
// labels, which panel sections come first, and the questions that role asks
// first. Everything stays reachable, and any control still changes the view.
//
// Lenses come from the vocabulary packs (13 in core) and from the atlas, where
// a team's own lens starts `from` a pack lens and changes what it needs. The
// reader is asked once which role fits, the answer is remembered in the
// browser, and `role=` in the address carries it in a shared link.
import type { World } from "../atlas/world";
import type { Api } from "../ui/api";
import { bar, barTrays } from "../ui/answers";
import { add, clear, h } from "../ui/dom";
import { isEmbedded } from "../ui/embed";
import { panelFirst } from "../ui/panel";
import { sceneNames } from "../view/compose";
import { emptyLine, facet, populated } from "../view/facets";
import { layers } from "../view/layers";
import type { ViewState } from "../view/state";
import type { LensDef } from "../vocab/vocab";
import { knowledge } from "./knowledge";
import { hasTeams } from "./model";
import { plainName } from "./terms";

export type ResolvedLens = LensDef & { id: string; name: string };

/** Question-led primary viewpoints (ISO 42010 / Round 22 Phase H): core lenses kept as aliases. */
export const VIEWPOINTS: Record<string, { label: string; summary: string }> = {
  newcomer: { label: "New here", summary: "Where to start, main areas, and who to ask." },
  programmer: { label: "Build or contribute", summary: "Where code goes, dependencies, and homes." },
  designer: { label: "Design and assets", summary: "UI surfaces, assets, and where new files go." },
  qa: { label: "Test and verify", summary: "Untested parts, verification links, and test suites." },
  ops: { label: "Run in production", summary: "Runtime services, stores, owners, and live load." },
  security: { label: "Review security", summary: "Sensitive data by rank, entry points, and decisions." },
  product: { label: "Explain the system", summary: "High-level overview, plain names, and team ownership." },
  data: { label: "Find data and stores", summary: "Datastores, tables, readers, and writers." },
};

const viewpointTitle = (lens: ResolvedLens): string => VIEWPOINTS[lens.id]?.label ?? lens.name;

const STORE_ROLE = "codeatlas.role";
const STORE_ASKED = "codeatlas.role-asked";

/** Every lens this atlas offers, by id: the packs', then the atlas's own built on them. */
export function lensesOf(api: Pick<Api, "vocab" | "world">): Map<string, ResolvedLens> {
  const out = new Map<string, ResolvedLens>();
  for (const [id, lens] of api.vocab.lenses()) out.set(id, { ...lens, id, name: lens.name ?? id });
  for (const lens of knowledge(api.world).lenses as LensDef[]) {
    if (!lens.id) continue;
    const base = lens.from ? out.get(lens.from) : undefined;
    const given = Object.fromEntries(Object.entries(lens).filter(([, v]) => v != null)) as LensDef;
    out.set(lens.id, { ...base, ...given, id: lens.id, name: lens.name ?? base?.name ?? lens.id });
  }
  return out;
}

export function currentLens(api: Pick<Api, "vocab" | "world" | "store">): ResolvedLens | null {
  const id = api.store.state.role;
  return id ? (lensesOf(api).get(id) ?? null) : null;
}

/** What a lens sets. Everything else (the selection, a trace, the camera) it leaves alone. */
type Before = Pick<ViewState, "open" | "tierCap" | "colorBy" | "sizeBy" | "filter">;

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
  const lens = id ? lensesOf(api).get(id) : undefined;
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
    before = { open: new Set(state.open), tierCap: state.tierCap, colorBy: state.colorBy, sizeBy: state.sizeBy, filter: state.filter };
    if (!state.role) turned = { on: new Set(), off: new Set() };
  }
  const base = before;
  // The reader's own layers: what is on, less what the lens on screen turned on, plus what it turned off.
  const own = new Set(state.show);
  for (const name of turned.on) own.delete(name);
  for (const name of turned.off) own.add(name);
  const depth = (n: number | null | undefined) => (n == null ? { open: new Set(base.open), tierCap: base.tierCap } : {});
  if (!lens) {
    api.store.set({ role: null, colorBy: base.colorBy, sizeBy: base.sizeBy, filter: base.filter, show: own, ...depth(null) });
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
    show,
    ...depth(lens.depth),
  });
  api.store.flush();
  if (lens.depth != null) api.explodeTo(lens.depth);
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
  const top = world.roots.flatMap((r) => world.entities.get(r)?.children ?? [])[0] ?? world.roots[0];
  const name = (id: string | undefined) => (id ? world.entities.get(id)?.raw.name : undefined);
  const recipe = k.guides.find((g) => g.kind === "recipe");
  const pick =
    /go\?$/i.test(question) ? k.homes[0]?.for
    : /mean\?$/i.test(question) ? k.terms[0]?.term
    : /^how do i add/i.test(question) ? (recipe?.name.replace(/^(add|make|create)\s+(an?\s+)?/i, "") ?? k.homes[0]?.for)
    : name(top);
  return pick ? question.replace("…", pick) : question;
}

/** The lenses of the atlas on screen, kept for the scene, which has no vocabulary to look them up in. */
let known = new Map<string, ResolvedLens>();

// Plain labels: the team's word in place of the code's name, where one term names it.
sceneNames.push((world, id, state) => (state.role && known.get(state.role)?.labels === "plain" ? plainName(world, id) : null));

panelFirst.names = (api) => currentLens(api)?.panels ?? [];

/** The first time the map asks, it asks short: six broad roles (UI study round 13, pick 12C). */
let firstAsk = false;
const BROAD: [string, string, string][] = [
  ["Build it", "Programmer, contributor", "programmer"],
  ["Lead it", "Architect, lead", "lead"],
  ["Design it", "UI, art, audio, levels", "designer"],
  ["Test and run it", "QA, DevOps, SRE, security", "qa"],
  ["Explain it", "Product, writer, support", "product"],
  ["New here", "Where to start and who to ask", "newcomer"],
];

function fillShortAsk(api: Api, tray: HTMLElement, close: () => void): void {
  const have = lensesOf(api);
  const broad = BROAD.filter(([, , id]) => have.has(id));
  add(
    tray,
    h("h3", {}, "What are you here to do?"),
    h("p", { class: "hint" }, "Sets a viewpoint: colour, layers, and starter questions without moving parts. Change it anytime from Viewpoint in the bar."),
    h("div", { class: "role-list role-short" },
      broad.map(([name, who, id]) => h("button", { class: "role", onclick: () => ((firstAsk = false), applyLens(api, id), close()) }, h("strong", {}, name), h("span", { class: "muted" }, who))),
    ),
    h("div", { class: "role-skip" },
      h("button", { class: "ghost", onclick: () => ((firstAsk = false), clear(tray), fillRoles(api, tray, close)) }, `All viewpoints (${have.size})`),
      h("button", { class: "primary", onclick: () => ((firstAsk = false), applyLens(api, null), close()) }, "Just show me the map"),
    ),
  );
}

function fillRoles(api: Api, tray: HTMLElement, close: () => void): void {
  const lenses = [...lensesOf(api).values()];
  const now = currentLens(api);
  if (firstAsk && !now) return fillShortAsk(api, tray, close);
  const questions = (now?.questions ?? []).map((q) => fillQuestion(api.world, q));
  const primary = lenses.filter((l) => Boolean(VIEWPOINTS[l.id]) || !["lead", "artist", "writer", "support", "contributor"].includes(l.id));
  const secondary = lenses.filter((l) => !primary.includes(l));
  const card = (lens: ResolvedLens, title = viewpointTitle(lens), summary = VIEWPOINTS[lens.id]?.summary ?? lens.summary) =>
    h(
      "button",
      { class: "role", "aria-pressed": String(now?.id === lens.id), onclick: () => (applyLens(api, lens.id), close()) },
      h("strong", {}, title),
      summary && h("span", { class: "muted" }, summary),
    );
  const moreDetails =
    secondary.length > 0
      ? h(
          "details",
          { class: "role-more" },
          h("summary", {}, `More viewpoints (${secondary.length})`),
          h("div", { class: "role-list" }, secondary.map((lens) => card(lens, lens.name, lens.summary))),
        )
      : null;
  if (moreDetails && now && secondary.some((s) => s.id === now.id)) (moreDetails as HTMLDetailsElement).open = true;
  add(
    tray,
    now &&
      questions.length > 0 &&
      h(
        "section",
        { class: "role-questions" },
        h("h3", {}, `${viewpointTitle(now)}: ask`),
        h("div", { class: "chips" }, questions.map((q) => h("button", { class: "chip", onclick: () => (close(), bar.find(q)) }, q))),
      ),
    h("h3", {}, now ? "Switch viewpoint" : "What brings you here?"),
    h("p", { class: "hint" }, "A viewpoint highlights what answers a question — colours, layers, and labels — while keeping every part in its fixed place."),
    h(
      "div",
      { class: "role-list" },
      primary.map((lens) => card(lens)),
      h("button", { class: "role", "aria-pressed": String(!now), onclick: () => (applyLens(api, null), close()) }, h("strong", {}, "Just looking"), h("span", { class: "muted" }, "No viewpoint: the map as drawn.")),
    ),
    moreDetails,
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
  title: "Choose a viewpoint: test, run, secure, build, explain, or explore data",
  available: (api) => api.vocab.lenses().size > 0 || knowledge(api.world).lenses.length > 0,
  fill: fillRoles,
});

/** Remember this atlas's lenses for the scene's labels. */
export function knowLenses(api: Pick<Api, "vocab" | "world">): void {
  known = lensesOf(api);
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
      h("button", { class: "ghost small role-offer-pick", onclick: () => (chip.remove(), (firstAsk = true), bar.openTray("role")) }, "What brings you here? Pick a viewpoint ›"),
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
