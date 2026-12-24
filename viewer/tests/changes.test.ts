// A change on the map: what each part is to it, how it is coloured, and that taking it off
// gives back the view there was. The change set comes from Python (scripts/changes_fixture.py).
import { describe, expect, it } from "vitest";
import "../src/changes/facet";
import "../src/circuit";
import "../src/layout/strategies";
import { CHANGE, paint } from "../src/changes/facet";
import { changesOn, markOf, marksOf, setChanges, type ChangeSet, type Fresh } from "../src/changes/model";
import { moved, newsOf } from "../src/changes/notice";
import { hideChanges, onChanges, openChanges, showChanges } from "../src/changes/show";
import { World } from "../src/atlas/world";
import type { Api } from "../src/ui/api";
import { compose } from "../src/view/compose";
import { encode } from "../src/view/facets";
import { matchFilter } from "../src/view/filter";
import { Store, initialState } from "../src/view/state";
import { atlas, ctx, readJson, tinyWorld } from "./helpers";

const change = readJson("viewer/tests/fixtures/changes.json") as ChangeSet;
const with_ = (patch: Partial<ChangeSet>): ChangeSet => ({ ...change, ...patch });

function fakeApi(of: (spec: string) => Promise<ChangeSet> = async () => change) {
  const world = tinyWorld();
  const said: string[] = [];
  const store = new Store(initialState({ colorBy: "kind" }));
  const api = { world, store, highlight: () => undefined, notify: (m: string) => said.push(m), host: { changes: { asks: true, open: null, of } } } as unknown as Api;
  return { api, world, store, said };
}

describe("what a part is to a change", () => {
  it("marks changed parts, what uses them, and the containers that hold either", () => {
    const marks = marksOf(tinyWorld(), change);
    expect(marks.get("todo/server/store")).toBe("Changed");
    expect(marks.get("todo/server/service")).toBe("Affected");
    expect(marks.get("todo/server")).toBe("Changed");
    expect(marks.get("todo/client")).toBeUndefined();
  });

  it("says a new part is new and what holds it is only changed", () => {
    const parts = [{ ...change.parts[0]!, status: "added" as const }];
    const marks = marksOf(tinyWorld(), with_({ parts, reached: [] }));
    expect(marks.get(parts[0]!.id)).toBe("New");
    expect(marks.get("todo/server")).toBe("Changed");
  });

  it("leaves out parts this map does not have", () => {
    const marks = marksOf(tinyWorld(), with_({ parts: [], reached: ["nowhere"] }));
    expect(marks.size).toBe(0);
  });
});

describe("the change on the map", () => {
  const choice = { colorBy: CHANGE, sizeBy: "atlas", baseBy: "atlas" };

  it("gives each mark its own colour, also when some marks are missing", () => {
    const { api, world } = fakeApi();
    showChanges(api, with_({ parts: [] }));
    const legend = () => {
      const made = encode(world, choice).legend!;
      return made.kind === "category" ? made.entries.map((e) => [e.value, e.color]) : null;
    };
    expect(legend()).toEqual([["Affected", ctx.theme.tokens["accent-1"]]]);
    showChanges(api, change);
    expect(legend()).toEqual([
      ["Changed", ctx.theme.tokens.warn],
      ["Affected", ctx.theme.tokens["accent-1"]],
    ]);
  });

  it("colours a closed container, and keeps the ground quiet once it is open", () => {
    const world = new World(ctx);
    world.addDoc(atlas("examples/otel-demo/otel-demo.atlas.json"));
    setChanges(world, with_({ parts: [{ ...change.parts[0]!, id: "shop/services/payment" }], reached: [] }));
    paint(world);
    expect(encode(world, choice).looks.get("shop/services")!.params.color).toBe(ctx.theme.tokens.warn);
    // What the map draws under it once open goes through the layout's own skin.
    const ground = () => {
      const state = initialState({ colorBy: CHANGE, open: new Set(["shop", "shop/services"]) });
      return compose(world, state, { seed: 1, pinned: new Map() }).enclosures.find((e) => e.id === "shop/services")!.look.params.color;
    };
    expect(ground()).toBe(ctx.theme.tokens.muted);
  });

  it("can be filtered by", () => {
    const { api, world } = fakeApi();
    showChanges(api, change);
    expect([...matchFilter(world, "change:affected")!].sort()).toEqual([...change.reached].sort());
  });

  it("comes off again, with the colour there was before", () => {
    const { api, world, store } = fakeApi();
    let told = 0;
    const off = onChanges(() => told++);
    showChanges(api, change);
    expect(store.state.colorBy).toBe(CHANGE);
    showChanges(api, with_({ title: "Another" }));
    hideChanges(api);
    off();
    expect(store.state.colorBy).toBe("kind");
    expect(changesOn(world)).toBeNull();
    expect(markOf(world, "todo/server/store")).toBeNull();
    expect(told).toBe(3);
  });

  it("keeps a colour picked while it was on", () => {
    const { api, store } = fakeApi();
    showChanges(api, change);
    store.set({ colorBy: "churn_90d" });
    hideChanges(api);
    expect(store.state.colorBy).toBe("churn_90d");
  });

  it("draws again when another change takes its place", () => {
    const { api, store } = fakeApi();
    showChanges(api, change);
    let drawn = 0;
    store.subscribe((_, changed) => void (changed.has("colorBy") && drawn++));
    showChanges(api, with_({ parts: change.parts.slice(1) }));
    expect(drawn).toBeGreaterThan(0);
  });

  it("says why when there is no such change, and leaves the map alone", async () => {
    const { api, store, said } = fakeApi(async () => {
      throw new Error("There is no branch, tag or commit named 'nope'.");
    });
    expect(await openChanges(api, "nope")).toBe(false);
    expect(said).toEqual(["There is no branch, tag or commit named 'nope'."]);
    expect(store.state.colorBy).toBe("kind");
  });

  it("does not show a change that touches nothing", async () => {
    const { api, world, said } = fakeApi(async () => with_({ parts: [], reached: [], title: "Nothing changed" }));
    expect(await openChanges(api, "branch")).toBe(false);
    expect(said).toEqual(["Nothing changed."]);
    expect(changesOn(world)).toBeNull();
  });
});

describe("the notice that the code has moved on", () => {
  const fresh = (state: Fresh["state"], code = "b2"): Fresh => ({ source: "app", code, state, words: "3 commits: 2 files in 1 part changed" });

  it("speaks only of code that is not the map's", () => {
    expect(moved([fresh("current"), fresh("unknown"), fresh("behind"), fresh("older")]).map((f) => f.state)).toEqual(["behind", "older"]);
  });

  it("has news only when the code moves again", () => {
    expect(newsOf([fresh("behind")])).toBe(newsOf([fresh("behind")]));
    expect(newsOf([fresh("behind")])).not.toBe(newsOf([fresh("behind", "c3")]));
  });
});

it("a world without a change says nothing", () => {
  const world = tinyWorld();
  setChanges(world, null);
  expect(encode(world, { colorBy: CHANGE, sizeBy: "atlas", baseBy: "atlas" }).legend!.empty).toBe(true);
});
