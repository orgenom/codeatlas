// The team as a facet: Colour → Team, and `owner:<team>` / `owner:nobody` in the filter bar.
import type { EntityNode, World } from "../atlas/world";
import { facets } from "../view/facets";
import { registerFilterKey } from "../view/filter";
import { Vocab, type TagDef } from "../vocab/vocab";
import { decisionsFor, knowledge } from "./knowledge";
import { hasTeams, ownersOf, unowned } from "./model";

export const NOBODY = "nobody";

/** The team named for an entity itself (its largest share), `nobody` for code no one is named for, else null. */
function ownTeam(entity: EntityNode, world: World): string | null {
  const first = ownersOf(entity, world)[0];
  if (first) return first.team.name;
  return unowned(entity, world) ? NOBODY : null;
}

const ownerCache = new WeakMap<World, { size: number; docs: number; value: Map<string, string> }>();

/**
 * The team that looks after each entity. A container no one is named for takes the team with the largest share
 * of what is inside it (each owner's share of each thing, `nobody` counting a whole thing), so a closed area wears
 * the colour of the team that mostly looks after it, as `sensitivity` rolls up.
 */
function ownerTeams(world: World): Map<string, string> {
  const hit = ownerCache.get(world);
  if (hit && hit.size === world.entities.size && hit.docs === world.docs.length) return hit.value;
  const value = new Map<string, string>();
  const tally = new Map<string, Map<string, number>>();
  for (const entity of world.entities.values()) {
    const own = ownTeam(entity, world);
    if (own == null) continue;
    value.set(entity.id, own);
    const owners = ownersOf(entity, world);
    const shares: [string, number][] = owners.length ? owners.map((o) => [o.team.name, o.share]) : [[NOBODY, 1]];
    for (const id of world.ancestors(entity.id)) {
      const t = tally.get(id) ?? new Map<string, number>();
      for (const [team, share] of shares) t.set(team, (t.get(team) ?? 0) + share);
      tally.set(id, t);
    }
  }
  for (const [id, t] of tally) {
    if (value.has(id)) continue;
    const [best] = [...t].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (best) value.set(id, best[0]);
  }
  ownerCache.set(world, { size: world.entities.size, docs: world.docs.length, value });
  return value;
}

facets.register("owner", {
  label: "Team",
  kind: "category",
  meaning: "The team that looks after most of it, from CODEOWNERS and the team file. A container no one is named for takes the team with the largest share of what is inside it.",
  empty: "No owners in this map.",
  source: "owners",
  sourceLine: (world) => {
    const n = ownerTeams(world).size;
    return n ? `Team · ${n} parts attributed (CODEOWNERS / team config)` : null;
  },
  value: (entity, world) => (hasTeams(world) ? (ownerTeams(world).get(entity.id) ?? null) : null),
});
// `owner:` in the filter asks who is named for the thing itself, not the team a container rolls up to.
registerFilterKey("owner", (entity, world) => {
  const own = hasTeams(world) ? ownTeam(entity, world) : null;
  return own ? [own] : [];
});

// -- stage and sensitivity ------------------------------------------------------------

facets.register("stage", {
  label: "Stage",
  kind: "category",
  meaning: "Experimental, production or deprecated, as the team file or the code says.",
  value: (entity) => (entity.raw as { stage?: string | null }).stage ?? null,
});

/** Tags of the sensitivity family, most sensitive first. Packs can add more; the app passes its vocabulary in. */
let sensitive = new Map<string, number>(
  [...Vocab.core().tags()].filter(([, t]) => t.family === "sensitivity").map(([name, t]) => [name, t.rank ?? 99]),
);
export function useTags(tags: Map<string, TagDef>): void {
  const found = [...tags].filter(([, t]) => t.family === "sensitivity");
  if (found.length) sensitive = new Map(found.map(([name, t]) => [name, t.rank ?? 99]));
}

const sensitivityCache = new WeakMap<World, { size: number; tags: Map<string, number>; value: Map<string, string> }>();

/** The most sensitive data each entity touches, counting what is inside it. Empty when nothing is tagged. */
function sensitivities(world: World): Map<string, string> {
  const hit = sensitivityCache.get(world);
  if (hit && hit.size === world.entities.size && hit.tags === sensitive) return hit.value;
  const value = new Map<string, string>();
  const rank = (tag: string | undefined) => (tag ? (sensitive.get(tag) ?? 99) : 99);
  for (const entity of world.entities.values()) {
    let best: string | undefined;
    for (const tag of entity.raw.tags ?? []) if (sensitive.has(tag) && rank(tag) < rank(best)) best = tag;
    if (!best) continue;
    // Whatever holds it handles it too.
    for (const id of [entity.id, ...world.ancestors(entity.id)]) if (rank(best) < rank(value.get(id))) value.set(id, best);
  }
  sensitivityCache.set(world, { size: world.entities.size, tags: sensitive, value });
  return value;
}

export function sensitivityOf(entity: EntityNode, world: World): string | null {
  return sensitivities(world).get(entity.id) ?? null;
}

facets.register("sensitivity", {
  label: "Sensitive data",
  kind: "category",
  meaning: "The most sensitive data it or anything inside it handles: secrets, payments, personal data...",
  empty: "No sensitive data is marked in this map.",
  source: "tags",
  order: (v) => sensitive.get(v) ?? 99,
  palette: ["bad", "warn", "accent-4", "accent-5", "accent-2", "muted"],
  sourceLine: () => "Sensitivity · ranked from tags (most sensitive first)",
  value: (entity, world) => sensitivityOf(entity, world),
});

registerFilterKey("decision", (e, world) => decisionsFor(world, e.id).flatMap(({ decision }) => [decision.id, decision.title]));
registerFilterKey("term", (e, world) => [e.id, ...world.ancestors(e.id)].flatMap((id) => (knowledge(world).termsOf.get(id) ?? []).map((t) => t.term)));
