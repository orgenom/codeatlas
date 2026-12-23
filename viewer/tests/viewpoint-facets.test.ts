// What the Data and Design viewpoints colour by, and that a viewpoint leaves the camera alone.
import { describe, expect, it } from "vitest";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/structures";
import "../src/team";
import { applyLens, forgetLens } from "../src/team/lens";
import { dataUses, surfaces } from "../src/team/viewpointFacets";
import type { Api } from "../src/ui/api";
import { facet } from "../src/view/facets";
import { initialState, Store } from "../src/view/state";
import { Vocab } from "../src/vocab/vocab";
import { ctx, tinyWorld } from "./helpers";

const loaded = loadAtlas({
  atlas_version: "0.2.0",
  meta: { title: "Shop" },
  entities: [
    { id: "app", kind: "package", name: "app" },
    { id: "app/cart", kind: "module", name: "cart", parent: "app" },
    { id: "app/report", kind: "module", name: "report", parent: "app" },
    { id: "app/import", kind: "module", name: "import", parent: "app" },
    { id: "app/page", kind: "module", name: "page", parent: "app", tags: ["role:ui"] },
    { id: "app/icons", kind: "asset_set", name: "icons", parent: "app" },
    { id: "stores", kind: "package", name: "stores" },
    { id: "stores/db", kind: "datastore", name: "db", parent: "stores" },
  ],
  relationships: [
    { kind: "reads", from: "app/cart", to: "stores/db" },
    { kind: "writes", from: "app/cart", to: "stores/db" },
    { kind: "reads", from: "app/report", to: "stores/db" },
    { kind: "writes", from: "app/import", to: "stores/db" },
    { kind: "calls", from: "app/page", to: "app/cart" },
  ],
} as never);

function shop(): World {
  if (!loaded.atlas) throw new Error(JSON.stringify(loaded.problems));
  const world = new World(ctx);
  world.addDoc(loaded.atlas);
  return world;
}

describe("what the viewpoints colour by", () => {
  it("data: a store, or what reads and writes one, itself or inside it", () => {
    expect(Object.fromEntries(dataUses(shop()))).toEqual({
      "app/cart": "reads and writes",
      "app/report": "reads",
      "app/import": "writes",
      app: "reads and writes",
      stores: "store",
      "stores/db": "store",
    });
  });

  it("design: screens and assets, with a container showing the first of them", () => {
    expect(Object.fromEntries(surfaces(shop()))).toEqual({ "app/page": "screens", "app/icons": "assets", app: "screens" });
  });

  it("the viewpoints that ask about code, screens, tests, data and secrets each colour by their own facet", () => {
    const colours = ["programmer", "designer", "qa", "data", "security"].map((id) => Vocab.core().lenses().get(id)!.colour!);
    expect(colours).toEqual(["fan_in", "surface", "tests", "data_use", "sensitivity"]);
    for (const c of colours) expect(facet(tinyWorld(), c), c).toBeTruthy();
  });

  it("no viewpoint turns most of the map to glass with a filter of its own colour", () => {
    expect(Vocab.core().lenses().get("data")!.filter).toBeFalsy();
  });

  it("opens to its depth without moving the camera", () => {
    const calls: unknown[] = [];
    const world = tinyWorld();
    forgetLens();
    const api = { world, store: new Store(initialState()), vocab: Vocab.core(), notify: () => undefined, reveal: () => undefined, explodeTo: (level: number, options: unknown) => calls.push([level, options]) };
    applyLens(api as unknown as Api, "newcomer");
    expect(calls).toEqual([[Vocab.core().lenses().get("newcomer")!.depth, { still: true }]]);
  });
});
