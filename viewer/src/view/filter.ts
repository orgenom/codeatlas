// Asking the scene questions: a filter picks entities by what is known about
// them, and a trace follows links up or down from one of them. Both answer
// with a set of things to keep solid. Everything else turns to glass, so
// nothing is ever hidden.
import type { EntityNode, World } from "../atlas/world";
import type { Bundle } from "./edges";
import { facet } from "./facets";

export interface Term {
  key: string | null;
  op: ":" | "=" | ">" | "<" | ">=" | "<=";
  value: string;
}

/** `kind:module risks>0 api` becomes three terms. Quotes keep a value with spaces together. */
export function parseFilter(query: string): Term[] {
  const terms: Term[] = [];
  for (const match of query.matchAll(/(?:([a-z_][\w.-]*)(>=|<=|:|=|>|<))?("([^"]*)"|\S+)/gi)) {
    const value = match[4] ?? match[3]!;
    if (value) terms.push({ key: match[1]?.toLowerCase() ?? null, op: (match[2] as Term["op"]) ?? ":", value });
  }
  return terms;
}

/** Keys the filter understands beyond facets. Each reads the values an entity has for that key. */
const TEXT_KEYS: Record<string, (e: EntityNode, world: World) => string[]> = {
  name: (e) => [e.raw.name],
  id: (e) => [e.id],
  tag: (e) => e.raw.tags ?? [],
  tech: (e) => e.raw.tech ?? [],
  aspect: (e) => (e.raw.notes ?? []).map((n) => n.aspect),
  group: (e, world) => world.groupsOf(e.id).flatMap((g) => [g.id, g.raw.name, g.raw.kind]),
  in: (e, world) => [e.id, ...world.ancestors(e.id)],
};

/** Add a filter key, such as `decision` from team knowledge. A facet of the same name wins. */
export function registerFilterKey(name: string, values: (e: EntityNode, world: World) => string[]): void {
  TEXT_KEYS[name] = values;
}

function test(entity: EntityNode, world: World, term: Term): boolean {
  const want = term.value.toLowerCase();
  if (term.key == null) {
    return [entity.raw.name, entity.raw.kind, entity.raw.summary ?? "", ...(entity.raw.tags ?? []), ...(entity.raw.tech ?? [])]
      .join(" ")
      .toLowerCase()
      .includes(want);
  }
  const text = TEXT_KEYS[term.key];
  if (text) {
    const values = text(entity, world).map((v) => v.toLowerCase());
    // `in` and `id` name one exact thing. The rest match loosely.
    return term.key === "in" || term.key === "id" || term.op === "=" ? values.includes(want) : values.some((v) => v.includes(want));
  }
  const f = facet(world, term.key);
  if (!f) return false;
  const value = f.value(entity, world);
  if (value == null) return false;
  if (typeof value === "number") {
    const n = Number(term.value);
    if (!Number.isFinite(n)) return false;
    switch (term.op) {
      case ">":
        return value > n;
      case "<":
        return value < n;
      case ">=":
        return value >= n;
      case "<=":
        return value <= n;
      default:
        return value === n;
    }
  }
  return term.op === "=" ? value.toLowerCase() === want : value.toLowerCase().includes(want);
}

/** Entities that satisfy every term, or null when the query is empty. */
export function matchFilter(world: World, query: string): Set<string> | null {
  const terms = parseFilter(query);
  if (!terms.length) return null;
  const out = new Set<string>();
  for (const entity of world.entities.values()) {
    if (terms.every((term) => test(entity, world, term))) out.add(entity.id);
  }
  return out;
}

/** Terms whose key is neither a filter key nor a facet of this world, to tell the reader about. */
export function unknownKeys(world: World, query: string): string[] {
  return [...new Set(parseFilter(query).map((t) => t.key).filter((k): k is string => k != null && !TEXT_KEYS[k] && !facet(world, k)))];
}

export interface Trace {
  id: string;
  /** `down` follows links the way they point: what this feeds. `up` goes against them: what feeds this. */
  dir: "up" | "down";
  /** How many links to follow. Zero means all the way. */
  hops: number;
}

/** What a trace reaches over the links as drawn, with how many hops away each thing is. */
export function runTrace(bundles: Bundle[], trace: Trace): { entities: Map<string, number>; edges: Set<string> } {
  const entities = new Map<string, number>([[trace.id, 0]]);
  const edges = new Set<string>();
  let frontier = [trace.id];
  for (let hop = 1; frontier.length && (trace.hops === 0 || hop <= trace.hops); hop++) {
    const next: string[] = [];
    for (const bundle of bundles) {
      for (const at of frontier) {
        const forward = bundle.a === at;
        const backward = bundle.b === at;
        if (!forward && !backward) continue;
        // An undirected link can be followed either way.
        const follows = !bundle.directed || (trace.dir === "down" ? forward : backward);
        if (!follows) continue;
        const other = forward ? bundle.b : bundle.a;
        edges.add(bundle.key);
        if (!entities.has(other)) {
          entities.set(other, hop);
          next.push(other);
        }
      }
    }
    frontier = next;
  }
  return { entities, edges };
}
