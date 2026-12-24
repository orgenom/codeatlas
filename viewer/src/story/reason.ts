// Why a story goes where it goes next.
//
// While playback travels from one place to the next, a card over the map says why
// (story/dock/overMap.ts). The atlas's own words come first: a step's `why`. A step without
// one is said from what the atlas does know about the hop: the link it takes, what it
// carries and when it happens, so every move is explained, if only by how it travels.
import type { World } from "../atlas/world";
import type { Stop } from "./model";

export interface Reason {
  /** The place the story is heading to, by name. */
  to: string;
  /** The place it leaves, by name, when the hop has one. */
  from: string | null;
  /** One sentence: the step's `why`, or the hop said from its link. */
  text: string;
  /** True when the atlas wrote it, false when it is said from the link. */
  written: boolean;
}

const nameOf = (world: World, id: string): string => world.entities.get(id)?.raw.name ?? id;

/** Why the story comes to this stop. Null where nothing travels: a trigger, a moment, a later pass. */
export function reasonOf(world: World, stop: Stop): Reason | null {
  const { beat } = stop;
  if (beat.kind !== "flow" || stop.again || stop.step < 1) return null;
  const step = beat.flow.steps[stop.step - 1];
  if (!step) return null;
  const before = stop.step > 1 ? beat.flow.steps[stop.step - 2] : undefined;
  const to = nameOf(world, step.at);
  const from = before && before.at !== step.at ? nameOf(world, before.at) : null;
  const why = step.raw.why?.trim();
  if (why) return { to, from, text: why, written: true };
  const link = step.via != null ? world.relationships[step.via] : undefined;
  const parts = [
    link ? `${link.raw.kind.replace(/_/g, " ")}${link.raw.label ? ` · ${link.raw.label}` : ""}` : null,
    step.raw.carries ? `carrying ${step.raw.carries}` : null,
    step.raw.condition ? `only when ${step.raw.condition}` : null,
  ].filter((p): p is string => Boolean(p));
  if (!parts.length) return null;
  return { to, from, text: parts.join(" · "), written: false };
}

/** Seconds to read a sentence at speed 1: about three words a second, never under one and a half. */
export function readingSeconds(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.5, words / 3);
}
