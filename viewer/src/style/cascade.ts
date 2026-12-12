// The style cascade. Looks come from three layers, later wins: the kind's
// default shape, the atlas's style rules in order, then the thing's own
// `visual`. Rules merge by param.
//
// This must agree with `codeatlas.style.StyleResolver` in the Python package.
// tests/cascade.test.ts compares the two on shared fixtures.
import type {
  Atlas,
  Entity,
  Group,
  Match,
  ParamValue,
  Relationship,
  Section,
  ShapeUse,
  Thing,
} from "../atlas/types";
import type { Vocab } from "../vocab/vocab";

/** Where a param's value came from: a style rule index, the thing itself, or the kind. */
export type Origin = { rule: number } | "own" | "kind";

export interface RawShape {
  shape: string | null;
  params: Record<string, ParamValue>;
  origins: Record<string, Origin>;
}

export interface RawLook extends RawShape {
  /** The enclosure drawn when an entity with children is opened. */
  expanded?: RawShape;
}

export interface RawLooks {
  entities: Map<string, RawLook>;
  relationships: RawLook[];
  groups: Map<string, RawLook>;
}

function asList(value: string | string[] | null | undefined): string[] {
  if (value == null) return [];
  return typeof value === "string" ? [value] : value;
}

function anyOf(wanted: string[], have: Iterable<string>): boolean {
  if (wanted.length === 0) return true;
  const set = new Set(have);
  return wanted.some((w) => set.has(w));
}

function apply(target: RawShape, use: ShapeUse, origin: Origin): void {
  if (use.shape != null) target.shape = use.shape;
  for (const [name, value] of Object.entries(use.params ?? {})) {
    target.params[name] = value;
    target.origins[name] = origin;
  }
}

export class Cascade {
  private readonly groupsOf = new Map<string, Set<string>>();
  private readonly hasChildren = new Set<string>();

  constructor(
    readonly atlas: Atlas,
    readonly vocab: Vocab,
  ) {
    for (const group of atlas.groups ?? []) {
      for (const member of group.members ?? []) {
        if (!this.groupsOf.has(member)) this.groupsOf.set(member, new Set());
        this.groupsOf.get(member)!.add(group.id);
      }
    }
    for (const entity of atlas.entities) if (entity.parent) this.hasChildren.add(entity.parent);
  }

  matches(match: Match | undefined, thing: Thing, section: Section): boolean {
    const m = match ?? {};
    if (!anyOf(asList(m.kind), [thing.kind])) return false;
    if (!anyOf(asList(m.tags), thing.tags ?? [])) return false;
    if (section !== "entities") {
      return m.origin == null && m.tech == null && m.group == null && m.source == null;
    }
    const entity = thing as Entity;
    return (
      anyOf(asList(m.origin), [entity.origin ?? "authored"]) &&
      anyOf(asList(m.tech), entity.tech ?? []) &&
      anyOf(asList(m.group), this.groupsOf.get(entity.id) ?? []) &&
      anyOf(asList(m.source), (entity.source ?? []).map((ref) => ref.source))
    );
  }

  /** Everything in a rule's section that the rule matches. Bindings take their domain from this. */
  matched(ruleIndex: number): Thing[] {
    const rule = this.atlas.styles?.[ruleIndex];
    if (!rule) return [];
    const section = rule.applies_to ?? "entities";
    return this.pool(section).filter((t) => this.matches(rule.match, t, section));
  }

  pool(section: Section): Thing[] {
    return (this.atlas[section] ?? []) as Thing[];
  }

  resolve(thing: Thing, section: Section): RawLook {
    const look: RawLook = { shape: null, params: {}, origins: {} };
    const kind = this.vocab.kind(section, thing.kind);
    if (kind) {
      look.shape = kind.default_shape ?? null;
      for (const [name, value] of Object.entries(kind.default_params ?? {})) {
        look.params[name] = value as ParamValue;
        look.origins[name] = "kind";
      }
    }
    if (section === "entities" && this.hasChildren.has((thing as Entity).id)) {
      look.expanded = { shape: "plate", params: {}, origins: {} };
    }
    const layers: [visual: NonNullable<Thing["visual"]>, origin: Origin][] = [];
    (this.atlas.styles ?? []).forEach((rule, index) => {
      if ((rule.applies_to ?? "entities") === section && this.matches(rule.match, thing, section)) {
        layers.push([rule.visual, { rule: index }]);
      }
    });
    if (thing.visual) layers.push([thing.visual, "own"]);
    for (const [visual, origin] of layers) {
      apply(look, visual, origin);
      if (visual.expanded) {
        look.expanded ??= { shape: null, params: {}, origins: {} };
        apply(look.expanded, visual.expanded, origin);
      }
    }
    return look;
  }

  resolveAll(): RawLooks {
    return {
      entities: new Map(this.atlas.entities.map((e) => [e.id, this.resolve(e, "entities")])),
      relationships: (this.atlas.relationships ?? []).map((r: Relationship) =>
        this.resolve(r, "relationships"),
      ),
      groups: new Map((this.atlas.groups ?? []).map((g: Group) => [g.id, this.resolve(g, "groups")])),
    };
  }
}

/** Read a binding path such as `metrics.loc` or `tech.0`. Missing gives null. */
export function readPath(thing: unknown, path: string): unknown {
  let value: unknown = thing;
  for (const part of path.split(".")) {
    if (value == null || part.startsWith("_")) return null;
    if (Array.isArray(value)) {
      value = /^\d+$/.test(part) ? value[Number(part)] : null;
    } else if (typeof value === "object") {
      value = Object.prototype.hasOwnProperty.call(value, part)
        ? (value as Record<string, unknown>)[part]
        : null;
    } else {
      return null;
    }
  }
  return value ?? null;
}
