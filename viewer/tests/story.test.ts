import { describe, expect, it } from "vitest";
import { avenues, emptyRoute, findStop, flowsIn, layout, loneStory, reachOrder, routeTo, sequence, storiesOf, walk } from "../src/story/model";
import { World } from "../src/atlas/world";
import { loadAtlas } from "../src/atlas/load";
import { ctx, readJson, tinyWorld } from "./helpers";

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

describe("story walkers", () => {
  it("stands a person wherever reading starts, instead of the Start marker, and the person answers for the start", async () => {
    const THREE = await import("three");
    await import("../src/layout/strategies");
    const { storyStart, FIGURE_HEIGHT } = await import("../src/story/figures");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const { ExtrasLayer } = await import("../src/scene/extrasLayer");
    const { audit } = await import("../src/scene/dataref");
    const { describers, describer } = await import("../src/ui/describe");
    // On a map that draws no people: where it does, they are the start (see "people" below).
    const world = tinyWorld({ people: false });
    const story = storiesOf(world)[0]!;
    const frame = compose(world, initialState({ open: openToLevel(world, 9) }), { seed: 7, pinned: new Map() });
    const walkers = frame.extras.filter((e) => e.kind === "figure");
    expect(walkers.length).toBeGreaterThan(0);
    for (const w of walkers) expect(w.ref).toMatchObject({ type: "start", part: "figure" });
    // The walkers took the markers over: the scene is left no start to mark.
    expect(frame.starts).toEqual([]);
    // One stands at the station the story begins at, on the floor at its entry face.
    const start = frame.nodes.find((n) => n.id === storyStart(story))!;
    const walker = walkers.find((w) => w.ref.id === start.id)! as Extract<(typeof walkers)[number], { kind: "figure" }>;
    expect(walker.feet[0]).toBeLessThan(start.center[0] - start.size[0] / 2);
    expect(walker.feet[1]).toBeCloseTo(start.center[1] - start.size[1] / 2);
    // Its disc has a segment for each flow that begins there, and each segment names its flow.
    expect(walker.segments!.length).toBeGreaterThan(0);
    for (const seg of walker.segments!) expect(world.flows.some((f) => f.id === seg.ref.flow)).toBe(true);
    const layer = new ExtrasLayer();
    const tallest = walkers.reduce((a, b) => ((b as { height: number }).height > (a as { height: number }).height ? b : a));
    layer.update([tallest], false);
    const root = new THREE.Group().add(layer.object);
    expect(audit(root)).toEqual([]);
    expect(new THREE.Box3().setFromObject(root).getSize(new THREE.Vector3()).y).toBeGreaterThanOrEqual(FIGURE_HEIGHT - 0.01);
    // Hover says what the start says, body or feet: the walker answers as one thing (opening-up study defect).
    expect(describers.has("start.figure")).toBe(true);
    const api = { world } as never;
    expect(describer(walker.ref)?.card(walker.ref, api)?.title).toBe(describers.get("start")!.card(walker.ref, api)?.title);
    const seg = walker.segments![0]!.ref;
    expect(describer(seg)?.card(seg, api)?.title).toBe(describers.get("start")!.card(walker.ref, api)?.title);
  });
});

describe("people", () => {
  it("matches a story to the person its actor names, by whole name before a shared word", async () => {
    const { namesActor } = await import("../src/story/people");
    const player = { id: "x/player", name: "A player" };
    expect(namesActor("a player", player)).toBe(2);
    expect(namesActor("the clock and an operator", { id: "x/op", name: "An operator" })).toBe(2);
    expect(namesActor("a Discord community", { id: "x/m", name: "A Discord member" })).toBe(1);
    expect(namesActor("a Discord community", { id: "x/a", name: "A server admin" })).toBe(0);
    expect(namesActor(null, player)).toBe(0);
    expect(namesActor("x/player", player)).toBe(2);
  });

  it("makes the people on the map the one place reading starts, and each answers for their stories", async () => {
    await import("../src/layout/strategies");
    const { peopleOf, hasPeople } = await import("../src/story/people");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const { describer } = await import("../src/ui/describe");
    const world = tinyWorld();
    expect(hasPeople(world)).toBe(true);
    const person = [...peopleOf(world).values()][0]!;
    expect(person.stories.length).toBeGreaterThan(0);
    // The flows they start begin somewhere they have a link into.
    expect(person.flows).toContain("add-todo");
    // Nothing is scattered over the map: no start marker and no walker beside a station.
    const frame = compose(world, initialState({ open: openToLevel(world, 9) }), { seed: 7, pinned: new Map() });
    expect(frame.starts).toEqual([]);
    expect(frame.extras.filter((e) => e.ref.type === "start")).toEqual([]);
    // The person is drawn, says what they start, and a click offers it where the reader clicked.
    expect(frame.nodes.some((n) => n.id === person.id)).toBe(true);
    const ref = { type: "entity", id: person.id } as never;
    let offered: { label: string }[] = [];
    const api = { world, frame: () => frame, menu: (actions: { label: string }[]) => (offered = actions), select: () => {} } as never;
    const card = describer(ref)!.card(ref, api)!;
    expect(card.kind).toBe("person");
    expect(card.rows!.some((r) => r.label === "User stories")).toBe(true);
    describer(ref)!.click(ref, api);
    expect(offered.filter((a) => a.label.startsWith("◆")).length).toBe(person.stories.length);
    expect(offered.some((a) => a.label.startsWith("▶"))).toBe(true);
  });
});

describe("the timeline", () => {
  it("gives every stop a column in the lane of its codebase, grouped into chapters", async () => {
    const { timeline } = await import("../src/story/model");
    const stops = sequence(story, emptyRoute());
    const line = timeline(world, story, stops);
    expect(line.columns.length).toBe(stops.length);
    expect(line.columns.map((c) => c.index)).toEqual(stops.map((_, i) => i));
    for (const column of line.columns) expect(line.lanes[column.lane]).toBeDefined();
    // Chapters cover every column once, in order.
    expect(line.chapters[0]!.from).toBe(0);
    expect(line.chapters[line.chapters.length - 1]!.to).toBe(stops.length - 1);
    line.chapters.forEach((c, i) => i && expect(c.from).toBe(line.chapters[i - 1]!.to + 1));
    // A flow is one chapter named after it; each pass of a loop is its own chapter and says which pass it is.
    expect(line.chapters[0]!.label).toBe(world.flows.find((f) => f.id === "contract-change")!.raw.name);
    expect(line.chapters.filter((c) => c.pass === "2 of 3").length).toBeGreaterThan(0);
    // A decision is a column of its own, in the person's lane.
    const choice = line.columns.find((c) => c.kind === "choice")!;
    expect(line.lanes[choice.lane]!.key).toBe("actor");
    // A step sits in the lane of the codebase it happens in.
    const step = line.columns.find((c) => c.kind === "step")!;
    const at = stops[step.index]!;
    const place = at.beat.kind === "flow" ? at.beat.flow.steps[at.step - 1]!.at : "";
    expect(line.lanes[step.lane]!.entity === null || world.isAncestor(line.lanes[step.lane]!.entity!, place) || line.lanes[step.lane]!.entity === place).toBe(true);
  });
});

describe("chapters (round 10)", () => {
  it("walks a loop's first pass in full and each later pass as one stop", async () => {
    const { sequence: seq } = await import("../src/story/model");
    const full = seq(story, emptyRoute());
    const folded = seq(story, emptyRoute(), true);
    const again = folded.filter((s) => s.again);
    expect(again.map((s) => s.loops.at(-1)!.pass)).toEqual([2, 3]);
    for (const s of again) expect(s.beat.kind).toBe("repeat");
    expect(folded.length).toBeLessThan(full.length);
    // Without folding nothing is marked "again".
    expect(full.some((s) => s.again)).toBe(false);
  });

  it("finds the part of the code a place belongs to, below its codebase", async () => {
    const { componentOf } = await import("../src/story/model");
    const deep = [...world.entities.values()].find((e) => [...world.ancestors(e.id)].length >= 3)!;
    const component = componentOf(world, deep.id);
    expect(component === deep.id || world.isAncestor(component, deep.id)).toBe(true);
    const kind = world.entities.get(component)!.raw.kind;
    expect(["repository", "system", "cluster"]).not.toContain(kind);
  });

  it("cuts a story into chapters that cover every stop once, each with key stops to ride", async () => {
    const { blueprint, playSeconds } = await import("../src/story/model");
    const stops = sequence(story, emptyRoute(), true);
    const board = blueprint(world, story, stops);
    expect(board.partOf.length).toBe(stops.length);
    expect(board.parts[0]!.from).toBe(0);
    expect(board.parts.at(-1)!.to).toBe(stops.length - 1);
    board.parts.forEach((p, i) => {
      if (i) expect(p.from).toBe(board.parts[i - 1]!.to + 1);
      expect(p.keys.length).toBeGreaterThan(0);
      expect(p.keys.length).toBe(p.lanes.length);
      for (const k of p.keys) expect(k >= p.from && k <= p.to).toBe(true);
      for (const lane of p.lanes) expect(board.lanes[lane]).toBeDefined();
    });
    // The first chapter is a flow named after it; its trigger is not a key, its last step is.
    const first = board.parts[0]!;
    expect(first.kind).toBe("flow");
    expect(first.label).toBe(world.flows.find((f) => f.id === "contract-change")!.raw.name);
    expect(first.keys).not.toContain(first.from);
    expect(first.keys.at(-1)).toBe(first.to);
    // Later passes of the loop are chapters of their own, each one stop.
    const again = board.parts.filter((p) => p.kind === "again");
    expect(again.map((p) => p.pass!.pass)).toEqual([2, 3]);
    for (const p of again) expect(p.keys.length).toBe(1);
    // A decision is in the person's lane, which comes first.
    const choice = board.parts.find((p) => p.kind === "choice")!;
    expect(board.lanes[choice.lanes[0]!]!.key).toBe("actor");
    expect(board.lanes[0]!.key).toBe("actor");
    // Hops folded into a key are counted, and every stop that is not a key or a trigger is folded into one.
    const flowStops = stops.filter((s, i) => s.beat.kind === "flow" && s.step > 0 && !board.parts[board.partOf[i]!]!.keys.includes(i)).length;
    expect([...board.folded.values()].reduce((a, b) => a + b, 0)).toBe(flowStops);
    expect(playSeconds(board)).toBeGreaterThan(0);
    // Each chapter is its single hold, or its first stop and then a hop per key stop after it.
    const even = { single: 3, first: 2, hop: 4 };
    expect(playSeconds(board, even)).toBe(board.parts.reduce((sum, p) => sum + (p.keys.length === 1 ? 3 : 2 + 4 * (p.keys.length - 1)), 0));
  });

  it("keeps the lanes to a handful", async () => {
    const { blueprint, MAX_LANES } = await import("../src/story/model");
    const board = blueprint(world, story, sequence(story, emptyRoute(), true));
    expect(board.lanes.length).toBeLessThanOrEqual(MAX_LANES + 2);
  });

  it("puts every area past the handful in one Elsewhere lane", async () => {
    // A story through more areas than there are lanes once recursed for ever (the Observability atlas).
    const { blueprint, MAX_LANES } = await import("../src/story/model");
    type Raw = { entities: object[]; relationships: object[]; flows: object[]; stories: object[] };
    const raw = readJson("examples/tiny/tiny.atlas.json") as Raw;
    const areas = Array.from({ length: MAX_LANES + 3 }, (_, i) => `todo/server/area${i}`);
    for (const id of areas) raw.entities.push({ id, kind: "package", name: id.slice(12), parent: "todo/server" });
    for (let i = 1; i < areas.length; i++) raw.relationships.push({ id: `hop${i}`, from: areas[i - 1], to: areas[i], kind: "calls" });
    raw.flows.push({ id: "wide", name: "A flow through every area", trigger: "Something happens.", steps: areas.map((at, i) => ({ at, caption: at, ...(i ? { via: `hop${i}` } : {}) })) });
    raw.stories.push({ id: "wide-story", name: "Everywhere", actor: "a reader", beats: [{ kind: "flow", flow: "wide" }] });
    const loaded = loadAtlas(raw);
    expect(loaded.problems).toEqual([]);
    const doc = loaded.atlas!;
    const wide = new World(ctx);
    wide.addDoc(doc);
    const told = storiesOf(wide).find((s) => s.id === "wide-story")!;
    const board = blueprint(wide, told, sequence(told, emptyRoute(), true));
    expect(board.lanes.filter((l) => l.key === "elsewhere")).toHaveLength(1);
    expect(board.lanes.length).toBeLessThanOrEqual(MAX_LANES + 2);
  });
});

describe("branch points", () => {
  it("says what each way out of a decision leads to, and where its stops are", async () => {
    const { waysOf } = await import("../src/story/branches");
    const choice = [...walk(story.beats)].find((b) => b.kind === "choice")!;
    if (choice.kind !== "choice") throw new Error("no choice");
    const route = emptyRoute();
    route.passes.set("1", 1);
    const ways = waysOf(world, story, route, choice);
    expect(ways.map((w) => w.when)).toEqual(["the to-do has a due date", "otherwise"]);
    // The first way has a chapter of its own; the second has none, so the story goes straight on.
    expect(ways[0]!.chapters).toBe(1);
    expect(ways[0]!.what).toBe("The reminder arrives by e-mail.");
    expect(ways[0]!.stops[ways[0]!.first]!.beat.path.startsWith(`${choice.path}.0.`)).toBe(true);
    expect(ways[1]!.chapters).toBe(0);
    expect(ways[1]!.first).toBe(-1);
    // Working the ways out leaves the reader's own route as it was.
    expect(route.choices.size).toBe(0);
  });

  it("finds a step that does not always happen, and the run under the same condition", async () => {
    const { conditionAhead, conditionOf, conditionRun } = await import("../src/story/branches");
    const stops = sequence(story, emptyRoute(), true);
    const first = conditionAhead(stops, -1, stops.length - 1);
    expect(first).toBeGreaterThan(0);
    expect(conditionOf(stops[first])).toBe("Only if the to-do has a due date.");
    // The mailer and the mail provider both need the due date: one question covers both.
    const end = conditionRun(stops, first);
    expect(end).toBe(first + 1);
    expect(conditionAhead(stops, end, stops.length - 1)).not.toBe(first + 1);
    expect(conditionAhead(stops, first, first)).toBe(-1);
  });
});
