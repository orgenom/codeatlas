// Dependency health against the shared fixtures in tests/fixtures/health.
// `codeatlas health` runs the same files (tests/test_health_fixtures.py), so
// the two implementations cannot drift apart.
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { World } from "../src/atlas/world";
import { findingKey, health, outsideOf } from "../src/view/health";
import { atlas, ctx, readJson, repo } from "./helpers";

interface Expected {
  atlas?: string;
  findings: { kind: string; entities: string[]; relationships: number[]; constraint: string | null; text: string }[];
}

const FIXTURES = "tests/fixtures/health";
const cases = readdirSync(resolve(repo, FIXTURES))
  .filter((f) => f.endsWith(".expected.json"))
  .map((f) => f.replace(/\.expected\.json$/, ""))
  .sort();

function worldOf(path: string): World {
  const world = new World(ctx);
  world.addDoc(atlas(path));
  return world;
}

describe("dependency health agrees with `codeatlas health`", () => {
  it("has every kind of case", () => {
    for (const name of ["module-loop", "package-loop", "against-grain", "constraints", "clean", "tiny", "outside-services"]) expect(cases).toContain(name);
  });

  it.each(cases)("%s", (name) => {
    const expected = readJson(`${FIXTURES}/${name}.expected.json`) as Expected;
    const world = worldOf(expected.atlas ?? `${FIXTURES}/${name}.atlas.json`);
    const found = [...health(world).findings]
      .sort((a, b) => (findingKey(a) < findingKey(b) ? -1 : findingKey(a) > findingKey(b) ? 1 : 0))
      .map((f) => ({ kind: f.kind, entities: f.entities, relationships: f.rels, constraint: f.constraint ?? null, text: f.text }));
    expect(found).toEqual(expected.findings);
  });

  it("counts an outside service, and a container of nothing else, as outside", () => {
    const world = worldOf(`${FIXTURES}/outside-services.atlas.json`);
    expect([...outsideOf(world)].sort()).toEqual(["outside", "outside/chat", "outside/payments", "outside/vendor"]);
  });
});
