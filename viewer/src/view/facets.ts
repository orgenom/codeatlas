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
  /** What to say when nothing in the map has a value: "No owners in this map." */
  empty?: string;
  /** Optional explicit sort rank for category values (lower first, e.g. severity rank). */
  order?: (value: string) => number;
  /** Optional theme token palette names in rank order (defaults to `accent-1..6`). */
  palette?: string[];
  /** Optional one-line provenance caption shown under the docked legend. */
  sourceLine?: (world: World) => string | null;
  /**
   * A closed container shows the value of what is inside it. Open, those parts show it themselves, so the
   * ground under them takes the quiet colour instead of the same one again.
   */
  quietGround?: boolean;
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
  // One pass over the things, the links and the flows, each handing its numbers to
  // everything that holds it. Asking every thing about every link does not finish on a huge atlas.
  const value = new Map<string, Counts>();
  for (const id of world.entities.keys()) value.set(id, { notes: 0, byAspect: new Map(), evidence: 0, fanIn: 0, fanOut: 0, flows: 0 });
  const parentOf = (id: string) => world.entities.get(id)?.parent;
  for (const entity of world.entities.values()) {
    const notes = entity.raw.notes ?? [];
    const evidence = notes.reduce((sum, note) => sum + (note.evidence?.length ?? 0), 0) + (entity.raw.source?.length ?? 0);
    if (!notes.length && !evidence) continue;
    for (let at: string | null | undefined = entity.id; at; at = parentOf(at)) {
      const c = value.get(at)!;
      c.notes += notes.length;
      c.evidence += evidence;
      for (const note of notes) c.byAspect.set(note.aspect, (c.byAspect.get(note.aspect) ?? 0) + 1);
    }
  }
  const line = new Set<string>();
  for (const rel of world.relationships) {
    if (!value.has(rel.from) || !value.has(rel.to)) continue;
    // A link leaves everything that holds its start but not its end, and enters the reverse.
    line.clear();
    for (let at: string | null | undefined = rel.to; at; at = parentOf(at)) line.add(at);
    let shared: string | null | undefined = rel.from;
    for (; shared && !line.has(shared); shared = parentOf(shared)) value.get(shared)!.fanOut++;
    for (let at: string | null | undefined = rel.to; at && at !== shared; at = parentOf(at)) value.get(at)!.fanIn++;
  }
  for (const flow of world.flows) {
    line.clear();
    for (const step of flow.steps) for (let at: string | null | undefined = step.at; at && !line.has(at); at = parentOf(at)) line.add(at);
    for (const id of line) {
      const c = value.get(id);
      if (c) c.flows++;
    }
  }
  countCache.set(world, { size: world.entities.size, value });
  return value;
}

const count = (label: string, meaning: string, read: (c: Counts) => number, better?: "low" | "high"): Facet => ({
  label,
  kind: "number",
  meaning,
  better,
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
facets.register("notes", { ...count("Notes", "How much is explained here.", (c) => c.notes, "high"), empty: "No notes in this map." });
facets.register("risks", count("Risks", "Known traps noted here.", (c) => c.byAspect.get("risk") ?? 0, "low"));
facets.register("rules", count("Rules", "Constraints a reader must not break.", (c) => c.byAspect.get("rule") ?? 0));
facets.register("fan_in", count("Links in", "How much depends on this.", (c) => c.fanIn));
facets.register("fan_out", count("Links out", "How much this depends on.", (c) => c.fanOut));
facets.register("flows", count("Flows", "How many flows pass through.", (c) => c.flows));
facets.register("evidence", count("Source pointers", "How much of this is backed by cited code.", (c) => c.evidence, "high"));
facets.register("children", {
  label: "Things inside",
  kind: "number",
  value: (e, world) => world.descendants(e.id).length,
});

/**
 * Words that say a fact's values are people. Colouring, sizing or filtering the map by one person is
 * surveillance, not responsibility, so such facts are never facets: teams and counts of people are.
 * `codeatlas history` writes the main author as `owner`, labelled "Main author"; only the Team facet may answer to `owner`.
 */
const PERSON_WORDS = new Set(["author", "authors", "committer", "committers", "email", "emails", "person", "people", "user", "users", "login", "maintainer", "maintainers", "reviewer", "reviewers", "assignee", "assignees"]);

/** A word-valued fact whose values name people, judged by its name and label. */
export function personFact(world: World, name: string): boolean {
  const words = `${name} ${world.factDefs.get(name)?.label ?? ""}`.toLowerCase().split(/[^a-z]+/);
  return words.some((w) => PERSON_WORDS.has(w));
}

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
  if ((fact || [...world.facts.values()].some((f) => name in f)) && !personFact(world, name)) {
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
  for (const name of world.factDefs.keys()) if (!personFact(world, name)) metrics.add(name);
  for (const f of world.facts.values()) for (const name of Object.keys(f)) if (!personFact(world, name)) metrics.add(name);
  return [...metrics, ...facets.names().filter((n) => !metrics.has(n))];
}

// -- whether a facet has anything to show ---------------------------------------------------

const populatedCache = new WeakMap<World, Map<string, string>>();

/**
 * Whether colouring by this facet would show anything: some thing has a value (a number other than 0). A registered
 * facet always exists, even on a map with no owners, no tests or no notes; a lens or a Colour preset asks this first.
 * Only a yes is kept, keyed on the world's revision: live numbers can arrive later.
 */
export function populated(world: World, name: string): boolean {
  const f = facet(world, name);
  if (!f) return false;
  const stamp = `${world.revision}|${world.entities.size}`;
  let perWorld = populatedCache.get(world);
  if (perWorld?.get(name) === stamp) return true;
  for (const e of world.entities.values()) {
    const v = f.value(e, world);
    if (v != null && v !== 0 && v !== "") {
      if (!perWorld) populatedCache.set(world, (perWorld = new Map()));
      perWorld.set(name, stamp);
      return true;
    }
  }
  return false;
}

/** The plain line for a facet nothing in the map has: its own `empty`, or one made from its label. */
export function emptyLine(world: World, name: string): string {
  const f = facet(world, name);
  return f?.empty ?? `No ${(f?.label ?? name).toLowerCase()} recorded in this map.`;
}

/** From this share of the parts up, one value has the map to itself and colouring by it says nothing. */
export const DOMINANT_SHARE = 0.9;

/** The value nearly every part shares, where a category has one (one team looking after 88 of 89 parts), else null. */
export function dominant(world: World, name: string): { value: string; count: number; total: number } | null {
  const f = facet(world, name);
  if (!f || f.kind !== "category") return null;
  const counts = new Map<string, number>();
  // A part with no value is drawn grey, which sets it apart from the rest as well as a second colour would.
  const total = world.entities.size;
  for (const e of world.entities.values()) {
    const v = f.value(e, world);
    if (v != null && v !== "") counts.set(String(v), (counts.get(String(v)) ?? 0) + 1);
  }
  // A handful of parts of one kind is a small map, not a lopsided one.
  if (total < 10 || !counts.size) return null;
  const [value, count] = [...counts].sort((a, b) => b[1] - a[1])[0]!;
  return count / total >= DOMINANT_SHARE ? { value, count, total } : null;
}

// -- from a facet to a look -------------------------------------------------------------

/** `empty`: nothing has a value (or every number is 0), so the colour says nothing and the legend says so. */
export type Legend =
  | { facet: string; label: string; kind: "category"; empty: boolean; entries: { value: string; color: string; count: number }[] }
  | { facet: string; label: string; kind: "number"; empty: boolean; unit?: string; min: number; max: number; colors: [string, string, string] };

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
  /** Looks of containers while they are open, for a facet with `quietGround`. */
  grounds: Map<string, EntityLook>;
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
/** The encoding the map was last drawn with, per world. */
const shown = new WeakMap<World, Encoding>();

/**
 * The colour a lens (Colour by…) gives a thing on the map now, or null when the atlas's own colours are shown.
 * For what a skin draws from other things' looks, such as the model of a container's contents under its glass lid.
 */
export function lensColor(world: World, id: string): string | null {
  const color = shown.get(world)?.looks.get(id)?.params.color;
  return typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color) ? color : null;
}

export function encode(world: World, choice: EncodingChoice): Encoding {
  const tokens = world.theme.tokens;
  const key = [choice.colorBy, choice.sizeBy, choice.baseBy, world.entities.size, world.revision, tokens.ink, tokens["accent-1"]].join("|");
  let perWorld = encodingCache.get(world);
  if (!perWorld) encodingCache.set(world, (perWorld = new Map()));
  const hit = perWorld.get(key);
  if (hit) {
    shown.set(world, hit);
    return hit;
  }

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
    const ranked = [...tally].sort((a, b) =>
      color.order
        ? color.order(a[0]) - color.order(b[0]) || b[1] - a[1] || a[0].localeCompare(b[0])
        : b[1] - a[1] || a[0].localeCompare(b[0]),
    );
    const sw = color.palette ?? PALETTE;
    const named = new Map(ranked.slice(0, sw.length).map(([v], i) => [v, token(sw[i]!)]));
    const rest = ranked.slice(sw.length).reduce((n, [, c]) => n + c, 0);
    legend = {
      facet: choice.colorBy,
      label: color.label,
      kind: "category",
      empty: tally.size === 0,
      entries: [
        ...ranked.slice(0, sw.length).map(([value, n]) => ({ value, color: named.get(value)!, count: n })),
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
    const empty = !entities.some((e) => {
      const v = color.value(e, world);
      return typeof v === "number" && v !== 0;
    });
    legend = { facet: choice.colorBy, label: color.label, kind: "number", empty, unit: color.unit, min, max, colors };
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
  const grounds = new Map<string, EntityLook>();
  if (color || heightOf || baseOf) {
    for (const e of entities) {
      const params = { ...e.look.params };
      const c = colorOf(e);
      // `lens` tells a part its colour is a lens's, so a dark moulded body shows more of it (circuit/kit.ts); `sized` that its height is.
      if (c && "color" in params) (params.color = c), (params.lens = 1);
      if (heightOf && typeof params.height === "number") (params.height = heightOf(e)), (params.sized = 1);
      if (baseOf && typeof params.width === "number" && typeof params.depth === "number") {
        params.width = params.depth = baseOf(e);
      }
      looks.set(e.id, { ...e.look, params });
      if (color?.quietGround && e.children.length) grounds.set(e.id, { ...e.look, params: { ...params, color: token("muted") } });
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
    grounds,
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
  shown.set(world, encoding);
  return encoding;
}
