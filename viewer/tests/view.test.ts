import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import { compose } from "../src/view/compose";
import { initialState, Store } from "../src/view/state";
import { decodeView, encodeView } from "../src/view/url";
import { defaultOpen } from "../src/view/visible";
import { tinyWorld, factoryAsBefore } from "./helpers";

factoryAsBefore();

function frameFor(patch: Parameters<typeof initialState>[0] = {}) {
  const world = tinyWorld();
  // The factory, so these checks do not depend on which layout is the default.
  const state = initialState({ open: defaultOpen(world), strategy: "factory", ...patch });
  return { world, state, frame: compose(world, state, { seed: 7, pinned: new Map() }) };
}

describe("composing a frame", () => {
  it("draws leaves as nodes and open containers as enclosures", () => {
    const { frame, world } = frameFor();
    expect(frame.nodes.length + frame.enclosures.length + 1).toBe(world.entities.size); // The lone root is not drawn.
    expect(frame.nodes.every((n) => !n.glass)).toBe(true);
    expect(frame.edges.length).toBeGreaterThan(0);
  });

  it("keeps a selection and its neighbours solid and turns the rest to glass", () => {
    const { frame } = frameFor({ selection: { type: "entity", id: "todo/server/api" } });
    const solid = frame.nodes.filter((n) => !n.glass).map((n) => n.id);
    expect(solid).toContain("todo/server/api");
    expect(solid).toContain("todo/server/http");
    expect(frame.nodes.some((n) => n.glass)).toBe(true);
    expect(frame.edges.filter((e) => !e.glass).every((e) => e.a === "todo/server/api" || e.b === "todo/server/api")).toBe(true);
    // Nothing is hidden: glass things are still in the frame.
    expect(frame.nodes.length).toBe(frameFor().frame.nodes.length);
  });

  it("lights the step of a flow and points the marker along its edge", () => {
    const { frame, world } = frameFor({ flow: { id: "add-todo", step: 2 } });
    const step = world.flows[0]!.steps[1]!;
    expect(frame.marker?.at).toBe(step.at);
    expect(frame.marker?.edge).not.toBeNull();
    expect(frame.nodes.filter((n) => n.lit).map((n) => n.id)).toEqual([step.at]);
  });

  it("stands in the nearest visible ancestor when the step is inside something closed", () => {
    const world = tinyWorld();
    const state = initialState({ open: new Set(["todo", "todo/server"]), flow: { id: "add-todo", step: 3 } });
    const frame = compose(world, state, { seed: 7, pinned: new Map() });
    expect(frame.marker).toMatchObject({ at: "todo/server/app", inside: true });
  });

  it("shows the whole route on the trigger step", () => {
    const { frame } = frameFor({ flow: { id: "add-todo", step: 0 } });
    expect(frame.marker).toBeNull();
    expect(frame.nodes.filter((n) => !n.glass).length).toBeGreaterThan(2);
  });

  it("draws one enclosure per group when its lens is on", () => {
    const { frame } = frameFor({ lenses: new Set(["layer"]) });
    const groups = frame.enclosures.filter((e) => e.type === "group");
    expect(groups.map((g) => g.id).sort()).toEqual(["layer/data", "layer/edge", "layer/logic"]);
  });

  it("recolours members of a tint group instead of drawing a box", () => {
    const { frame } = frameFor({ lenses: new Set(["domain"]) });
    expect(frame.enclosures.some((e) => e.type === "group")).toBe(false);
    expect(frame.nodes.some((n) => n.tint !== null)).toBe(true);
  });

  it("budgets name pins", () => {
    expect(frameFor({ labels: "off" }).frame.nodes.some((n) => n.label)).toBe(false);
    expect(frameFor({ labels: "few" }).frame.nodes.filter((n) => n.label).length).toBeLessThanOrEqual(12);
  });

  it("reuses the layout when only the focus changes", () => {
    const world = tinyWorld();
    const cache = { version: 0 };
    const state = initialState({ open: defaultOpen(world) });
    const a = compose(world, state, { seed: 7, pinned: new Map(), cache });
    const b = compose(world, { ...state, selection: { type: "entity", id: "todo/db" } }, { seed: 7, pinned: new Map(), cache });
    expect(b.layout).toBe(a.layout);
    const c = compose(world, { ...state, open: new Set(["todo"]) }, { seed: 7, pinned: new Map(), cache });
    expect(c.layout).not.toBe(a.layout);
  });
});

describe("view state", () => {
  it("round-trips through the address bar", () => {
    const world = tinyWorld();
    const open = defaultOpen(world);
    const state = initialState({
      open: new Set(["todo", "todo/server"]),
      selection: { type: "entity", id: "todo/server/mailer::smtp" },
      lenses: new Set(["layer", "host"]),
      flow: { id: "add-todo", step: 3 },
      tierCap: 2,
    });
    const back = decodeView(`#${encodeView(state, { open })}`);
    expect(back.open).toEqual(state.open);
    expect(back.selection).toEqual(state.selection);
    expect(back.lenses).toEqual(state.lenses);
    expect(back.flow).toEqual(state.flow);
    expect(back.tierCap).toBe(2);
    expect(encodeView(initialState({ open }), { open })).toBe("");
  });

  it("tells listeners once per turn which keys changed", async () => {
    const store = new Store(initialState());
    const seen: string[][] = [];
    store.subscribe((_, changed) => seen.push([...changed].sort()));
    store.set({ info: true });
    store.set({ info: false, theme: "light" });
    store.set({ theme: "light" });
    await Promise.resolve();
    expect(seen).toEqual([["info", "theme"]]);
  });
});
