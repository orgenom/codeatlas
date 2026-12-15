// From the raw cascade to something a builder can draw: a shape that really
// has a builder, and params that are all plain values (bindings evaluated,
// colours turned into hex for the current theme, numbers clamped to their range).
import { lanesOf } from "./lanes";
import type { Atlas, Binding, ParamValue, Scalar, Section, Thing } from "../atlas/types";
import { isBinding } from "../atlas/types";
import type { ParamDef, ShapeCategory, Vocab } from "../vocab/vocab";
import { Cascade, type Origin, type RawShape, readPath } from "./cascade";
import { scales } from "./scales";
import { mixHex, resolveColor, type Theme } from "./themes";

export interface Look {
  /** A shape name that has a builder. */
  shape: string;
  /** The shape the atlas asked for, when the viewer had to fall back. */
  requested: string | null;
  params: Record<string, Scalar>;
}

export interface EntityLook extends Look {
  /** The enclosure drawn when the entity is open. */
  expanded: Look;
}

export interface Looks {
  entities: Map<string, EntityLook>;
  relationships: Look[];
  groups: Map<string, Look>;
}

export interface LookContext {
  vocab: Vocab;
  theme: Theme;
  /** Whether the viewer has a builder for a shape name. */
  hasBuilder(name: string): boolean;
}

const CATEGORY_DEFAULT: Record<ShapeCategory, string> = {
  node: "block",
  connector: "line",
  enclosure: "plate",
};
const SECTION_CATEGORY: Record<Section, ShapeCategory> = {
  entities: "node",
  relationships: "connector",
  groups: "enclosure",
};
const PALETTE = ["accent-1", "accent-2", "accent-3", "accent-4", "accent-5", "accent-6"];

/**
 * Pick a shape the viewer can draw: the one asked for, then its `fallback`
 * chain, then the kind's default, then the category's neutral default. This is
 * why an atlas that uses a pack the viewer has no plugin for still renders.
 */
export function pickShape(
  wanted: string | null,
  kindDefault: string | null | undefined,
  category: ShapeCategory,
  ctx: LookContext,
): string {
  const seen = new Set<string>();
  for (let name = wanted ?? kindDefault; name && !seen.has(name); ) {
    seen.add(name);
    const def = ctx.vocab.shape(name);
    if ((!def || def.category === category) && ctx.hasBuilder(name)) return name;
    name = def?.fallback ?? (name === kindDefault ? null : kindDefault);
  }
  return CATEGORY_DEFAULT[category];
}

function clamp(value: number, def: ParamDef): number {
  let v = value;
  if (def.min != null) v = Math.max(def.min, v);
  if (def.max != null) v = Math.min(def.max, v);
  return def.type === "integer" ? Math.round(v) : v;
}

function literal(value: unknown, def: ParamDef, theme: Theme): Scalar {
  switch (def.type) {
    case "number":
    case "integer":
      return typeof value === "number" && Number.isFinite(value)
        ? clamp(value, def)
        : clamp(Number(def.default ?? 1), def);
    case "color":
      return resolveColor(value ?? def.default, theme);
    case "boolean":
      return typeof value === "boolean" ? value : Boolean(def.default);
    case "enum":
      return typeof value === "string" && (def.values ?? []).includes(value)
        ? value
        : String(def.default ?? def.values?.[0] ?? "");
    default:
      return typeof value === "string" ? value : String(def.default ?? "");
  }
}

class Evaluator {
  private readonly cascade: Cascade;
  private readonly matched = new Map<string, Thing[]>();

  /**
   * Counts the viewer works out itself, for params an atlas leaves unset:
   * a block's `floors` and a drum's `tables` default to how many children it
   * has, an orb's `callers` to how many things link to it, a gate's `lanes` to
   * the groups of routes it serves (style/lanes.ts).
   */
  private readonly derived = new Map<string, { floors: number; tables: number; callers: number; lanes: number }>();

  constructor(
    readonly atlas: Atlas,
    readonly ctx: LookContext,
  ) {
    this.cascade = new Cascade(atlas, ctx.vocab);
    const entry = (id: string) => {
      let counts = this.derived.get(id);
      if (!counts) this.derived.set(id, (counts = { floors: 0, tables: 0, callers: 0, lanes: 0 }));
      return counts;
    };
    for (const e of atlas.entities ?? []) {
      if (!e.parent) continue;
      const counts = entry(e.parent);
      counts.floors++;
      counts.tables++;
    }
    const callers = new Map<string, Set<string>>();
    for (const r of atlas.relationships ?? []) {
      if (r.from === r.to) continue;
      let set = callers.get(r.to);
      if (!set) callers.set(r.to, (set = new Set()));
      set.add(r.from);
    }
    for (const [id, set] of callers) entry(id).callers = set.size;
    // A way in with routes of several kinds has a lane for each (12 at most, as a gate has).
    for (const e of atlas.entities ?? []) {
      const routes = e.runtime?.routes ?? [];
      if (routes.length > 1) entry(e.id).lanes = Math.min(12, lanesOf(routes).length);
    }
  }

  /** The things a binding's automatic domain is computed across. */
  private peers(origin: Origin | undefined, section: Section): Thing[] {
    const key = typeof origin === "object" ? `rule:${origin.rule}` : `all:${section}`;
    let list = this.matched.get(key);
    if (!list) {
      list = typeof origin === "object" ? this.cascade.matched(origin.rule) : this.cascade.pool(section);
      this.matched.set(key, list);
    }
    return list;
  }

  private bind(
    binding: Binding,
    def: ParamDef,
    thing: Thing,
    origin: Origin | undefined,
    section: Section,
  ): Scalar | undefined {
    const value = readPath(thing, binding.bind);
    if (value == null) return undefined; // Missing data falls back to the default.
    const scale = scales.getOr(binding.scale ?? "linear", "linear");
    const theme = this.ctx.theme;
    const isColor = def.type === "color";

    if (scale.categorical) {
      const domain =
        binding.domain?.map(String) ??
        [...new Set(this.peers(origin, section).map((t) => readPath(t, binding.bind)))]
          .filter((v) => v != null)
          .map(String)
          .sort();
      const index = Math.max(0, domain.indexOf(String(value)));
      if (isColor) {
        const range = binding.range?.length ? binding.range : PALETTE;
        return resolveColor(range[index % range.length], theme);
      }
      const [lo, hi] = this.numericRange(binding, def);
      const t = domain.length > 1 ? index / (domain.length - 1) : 0.5;
      return clamp(lo + (hi - lo) * t, def);
    }

    if (typeof value !== "number" || !scale.position) return undefined;
    let min: number;
    let max: number;
    if (binding.domain?.length === 2 && binding.domain.every((d) => typeof d === "number")) {
      [min, max] = binding.domain as [number, number];
    } else {
      const all = this.peers(origin, section)
        .map((t) => readPath(t, binding.bind))
        .filter((v): v is number => typeof v === "number");
      min = Math.min(value, ...all);
      max = Math.max(value, ...all);
    }
    const t = scale.position(value, min, max);
    if (isColor) {
      const [a, b] = binding.range?.length === 2 ? binding.range : ["muted", "accent-1"];
      return mixHex(resolveColor(a, theme), resolveColor(b, theme), t);
    }
    const [lo, hi] = this.numericRange(binding, def);
    return clamp(lo + (hi - lo) * t, def);
  }

  private numericRange(binding: Binding, def: ParamDef): [number, number] {
    if (binding.range?.length === 2 && binding.range.every((r) => typeof r === "number")) {
      return binding.range as [number, number];
    }
    const base = Number(def.default ?? 1);
    return [clamp(base * 0.6, def), clamp(base * 3, def)];
  }

  shape(
    raw: RawShape,
    kindDefault: string | null | undefined,
    category: ShapeCategory,
    thing: Thing,
    section: Section,
  ): Look {
    const shape = pickShape(raw.shape, kindDefault, category, this.ctx);
    // Param definitions come from the shape that was asked for when the
    // vocabulary knows it, so a fallback still honours shared params.
    const defs = {
      ...this.ctx.vocab.shapeParams(shape),
      ...(raw.shape && this.ctx.vocab.shape(raw.shape) ? this.ctx.vocab.shapeParams(raw.shape) : {}),
    };
    const params: Record<string, Scalar> = {};
    for (const [name, def] of Object.entries(defs)) {
      const value: ParamValue | undefined = raw.params[name];
      const evaluated = isBinding(value)
        ? this.bind(value, def, thing, raw.origins[name], section)
        : value;
      const counts = section === "entities" && value === undefined ? this.derived.get((thing as { id: string }).id) : undefined;
      const counted = counts && name in counts ? counts[name as keyof typeof counts] : undefined;
      params[name] = literal(evaluated ?? (counted ? counted : undefined), def, this.ctx.theme);
    }
    return { shape, requested: raw.shape !== shape ? raw.shape : null, params };
  }

  run(): Looks {
    const { vocab } = this.ctx;
    const look = (thing: Thing, section: Section) => {
      const raw = this.cascade.resolve(thing, section);
      const kindDefault = vocab.kind(section, thing.kind)?.default_shape;
      const main = this.shape(raw, kindDefault, SECTION_CATEGORY[section], thing, section);
      return { raw, main };
    };
    const entities = new Map<string, EntityLook>();
    for (const entity of this.atlas.entities) {
      const { raw, main } = look(entity, "entities");
      const expandedRaw = raw.expanded ?? { shape: "plate", params: {}, origins: {} };
      const expanded = this.shape(expandedRaw, "plate", "enclosure", entity, "entities");
      entities.set(entity.id, { ...main, expanded });
    }
    return {
      entities,
      relationships: (this.atlas.relationships ?? []).map((r) => look(r, "relationships").main),
      groups: new Map((this.atlas.groups ?? []).map((g) => [g.id, look(g, "groups").main])),
    };
  }
}

/** Resolve the final look of every thing in one atlas document. */
export function resolveLooks(atlas: Atlas, ctx: LookContext): Looks {
  return new Evaluator(atlas, ctx).run();
}
