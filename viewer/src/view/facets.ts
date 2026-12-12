// Facets: the facts about an entity that the scene can show as height, base
// or colour, and that the filter bar can ask about. Each is a registry entry,
// so a plugin adds a fact the same way the core does.
//
// Most built-in facets are worked out from the atlas itself (how many notes,
// how many links come in, how many flows pass through), so they need nothing
// the explorer did not already write. Every metric in the atlas is a facet too.
import type { EntityNode, World } from "../atlas/world";
import { isBinding } from "../atlas/types";
import { Registry } from "../registry";
import { readPath } from "../style/cascade";
import type { EntityLook } from "../style/looks";
import { mixHex } from "../style/themes";
import { compileFormula } from "./formula";

export interface Facet {
  label: string;
  kind: "number" | "category";
  unit?: string;
  /** Which way is good. Colour puts the warm, bad end on the other side. Absent: more is louder. */
  better?: "low" | "high";
  /** Where the number comes from, for the hover card: `code`, `git`, `runtime`, `derived`... */
  source?: string;
  /** One line on what the value means, for tooltips. */
  meaning?: string;
  value(entity: EntityNode, world: World): number | string | null;
}

export const facets = new Registry<Facet>("facet");

// -- what the atlas already knows -------------------------------------------------------

interface Counts {
  notes: number;
  byAspect: Map<string, number>;
  evidence: number;
  fanIn: number;
  fanOut: number;
  flows: number;
}

const countCache = new WeakMap<World, { size: number; value: Map<string, Counts> }>();

/** Counts for every entity. A container counts what is inside it too, since that is what it stands for when closed. */
export function counts(world: World): Map<string, Counts> {
  const cached = countCache.get(world);
  if (cached && cached.size === world.entities.size) return cached.value;
  const value = new Map<string, Counts>();
  for (const entity of world.entities.values()) {
    const inside = new Set([entity.id, ...world.descendants(entity.id)]);
    const c: Counts = { notes: 0, byAspect: new Map(), evidence: 0, fanIn: 0, fanOut: 0, flows: 0 };
    for (const id of inside) {
      const raw = world.entities.get(id)!.raw;
      for (const note of raw.notes ?? []) {
        c.notes++;
        c.byAspect.set(note.aspect, (c.byAspect.get(note.aspect) ?? 0) + 1);
        c.evidence += note.evidence?.length ?? 0;
      }
      c.evidence += raw.source?.length ?? 0;
    }
    for (const rel of world.relationships) {
      const [from, to] = [inside.has(rel.from), inside.has(rel.to)];
      if (from && !to) c.fanOut++;
      if (to && !from) c.fanIn++;
    }
    c.flows = world.flows.filter((f) => f.steps.some((s) => inside.has(s.at))).length;
    value.set(entity.id, c);
  }
  countCache.set(world, { size: world.entities.size, value });
  return value;
}

const count = (label: string, meaning: string, read: (c: Counts) => number): Facet => ({
  label,
  kind: "number",
  meaning,
  value: (entity, world) => read(counts(world).get(entity.id)!),
});

facets.register("kind", { label: "Kind", kind: "category", value: (e) => e.raw.kind });
facets.register("tech", { label: "Technology", kind: "category", value: (e) => e.raw.tech?.[0] ?? null });
facets.register("origin", { label: "Origin", kind: "category", value: (e) => e.raw.origin ?? "authored" });
facets.register("source", {
  label: "Repository",
  kind: "category",
  value: (e, world) => {
    const id = e.raw.source?.[0]?.source;
    return id ? (world.source(e.doc, id)?.name ?? id) : null;
  },
});
facets.register("notes", count("Notes", "How much is explained here.", (c) => c.notes));
facets.register("risks", count("Risks", "Known traps noted here.", (c) => c.byAspect.get("risk") ?? 0));
facets.register("rules", count("Rules", "Constraints a reader must not break.", (c) => c.byAspect.get("rule") ?? 0));
facets.register("fan_in", count("Links in", "How much depends on this.", (c) => c.fanIn));
facets.register("fan_out", count("Links out", "How much this depends on.", (c) => c.fanOut));
facets.register("flows", count("Flows", "How many flows pass through.", (c) => c.flows));
facets.register("evidence", count("Source pointers", "How much of this is backed by cited code.", (c) => c.evidence));
facets.register("children", {
  label: "Things inside",
  kind: "number",
  value: (e, world) => world.descendants(e.id).length,
});

type Def = { label?: string; unit?: string | null; description?: string | null; better?: "low" | "high" | null; source?: string | null; formula?: string | null };

/** A facet by name: a registered one, a metric the atlas or an overlay carries, a derived metric, or a word-valued fact. */
export function facet(world: World, name: string): Facet | null {
  const known = facets.get(name);
  if (known) return known;
  const def = world.metricDef(0, name) as Def | undefined;
  const has = [...world.entities.values()].some((e) => typeof (e.raw.metrics as Record<string, unknown> | undefined)?.[name] === "number");
  const formula = !has && def?.formula ? compileFormula(def.formula) : null;
  if (formula) {
    return {
      label: def?.label ?? name,
      kind: "number",
      unit: def?.unit ?? undefined,
      meaning: `${def?.description ?? ""}${def?.description ? " " : ""}Worked out as ${def!.formula}.`,
      better: def?.better ?? undefined,
      source: def?.source ?? "derived",
      value: (e) => {
        const metrics = e.raw.metrics as Record<string, unknown> | undefined;
        return formula.evaluate((n) => metrics?.[n] as number | undefined);
      },
    };
  }
  if (has) {
    return {
      label: def?.label ?? name,
      kind: "number",
      unit: def?.unit ?? undefined,
      meaning: def?.description ?? undefined,
      better: def?.better ?? undefined,
      source: def?.source ?? (world.overlayMetrics.has(name) ? "overlay" : "atlas"),
      value: (e) => {
        const v = (e.raw.metrics as Record<string, unknown> | undefined)?.[name];
        return typeof v === "number" ? v : null;
      },
    };
  }
  const fact = world.factDefs.get(name);
  if (fact || [...world.facts.values()].some((f) => name in f)) {
    return {
      label: fact?.label ?? name,
      kind: "category",
      meaning: fact?.description,
      source: fact?.source,
      value: (e) => world.facts.get(e.id)?.[name] ?? null,
    };
  }
  return null;
}

/** Every facet this world can show: its metrics first, then derived ones and facts, then the registered ones. */
export function facetNames(world: World): string[] {
  const metrics = new Set<string>();
  for (const e of world.entities.values()) for (const name of Object.keys(e.raw.metrics ?? {})) metrics.add(name);
  const defs = (world.root?.atlas.metric_defs ?? {}) as Record<string, Def>;
  for (const [name, def] of Object.entries(defs)) if (def.formula && !metrics.has(name) && facet(world, name)) metrics.add(name);
  for (const name of world.factDefs.keys()) metrics.add(name);
  for (const f of world.facts.values()) for (const name of Object.keys(f)) metrics.add(name);
  return [...metrics, ...facets.names().filter((n) => !metrics.has(n))];
}

// -- from a facet to a look -------------------------------------------------------------

export type Legend =
  | { facet: string; label: string; kind: "category"; entries: { value: string; color: string; count: number }[] }
  | { facet: string; label: string; kind: "number"; unit?: string; min: number; max: number; colors: [string, string, string] };

export interface Channel {
  /** What the reader sees: height, base or colour. */
  channel: string;
  /** What it stands for. */
  label: string;
  value: string;
}

export interface Encoding {
  /** Changes whenever the layout would. */
  layoutKey: string;
  key: string;
  /** Looks that differ from the atlas's own. Empty when every channel is left as authored. */
  looks: Map<string, EntityLook>;
  legend: Legend | null;
  /** What each visible channel of an entity says, for the hover card. */
  channels(id: string): Channel[];
}

export interface EncodingChoice {
  colorBy: string;
  sizeBy: string;
  baseBy: string;
}

const PALETTE = ["accent-1", "accent-2", "accent-3", "accent-4", "accent-5", "accent-6"];
const OTHER = "other";
/** Height, as the atlas's own style rules use it. */
const HEIGHT: [number, number] = [0.4, 8];
const BASE: [number, number] = [0.7, 2.4];

const log = (v: number, min: number, max: number) =>
  max > min ? (Math.log1p(Math.max(0, v - min))) / Math.log1p(max - min) : 0.5;

export function format(value: number | string | null, unit?: string): string {
  if (value == null) return "not recorded";
  if (typeof value === "string") return value;
  return `${Number.isInteger(value) ? value.toLocaleString("en") : value.toLocaleString("en", { maximumFractionDigits: 2 })}${unit ? ` ${unit}` : ""}`;
}

const encodingCache = new WeakMap<World, Map<string, Encoding>>();

export function encode(world: World, choice: EncodingChoice): Encoding {
  const tokens = world.theme.tokens;
  const key = [choice.colorBy, choice.sizeBy, choice.baseBy, world.entities.size, world.revision, tokens.ink, tokens["accent-1"]].join("|");
  let perWorld = encodingCache.get(world);
  if (!perWorld) encodingCache.set(world, (perWorld = new Map()));
  const hit = perWorld.get(key);
  if (hit) return hit;

  const entities = [...world.entities.values()];
  const color = choice.colorBy === "atlas" ? null : facet(world, choice.colorBy);
  const size = choice.sizeBy === "atlas" ? null : facet(world, choice.sizeBy);
  const base = choice.baseBy === "atlas" ? null : facet(world, choice.baseBy);
  const token = (name: string) => tokens[name] ?? "#888888";

  const range = (f: Facet): [number, number] => {
    const values = entities.map((e) => f.value(e, world)).filter((v): v is number => typeof v === "number");
    return values.length ? [Math.min(...values), Math.max(...values)] : [0, 1];
  };

  let legend: Legend | null = null;
  let colorOf: (e: EntityNode) => string | null = () => null;
  if (color?.kind === "category") {
    const tally = new Map<string, number>();
    for (const e of entities) {
      const v = color.value(e, world);
      if (v != null) tally.set(String(v), (tally.get(String(v)) ?? 0) + 1);
    }
    const ranked = [...tally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const named = new Map(ranked.slice(0, PALETTE.length).map(([v], i) => [v, token(PALETTE[i]!)]));
    const rest = ranked.slice(PALETTE.length).reduce((n, [, c]) => n + c, 0);
    legend = {
      facet: choice.colorBy,
      label: color.label,
      kind: "category",
      entries: [
        ...ranked.slice(0, PALETTE.length).map(([value, n]) => ({ value, color: named.get(value)!, count: n })),
        ...(rest ? [{ value: OTHER, color: token("muted"), count: rest }] : []),
      ],
    };
    colorOf = (e) => {
      const v = color.value(e, world);
      return v == null ? token("muted") : (named.get(String(v)) ?? token("muted"));
    };
  } else if (color) {
    const [min, max] = range(color);
    const calm = mixHex(token("muted"), token("surface"), 0.35);
    // Where high is good (test share), the low end is the warm one.
    const colors: [string, string, string] = color.better === "high" ? [token("bad"), token("warn"), calm] : [calm, token("warn"), token("bad")];
    legend = { facet: choice.colorBy, label: color.label, kind: "number", unit: color.unit, min, max, colors };
    colorOf = (e) => {
      const v = color.value(e, world);
      if (typeof v !== "number") return colors[0];
      const t = log(v, min, max);
      return t < 0.5 ? mixHex(colors[0], colors[1], t * 2) : mixHex(colors[1], colors[2], t * 2 - 1);
    };
  }

  const scaled = (f: Facet | null, [lo, hi]: [number, number]) => {
    if (!f || f.kind !== "number") return null;
    const [min, max] = range(f);
    return (e: EntityNode) => {
      const v = f.value(e, world);
      return typeof v === "number" ? lo + (hi - lo) * log(v, min, max) : lo;
    };
  };
  const heightOf = scaled(size, HEIGHT);
  const baseOf = scaled(base, BASE);

  const looks = new Map<string, EntityLook>();
  if (color || heightOf || baseOf) {
    for (const e of entities) {
      const params = { ...e.look.params };
      const c = colorOf(e);
      if (c && "color" in params) params.color = c;
      if (heightOf && typeof params.height === "number") params.height = heightOf(e);
      if (baseOf && typeof params.width === "number" && typeof params.depth === "number") {
        params.width = params.depth = baseOf(e);
      }
      looks.set(e.id, { ...e.look, params });
    }
  }

  // What the atlas's own style rules bind, so the hover card can say what a channel means when it is left alone.
  const authored = (entity: EntityNode): Channel[] => {
    const out = new Map<string, Channel>();
    for (const rule of world.docs[entity.doc]?.atlas.styles ?? []) {
      if ((rule.applies_to ?? "entities") !== "entities") continue;
      const kinds = rule.match?.kind;
      if (kinds && ![kinds].flat().includes(entity.raw.kind)) continue;
      for (const [param, value] of Object.entries(rule.visual?.params ?? {})) {
        if (!isBinding(value) || !(param in entity.look.params)) continue;
        const read = readPath(entity.raw, value.bind);
        if (read == null) continue;
        const metric = value.bind.startsWith("metrics.") ? world.metricDef(entity.doc, value.bind.slice(8)) : null;
        out.set(param, {
          channel: param,
          label: metric?.label ?? value.bind.replace(/\.\d+$/, ""),
          value: format(read as number | string, metric?.unit ?? undefined),
        });
      }
    }
    return [...out.values()];
  };

  const encoding: Encoding = {
    layoutKey: `${choice.sizeBy}|${choice.baseBy}`,
    key,
    looks,
    legend,
    channels(id) {
      const entity = world.entities.get(id);
      if (!entity) return [];
      const own = new Map(authored(entity).map((c) => [c.channel, c]));
      const put = (channel: string, f: Facet | null, applies: boolean) => {
        if (f && applies) own.set(channel, { channel, label: f.label, value: format(f.value(entity, world), f.unit) });
      };
      put("color", color, "color" in entity.look.params);
      put("height", size, typeof entity.look.params.height === "number");
      if (base && typeof entity.look.params.width === "number") {
        own.delete("width");
        own.delete("depth");
        own.set("base", { channel: "base", label: base.label, value: format(base.value(entity, world), base.unit) });
      }
      return [...own.values()];
    },
  };
  perWorld.set(key, encoding);
  return encoding;
}
