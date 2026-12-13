// The world: every loaded atlas document merged into one set of lookups.
//
// It starts as one document. Opening an entity that has a `child_atlas` adds
// another, attached under that entity. Each document is styled by its own
// rules, and ids from a child are namespaced under the linking entity, so
// documents can never collide.
import { resolveLooks, type EntityLook, type Look, type LookContext } from "../style/looks";
import type { Overlay } from "./overlay";
import type { Atlas, Entity, Flow, Group, MetricDef, Relationship, Source, Step } from "./types";

export interface EntityNode {
  id: string;
  doc: number;
  raw: Entity;
  parent: string | null;
  children: string[];
  /** Tier of the entity's kind. Null for kinds outside the tier ladder, such as `cluster`. */
  tier: number | null;
  look: EntityLook;
}

export interface RelNode {
  index: number;
  doc: number;
  raw: Relationship;
  from: string;
  to: string;
  look: Look;
}

export interface GroupNode {
  id: string;
  doc: number;
  raw: Group;
  members: string[];
  parent: string | null;
  look: Look;
}

export interface FlowStep {
  raw: Step;
  at: string;
  /** Index into `world.relationships`, when the step arrives by one. */
  via: number | null;
}

export interface FlowNode {
  id: string;
  doc: number;
  raw: Flow;
  steps: FlowStep[];
}

export interface Coupling {
  a: string;
  b: string;
  /** Commits that touched both. */
  shared: number;
  /** Share of the rarer one's commits that also touched the other, 0 to 1. */
  degree: number;
  /** A relationship in the atlas already joins them. */
  linked: boolean;
  /** Why changing together with no link is expected: one side is tests, tooling or generated. */
  expected?: "tests" | "tooling" | "generated";
  /** When they had changed together often enough to count, as an ISO date. */
  since?: string;
}

/** A symbol inside a file, as `codeatlas metrics` found it. */
export interface SymbolFacts {
  name: string;
  kind: string;
  line: number;
  end?: number;
  public?: boolean;
}

/** One file an entity owns directly, as `codeatlas metrics` measured it. The station X-ray draws these as floors. */
export interface FileFacts {
  path: string;
  source: string;
  loc: number;
  complexity?: number;
  todos?: number;
  test?: boolean;
  symbols?: SymbolFacts[];
}

/** What an overlay knows about one entity. */
export interface OverlayEntry {
  metrics?: Record<string, number>;
  /** Words, not numbers: the main author, a team. Shown as categories. */
  facts?: Record<string, string>;
  files?: FileFacts[];
  /** Each metric's value at every date of the overlay's timeline. Null before it existed. */
  series?: Record<string, (number | null)[]>;
  /** First seen, as an ISO date, when that is inside the history read. */
  born?: string;
}

/**
 * A file of numbers beside the atlas: `<name>.overlay.json` (git history,
 * `codeatlas history`), `<name>.metrics.overlay.json` (computed from the code,
 * `codeatlas metrics`), or any other `<name>.<kind>.overlay.json` an importer
 * writes. Several load at once, each checked by atlas/overlay.ts first. Its
 * types are generated from the overlay schema.
 */
export type { Overlay } from "./overlay";

/** The dates a world can be shown at: from the first overlay that has a timeline. */
export interface Timeline {
  /** Unix seconds, oldest first. The last is "now" as the overlay saw it. */
  dates: number[];
  /** How much happened in each step, for the scrubber's bars. */
  activity: number[];
  kind: string;
}

export interface Doc {
  atlas: Atlas;
  /** Prepended to every id in this document. Empty for the root document. */
  prefix: string;
  /** Where the document came from, for resolving `child_atlas.href`. */
  url: string | null;
  sources: Map<string, Source>;
}

/** The separator between a linking entity's id and a child document's ids. */
export const CHILD_SEPARATOR = "::";

export class World {
  readonly docs: Doc[] = [];
  readonly entities = new Map<string, EntityNode>();
  readonly relationships: RelNode[] = [];
  readonly groups = new Map<string, GroupNode>();
  readonly flows: FlowNode[] = [];
  readonly roots: string[] = [];
  /** Pairs of entities that keep changing together, from a history overlay. */
  readonly couplings: Coupling[] = [];
  /** Names of the metrics an overlay brought, so the UI can say where a number came from. */
  readonly overlayMetrics = new Set<string>();
  /** The overlay files merged in, in order: what kind, and how fresh. */
  readonly overlays: { kind: string; generated_at: string | null; entities: number }[] = [];
  /** Word-valued facts from overlays (main author...), by entity. */
  readonly facts = new Map<string, Record<string, string>>();
  readonly factDefs = new Map<string, { label: string; description?: string; source?: string }>();
  /** Files each entity owns directly, from a metrics overlay. */
  readonly files = new Map<string, FileFacts[]>();
  /** The dates the scrubber can stop at. Null with no overlay timeline. */
  timeline: Timeline | null = null;
  /** The date shown, in unix seconds. Null is now. */
  time: number | null = null;
  /** Bumped whenever numbers change in place (the time moved), so caches keyed on the world know. */
  revision = 0;
  private readonly series = new Map<string, Record<string, (number | null)[]>>();
  private readonly born = new Map<string, number>();
  /** Today's values of every metric a series covers, put back when the time returns to now. */
  private readonly present = new Map<string, Record<string, number | undefined>>();
  /** Entities whose child atlas has been merged in. */
  readonly loadedChildren = new Set<string>();

  private readonly relsByEntity = new Map<string, number[]>();
  private readonly groupsByEntity = new Map<string, string[]>();
  private metricRanges = new Map<string, [number, number]>();
  private kept = new Map<string, unknown>();

  constructor(private ctx: LookContext) {}

  /** The theme looks were resolved for. */
  get theme() {
    return this.ctx.theme;
  }

  get root(): Doc | undefined {
    return this.docs[0];
  }

  /** Merge a document in. `under` attaches its roots beneath an existing entity. */
  addDoc(atlas: Atlas, options: { under?: string; url?: string | null } = {}): number {
    const index = this.docs.length;
    const prefix = options.under ? `${options.under}${CHILD_SEPARATOR}` : "";
    const doc: Doc = {
      atlas,
      prefix,
      url: options.url ?? null,
      sources: new Map((atlas.sources ?? []).map((s) => [s.id, s])),
    };
    this.docs.push(doc);
    const looks = resolveLooks(atlas, this.ctx);
    const id = (local: string) => prefix + local;

    for (const raw of atlas.entities) {
      const parent = raw.parent ? id(raw.parent) : (options.under ?? null);
      this.entities.set(id(raw.id), {
        id: id(raw.id),
        doc: index,
        raw,
        parent,
        children: [],
        tier: this.ctx.vocab.tier(raw.kind),
        look: looks.entities.get(raw.id)!,
      });
    }
    for (const raw of atlas.entities) {
      const node = this.entities.get(id(raw.id))!;
      if (node.parent) this.entities.get(node.parent)?.children.push(node.id);
      else this.roots.push(node.id);
    }
    const touched = new Set(atlas.entities.map((e) => (e.parent ? id(e.parent) : options.under)));
    for (const parent of touched) if (parent) this.sortChildren(parent);

    const relIndexById = new Map<string, number>();
    (atlas.relationships ?? []).forEach((raw, i) => {
      const rel: RelNode = {
        index: this.relationships.length,
        doc: index,
        raw,
        from: id(raw.from),
        to: id(raw.to),
        look: looks.relationships[i]!,
      };
      this.relationships.push(rel);
      if (raw.id) relIndexById.set(raw.id, rel.index);
      for (const end of [rel.from, rel.to]) {
        if (!this.relsByEntity.has(end)) this.relsByEntity.set(end, []);
        this.relsByEntity.get(end)!.push(rel.index);
      }
    });

    for (const raw of atlas.groups ?? []) {
      const members = (raw.members ?? []).map(id);
      this.groups.set(id(raw.id), {
        id: id(raw.id),
        doc: index,
        raw,
        members,
        parent: raw.parent ? id(raw.parent) : null,
        look: looks.groups.get(raw.id)!,
      });
      for (const member of members) {
        if (!this.groupsByEntity.has(member)) this.groupsByEntity.set(member, []);
        this.groupsByEntity.get(member)!.push(id(raw.id));
      }
    }

    for (const raw of atlas.flows ?? []) {
      this.flows.push({
        id: id(raw.id),
        doc: index,
        raw,
        steps: raw.steps.map((step) => ({
          raw: step,
          at: id(step.at),
          via: step.via ? (relIndexById.get(step.via) ?? null) : null,
        })),
      });
    }

    if (options.under) this.loadedChildren.add(options.under);
    this.metricRanges = new Map();
    this.kept = new Map();
    return index;
  }

  /**
   * Merge an overlay file: numbers that go stale faster than the atlas, such
   * as git history or what was measured in the code. Metrics land on the
   * entities, so every facet, gauge and filter sees them like any other
   * metric. Later overlays win for the same metric. Unknown ids are skipped.
   */
  applyOverlay(overlay: Overlay): { entities: number; couplings: number } {
    const root = this.docs[0];
    if (!root) return { entities: 0, couplings: 0 };
    const defs = ((root.atlas as { metric_defs?: Record<string, MetricDef> }).metric_defs ??= {});
    for (const [name, def] of Object.entries(overlay.metric_defs ?? {})) defs[name] ??= def;
    for (const [name, def] of Object.entries(overlay.fact_defs ?? {})) {
      if (!this.factDefs.has(name)) this.factDefs.set(name, { label: def.label, description: def.description ?? undefined, source: def.source ?? undefined });
    }
    const dates = (overlay.timeline?.dates ?? []).map((d) => Date.parse(d) / 1000).filter((t) => Number.isFinite(t));
    const ownTimeline = dates.length > 1 && !this.timeline;
    if (ownTimeline) {
      const activity = overlay.timeline!.commits ?? [];
      this.timeline = { dates, activity: dates.map((_, i) => Number(activity[i] ?? 0)), kind: overlay.kind ?? "overlay" };
    }
    // Series only line up with the timeline they were sampled for.
    const takesSeries = this.timeline != null && dates.length === this.timeline.dates.length;
    let entities = 0;
    for (const [id, entry] of Object.entries(overlay.entities ?? {})) {
      const node = this.entities.get(id);
      if (!node) continue;
      entities++;
      const metrics = ((node.raw as { metrics?: Record<string, number> }).metrics ??= {});
      for (const [name, value] of Object.entries(entry.metrics ?? {})) {
        if (typeof value !== "number") continue;
        metrics[name] = value;
        this.overlayMetrics.add(name);
      }
      if (entry.facts) this.facts.set(id, { ...this.facts.get(id), ...entry.facts });
      if (entry.files?.length) this.files.set(id, entry.files);
      if (takesSeries && entry.series) this.series.set(id, { ...this.series.get(id), ...entry.series });
      const born = entry.born ? Date.parse(entry.born) / 1000 : NaN;
      if (Number.isFinite(born)) this.born.set(id, born);
    }
    for (const c of overlay.couplings ?? []) {
      if (this.entities.has(c.a) && this.entities.has(c.b)) this.couplings.push({ ...c, since: c.since ?? undefined, expected: c.expected ?? undefined });
    }
    this.overlays.push({ kind: overlay.kind ?? "overlay", generated_at: overlay.generated_at ?? null, entities });
    this.metricRanges = new Map();
    this.kept = new Map();
    this.revision++;
    return { entities, couplings: this.couplings.length };
  }

  /** Each metric's values along the timeline for one entity, or undefined without a series. */
  seriesOf(id: string): Readonly<Record<string, (number | null)[]>> | undefined {
    return this.series.get(id);
  }

  /** The step of the timeline a date falls in: the last date at or before it. -1 before the first. */
  timeIndex(t: number | null = this.time): number {
    const dates = this.timeline?.dates;
    if (!dates) return -1;
    if (t == null) return dates.length - 1;
    let index = -1;
    for (let i = 0; i < dates.length && dates[i]! <= t + 1; i++) index = i;
    return index;
  }

  /**
   * Show every number as it stood on a date of the timeline (unix seconds),
   * or as it is now with null. Metrics with a series take their value at that
   * date. Returns whether anything changed.
   */
  setTime(t: number | null): boolean {
    if (!this.timeline || t === this.time) return false;
    const last = this.timeline.dates[this.timeline.dates.length - 1]!;
    if (t != null && t >= last) t = null;
    if (t === this.time) return false;
    const index = this.timeIndex(t);
    for (const [id, series] of this.series) {
      const raw = this.entities.get(id)?.raw as { metrics?: Record<string, number> } | undefined;
      if (!raw) continue;
      const metrics = (raw.metrics ??= {});
      let saved = this.present.get(id);
      if (!saved) {
        saved = Object.fromEntries(Object.keys(series).map((k) => [k, metrics[k]]));
        this.present.set(id, saved);
      }
      for (const name of Object.keys(series)) {
        const value = t == null ? saved[name] : index < 0 ? null : series[name]![index];
        if (typeof value === "number") metrics[name] = value;
        else delete metrics[name];
      }
    }
    this.time = t;
    this.metricRanges = new Map();
    this.kept = new Map();
    this.revision++;
    return true;
  }

  /** Did not exist yet at the date shown. Always false at now. */
  unborn(id: string): boolean {
    if (this.time == null) return false;
    const born = this.born.get(id);
    return born != null && born > this.time;
  }

  /** Couplings as they stood at the date shown. */
  couplingsNow(): Coupling[] {
    if (this.time == null) return this.couplings;
    const t = this.time;
    return this.couplings.filter((c) => !c.since || Date.parse(c.since) / 1000 <= t);
  }

  /** Recompute every look, for example after the theme changes. */
  restyle(ctx: LookContext): void {
    this.ctx = ctx;
    let relOffset = 0;
    for (const doc of this.docs) {
      const looks = resolveLooks(doc.atlas, ctx);
      for (const raw of doc.atlas.entities) {
        this.entities.get(doc.prefix + raw.id)!.look = looks.entities.get(raw.id)!;
      }
      for (const raw of doc.atlas.groups ?? []) {
        this.groups.get(doc.prefix + raw.id)!.look = looks.groups.get(raw.id)!;
      }
      looks.relationships.forEach((look, i) => (this.relationships[relOffset + i]!.look = look));
      relOffset += looks.relationships.length;
    }
  }

  private sortChildren(parent: string): void {
    const node = this.entities.get(parent);
    if (!node) return;
    const key = (id: string) => this.entities.get(id)!.raw.layout;
    node.children.sort(
      (a, b) =>
        (key(a)?.order ?? 1e9) - (key(b)?.order ?? 1e9) ||
        Number(key(b)?.importance ?? 0.5) - Number(key(a)?.importance ?? 0.5) ||
        a.localeCompare(b),
    );
  }

  entity(id: string | null | undefined): EntityNode | undefined {
    return id == null ? undefined : this.entities.get(id);
  }

  /**
   * A fact only a merged document or overlay, or a move of the time, can change (how deep a part
   * sits, how many are inside it, whether any part has states), worked out once and kept until then.
   * Asking every part again on each press cost tens of milliseconds on a map of 70,000 parts.
   */
  keep<T>(name: string, make: () => T): T {
    if (!this.kept.has(name)) this.kept.set(name, make());
    return this.kept.get(name) as T;
  }

  /** How many containers an entity sits inside: 0 for a root. The length of `ancestors`, without the list. */
  depth(id: string): number {
    return this.keep("depth", this.depths).get(id) ?? 0;
  }

  /** How many entities are beneath one, at any depth. The length of `descendants`, without the list. */
  inside(id: string): number {
    return this.keep("inside", this.insides).get(id) ?? 0;
  }

  private readonly depths = (): Map<string, number> => {
    const out = new Map<string, number>();
    const of = (at: string): number => {
      const known = out.get(at);
      if (known !== undefined) return known;
      const parent = this.entities.get(at)?.parent;
      const d = parent ? of(parent) + 1 : 0;
      out.set(at, d);
      return d;
    };
    for (const at of this.entities.keys()) of(at);
    return out;
  };

  private readonly insides = (): Map<string, number> => {
    const out = new Map<string, number>();
    const count = (at: string): number => {
      const known = out.get(at);
      if (known !== undefined) return known;
      let n = 0;
      for (const child of this.entities.get(at)?.children ?? []) n += 1 + count(child);
      out.set(at, n);
      return n;
    };
    for (const at of this.entities.keys()) count(at);
    return out;
  };

  /** Ancestors of an entity, nearest first. */
  ancestors(id: string): string[] {
    const out: string[] = [];
    for (let at = this.entities.get(id)?.parent; at; at = this.entities.get(at)?.parent) out.push(at);
    return out;
  }

  isAncestor(ancestor: string, id: string): boolean {
    return this.ancestors(id).includes(ancestor);
  }

  /** Every entity beneath one, at any depth. */
  descendants(id: string): string[] {
    const out: string[] = [];
    const stack = [...(this.entities.get(id)?.children ?? [])];
    while (stack.length) {
      const next = stack.pop()!;
      out.push(next);
      stack.push(...(this.entities.get(next)?.children ?? []));
    }
    return out;
  }

  relationshipsOf(id: string): RelNode[] {
    return (this.relsByEntity.get(id) ?? []).map((i) => this.relationships[i]!);
  }

  groupsOf(id: string): GroupNode[] {
    return (this.groupsByEntity.get(id) ?? []).map((g) => this.groups.get(g)!);
  }

  groupKinds(): string[] {
    return [...new Set([...this.groups.values()].map((g) => g.raw.kind))];
  }

  source(doc: number, id: string): Source | undefined {
    return this.docs[doc]?.sources.get(id);
  }

  metricDef(doc: number, name: string): MetricDef | undefined {
    const defs = (this.docs[doc]?.atlas.metric_defs ?? this.root?.atlas.metric_defs) as
      | Record<string, MetricDef>
      | undefined;
    return defs?.[name] ?? (this.root?.atlas.metric_defs as Record<string, MetricDef> | undefined)?.[name];
  }

  /** Lowest and highest value of a metric across every entity, for gauges. */
  metricRange(name: string): [number, number] {
    let range = this.metricRanges.get(name);
    if (!range) {
      const values = [...this.entities.values()]
        .map((e) => (e.raw.metrics as Record<string, unknown> | undefined)?.[name])
        .filter((v): v is number => typeof v === "number");
      range = values.length ? [Math.min(...values), Math.max(...values)] : [0, 1];
      this.metricRanges.set(name, range);
    }
    return range;
  }

  /** Highest tier present, for the "show down to" control. */
  tiers(): number[] {
    return [...new Set([...this.entities.values()].map((e) => e.tier).filter((t) => t != null))]
      .map(Number)
      .sort((a, b) => a - b);
  }
}
