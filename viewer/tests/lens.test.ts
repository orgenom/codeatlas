// Role lenses on load and when switched (team/lens.ts): a shared link beats a remembered role, each lens is
// absolute for what it sets and neutral for the rest, "Just looking" puts the view back, and a lens colour
// nothing in the map has is not used.
import { describe, expect, it } from "vitest";
import type { World } from "../src/atlas/world";
import "../src/layout/strategies";
import "../src/structures";
import "../src/team";
import { applyLens, forgetLens, rolePlan } from "../src/team/lens";
import type { Api } from "../src/ui/api";
import { initialState, Store, type ViewState } from "../src/view/state";
import { decodeView } from "../src/view/url";
import { defaultOpen, openToLevel } from "../src/view/visible";
import { Vocab } from "../src/vocab/vocab";
import { atlas, ctx, tinyWorld } from "./helpers";
import { World as WorldClass } from "../src/atlas/world";

/** Enough of the app for a lens: the store, depth, and the toast. */
function fakeApi(world: World, state: Partial<ViewState> = {}) {
  const store = new Store(initialState({ open: defaultOpen(world), ...state }));
  const said: string[] = [];
  const api = {
    world,
    store,
    vocab: Vocab.core(),
    notify: (m: string) => said.push(m),
    explodeTo: (level: number) => {
      store.set({ open: openToLevel(world, level), tierCap: null });
      store.flush();
    },
    reveal: () => undefined,
  } as unknown as Api;
  forgetLens();
  return { api, store, said };
}

const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));

describe("a role on load", () => {
  const known = (id: string) => ["qa", "ops", "newcomer"].includes(id);
  const steered = (hash: string) => {
    const view = decodeView(hash);
    return { role: view.role ?? null, steered: Object.keys(view).some((k) => k !== "role") };
  };

  it("a link with a selection or a filter keeps the remembered role out", () => {
    expect(rolePlan(steered("#sel=entity:shop/checkout&q=tech:go"), known, "ops", false)).toEqual({ apply: null, drop: false, offer: false });
    expect(rolePlan(steered("#color=owner"), known, "ops", false).apply).toBeNull();
  });

  it("a hand-written role= alone looks through that lens fully, in a page and an embed alike", () => {
    expect(rolePlan(steered("#role=qa"), known, "ops", false).apply).toBe("qa");
    expect(rolePlan(steered("#role=qa"), known, null, true).apply).toBe("qa");
  });

  it("role= with more view state keeps the link exactly; an unknown role is dropped", () => {
    expect(rolePlan(steered("#role=qa&sel=entity:x"), known, null, false)).toEqual({ apply: null, drop: false, offer: false });
    expect(rolePlan(steered("#role=nope"), known, null, false).drop).toBe(true);
  });

  it("with no link: the remembered role, else an offer; an embed neither", () => {
    expect(rolePlan(steered(""), known, "ops", false).apply).toBe("ops");
    expect(rolePlan(steered(""), known, null, false).offer).toBe(true);
    expect(rolePlan(steered(""), known, "ops", true)).toEqual({ apply: null, drop: false, offer: false });
  });
});

describe("switching lenses", () => {
  it("a lens without a depth does not inherit the last lens's depth", () => {
    const world = tinyWorld();
    const { api, store } = fakeApi(world);
    const start = new Set(store.state.open);
    applyLens(api, "newcomer"); // depth 1
    expect(same(store.state.open, openToLevel(world, 1))).toBe(true);
    applyLens(api, "programmer"); // no depth
    expect(same(store.state.open, start)).toBe(true);
  });

  it("keeps the reader's selection, and the layers they turned on, across a switch", () => {
    const world = tinyWorld();
    const { api, store } = fakeApi(world, { selection: { type: "entity", id: "todo/server/mailer" } });
    store.set({ show: new Set(["health"]) });
    store.flush();
    applyLens(api, "programmer"); // adds homes
    expect([...store.state.show].sort()).toEqual(["health", "homes"]);
    applyLens(api, "qa"); // adds nothing: homes was the lens's, health the reader's
    expect([...store.state.show]).toEqual(["health"]);
    expect(store.state.selection).toEqual({ type: "entity", id: "todo/server/mailer" });
  });

  it("'Just looking' puts back the view from before any lens", () => {
    const world = tinyWorld();
    const { api, store } = fakeApi(world, { filter: "kind:module" });
    const open = new Set(store.state.open);
    const show = [...store.state.show].sort();
    applyLens(api, "newcomer");
    applyLens(api, "qa");
    expect(store.state.colorBy).toBe("tests");
    applyLens(api, null);
    expect(store.state).toMatchObject({ role: null, colorBy: "atlas", sizeBy: "atlas", filter: "kind:module" });
    expect(same(store.state.open, open)).toBe(true);
    expect([...store.state.show].sort()).toEqual(show);
  });

  it("does not colour by owner on a map with no owners, and says so", () => {
    const doc = atlas("examples/tiny/tiny.atlas.json");
    delete (doc as { teams?: unknown }).teams;
    const world = new WorldClass(ctx);
    world.addDoc(doc);
    const { api, store, said } = fakeApi(world);
    applyLens(api, "ops"); // colours by owner
    expect(store.state.role).toBe("ops");
    expect(store.state.colorBy).toBe("atlas");
    expect(said).toEqual(["No owners in this map."]);
  });
});
