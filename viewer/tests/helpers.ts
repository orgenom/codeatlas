import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { loadAtlas } from "../src/atlas/load";
import type { Atlas } from "../src/atlas/types";
import { World } from "../src/atlas/world";
import "../src/shapes";
import { shapes } from "../src/shapes";
import type { LookContext } from "../src/style/looks";
import { themes } from "../src/style/themes";
import { Vocab } from "../src/vocab/vocab";

export const repo = resolve(import.meta.dirname, "../..");

export function readJson(relative: string): unknown {
  return JSON.parse(readFileSync(resolve(repo, relative), "utf8"));
}

export function atlas(relative: string): Atlas {
  const loaded = loadAtlas(readJson(relative));
  if (!loaded.atlas) throw new Error(JSON.stringify(loaded.problems));
  return loaded.atlas;
}

export const ctx: LookContext = {
  vocab: Vocab.core(),
  theme: themes.getOr("dark", "dark"),
  hasBuilder: (name) => shapes.has(name),
};

/**
 * The tiny example. `people: false` gives it without its drawn user (the actor
 * becomes a plain service), for what only happens on a map that draws no people.
 */
export function tinyWorld(options: { people?: boolean } = {}): World {
  const world = new World(ctx);
  const doc = atlas("examples/tiny/tiny.atlas.json");
  if (options.people === false) for (const entity of doc.entities) if (entity.kind === "actor") entity.kind = "external_service";
  world.addDoc(doc);
  return world;
}
