// The team as a facet: Colour → Team, and `owner:<team>` / `owner:nobody` in the filter bar.
import type { EntityNode, World } from "../atlas/world";
import { facets } from "../view/facets";
import { registerFilterKey } from "../view/filter";
import { Vocab, type TagDef } from "../vocab/vocab";
import { decisionsFor, knowledge } from "./knowledge";
import { hasTeams, ownersOf, unowned } from "./model";

export const NOBODY = "nobody";

facets.register("owner", {
  label: "Team",
  kind: "category",
  meaning: "The team that looks after most of it, from CODEOWNERS and the team file.",
  empty: "No owners in this map.",
  value(entity, world) {
    if (!hasTeams(world)) return null;
    const first = ownersOf(entity, world)[0];
    if (first) return first.team.name;
    return unowned(entity, world) ? NOBODY : null;
  },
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
  value: (entity, world) => sensitivityOf(entity, world),
});

registerFilterKey("decision", (e, world) => decisionsFor(world, e.id).flatMap(({ decision }) => [decision.id, decision.title]));
registerFilterKey("term", (e, world) => [e.id, ...world.ancestors(e.id)].flatMap((id) => (knowledge(world).termsOf.get(id) ?? []).map((t) => t.term)));
