// Team knowledge as the viewer reads it: who looks after a thing, how to reach
// them, where to read more, and how to run the code. Pure functions over the
// world, so they are easy to test and a plugin can reuse them.
//
// Nothing here is worked out by the viewer. `codeatlas assemble` and
// `codeatlas team apply` read CODEOWNERS and .codeatlas/team.toml and write
// `teams`, `owner_rules`, each entity's `owners`, `links` and each source's
// `commands`; the viewer only shows them, saying where each came from.
import type { EntityNode, World } from "../atlas/world";
import type { Command, Link, Ownership, Source, Team1 as TeamRaw } from "../atlas/types.gen";

export type { Command, Link, Ownership };
export type Team = TeamRaw;

export interface Owner {
  team: Team;
  share: number;
  origin: Ownership["origin"];
}

/** What each origin means, in a reader's words. Strongest first. */
export const ORIGINS: Record<Ownership["origin"], { label: string; meaning: string }> = {
  codeowners: { label: "CODEOWNERS", meaning: "Read from the repository's CODEOWNERS file." },
  "team-file": { label: "team file", meaning: "Read from .codeatlas/team.toml, written by the team." },
  proposed: { label: "proposed", meaning: "Proposed by the explorer. No person has agreed to it yet." },
};

const teamCache = new WeakMap<World, { docs: number; value: Map<string, Team> }>();

/** Every team the loaded documents name, by id. A child atlas's teams join its parent's. */
export function teams(world: World): Map<string, Team> {
  const hit = teamCache.get(world);
  if (hit && hit.docs === world.docs.length) return hit.value;
  const value = new Map<string, Team>();
  for (const doc of world.docs) for (const team of doc.atlas.teams ?? []) if (!value.has(team.id)) value.set(team.id, team);
  teamCache.set(world, { docs: world.docs.length, value });
  return value;
}

export function hasTeams(world: World): boolean {
  return teams(world).size > 0;
}

/** Who looks after an entity, largest share first. Unknown team ids are kept, named by their id. */
export function ownersOf(entity: EntityNode, world: World): Owner[] {
  const known = teams(world);
  return (entity.raw.owners ?? []).map((o) => ({
    team: known.get(o.team) ?? { id: o.team, name: o.team },
    share: o.share,
    origin: o.origin,
  }));
}

/** True when an entity points at code but nobody is named for it. */
export function unowned(entity: EntityNode, world: World): boolean {
  return hasTeams(world) && Boolean(entity.raw.source?.length) && !(entity.raw.owners ?? []).length;
}

/**
 * The sources an entity stands for as a whole, where the run-it card belongs: a repository
 * entity's sources, or the source whose root (`.`) another entity points at, unless a
 * repository inside it already stands for that source.
 */
export function sourcesRootedAt(entity: EntityNode, world: World): Source[] {
  const refs = entity.raw.source ?? [];
  const ids = new Set<string>();
  if (entity.raw.kind === "repository") for (const ref of refs) ids.add(ref.source);
  else {
    const below = new Set(
      world
        .descendants(entity.id)
        .map((id) => world.entities.get(id)!)
        .filter((e) => e.raw.kind === "repository")
        .flatMap((e) => (e.raw.source ?? []).map((r) => r.source)),
    );
    for (const ref of refs) if (["", ".", "./"].includes(ref.path) && !below.has(ref.source)) ids.add(ref.source);
  }
  return [...ids].map((id) => world.source(entity.doc, id)).filter((s): s is Source => s != null);
}

/** Commands in the order a newcomer needs them. Unknown verbs keep their place after the known ones. */
const VERB_ORDER = ["setup", "build", "test", "run", "lint", "deploy"];
export function orderedCommands(source: Source): Command[] {
  const rank = (c: Command) => {
    const i = VERB_ORDER.indexOf(c.does);
    return i === -1 ? VERB_ORDER.length : i;
  };
  return [...(source.commands ?? [])].sort((a, b) => rank(a) - rank(b));
}

/** A value safe to put in the filter bar: quoted when it has spaces. */
export function filterValue(name: string): string {
  return /\s/.test(name) ? `"${name.replaceAll('"', "")}"` : name;
}
