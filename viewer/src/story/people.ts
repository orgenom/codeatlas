// The people of a map: who sets things off, and what each of them starts.
//
// An atlas can draw its users as entities of kind `actor` (the skill gathers
// them in one "People" group). When it does, that group is the one place users
// stand: no walker is put at the scattered places flows begin, and each person
// answers for their own user stories and the flows they start.
//
// A story names its actor in words ("a player", "the clock and an operator"),
// so a person is matched to a story by the words they share. A flow belongs to
// the person who has a link into the place it begins.
import type { EntityNode, World } from "../atlas/world";
import { flowsIn, storiesOf, type Story } from "./model";

export const ACTOR_KIND = "actor";

const SMALL = new Set(["a", "an", "the", "and", "or", "of", "their", "its", "who", "someone", "some", "any", "our"]);
const words = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !SMALL.has(w))
    // "admins" and "admin" are one word.
    .map((w) => (w.length > 3 && w.endsWith("s") ? w.slice(0, -1) : w));

/**
 * How well a story's actor text names a person: 2 when the person's whole name
 * is in it, 1 when they share a word, 0 when they share none.
 */
export function namesActor(actor: string | null | undefined, person: { id: string; name: string }): number {
  if (!actor) return 0;
  if (actor === person.id) return 2;
  const said = new Set(words(actor));
  const name = words(person.name);
  if (!name.length || !said.size) return 0;
  const shared = name.filter((w) => said.has(w)).length;
  return shared === name.length ? 2 : shared > 0 ? 1 : 0;
}

export interface Person {
  id: string;
  name: string;
  /** The user stories this person lives through, best match first. */
  stories: Story[];
  /** Ids of the flows that begin somewhere this person has a link into. */
  flows: string[];
}

export function isActor(entity: EntityNode | undefined): boolean {
  return entity?.raw.kind === ACTOR_KIND;
}

const cache = new WeakMap<World, { flows: number; people: Map<string, Person> }>();

/** Every person on the map with what they start. Empty when the atlas draws no people. */
export function peopleOf(world: World): Map<string, Person> {
  const kept = cache.get(world);
  // A child atlas loaded later brings flows and people with it.
  if (kept && kept.flows === world.flows.length + world.entities.size) return kept.people;
  const people = new Map<string, Person>();
  for (const entity of world.entities.values()) {
    if (isActor(entity)) people.set(entity.id, { id: entity.id, name: entity.raw.name, stories: [], flows: [] });
  }
  if (people.size) {
    // A flow is started by whoever has a link into the place it begins, or into something around or inside it.
    const reach = new Map<string, string[]>();
    for (const rel of world.relationships) {
      if (people.has(rel.from)) reach.set(rel.from, [...(reach.get(rel.from) ?? []), rel.to]);
    }
    const starters = new Map<string, string[]>();
    for (const flow of world.flows) {
      const at = flow.steps[0]?.at;
      if (!at) continue;
      // The closest claim wins: a link to the very place, before a link to something it is inside.
      const exact: string[] = [];
      const near: string[] = [];
      for (const [person, targets] of reach) {
        if (targets.includes(at)) exact.push(person);
        else if (targets.some((t) => world.isAncestor(t, at) || world.isAncestor(at, t))) near.push(person);
      }
      const who = exact.length ? exact : near;
      starters.set(flow.id, who);
      for (const person of who) people.get(person)!.flows.push(flow.id);
    }
    for (const story of storiesOf(world)) {
      if (story.lone || story.guide) continue;
      const scored = [...people.values()].map((p) => ({ p, score: namesActor(story.actor, p) })).filter((x) => x.score > 0);
      const best = Math.max(0, ...scored.map((x) => x.score));
      let who = scored.filter((x) => x.score === best).map((x) => x.p);
      // A story whose actor matches no one goes to whoever starts its first flow.
      if (!who.length) {
        const first = flowsIn(story)[0];
        who = (first ? (starters.get(first.id) ?? []) : []).map((id) => people.get(id)!);
      }
      for (const person of who) person.stories.push(story);
    }
  }
  cache.set(world, { flows: world.flows.length + world.entities.size, people });
  return people;
}

/** True when the atlas draws its users, so they are the one place a reader starts from. */
export function hasPeople(world: World): boolean {
  return world.keep("people", () => {
    for (const entity of world.entities.values()) if (isActor(entity)) return true;
    return false;
  });
}

/** The stories no person on the map was matched to, so nothing is lost from the People group. */
export function unclaimedStories(world: World): Story[] {
  const claimed = new Set([...peopleOf(world).values()].flatMap((p) => p.stories.map((s) => s.id)));
  return storiesOf(world).filter((s) => !s.lone && !s.guide && !claimed.has(s.id));
}
