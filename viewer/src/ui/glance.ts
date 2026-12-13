// The glance: up to four small tiles under the panel's header that answer
// "is it busy, is it healthy, is it changing" before anything is opened, and
// one line of flags for what needs a look. Tiles and flags are registries, so
// the live layer, the history overlay and plugins each add their own.
//
// A tile marked `live` opens the live detail under the tiles when clicked
// (the "live" panel section reads `panelView.liveOpen`).
import type { EntityNode } from "../atlas/world";
import { Registry } from "../registry";
import type { Api } from "./api";
import { h } from "./dom";
import { panelSections, panelView, rankOf, renderPanel, tabOf, type PanelTab } from "./panel";
import { ordinal, sparkline } from "./spark";

export interface Tile {
  label: string;
  value: string;
  unit?: string;
  /** Recent values, oldest first, for a sparkline. */
  series?: (number | null)[];
  color?: string;
  /** What the tile and its line show, for the tooltip. */
  title?: string;
  /** Clicking opens the live detail. */
  live?: boolean;
}

export interface TileSource {
  /** Lower comes first; the first four that have something to say are shown. */
  order: number;
  tile(entity: EntityNode, api: Api): Tile | null;
}

export interface Flag {
  text: string;
  /** The panel section that explains it; clicking the flag opens its tab. */
  section?: string;
  /** "note" is said quietly; the default is a warning. */
  level?: "warn" | "note";
}

export const glanceTiles = new Registry<TileSource>("glance tile");
export const glanceFlags = new Registry<(entity: EntityNode, api: Api) => Flag | null>("glance flag");

const MAX_TILES = 4;

// -- tiles every atlas can have: from the history overlay and the code ---------------------

glanceTiles.register("commits", {
  order: 40,
  tile(entity, api) {
    const n = (entity.raw.metrics as Record<string, unknown> | undefined)?.churn_90d;
    if (typeof n !== "number") return null;
    const series = api.world.seriesOf(entity.id)?.churn_90d;
    const rank = rankOf(api.world, entity, "churn_90d");
    return {
      label: "Commits",
      value: n.toLocaleString("en"),
      unit: "in 90 days",
      series: series ? [...series] : undefined,
      color: "var(--warn)",
      title: `Commits in the 90 days before each date of the history${rank ? `. ${ordinal(rank.pos)} busiest of ${rank.of}.` : "."}`,
    };
  },
});
glanceTiles.register("size", {
  order: 50,
  tile(entity, api) {
    const n = (entity.raw.metrics as Record<string, unknown> | undefined)?.loc;
    if (typeof n !== "number") return null;
    const rank = rankOf(api.world, entity, "loc");
    return { label: "Size", value: n >= 10000 ? `${Math.round(n / 1000)}k` : n.toLocaleString("en"), unit: rank ? `lines · ${ordinal(rank.pos)} of ${rank.of}` : "lines", title: `${n.toLocaleString("en")} lines of code` };
  },
});
glanceTiles.register("authors", {
  order: 60,
  tile(entity) {
    const m = entity.raw.metrics as Record<string, unknown> | undefined;
    if (typeof m?.authors !== "number") return null;
    return { label: "People", value: m.authors.toLocaleString("en"), unit: m.authors === 1 ? "author" : "authors", title: typeof m.owner_share === "number" ? `The main one made ${Math.round(m.owner_share * 100)}% of the changes.` : undefined };
  },
});
glanceTiles.register("inside", {
  order: 70,
  tile(entity, api) {
    if (!entity.children.length) return null;
    const all = api.world.descendants(entity.id).length;
    return { label: "Inside", value: all.toLocaleString("en"), unit: all === 1 ? "part" : "parts", title: `${entity.children.length} directly inside, ${all} at any depth.` };
  },
});

glanceFlags.register("hotspot", (entity, api) => {
  const r = rankOf(api.world, entity, "hotspot");
  return r && r.pos <= Math.ceil(r.of * 0.1) ? { text: `hotspot, ${ordinal(r.pos)} of ${r.of}`, section: "gauges" } : null;
});

function tileEl(t: Tile, api: Api): HTMLElement {
  const spark = t.series ? sparkline(t.series, { color: t.color, width: 120, height: 22 }) : null;
  const body = [h("span", { class: "tile-label" }, t.label), h("span", { class: "tile-value" }, t.value, t.unit && h("small", {}, t.unit)), spark];
  if (!t.live) return h("div", { class: "tile", title: t.title }, body);
  return h(
    "button",
    {
      class: "tile is-live",
      title: `${t.title ? `${t.title} ` : ""}Click for the last 15 minutes, logs and errors.`,
      "aria-expanded": String(panelView.liveOpen),
      onclick: (e) => {
        panelView.liveOpen = !panelView.liveOpen;
        const root = (e.currentTarget as HTMLElement).closest<HTMLElement>(".panel");
        if (root) renderPanel(root, api);
      },
    },
    body,
  );
}

panelSections.register("glance", (target, api) => {
  if (target.type !== "entity") return null;
  const tiles = glanceTiles
    .entries()
    .map(([, s]) => s)
    .sort((a, b) => a.order - b.order)
    .map((s) => s.tile(target.entity, api))
    .filter((t): t is Tile => t != null)
    .slice(0, MAX_TILES);
  const flags = glanceFlags
    .entries()
    .map(([, f]) => f(target.entity, api))
    .filter((f): f is Flag => f != null);
  if (!tiles.length && !flags.length) return null;
  const warn = flags.filter((f) => f.level !== "note");
  const quiet = flags.filter((f) => f.level === "note");
  const open = (f: Flag) => () => {
    if (!f.section) return;
    const tab = tabOf(f.section) as PanelTab;
    if (tab !== "top") panelView.tab = tab as typeof panelView.tab;
    const root = document.querySelector<HTMLElement>(".panel");
    if (root) renderPanel(root, api);
  };
  const el = h(
    "div",
    { class: "glance" },
    tiles.length > 0 && h("div", { class: "tiles" }, tiles.map((t) => tileEl(t, api))),
    warn.length > 0 && h("p", { class: "glance-flags flag" }, "⚑ ", warn.map((f, i) => [i ? " · " : "", f.section ? h("button", { class: "ghost link", onclick: open(f) }, f.text) : f.text])),
    quiet.length > 0 && h("p", { class: "hint" }, quiet.map((f) => f.text).join(" · ")),
  );
  return el;
});
