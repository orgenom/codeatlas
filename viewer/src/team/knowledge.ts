// Team knowledge beyond owners, as the viewer reads it: where things go
// (homes), the team's words (terms), why it is built this way (decisions),
// tours and recipes (guides), and role lenses. Pure functions over the world,
// cached per world, so they are easy to test and a plugin can reuse them.
//
// As with owners, nothing here is worked out by the viewer: `codeatlas
// assemble` and `codeatlas team apply` read the team's files and write it all
// into the atlas, each piece with a status saying how sure it is.
import type { Decision, Guide, Home1, HomeHealth, Lens, Term } from "../atlas/types.gen";
import type { World } from "../atlas/world";

export type Status = "agreed" | "read" | "proposed";

/** What each status means, in a reader's words. Surest first. */
export const STATUS: Record<Status, { label: string; meaning: string }> = {
  agreed: { label: "agreed", meaning: "A person wrote this in the team file." },
  read: { label: "read", meaning: "Read from the team's own files: a decision record, a glossary or a tour." },
  proposed: { label: "proposed", meaning: "Suggested by the explorer. Nobody has agreed to it yet." },
};

export interface HomeNode {
  id: string;
  for: string;
  aliases?: string[];
  source?: string | null;
  where: string;
  name?: string | null;
  formats?: string[];
  limits?: { max_kb?: number | null } | null;
  summary?: string | null;
  example?: string | null;
  template?: string | null;
  recipe?: string | null;
  owner?: string | null;
  status?: string | null;
  health?: HomeHealth | null;
  /** The entity it sits in, with the document's prefix. */
  entity: string | null;
  doc: number;
}
export interface TermNode {
  term: string;
  means: string;
  aliases?: string[];
  status?: string | null;
  /** What it names, with the document's prefix. */
  maps: string[];
  doc: number;
}
export interface DecisionNode {
  id: string;
  title: string;
  status?: string | null;
  date?: string | null;
  source?: string | null;
  file?: string | null;
  affects: string[];
  superseded_by: string | null;
  doc: number;
}
export type GuideNode = Guide & { doc: number; prefix: string };

export interface Knowledge {
  homes: HomeNode[];
  terms: TermNode[];
  decisions: DecisionNode[];
  guides: GuideNode[];
  lenses: Lens[];
  /** Entity or group id to the terms that name it. */
  termsOf: Map<string, TermNode[]>;
  /** Entity id to the decisions that shaped it. */
  decisionsOf: Map<string, DecisionNode[]>;
}

const cache = new WeakMap<World, { docs: number; value: Knowledge }>();

export function knowledge(world: World): Knowledge {
  const hit = cache.get(world);
  if (hit && hit.docs === world.docs.length) return hit.value;
  const value: Knowledge = { homes: [], terms: [], decisions: [], guides: [], lenses: [], termsOf: new Map(), decisionsOf: new Map() };
  world.docs.forEach((doc, index) => {
    const atlas = doc.atlas as { homes?: Home1[]; terms?: Term[]; decisions?: Decision[]; guides?: Guide[]; lenses?: Lens[] };
    const p = (id: string) => doc.prefix + id;
    for (const home of atlas.homes ?? []) value.homes.push({ ...(home as Omit<HomeNode, "entity" | "doc">), entity: home.entity ? p(home.entity) : null, doc: index });
    for (const term of atlas.terms ?? []) value.terms.push({ ...(term as Omit<TermNode, "maps" | "doc">), maps: (term.maps ?? []).map(p), doc: index });
    for (const d of atlas.decisions ?? []) {
      value.decisions.push({ ...(d as Omit<DecisionNode, "doc">), id: p(d.id), affects: (d.affects ?? []).map(p), superseded_by: d.superseded_by ? p(d.superseded_by) : null, doc: index });
    }
    for (const guide of atlas.guides ?? []) value.guides.push({ ...guide, doc: index, prefix: doc.prefix });
    if (index === 0) value.lenses.push(...(atlas.lenses ?? []));
  });
  for (const term of value.terms) for (const id of term.maps) value.termsOf.set(id, [...(value.termsOf.get(id) ?? []), term]);
  for (const d of value.decisions) for (const id of d.affects) value.decisionsOf.set(id, [...(value.decisionsOf.get(id) ?? []), d]);
  cache.set(world, { docs: world.docs.length, value });
  return value;
}

/** Homes that sit in an entity or anywhere inside it, nearest first. */
export function homesIn(world: World, id: string): HomeNode[] {
  const depth = (h: HomeNode) => (h.entity ? world.ancestors(h.entity).length : 0);
  return knowledge(world)
    .homes.filter((h) => h.entity && (h.entity === id || world.isAncestor(id, h.entity)))
    .sort((a, b) => depth(a) - depth(b));
}

/** Decisions that shaped an entity: named for it, or for something it sits in. Its own first. */
export function decisionsFor(world: World, id: string): { decision: DecisionNode; inherited: string | null }[] {
  const of = knowledge(world).decisionsOf;
  const out: { decision: DecisionNode; inherited: string | null }[] = [];
  const seen = new Set<string>();
  for (const at of [id, ...world.ancestors(id)]) {
    for (const decision of of.get(at) ?? []) {
      if (seen.has(decision.id)) continue;
      seen.add(decision.id);
      out.push({ decision, inherited: at === id ? null : at });
    }
  }
  return out;
}

/** How a home is doing: "3 of 4 files follow it". */
export function healthText(home: HomeNode): string | null {
  const h = home.health;
  if (!h || !h.files) return null;
  return `${h.follow} of ${h.files} file${h.files === 1 ? "" : "s"} follow it`;
}

export const broken = (home: HomeNode): number => (home.health ? home.health.files - home.health.follow : 0);

/** The pattern a reader types: folder and name together. */
export const homePattern = (home: HomeNode): string => `${home.where}${home.name ?? ""}`;

/** Words a question can name a home by. */
export const homeWords = (home: HomeNode): string[] => [home.for, home.id, ...(home.aliases ?? [])].map((w) => w.toLowerCase());

/** A superseded or rejected decision no longer holds. */
export const stillHolds = (d: DecisionNode): boolean => !d.superseded_by && !["superseded", "rejected", "deprecated"].includes((d.status ?? "").toLowerCase());
