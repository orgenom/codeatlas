// Homes: where each kind of thing goes and how it is named.
//
//   layer   "Where things go": a lit slot on top of each place that is a home,
//           green when the files there follow it, amber when some do not
//   panel   "Where things go" for a selected place: the pattern to copy, the
//           limits, an example, who to ask, the recipe, and the files that
//           break it, each with why
//
// The slot is data like everything else drawn: it names its home, so hovering
// says what goes there and clicking opens the answer.
import type { Api } from "../ui/api";
import { describers } from "../ui/describe";
import { h, pathText } from "../ui/dom";
import { glanceFlags } from "../ui/glance";
import { panelSections, tabRequest } from "../ui/panel";
import { layers, type FrameExtra } from "../view/layers";
import { nearestVisible } from "../view/visible";
import { storyDock } from "../story/dock";
import { teams } from "./model";
import { broken, healthText, homePattern, homesIn, knowledge, STATUS, type HomeNode, type Status } from "./knowledge";

const WHY: Record<string, string> = {
  folder: "in another folder",
  name: "named differently",
  format: "another format",
  size: "too big",
};

/** Why a file breaks a home, in words: "too big (20 KB > 8 KB)". */
export function whyText(reason: string): string {
  const [word, ...rest] = reason.split(" ");
  const base = WHY[word ?? ""] ?? reason;
  return rest.length && WHY[word ?? ""] ? `${base} (${rest.join(" ")})` : base;
}

const statusOf = (home: HomeNode): Status => (home.status as Status | undefined) ?? "proposed";

layers.register("homes", {
  label: "Where things go",
  meaning: "A lit slot on each place the team keeps one kind of thing. Amber when some files there break its naming or limits.",
  available: (world) => knowledge(world).homes.length > 0,
  compose({ world, visible, boxes, tokens, solid }) {
    const extras: FrameExtra[] = [];
    const stacked = new Map<string, number>();
    for (const home of knowledge(world).homes) {
      if (!home.entity) continue;
      const at = nearestVisible(world, visible, home.entity);
      const box = at ? boxes.get(at) : undefined;
      if (!at || !box) continue;
      const n = stacked.get(at) ?? 0;
      stacked.set(at, n + 1);
      const proposed = statusOf(home) === "proposed";
      const color = broken(home) > 0 ? (tokens.warn ?? "#ffc857") : (tokens.good ?? "#4fd18b");
      const [w, , d] = box.size;
      const lift = box.size[1] / 2 + 0.18 + n * 0.22;
      extras.push({
        kind: "box",
        key: `home:${home.id}`,
        ref: { type: "home", id: home.id, part: "slot" },
        center: [box.center[0], box.center[1] + lift, box.center[2]],
        size: [Math.max(0.6, w * 0.72), 0.12, Math.max(0.6, d * 0.72)],
        color,
        opacity: solid && !solid.has(at) ? 0.18 : proposed ? 0.45 : 0.8,
      });
    }
    return { extras };
  },
});

function find(api: Api, id: string): HomeNode | undefined {
  return knowledge(api.world).homes.find((h) => h.id === id);
}

/** Select the place a home is in and bring its answer into view. */
export function showHome(api: Api, home: HomeNode): void {
  if (!home.entity || !api.world.entities.has(home.entity)) return;
  tabRequest.ask("work");
  api.reveal(home.entity);
  api.store.set({ panel: true });
  api.store.flush();
  tabRequest.settle(api);
  const el = document.querySelector<HTMLElement>(`[data-home="${CSS.escape(home.id)}"]`);
  if (el instanceof HTMLDetailsElement) el.open = true;
  el?.scrollIntoView({ block: "center" });
  el?.classList.add("is-pointed");
  window.setTimeout(() => el?.classList.remove("is-pointed"), 2400);
}

export function openRecipe(home: HomeNode): void {
  if (home.recipe) storyDock()?.open(`guide:${home.recipe}`);
}

describers.register("home.slot", {
  card(ref, api) {
    const home = find(api, ref.id);
    if (!home) return null;
    const rows = [{ label: "Pattern", value: homePattern(home) }];
    const health = healthText(home);
    if (health) rows.push({ label: "Health", value: health });
    if (home.limits?.max_kb != null) rows.push({ label: "At most", value: `${home.limits.max_kb} KB` });
    rows.push({ label: "Status", value: STATUS[statusOf(home)].label });
    return { title: `Where a new ${home.for} goes`, kind: "home", text: home.summary ?? undefined, rows, hint: "Click for the whole answer" };
  },
  click(ref, api) {
    const home = find(api, ref.id);
    if (home) showHome(api, home);
  },
  actions(ref, api) {
    const home = find(api, ref.id);
    if (!home) return [];
    return [
      { label: "Show the answer", run: () => showHome(api, home) },
      { label: "Copy the pattern", run: () => void copy(api, homePattern(home)) },
      ...(home.recipe ? [{ label: "Follow the recipe", hint: "Step by step, in the Stories dock.", run: () => openRecipe(home) }] : []),
    ];
  },
});

async function copy(api: Api, text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    api.notify("Copied.");
  } catch {
    api.notify(text);
  }
}

/** One home's answer: place, name, limits, example, who to ask, recipe, health. */
export function homeCard(api: Api, home: HomeNode): HTMLElement {
  const owner = home.owner ? (teams(api.world).get(home.owner) ?? { id: home.owner, name: home.owner }) : null;
  const status = statusOf(home);
  const outliers = home.health?.outliers ?? [];
  const why = (home.health?.why ?? {}) as Record<string, string>;
  return h(
    "div",
    { class: "home", "data-home": home.id },
    h(
      "div",
      { class: "home-head" },
      h("strong", {}, home.for),
      h("span", { class: `chip origin origin-${status}`, title: STATUS[status].meaning }, STATUS[status].label),
    ),
    home.summary && h("p", { class: "hint" }, home.summary),
    h(
      "div",
      { class: "command" },
      h("span", { class: "kind" }, "Put it"),
      pathText(homePattern(home)),
      h("button", { class: "ghost small", title: "Copy", onclick: () => void copy(api, homePattern(home)) }, "copy"),
    ),
    home.limits?.max_kb != null && h("div", { class: "command" }, h("span", { class: "kind" }, "Limit"), h("span", {}, `at most ${home.limits.max_kb} KB`)),
    home.formats?.length ? h("div", { class: "command" }, h("span", { class: "kind" }, "Format"), h("span", {}, home.formats.join(", "))) : null,
    home.example && h("div", { class: "command" }, h("span", { class: "kind" }, "Like"), pathText(home.example)),
    owner && h("div", { class: "command" }, h("span", { class: "kind" }, "Ask"), h("span", {}, [owner.name, owner.contact].filter(Boolean).join(", "))),
    home.recipe && h("button", { class: "ghost small", title: "Step through it in the Stories dock", onclick: () => openRecipe(home) }, "▶ Follow the recipe"),
    home.health &&
      h(
        "div",
        { class: `home-health${outliers.length ? " is-broken" : ""}` },
        h("span", { class: "meter" }, h("i", { style: `width:${home.health.files ? Math.round((home.health.follow / home.health.files) * 100) : 100}%` })),
        h("span", {}, healthText(home) ?? "No files yet"),
      ),
    outliers.length > 0 &&
      h(
        "details",
        { class: "home-outliers" },
        h("summary", {}, `${broken(home)} that do not`),
        h("ul", {}, outliers.slice(0, 12).map((path) => h("li", {}, pathText(path), " ", h("span", { class: "muted" }, whyText(why[path] ?? ""))))),
      ),
  );
}

/**
 * One home as one line: what it is for, the path pattern and how many files
 * follow it. Opening the line shows the rest of the card: the summary, limits,
 * an example, who to ask, the recipe and the files that break it.
 */
export function homeLine(api: Api, home: HomeNode): HTMLElement {
  const off = broken(home);
  const health = home.health?.files ? `${home.health.follow}/${home.health.files}` : null;
  return h(
    "details",
    { class: `home-line${off ? " is-broken" : ""}`, "data-home": home.id },
    h(
      "summary",
      { title: healthText(home) ?? undefined },
      h("span", { class: "home-for" }, home.for),
      health && h("span", { class: "home-count" }, `${health} ${off ? "⚑" : "✓"}`),
      pathText(homePattern(home)),
    ),
    homeCard(api, home),
  );
}

panelSections.registerAfter("run-it", "homes", (target, api) => {
  if (target.type !== "entity") return null;
  const found = homesIn(api.world, target.entity.id);
  if (!found.length) return null;
  const section = h("section", { class: "panel-section team-section" }, h("h3", {}, "Where things go"), h("div", { class: "home-lines" }, found.map((home) => homeLine(api, home))));
  if (found.some((home) => broken(home) > 0)) section.dataset.flag = "homes";
  return section;
});

glanceFlags.register("homes", (entity, api) => {
  const off = homesIn(api.world, entity.id).reduce((n, home) => n + broken(home), 0);
  return off ? { text: `${off} ${off === 1 ? "file breaks" : "files break"} a rule`, section: "homes" } : null;
});
