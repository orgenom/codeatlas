// Dependency health: what the relationships say is wrong, not just what exists.
// The same three checks as `codeatlas health` (src/codeatlas/health.py):
//
//   cycles          things that each reach every other by following links
//   against grain   links between ordered layers that run the minority way
//   broken          relationships a `constraints` entry forbids and none of its `except` allows
//
// Cycles are looked for at every level of the tree, because two packages can
// depend on each other through modules that never form a loop themselves.
// Links to and from outside services (and containers holding nothing else) are
// left out of loops: two codebases that call the same service do not need each
// other. tests/fixtures/health holds cases both implementations must agree on.
import type { World } from "../atlas/world";
import type { Bundle } from "./edges";

/** Kinds that mean "the source needs the target". Producing and checking are not dependencies. */
export const DEPENDENCY_KINDS = new Set(["depends_on", "calls", "reads", "writes", "consumes", "implements", "extends"]);

/** The kind of an outside service. Anything with `origin: external` counts too. */
export const EXTERNAL_KIND = "external_service";

export interface Finding {
  kind: "cycle" | "against_grain" | "broken_constraint";
  text: string;
  entities: string[];
  /** Indexes into `world.relationships`. */
  rels: number[];
  constraint?: string;
}

export interface Health {
  findings: Finding[];
  /** For each relationship with something wrong, the findings it is part of. */
  byRel: Map<number, Finding[]>;
  /** For each entity in a loop at its own level, how many things the loop holds. */
  cycleSize: Map<string, number>;
}

/** Tarjan's algorithm without recursion. Components of two or more only. */
export function stronglyConnected(nodes: string[], edges: Map<string, Set<string>>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let counter = 0;
  for (const root of nodes) {
    if (index.has(root)) continue;
    const visit = (node: string) => {
      index.set(node, counter);
      low.set(node, counter++);
      stack.push(node);
      onStack.add(node);
      return { node, next: [...(edges.get(node) ?? [])].sort(), at: 0 };
    };
    const work = [visit(root)];
    while (work.length) {
      const top = work[work.length - 1]!;
      if (top.at < top.next.length) {
        const nxt = top.next[top.at++]!;
        if (!index.has(nxt)) work.push(visit(nxt));
        else if (onStack.has(nxt)) low.set(top.node, Math.min(low.get(top.node)!, index.get(nxt)!));
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.node, Math.min(low.get(parent.node)!, low.get(top.node)!));
      if (low.get(top.node) === index.get(top.node)) {
        const component: string[] = [];
        for (;;) {
          const member = stack.pop()!;
          onStack.delete(member);
          component.push(member);
          if (member === top.node) break;
        }
        if (component.length > 1) out.push(component.sort());
      }
    }
  }
  return out.sort((a, b) => a.join().localeCompare(b.join()));
}

interface Selector {
  entity?: string | null;
  group?: string | null;
  kind?: string | null;
  tag?: string | null;
}

interface Allowance {
  relationship?: string | null;
  from?: Selector | null;
  to?: Selector | null;
}

interface Constraint {
  id: string;
  text: string;
  forbid_from: Selector;
  forbid_to: Selector;
  kinds?: string[];
  except?: Allowance[];
}

const cache = new WeakMap<World, { size: number; health: Health }>();

export function health(world: World): Health {
  const hit = cache.get(world);
  if (hit && hit.size === world.relationships.length + world.entities.size) return hit.health;

  const findings: Finding[] = [];
  const name = (id: string) => world.entities.get(id)?.raw.name ?? id;
  // One list per thing, itself first and its root last, built once: every check below walks these.
  const chains = new Map<string, string[]>();
  const chain = (id: string): string[] => {
    let line = chains.get(id);
    if (!line) chains.set(id, (line = [id, ...world.ancestors(id)]));
    return line;
  };
  const depthOf = new Map<string, number>();
  for (const id of world.entities.keys()) depthOf.set(id, chain(id).length - 1);
  const outside = outsideOf(world);
  const deps = world.relationships.filter((r) => DEPENDENCY_KINDS.has(r.raw.kind) && r.from !== r.to);
  // Needing the same service, or being called back by it, does not make two parts of the code need each other.
  const loopDeps = deps.filter((r) => !outside.has(r.from) && !outside.has(r.to));

  // Cycles, level by level. At level d every end is lifted to its ancestor at depth d.
  const seen = new Set<string>();
  const cycleSize = new Map<string, number>();
  const maxDepth = Math.max(0, ...depthOf.values());
  // Things by number, shallowest first, so a level's lift is one pass: a thing deeper than the level takes its parent's answer.
  const ids = [...world.entities.keys()].sort((x, y) => depthOf.get(x)! - depthOf.get(y)!);
  const at = new Map(ids.map((id, i) => [id, i]));
  const depths = Int32Array.from(ids, (id) => depthOf.get(id)!);
  const parents = Int32Array.from(ids, (id) => at.get(world.entities.get(id)!.parent ?? "") ?? -1);
  const from = Int32Array.from(loopDeps, (r) => at.get(r.from)!);
  const to = Int32Array.from(loopDeps, (r) => at.get(r.to)!);
  const lifted = new Int32Array(ids.length);
  const holds = (outer: number, inner: number) => {
    for (let up = parents[inner]!; up >= 0; up = parents[up]!) if (up === outer) return true;
    return false;
  };
  for (let d = maxDepth; d >= 0; d--) {
    for (let i = 0; i < ids.length; i++) lifted[i] = depths[i]! <= d ? i : lifted[parents[i]!]!;
    const edges = new Map<string, Set<string>>();
    const via = new Map<number, { a: string; b: string; rels: number[] }>();
    for (let r = 0; r < loopDeps.length; r++) {
      const a = lifted[from[r]!]!;
      const b = lifted[to[r]!]!;
      if (a === b) continue;
      const key = a * ids.length + b;
      const pair = via.get(key);
      if (pair) {
        pair.rels.push(loopDeps[r]!.index);
        continue;
      }
      // A thing shallower than this level stays itself, so one end can still hold the other.
      if ((depths[a]! < d && holds(a, b)) || (depths[b]! < d && holds(b, a))) continue;
      const [ia, ib] = [ids[a]!, ids[b]!];
      let out = edges.get(ia);
      if (!out) edges.set(ia, (out = new Set()));
      out.add(ib);
      via.set(key, { a: ia, b: ib, rels: [loopDeps[r]!.index] });
    }
    const components = stronglyConnected([...edges.keys()].sort(), edges);
    // The links inside each loop, found in one pass over the pairs.
    const loopOf = new Map<string, number>();
    components.forEach((component, c) => component.forEach((id) => loopOf.set(id, c)));
    const inner: number[][] = components.map(() => []);
    for (const pair of via.values()) {
      const c = loopOf.get(pair.a);
      if (c !== undefined && c === loopOf.get(pair.b)) for (const rel of pair.rels) inner[c]!.push(rel);
    }
    components.forEach((component, c) => {
      const key = component.join("|");
      if (seen.has(key)) return;
      seen.add(key);
      for (const id of component) cycleSize.set(id, Math.max(cycleSize.get(id) ?? 0, component.length));
      findings.push({
        kind: "cycle",
        text: `${component.length} things depend on each other in a loop: ${component.map(name).join(", ")}.`,
        entities: component,
        rels: inner[c]!.sort((x, y) => x - y),
      });
    });
  }

  // Against the grain.
  const layers = new Map([...world.groups.values()].filter((g) => g.raw.kind === "layer" && g.raw.order != null).map((g) => [g.id, g]));
  const layerOf = (id: string) => {
    // By group id when one thing is in two layers, as `codeatlas health` does.
    for (const at of chain(id)) for (const g of world.groupsOf(at).sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))) if (layers.has(g.id)) return g;
    return null;
  };
  const crossing = (layers.size ? deps : [])
    .map((rel) => ({ rel, a: layerOf(rel.from), b: layerOf(rel.to) }))
    .filter((x) => x.a && x.b && x.a.raw.order !== x.b.raw.order)
    .map((x) => ({ ...x, dir: Number(x.b!.raw.order) > Number(x.a!.raw.order) ? 1 : -1 }));
  const up = crossing.filter((x) => x.dir > 0).length;
  const down = crossing.length - up;
  if (up && down && up !== down) {
    const minority = up < down ? 1 : -1;
    for (const x of crossing) {
      if (x.dir !== minority) continue;
      findings.push({
        kind: "against_grain",
        text: `${name(x.rel.from)} (${x.a!.raw.name}) ${x.rel.raw.kind.replaceAll("_", " ")} ${name(x.rel.to)} (${x.b!.raw.name}), against ${Math.max(up, down)} of ${crossing.length} links between layers.`,
        entities: [x.rel.from, x.rel.to],
        rels: [x.rel.index],
      });
    }
  }

  // Constraints.
  const matches = (selector: Selector, id: string, doc: number, prefix: string) => {
    const line = chain(id).map((at) => world.entities.get(at)!);
    if (selector.entity && !line.some((e) => e.id === prefix + selector.entity)) return false;
    if (selector.group && !line.some((e) => world.groupsOf(e.id).some((g) => g.id === prefix + selector.group))) return false;
    if (selector.kind && !line.some((e) => e.raw.kind === selector.kind)) return false;
    if (selector.tag && !line.some((e) => e.raw.tags?.includes(selector.tag!))) return false;
    return world.entities.get(id)?.doc === doc;
  };
  world.docs.forEach((doc, index) => {
    for (const rule of ((doc.atlas as { constraints?: Constraint[] }).constraints ?? [])) {
      for (const rel of world.relationships) {
        if (rel.doc !== index || rel.from === rel.to) continue;
        if (rule.kinds?.length && !rule.kinds.includes(rel.raw.kind)) continue;
        if (!matches(rule.forbid_from, rel.from, index, doc.prefix) || !matches(rule.forbid_to, rel.to, index, doc.prefix)) continue;
        // A link the rule allows on purpose is not a breach.
        const allowed = (rule.except ?? []).some(
          (a) =>
            (!a.relationship || rel.raw.id === a.relationship) &&
            (!a.from || matches(a.from, rel.from, index, doc.prefix)) &&
            (!a.to || matches(a.to, rel.to, index, doc.prefix)),
        );
        if (allowed) continue;
        findings.push({
          kind: "broken_constraint",
          text: `${name(rel.from)} ${rel.raw.kind.replaceAll("_", " ")} ${name(rel.to)}. Rule: ${rule.text}`,
          entities: [rel.from, rel.to],
          rels: [rel.index],
          constraint: rule.id,
        });
      }
    }
  });

  const byRel = new Map<number, Finding[]>();
  for (const finding of findings) {
    for (const rel of finding.rels) {
      const list = byRel.get(rel);
      if (list) list.push(finding);
      else byRel.set(rel, [finding]);
    }
  }
  const result: Health = { findings, byRel, cycleSize };
  cache.set(world, { size: world.relationships.length + world.entities.size, health: result });
  return result;
}

/** Outside services, and containers that hold nothing else. */
export function outsideOf(world: World): Set<string> {
  const memo = new Map<string, boolean>();
  const outside = (id: string): boolean => {
    const known = memo.get(id);
    if (known !== undefined) return known;
    memo.set(id, false); // A parent loop is not outside.
    const entity = world.entities.get(id);
    const value = Boolean(
      entity && (entity.raw.origin === "external" || entity.raw.kind === EXTERNAL_KIND || (entity.children.length > 0 && entity.children.every(outside))),
    );
    memo.set(id, value);
    return value;
  };
  return new Set([...world.entities.keys()].filter(outside));
}

const RANK = { cycle: 0, against_grain: 1, broken_constraint: 2 };

/** A sort key both implementations compute the same way (see `finding_key` in health.py). */
export const findingKey = (f: Finding): string => `${RANK[f.kind]}|${f.entities.join(",")}|${f.rels.join(",")}|${f.constraint ?? ""}`;

/** The findings a drawn belt is part of, worst kind first. */
export function beltFindings(world: World, bundle: Bundle): Finding[] {
  const found = new Set<Finding>();
  const all = health(world);
  for (const rel of bundle.rels) for (const finding of all.byRel.get(rel) ?? []) found.add(finding);
  const worst = { broken_constraint: 0, cycle: 1, against_grain: 2 };
  return [...found].sort((a, b) => worst[a.kind] - worst[b.kind]);
}
