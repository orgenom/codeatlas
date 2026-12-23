// The Colour tray's presets say something about the map: Health shows findings and not notes, and a facet that
// would paint nearly everything one colour gives way to the next.
import { describe, expect, it } from "vitest";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/structures";
import "../src/team";
import "../src/live";
import { offeredPresets } from "../src/ui/presets";
import { dominant, facet } from "../src/view/facets";
import { atlas, ctx } from "./helpers";

function worldOf(doc: unknown): World {
  const loaded = loadAtlas(doc as never);
  if (!loaded.atlas) throw new Error(JSON.stringify(loaded.problems));
  const world = new World(ctx);
  world.addDoc(loaded.atlas);
  return world;
}

/** `n` modules, each looked after by the team `ownerOf` names, by one to four people. */
const team = (n: number, ownerOf: (i: number) => string) =>
  worldOf({
    atlas_version: "0.2.0",
    meta: { title: "Owners" },
    teams: [{ id: "core", name: "Core" }, { id: "web", name: "Web" }],
    entities: Array.from({ length: n }, (_, i) => ({ id: `m${i}`, kind: "module", name: `m${i}`, metrics: { authors: (i % 4) + 1 }, owners: [{ team: ownerOf(i), share: 1, origin: "codeowners" }] })),
  });

const preset = (world: World, label: string) => offeredPresets(world).find((p) => p.label === label);

describe("Health", () => {
  it("colours by findings, and says so where there are none", () => {
    const loop = new World(ctx);
    loop.addDoc(atlas("tests/fixtures/health/module-loop.atlas.json"));
    expect(preset(loop, "Health")).toMatchObject({ facet: "findings" });
    expect(preset(loop, "Health")!.empty).toBeUndefined();
    const count = (id: string) => facet(loop, "findings")!.value(loop.entities.get(id)!, loop);
    expect([count("app/service"), count("app/store"), count("app/log"), count("app")]).toEqual([1, 1, 0, 1]);
  });

  it("does not count a risk note as a finding", () => {
    const world = worldOf({
      atlas_version: "0.2.0",
      meta: { title: "Risky, not broken" },
      entities: [{ id: "a", kind: "module", name: "a", notes: [{ aspect: "risk", text: "Slow when the queue is long." }] }],
    });
    expect(facet(world, "risks")!.value(world.entities.get("a")!, world)).toBe(1);
    expect(preset(world, "Health")!.empty).toMatch(/Nothing is wrong/);
  });
});

describe("a facet that is nearly all one value", () => {
  it("is told apart from one that varies", () => {
    expect(dominant(team(20, () => "core"), "owner")).toEqual({ value: "Core", count: 20, total: 20 });
    expect(dominant(team(5, () => "core"), "owner")).toBeNull();
    expect(dominant(team(20, (i) => (i % 5 ? "core" : "web")), "owner")).toBeNull();
    expect(dominant(team(20, () => "core"), "authors")).toBeNull();
  });

  it("gives way under Ownership, and the tray says why", () => {
    const one = preset(team(20, () => "core"), "Ownership")!;
    expect(one.facet).toBe("authors");
    expect(one.note).toMatch(/^Core has 20 of 20 parts/);
    const two = preset(team(20, (i) => (i % 5 ? "core" : "web")), "Ownership")!;
    expect([two.facet, two.note]).toEqual(["owner", undefined]);
  });
});
