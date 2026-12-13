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
import { facet } from "../view/facets";
import { layers } from "../view/layers";
import { DEFAULT_SHOW } from "../view/state";
import type { LensDef } from "../vocab/vocab";
import { knowledge } from "./knowledge";
import { hasTeams } from "./model";
import { plainName } from "./terms";

export type ResolvedLens = LensDef & { id: string; name: string };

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

/** Look through a lens, or through none. */
export function applyLens(api: Api, id: string | null): void {
  const lens = id ? lensesOf(api).get(id) : undefined;
  const world = api.world;
  try {
    if (id) localStorage.setItem(STORE_ROLE, id);
    else localStorage.removeItem(STORE_ROLE);
  } catch {
    // Storage may be off; the role still holds for this visit.
  }
  if (!lens) {
    api.store.set({ role: null, colorBy: "atlas", sizeBy: "atlas", filter: "", show: new Set(DEFAULT_SHOW) });
    return;
  }
  const usable = (name: string) => layers.get(name)?.available(world) ?? false;
  const show = new Set([...DEFAULT_SHOW, ...(lens.show ?? []).filter(usable)]);
  for (const name of lens.hide ?? []) show.delete(name);
  api.store.set({
    role: lens.id,
    colorBy: lens.colour && facet(world, lens.colour) ? lens.colour : "atlas",
    sizeBy: lens.height && facet(world, lens.height) ? lens.height : "atlas",
    filter: lens.filter && matchesSomething(world, lens.filter) ? lens.filter : "",
    show,
    selection: null,
    trace: null,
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
    h("h3", {}, "What brings you here?"),
    h("p", { class: "hint" }, "Sets the colours, layers and first questions. Change it any time from Role in the bar."),
    h("div", { class: "role-list role-short" },
      broad.map(([name, who, id]) => h("button", { class: "role", onclick: () => ((firstAsk = false), applyLens(api, id), close()) }, h("strong", {}, name), h("span", { class: "muted" }, who))),
    ),
    h("div", { class: "role-skip" },
      h("button", { class: "ghost", onclick: () => ((firstAsk = false), clear(tray), fillRoles(api, tray, close)) }, `More roles (${have.size})`),
      h("button", { class: "primary", onclick: () => ((firstAsk = false), applyLens(api, null), close()) }, "Just show me the map"),
    ),
  );
}

function fillRoles(api: Api, tray: HTMLElement, close: () => void): void {
  const lenses = [...lensesOf(api).values()];
  const now = currentLens(api);
  if (firstAsk && !now) return fillShortAsk(api, tray, close);
  const questions = (now?.questions ?? []).map((q) => fillQuestion(api.world, q));
  add(
    tray,
    now &&
      questions.length > 0 &&
      h(
        "section",
        { class: "role-questions" },
        h("h3", {}, `${now.name}: ask`),
        h("div", { class: "chips" }, questions.map((q) => h("button", { class: "chip", onclick: () => (close(), bar.find(q)) }, q))),
      ),
    h("h3", {}, now ? "Look as someone else" : "Which of these fits you best?"),
    h("p", { class: "hint" }, "A role sets a starting view: colours, layers, labels and the questions that role asks first. Everything stays reachable."),
    h(
      "div",
      { class: "role-list" },
      lenses.map((lens) =>
        h(
          "button",
          { class: "role", "aria-pressed": String(now?.id === lens.id), onclick: () => (applyLens(api, lens.id), close()) },
          h("strong", {}, lens.name),
          lens.summary && h("span", { class: "muted" }, lens.summary),
        ),
      ),
      h("button", { class: "role", "aria-pressed": String(!now), onclick: () => (applyLens(api, null), close()) }, h("strong", {}, "Just looking"), h("span", { class: "muted" }, "No role: the map as the atlas draws it.")),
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
    return now ? `Role: ${now.name}` : "Role";
  },
  title: "Look as a role: a designer, QA, ops, a newcomer... and the questions they ask",
  available: (api) => api.vocab.lenses().size > 0 || knowledge(api.world).lenses.length > 0,
  fill: fillRoles,
});

/** Remember this atlas's lenses for the scene's labels. */
export function knowLenses(api: Pick<Api, "vocab" | "world">): void {
  known = lensesOf(api);
}

/** On load: take the role from the link or the last visit, or ask once. */
export function mountRoles(api: Api, fromLink: boolean): void {
  knowLenses(api);
  if (fromLink) return; // A shared link says exactly what to show.
  if (isEmbedded(location.href)) return; // A map embedded in another page shows the map alone.
  let remembered: string | null = null;
  let asked = false;
  try {
    remembered = localStorage.getItem(STORE_ROLE);
    asked = localStorage.getItem(STORE_ASKED) != null;
  } catch {
    asked = true;
  }
  if (remembered && lensesOf(api).has(remembered)) {
    applyLens(api, remembered);
    return;
  }
  if (!asked && teamAware(api.world)) {
    try {
      localStorage.setItem(STORE_ASKED, "1");
    } catch {
      // Then it may ask again next time.
    }
    firstAsk = true;
    window.setTimeout(() => bar.openTray("role"), 600);
  }
}
