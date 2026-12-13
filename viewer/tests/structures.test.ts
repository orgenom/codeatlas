// The structures borrowed from other diagrams: time rising above the map,
// lifecycles, decisions, dependency health, the matrix and change history.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import { audit } from "../src/scene/dataref";
import { ExtrasLayer } from "../src/scene/extrasLayer";
import "../src/structures/rise";
import "../src/structures/marksLayers";
import "../src/structures/overlays";
import "../src/structures/describe";
import { buildMatrix } from "../src/structures/matrix";
import { lifecycleOf, stateAfter } from "../src/structures/marksLayers";
import { visibleCouplings } from "../src/structures/overlays";
import { branchesOf, parentOf, riseSequence } from "../src/structures/rise";
import { describers } from "../src/ui/describe";
import { compose } from "../src/view/compose";
import { facets } from "../src/view/facets";
import { health, stronglyConnected } from "../src/view/health";
import { layers } from "../src/view/layers";
import { DEFAULT_SHOW, HISTORY_ALL, initialState } from "../src/view/state";
import { decodeView, encodeView } from "../src/view/url";
import { openToLevel } from "../src/view/visible";
import { atlas, ctx, tinyWorld } from "./helpers";
import { World } from "../src/atlas/world";

const frameOf = (world: World, patch: Parameters<typeof initialState>[0] = {}) =>
  compose(world, initialState({ open: openToLevel(world, 9), ...patch }), { seed: 7, pinned: new Map() });

describe("time rising above the map", () => {
  const world = tinyWorld();
  const flow = (id: string) => world.flows.find((f) => f.id === id)!;

  it("reads a branch as a flow that leaves another after a step", () => {
    expect(parentOf(world, flow("add-todo-rejected"))).toMatchObject({ after: 3 });
    expect(branchesOf(world, flow("add-todo")).map((b) => b.flow.id)).toEqual(["add-todo-rejected"]);
    expect(parentOf(world, flow("add-todo"))).toBeNull();
  });

  it("starts a branch with the steps it shares, then its own", () => {
    const sequence = riseSequence(world, "add-todo-rejected");
    expect(sequence.slice(0, 3).every((s) => s.shared && s.flow === "add-todo")).toBe(true);
    expect(sequence.slice(3).every((s) => !s.shared && s.flow === "add-todo-rejected")).toBe(true);
    expect(sequence.length).toBe(3 + flow("add-todo-rejected").steps.length);
  });

  it("draws nothing until a flow is open, then one rung level per step, each higher than the last", () => {
    const rise = { show: new Set(["rise"]) };
    expect(frameOf(world, rise).extras.filter((e) => e.key.startsWith("rise"))).toEqual([]);
    // Off by default: the map opens with no layers.
    expect(frameOf(world, { flow: { id: "add-todo", step: 2 } }).extras.filter((e) => e.ref.part === "rung")).toEqual([]);
    const frame = frameOf(world, { ...rise, flow: { id: "add-todo", step: 2 } });
    // Each step is one rung: an arrow between two pillars, or a bead when it stays in one station.
    const rungs = frame.extras.filter((e) => e.ref.part === "rung");
    expect(rungs.length).toBe(flow("add-todo").steps.length);
    expect(rungs.filter((r) => r.kind === "tube").every((r) => r.kind === "tube" && r.arrow)).toBe(true);
    const heights = rungs.map((r) => (r.kind === "box" ? r.center[1] : r.kind === "tube" ? r.points[0]![1] : 0));
    expect(heights.every((y, i) => i === 0 || y > heights[i - 1]!)).toBe(true);
    expect(rungs.map((b) => b.ref.index)).toEqual(flow("add-todo").steps.map((_, i) => i + 1));
    expect(frame.extras.some((e) => e.ref.part === "fork" && e.ref.id === "add-todo-rejected")).toBe(true);
    expect(frame.extras.some((e) => e.ref.part === "pillar")).toBe(true);
  });

  it("can be switched off, and says so in the address bar", () => {
    const off = frameOf(world, { flow: { id: "add-todo", step: 2 }, show: new Set(["map"]) });
    expect(off.extras.filter((e) => e.key.startsWith("rise"))).toEqual([]);
    const state = initialState({ show: new Set(["health"]) });
    const round = decodeView(encodeView(state, { open: state.open }));
    expect([...round.show!]).toEqual(["health"]);
    expect(encodeView(initialState(), { open: new Set() })).not.toContain("show=");
    expect([...decodeView("#show=none").show!]).toEqual([]);
    expect(DEFAULT_SHOW.every((name) => layers.has(name) || name === "map")).toBe(true);
  });
});

describe("lifecycles and decisions", () => {
  const world = tinyWorld();
  const flow = world.flows.find((f) => f.id === "add-todo")!;
  const keeper = "todo/server/service";

  /** The keeper's lamps, whether it is closed (marks on its roof) or open (a row on its floor). */
  const lampsOf = (frame: ReturnType<typeof frameOf>) =>
    [...frame.marks, ...frame.extras].filter((x) => x.ref.part === "lamp" && x.ref.id === keeper).map((x) => ({ index: x.ref.index!, color: "color" in x ? x.color : "" }));

  it("puts one lamp on the keeper for each state, and lights the state the flow has reached", () => {
    const states = lifecycleOf(world.entities.get(keeper))!.states;
    const last = flow.steps.length;
    const reached = stateAfter(world, flow, last, keeper);
    expect(reached).toBeTruthy();
    expect(stateAfter(world, flow, 0, keeper)).toBeNull();
    const litIndex = states.findIndex((s) => s.id === reached);
    const initial = states.findIndex((s) => s.initial);
    let roofs = 0;
    for (const level of [1, 2, 3, 9]) {
      const open = openToLevel(world, level);
      const before = lampsOf(frameOf(world, { open }));
      if (!before.length) continue; // The keeper is inside something closed.
      if (frameOf(world, { open }).marks.some((m) => m.kind === "lamp")) roofs++;
      expect(before.length).toBe(states.length);
      const lit = before.find((l) => l.index === initial)!.color;
      expect(before.filter((l) => l.index !== initial).every((l) => l.color !== lit)).toBe(true);
      const after = lampsOf(frameOf(world, { open, flow: { id: flow.id, step: last } }));
      const now = after.find((l) => l.index === litIndex)!.color;
      expect(after.filter((l) => l.index !== litIndex).every((l) => l.color !== now)).toBe(true);
      expect(now).not.toBe(lit);
    }
    expect(roofs).toBeGreaterThan(0);
  });

  it("stands a switch where a flow can go more than one way", () => {
    // One lever (base, notches, lever and knob all answer for the same decision).
    const switches = frameOf(world).marks.filter((m) => m.kind === "switch");
    expect([...new Set(switches.map((m) => `${m.ref.id}|${m.ref.index}`))]).toEqual(["add-todo|3"]);
  });
});

describe("dependency health", () => {
  it("finds loops of two or more, and nothing in a line", () => {
    const edges = new Map([["a", new Set(["b"])], ["b", new Set(["c"])], ["c", new Set(["a", "d"])]]);
    expect(stronglyConnected(["a", "b", "c", "d"], edges)).toEqual([["a", "b", "c"]]);
    expect(stronglyConnected(["a", "b"], new Map([["a", new Set(["b"])]]))).toEqual([]);
  });

  const broken = () => {
    const doc = atlas("examples/tiny/tiny.atlas.json");
    doc.relationships!.push({ kind: "calls", from: "todo/server/store/base", to: "todo/server/service/add" } as never);
    doc.relationships!.push({ kind: "writes", from: "todo/server/http", to: "todo/db/todo" } as never);
    const world = new World(ctx);
    world.addDoc(doc);
    return world;
  };

  it("passes the tiny atlas, and names what a bad link breaks", () => {
    expect(health(tinyWorld()).findings).toEqual([]);
    const found = health(broken()).findings;
    expect(found.some((f) => f.kind === "cycle" && f.entities.join() === "todo/server/service,todo/server/store")).toBe(true);
    expect(found.some((f) => f.kind === "broken_constraint")).toBe(true);
  });

  it("recolours the rails of only the belts that carry a finding, and only when asked", () => {
    const world = broken();
    const plain = frameOf(world);
    const on = frameOf(world, { show: new Set(["health"]) });
    expect(plain.edges.every((e) => e.look.params.rail === undefined)).toBe(true);
    // The belt keeps its own colour: health goes on the rails (connectorKit), so traffic and health read together.
    expect(on.edges.every((e, i) => e.look.params.color === plain.edges[i]!.look.params.color)).toBe(true);
    const changed = on.edges.filter((e) => e.look.params.rail !== undefined);
    expect(changed.length).toBeGreaterThan(0);
    expect(changed.length).toBeLessThan(on.edges.length);
  });

  it("lays the same links out as a grid, a row depending on a column", () => {
    const world = broken();
    const frame = frameOf(world);
    const order = frame.nodes.map((n) => n.id);
    const matrix = buildMatrix({ world }, order, frame.bundles);
    const cell = (a: string, b: string) => matrix.cells[matrix.ids.indexOf(a)]?.[matrix.ids.indexOf(b)];
    expect(cell("todo/server/store/base", "todo/server/service/add")?.bad).toBe("cycle");
    expect(cell("todo/server/service/add", "todo/server/store/base") ?? null).not.toBe(undefined);
    expect(matrix.cells.every((row, i) => row[i] === null)).toBe(true);
    const total = matrix.cells.flat().reduce((n, c) => n + (c?.count ?? 0), 0);
    expect(total).toBeGreaterThan(0);
  });
});

describe("change history", () => {
  const world = tinyWorld();
  world.applyOverlay({
    overlay_version: "0.1.0",
    kind: "history",
    metric_defs: { churn: { label: "Changes", unit: "commits" } },
    entities: { "todo/server/service/add": { metrics: { churn: 9 } }, "no/such/thing": { metrics: { churn: 1 } } },
    couplings: [
      { a: "todo/server/service/add", b: "todo/server/store/sqlite", shared: 6, degree: 0.8, linked: true },
      { a: "todo/server/http", b: "todo/server/mailer", shared: 4, degree: 0.5, linked: false },
      { a: "todo/server/http", b: "no/such/thing", shared: 4, degree: 0.5, linked: false },
    ],
  } as never);

  it("lands on the entities as metrics any facet can use, and skips ids it does not know", () => {
    expect(world.entities.get("todo/server/service/add")!.raw.metrics!.churn).toBe(9);
    expect(world.couplings.length).toBe(2);
    expect(facets.has("coupled")).toBe(true);
  });

  it("draws only the selection's arcs by default, so the map stays quiet", () => {
    const arcs = (patch: Parameters<typeof initialState>[0]) => frameOf(world, patch).extras.filter((e) => e.ref.type === "coupling");
    expect(arcs({ show: new Set(["history"]) })).toEqual([]);
    const picked = arcs({ show: new Set(["history"]), selection: { type: "entity", id: "todo/server/mailer" } });
    // The selection's own arc, and those of what it links to, which are in focus with it.
    expect(picked.some((a) => a.ref.id.includes("todo/server/mailer"))).toBe(true);
  });

  it("draws an arc per pair in view, dashed where the code does not link them", () => {
    const frame = frameOf(world, { show: new Set(["history", HISTORY_ALL]) });
    const arcs = frame.extras.filter((e) => e.ref.type === "coupling");
    expect(arcs.length).toBe(2);
    expect(arcs.filter((a) => a.kind === "tube" && a.dash).length).toBe(1);
    expect(frameOf(world, { show: new Set() }).extras.filter((e) => e.ref.type === "coupling")).toEqual([]);
  });

  it("folds pairs onto what is drawn when their ends are closed", () => {
    const closed = frameOf(world, { open: openToLevel(world, 1), show: new Set(["history"]) });
    for (const c of visibleCouplings({ world, visible: closed.visible }).values()) {
      expect(closed.visible.has(c.a) && closed.visible.has(c.b)).toBe(true);
    }
  });
});

describe("nothing a structure draws is inert", () => {
  it("tags every mesh, and has something to say about every part", () => {
    const world = tinyWorld();
    world.applyOverlay({ couplings: [{ a: "todo/server/http", b: "todo/server/mailer", shared: 4, degree: 0.5, linked: false }] } as never);
    const frame = frameOf(world, { flow: { id: "add-todo", step: 2 }, show: new Set(["rise", "history", "health"]) });
    const layer = new ExtrasLayer();
    layer.update(frame.extras, { reduced: true } as never);
    const root = new THREE.Group().add(layer.object);
    expect(frame.extras.length).toBeGreaterThan(10);
    expect(audit(root)).toEqual([]);
    const parts = new Set([...frame.extras.map((e) => e.ref), ...frame.marks.map((m) => m.ref)].map((r) => (r.part ? `${r.type}.${r.part}` : r.type)));
    for (const part of parts) expect(describers.has(part) || describers.has(part.split(".")[0]!), part).toBe(true);
  });
});
