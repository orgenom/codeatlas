// How parts lean on each other: links, flows, tests, stories. A part counts for everything inside it:
// a link to checkout/main.go is a link to checkout. The same rules as src/codeatlas/team/graph.py.
import type { FlowNode, RelNode, World } from "../atlas/world";
import { byCode } from "./find";
import { GRAMMAR } from "./grammar";

/** One part on the other end of links, seen from the part asked about. */
export interface Tie {
  id: string;
  kinds: string[];
  /** The parts inside the subject the links touch, when they are not the subject itself. */
  inner: string[];
  labels: string[];
}

/** A flow and the steps (from 1) at which it is in the part asked about. */
export interface Visit {
  flow: FlowNode;
  steps: number[];
}

export interface StoryRef {
  actor: string;
  name: string;
}

interface Beat {
  flow?: string;
  beats?: Beat[];
  branches?: { beats?: Beat[] }[];
  tracks?: { beats?: Beat[] }[];
}

const GROUPINGS = new Set(GRAMMAR.groupings);
const TESTS = new Set(GRAMMAR.tests);
const ASIDE = new Set(GRAMMAR.aside);
const CODE = new Set(GRAMMAR.code.slice(0, 2));
const STILL = new Set(GRAMMAR.still);
const FEEDS = new Map(Object.entries(GRAMMAR.feeds));

const has = (list: string[], value: string | null | undefined) => {
  if (value && !list.includes(value)) list.push(value);
};

export class Graph {
  constructor(readonly world: World) {}

  inside(id: string): string[] {
    return [id, ...this.world.descendants(id)];
  }

  /** Parts directly inside, in the atlas's own order. */
  children(id: string): string[] {
    const own = new Set(this.world.entities.get(id)?.children);
    return own.size ? [...this.world.entities.keys()].filter((k) => own.has(k)) : [];
  }

  /** A cluster, a repository or a system: a frame around parts, not a part that breaks. */
  grouping(id: string): boolean {
    return GROUPINGS.has(this.world.entities.get(id)?.raw.kind ?? "");
  }

  name(id: string): string {
    return this.world.entities.get(id)?.raw.name || id;
  }

  /** A name that can be told apart: "main.go in checkout". */
  label(id: string, seenFrom?: string): string {
    const parent = this.world.entities.get(id)?.parent;
    if (!parent || this.grouping(parent)) return this.name(id);
    if (seenFrom !== undefined && (parent === seenFrom || this.world.isAncestor(parent, seenFrom))) return this.name(id);
    return `${this.name(id)} in ${this.name(parent)}`;
  }

  /** Parts outside that use a part, or anything in it. */
  users(id: string): Tie[] {
    return this.from(id, (kind) => !TESTS.has(kind) && !FEEDS.has(kind));
  }

  /** Tests that check a part, or anything in it. They often live inside it. */
  tests(id: string): Tie[] {
    const ties = new Map<string, Tie>();
    for (const r of this.world.relationships) {
      if (TESTS.has(r.raw.kind) && r.from !== id && (r.to === id || this.world.isAncestor(id, r.to))) this.tie(ties, r.from, r.raw.kind, r.to, r.raw.label);
    }
    return this.ordered(ties, id);
  }

  /** Parts outside that make a part, or tell it something, without using it. */
  makers(id: string): Tie[] {
    return this.from(id, (kind) => FEEDS.has(kind));
  }

  private from(id: string, takes: (kind: string) => boolean): Tie[] {
    const ties = new Map<string, Tie>();
    this.each(id, (r, inward) => {
      if (inward && takes(r.raw.kind)) this.tie(ties, r.from, r.raw.kind, r.to, r.raw.label);
    });
    return this.ordered(ties, id);
  }

  /** Parts outside that a part, or anything in it, has a link to. */
  needs(id: string): Tie[] {
    const ties = new Map<string, Tie>();
    this.each(id, (r, inward) => {
      if (!inward && !FEEDS.has(r.raw.kind)) this.tie(ties, r.to, r.raw.kind, r.from, r.raw.label);
    });
    return this.ordered(ties, id);
  }

  /** Parts hit first when a part changes, or when it is `lost` at run time: its users, and what it makes or tells. */
  leaning(id: string, lost: boolean): Tie[] {
    const skip = (kind: string) => TESTS.has(kind) || (lost && STILL.has(kind));
    const ties = new Map<string, Tie>();
    this.each(id, (r, inward) => {
      const kind = r.raw.kind;
      if (skip(kind)) return;
      if (inward && !FEEDS.has(kind)) this.tie(ties, r.from, kind, r.to, r.raw.label);
      if (!inward && FEEDS.has(kind)) this.tie(ties, r.to, FEEDS.get(kind)!, r.from, null);
    });
    return this.ordered(ties, id);
  }

  /** Parts that lean on the first ones hit, and so on, nearest first. Frames neither pass a break on nor take one in. */
  further(id: string, first: string[], lost: boolean): string[] {
    const skip = (kind: string) => TESTS.has(kind) || FEEDS.has(kind) || (lost && STILL.has(kind));
    const frames = (at: string) => this.world.ancestors(at).filter((a) => !this.grouping(a));
    let ring = [...first.filter((i) => !this.grouping(i)), ...frames(id)];
    const seen = new Set([...this.inside(id), ...ring, ...first]);
    const out: string[] = [];
    while (ring.length) {
      const after: string[] = [];
      for (const at of ring) {
        const own = new Set(this.inside(at));
        for (const target of [at, ...frames(at)]) {
          for (const r of this.world.relationshipsOf(target)) {
            if (r.to !== target || own.has(r.from) || seen.has(r.from) || skip(r.raw.kind) || this.grouping(r.from)) continue;
            seen.add(r.from);
            after.push(r.from);
          }
        }
      }
      after.sort(byCode);
      out.push(...after);
      ring = after;
    }
    return out;
  }

  /** Readers of data only this part writes, with the store: they go quiet when it is lost. */
  starved(id: string): [reader: string, store: string][] {
    const inside = new Set(this.inside(id));
    const stores = new Set<string>();
    for (const at of inside) for (const r of this.world.relationshipsOf(at)) if (r.from === at && r.raw.kind === "writes" && !inside.has(r.to)) stores.add(r.to);
    const out: [string, string][] = [];
    for (const store of [...stores].sort(byCode)) {
      const links = this.inside(store).flatMap((at) => this.world.relationshipsOf(at).filter((r) => r.to === at && !inside.has(r.from)));
      if (links.some((r) => r.raw.kind === "writes")) continue;
      const readers = new Set(links.filter((r) => ["reads", "consumes"].includes(r.raw.kind) && !this.grouping(r.from)).map((r) => r.from));
      for (const reader of [...readers].sort(byCode)) out.push([reader, store]);
    }
    return out;
  }

  /** Flows with a step in a part. `running` leaves out steps that reach it while building or checking the code. */
  visits(id: string, running = false): Visit[] {
    const inside = new Set(this.inside(id));
    const out: Visit[] = [];
    for (const flow of this.world.flows) {
      const steps = flow.steps.flatMap((s, i) => {
        const via = s.via === null ? null : this.world.relationships[s.via];
        return inside.has(s.at) && !(running && via && STILL.has(via.raw.kind)) ? [i + 1] : [];
      });
      if (steps.length) out.push({ flow, steps });
    }
    return out;
  }

  /** Stories that play any of these flows. */
  stories(flows: string[]): StoryRef[] {
    const want = new Set(flows);
    return this.world.docs.flatMap((doc) =>
      (doc.atlas.stories ?? []).filter((s) => beats(s.beats as Beat[]).some((b) => b.flow != null && want.has(doc.prefix + b.flow))).map((s) => ({ actor: s.actor, name: s.name })),
    );
  }

  /** Every link that crosses a part's edge: `inward` when it points into the part. */
  /** How many links from outside end on each part, or on anything in it. */
  leaned(): Map<string, number> {
    const count = new Map<string, number>();
    for (const r of this.world.relationships) {
      if (TESTS.has(r.raw.kind)) continue;
      const own = new Set([r.from, ...this.world.ancestors(r.from)]);
      for (const at of [r.to, ...this.world.ancestors(r.to)]) if (!own.has(at)) count.set(at, (count.get(at) ?? 0) + 1);
    }
    return count;
  }

  /** The packages and modules that do the work: no tests, tools or generated code. */
  code(): string[] {
    const skip = new Set(this.world.relationships.flatMap((r) => (TESTS.has(r.raw.kind) ? [r.from] : r.raw.kind === "generates" ? [r.to] : [])));
    const off = (id: string) => skip.has(id) || (this.world.entities.get(id)?.raw.tags ?? []).some((t) => ASIDE.has(t));
    return [...this.world.entities.values()].filter((e) => CODE.has(e.raw.kind) && ![e.id, ...this.world.ancestors(e.id)].some(off)).map((e) => e.id);
  }

  /** Code no test checks, itself or through what is in it or holds it: the outermost parts, the most leaned on first. Null when the atlas has no tests. */
  untested(): string[] | null {
    const checked = new Set(this.world.relationships.filter((r) => TESTS.has(r.raw.kind)).map((r) => r.to));
    if (!checked.size) return null;
    const around = new Set([...checked].flatMap((id) => this.world.ancestors(id)));
    const tested = (id: string) => around.has(id) || checked.has(id) || this.world.ancestors(id).some((a) => !this.grouping(a) && checked.has(a));
    const bare = new Set(this.code().filter((id) => !tested(id)));
    const leaned = this.leaned();
    return [...bare].filter((id) => !this.world.ancestors(id).some((a) => bare.has(a))).sort((a, b) => (leaned.get(b) ?? 0) - (leaned.get(a) ?? 0) || byCode(a, b));
  }

  private each(id: string, visit: (r: RelNode, inward: boolean) => void): void {
    const inside = new Set(this.inside(id));
    for (const at of inside) {
      for (const r of this.world.relationshipsOf(at)) {
        if (inside.has(r.from) !== inside.has(r.to)) visit(r, r.to === at);
      }
    }
  }

  private tie(ties: Map<string, Tie>, other: string, kind: string, inner: string, label: string | null | undefined): void {
    const tie = ties.get(other) ?? { id: other, kinds: [], inner: [], labels: [] };
    ties.set(other, tie);
    has(tie.kinds, kind);
    has(tie.inner, inner);
    has(tie.labels, label);
  }

  private ordered(ties: Map<string, Tie>, id: string): Tie[] {
    const by = (name: (id: string) => string) => (a: string, b: string) => byCode(name(a).toLowerCase(), name(b).toLowerCase()) || byCode(a, b);
    for (const tie of ties.values()) {
      tie.kinds.sort(byCode);
      tie.labels.sort(byCode);
      tie.inner = tie.inner.filter((i) => i !== id).sort(by((i) => this.name(i)));
    }
    const order = by((i) => this.label(i, id));
    return [...ties.values()].sort((a, b) => order(a.id, b.id));
  }
}

const beats = (list: Beat[]): Beat[] => list.flatMap((b) => [b, ...beats(b.beats ?? []), ...[...(b.branches ?? []), ...(b.tracks ?? [])].flatMap((x) => beats(x.beats ?? []))]);
