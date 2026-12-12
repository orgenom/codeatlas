import { describe, expect, it } from "vitest";
import { avenues, emptyRoute, findStop, flowsIn, layout, loneStory, reachOrder, routeTo, sequence, storiesOf, walk } from "../src/story/model";
import { tinyWorld } from "./helpers";

const world = tinyWorld();
const story = storiesOf(world)[0]!;

describe("stories", () => {
  it("reads the atlas's stories as a tree whose leaves are flows", () => {
    expect(story.name).toBe("A team keeps a to-do list");
    expect(flowsIn(story).map((f) => f.id)).toEqual(["contract-change", "add-todo"]);
    expect([...walk(story.beats)].map((b) => b.kind)).toEqual(["flow", "repeat", "moment", "flow", "choice", "moment"]);
    expect(new Set([...walk(story.beats)].map((b) => b.path)).size).toBe(6);
  });

  it("walks loops once per pass and stops at every decision", () => {
    const stops = sequence(story, emptyRoute());
    const contract = world.flows.find((f) => f.id === "contract-change")!.steps.length + 1;
    const add = world.flows.find((f) => f.id === "add-todo")!.steps.length + 1;
    // The atlas says three passes is typical: each is a moment, the flow, the decision and the reminder.
    expect(stops.length).toBe(contract + 3 * (1 + add + 1 + 1));
    expect(stops.filter((s) => s.beat.kind === "choice").length).toBe(3);
    expect(stops[stops.length - 1]!.loops).toEqual([{ path: "1", label: "once per to-do", pass: 3, of: 3 }]);
  });

  it("takes the avenue the reader picks", () => {
    const route = emptyRoute();
    const choice = [...walk(story.beats)].find((b) => b.kind === "choice")!;
    route.choices.set(choice.path, 1); // "otherwise": nothing more happens
    route.passes.set("1", 1);
    const stops = sequence(story, route);
    expect(stops[stops.length - 1]!.beat.kind).toBe("choice");
    // Asking for a beat on the other branch switches back to it.
    const reminder = [...walk(story.beats)].filter((b) => b.kind === "moment")[1]!;
    expect(routeTo(story, reminder.path, route)).toBe(true);
    expect(findStop(sequence(story, route), reminder.path, 0)).toBeGreaterThan(0);
  });

  it("lays beats out left to right, in a lane per codebase, without overlap", () => {
    const board = layout(world, story, emptyRoute());
    expect(board.lanes.length).toBeGreaterThan(0);
    const top = board.items.filter((i) => i.depth === 0);
    for (const item of board.items) expect(item.x + item.w).toBeLessThanOrEqual(board.width);
    const inLane = new Map<number, typeof board.items>();
    for (const item of board.items) inLane.set(item.lane, [...(inLane.get(item.lane) ?? []), item]);
    for (const items of inLane.values()) {
      items.sort((a, b) => a.x - b.x);
      for (let i = 1; i < items.length; i++) expect(items[i]!.x).toBeGreaterThanOrEqual(items[i - 1]!.x + items[i - 1]!.w);
    }
    expect(top.length).toBe(1);
    expect(board.regions.map((r) => r.beat.kind).sort()).toEqual(["choice", "repeat"]);
    const choice = board.regions.find((r) => r.beat.kind === "choice")!;
    expect(choice.columns.map((c) => c.chosen)).toEqual([true, false]);
  });

  it("opens one flow into a dot per step", () => {
    const beat = [...walk(story.beats)].find((b) => b.kind === "flow")!;
    const board = layout(world, story, emptyRoute(), beat.path);
    const open = board.items.find((i) => i.dots)!;
    expect(open.beat.path).toBe(beat.path);
    expect(open.dots!.map((d) => d.step)).toEqual([0, 1, 2, 3]);
  });

  it("shows a lone flow the same way, as a story of one beat", () => {
    const flow = world.flows[0]!;
    const lone = loneStory(flow);
    expect(sequence(lone, emptyRoute()).length).toBe(flow.steps.length + 1);
    expect(layout(world, lone, emptyRoute(), "0").items.length).toBe(1);
  });

  it("knows when the story first reaches each thing, and what else passes through", () => {
    const order = reachOrder(world, story);
    expect(order.get("todo/server/contract")).toBe(1);
    expect(order.get("todo")).toBe(1); // a container is reached when anything inside it is
    const stops = sequence(loneStory(world.flows.find((f) => f.id === "add-todo")!), emptyRoute());
    expect(avenues(world, stops[1]!).every((f) => f.id !== "add-todo")).toBe(true);
  });
});

describe("story figures", () => {
  it("stands a person for each story where it begins, and the person answers for the story", async () => {
    const THREE = await import("three");
    await import("../src/layout/strategies");
    const { storyStart, FIGURE_HEIGHT } = await import("../src/story/figures");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const { ExtrasLayer } = await import("../src/scene/extrasLayer");
    const { audit } = await import("../src/scene/dataref");
    const { describers, describer } = await import("../src/ui/describe");
    const world = tinyWorld();
    const story = storiesOf(world)[0]!;
    const frame = compose(world, initialState({ open: openToLevel(world, 9) }), { seed: 7, pinned: new Map() });
    const figures = frame.extras.filter((e) => e.kind === "figure");
    expect(figures.map((f) => f.ref)).toEqual(storiesOf(world).map((s) => ({ type: "story", id: s.id, part: "figure" })));
    // On the floor, just upstream of the station the first flow starts at.
    const start = frame.nodes.find((n) => n.id === storyStart(story))!;
    const feet = (figures.find((f) => f.ref.id === story.id) as { feet: number[] }).feet;
    expect(feet[0]).toBeLessThan(start.center[0] - start.size[0] / 2);
    expect(feet[1]).toBeCloseTo(start.center[1] - start.size[1] / 2);
    const layer = new ExtrasLayer();
    layer.update(figures.slice(0, 1), false);
    const root = new THREE.Group().add(layer.object);
    expect(audit(root)).toEqual([]);
    expect(new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).y).toBeGreaterThanOrEqual(FIGURE_HEIGHT - 0.01);
    expect(describers.has("story")).toBe(true);
    expect(describer(figures[0]!.ref)?.card(figures[0]!.ref, { world } as never)?.title).toBe(story.name);
  });
});
