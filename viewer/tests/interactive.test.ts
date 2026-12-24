// The rule (everything drawn is data), the marks that put the atlas's own
// content in the scene, and the questions a reader can ask of it.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import { audit, exempt, refOf, tag } from "../src/scene/dataref";
import { buildContext, shapes, type ConnectorShape, type EnclosureShape, type NodeShape } from "../src/shapes";
import { compose } from "../src/view/compose";
import { counts, encode, facet, facetNames } from "../src/view/facets";
import { matchFilter, parseFilter, runTrace, unknownKeys } from "../src/view/filter";
import { History } from "../src/view/history";
import { initialState } from "../src/view/state";
import { decodeView, encodeView } from "../src/view/url";
import { defaultOpen } from "../src/view/visible";
import { ctx, tinyWorld } from "./helpers";

function frameFor(patch: Parameters<typeof initialState>[0] = {}) {
  const world = tinyWorld();
  const state = initialState({ open: defaultOpen(world), ...patch });
  return { world, state, frame: compose(world, state, { seed: 7, pinned: new Map() }) };
}

describe("the rule: everything drawn is data", () => {
  const build = buildContext(ctx.theme, "ground");

  it("finds a mesh that stands for nothing, and accepts one that is tagged or exempt", () => {
    const root = new THREE.Group();
    const stray = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    root.add(stray);
    expect(audit(root)).toEqual([stray]);
    tag(stray, { type: "entity", id: "x" });
    expect(audit(root)).toEqual([]);
    const box = exempt(new THREE.LineSegments(), "selection");
    root.add(box);
    expect(audit(root)).toEqual([]);
  });

  it("lets a part answer for something narrower than its owner", () => {
    const root = tag(new THREE.Group(), { type: "entity", id: "x", part: "body" });
    const body = new THREE.Mesh();
    const badge = tag(new THREE.Mesh(), { type: "entity", id: "x", part: "badge" });
    root.add(body, badge);
    expect(refOf(body)?.part).toBe("body");
    expect(refOf(badge)?.part).toBe("badge");
  });

  it("holds for every registered shape once the scene has tagged its root", () => {
    for (const [name, shape] of shapes.entries()) {
      const root = new THREE.Group();
      if (shape.category === "node") {
        const params = { color: "#888888", opacity: 1, emphasis: 0.8, surface: "solid", height: 2, width: 1, depth: 1 };
        root.add((shape as NodeShape).build(params, build));
        tag(root, { type: "entity", id: name });
      } else if (shape.category === "connector") {
        const connector = (shape as ConnectorShape).build({ color: "#888888", flow: "forward" }, { ...build, directed: true, bundle: 1, routing: "conveyor" });
        connector.setEnds(new THREE.Vector3(), new THREE.Vector3(3, 0, 0));
        root.add(connector.object);
        tag(root, { type: "edge", id: name });
      } else {
        root.add((shape as EnclosureShape).build({ color: "#888888" }, { ...build, size: [4, 2, 4] }));
        tag(root, { type: "group", id: name });
      }
      expect(audit(root), name).toEqual([]);
      // And nothing under it escapes to an untagged parent.
      root.traverse((child) => expect(refOf(child)?.id, name).toBe(name));
    }
  });
});

describe("marks: the atlas's own content, drawn", () => {
  it("draws one pip for every note of every station", () => {
    const { frame, world } = frameFor();
    const pips = frame.marks.filter((m) => m.kind === "pip");
    const notes = frame.nodes.reduce((n, node) => n + (world.entities.get(node.id)!.raw.notes?.length ?? 0), 0);
    expect(notes).toBeGreaterThan(0);
    expect(pips.length).toBe(notes);
    for (const pip of pips) {
      const note = world.entities.get(pip.ref.id)!.raw.notes![pip.ref.index!];
      expect(note, JSON.stringify(pip.ref)).toBeDefined();
    }
  });

  it("puts a crate on a belt for each flow that uses it, and none on a belt no flow uses", () => {
    const { frame, world } = frameFor({ strategy: "factory" });
    const crates = frame.marks.filter((m) => m.kind === "crate");
    expect(crates.length).toBeGreaterThan(0);
    for (const crate of crates) {
      const bundle = frame.bundles.find((b) => b.key === crate.ref.id)!;
      const flow = world.flows.find((f) => f.id === crate.ref.flow)!;
      expect(bundle.rels).toContain(flow.steps[crate.ref.index! - 1]!.via);
    }
    const used = new Set(world.flows.flatMap((f) => f.steps.map((s) => s.via)));
    for (const bundle of frame.bundles) {
      const has = crates.some((c) => c.ref.id === bundle.key);
      expect(has).toBe(bundle.rels.some((r) => used.has(r)));
    }
  });

  it("gives every belt that does not draw its own ends a port at each end, and lights the crates of the flow being played", () => {
    const { frame } = frameFor({ strategy: "factory", flow: { id: "add-todo", step: 0 } });
    const ports = frame.marks.filter((m) => m.kind === "port");
    const drawsEnds = (e: (typeof frame.edges)[number]) => e.look.params.ends === "own";
    expect(frame.edges.some(drawsEnds)).toBe(true);
    const bare = frame.edges.filter((e) => !drawsEnds(e));
    expect(bare.length).toBeGreaterThan(0);
    expect(ports.length).toBe(bare.length * 2);
    // On a board a link ends on a leg the trace draws itself, so it gets no port and no hatch.
    const board = frameFor({ strategy: "circuit" }).frame;
    expect(board.marks.filter((m) => m.kind === "port" || m.kind === "hatch").length).toBe(0);
    const crates = frame.marks.filter((m) => m.kind === "crate");
    expect(crates.filter((c) => c.ref.flow === "add-todo").every((c) => !c.glass)).toBe(true);
  });

  it("marks every mark with a ref the scene can describe", () => {
    const { frame } = frameFor();
    for (const mark of frame.marks) expect(mark.ref.type && mark.ref.id && mark.ref.part).toBeTruthy();
  });
});

describe("facets: what height, base and colour can stand for", () => {
  it("offers the atlas's metrics and facts worked out from the atlas itself", () => {
    const world = tinyWorld();
    const names = facetNames(world);
    expect(names).toContain("loc");
    expect(names).toContain("fan_in");
    expect(facet(world, "no-such-thing")).toBeNull();
    const c = counts(world);
    const total = [...world.entities.values()].reduce((n, e) => n + (e.raw.notes?.length ?? 0), 0);
    expect(c.get(world.roots[0]!)!.notes).toBe(total); // A container counts what is inside it.
  });

  it("leaves looks alone until a channel is chosen", () => {
    const world = tinyWorld();
    expect(encode(world, { colorBy: "atlas", sizeBy: "atlas", baseBy: "atlas" }).looks.size).toBe(0);
  });

  it("recolours by a category and makes a legend whose counts add up", () => {
    const { frame, world } = frameFor({ colorBy: "kind" });
    const legend = frame.encoding.legend!;
    expect(legend.kind).toBe("category");
    if (legend.kind === "category") expect(legend.entries.reduce((n, e) => n + e.count, 0)).toBe(world.entities.size);
    const byKind = new Map<string, Set<string>>();
    for (const node of frame.nodes) {
      const kind = world.entities.get(node.id)!.raw.kind;
      byKind.set(kind, (byKind.get(kind) ?? new Set()).add(String(node.look.params.color)));
    }
    for (const colors of byKind.values()) expect(colors.size).toBe(1);
  });

  it("resizes by a number, and lays the scene out again only when size changes", () => {
    const plain = frameFor();
    const tall = frameFor({ sizeBy: "fan_in" });
    const busiest = [...plain.world.entities.values()].sort((a, b) => counts(plain.world).get(b.id)!.fanIn - counts(plain.world).get(a.id)!.fanIn);
    const id = tall.frame.nodes.map((n) => n.id).find((n) => busiest.slice(0, 5).some((b) => b.id === n))!;
    expect(tall.frame.encoding.channels(id).find((c) => c.channel === "height")?.label).toBe("Links in");
    expect(tall.frame.encoding.layoutKey).not.toBe(plain.frame.encoding.layoutKey);
    expect(frameFor({ colorBy: "kind" }).frame.encoding.layoutKey).toBe(plain.frame.encoding.layoutKey);
  });

  it("says what the atlas's own bindings mean when a channel is left alone", () => {
    const { frame } = frameFor();
    const channels = frame.nodes.flatMap((n) => frame.encoding.channels(n.id));
    expect(channels.some((c) => c.channel === "height" && c.label === "Lines of code")).toBe(true);
  });
});

describe("asking the scene: filter and trace", () => {
  it("parses keys, comparisons, quotes and bare words", () => {
    expect(parseFilter('kind:module risks>0 "two words" tag=hub')).toEqual([
      { key: "kind", op: ":", value: "module" },
      { key: "risks", op: ">", value: "0" },
      { key: null, op: ":", value: "two words" },
      { key: "tag", op: "=", value: "hub" },
    ]);
  });

  it("matches by category, number and text, and reports keys it does not know", () => {
    const world = tinyWorld();
    const modules = matchFilter(world, "kind:module")!;
    expect(modules.size).toBeGreaterThan(0);
    for (const id of modules) expect(world.entities.get(id)!.raw.kind).toBe("module");
    const noted = matchFilter(world, "notes>0 kind:module")!;
    expect(noted.size).toBeLessThanOrEqual(modules.size);
    expect(matchFilter(world, "")).toBeNull();
    expect(unknownKeys(world, "nonsense:1 kind:module")).toEqual(["nonsense"]);
  });

  it("keeps matches solid and turns the rest to glass, without hiding anything", () => {
    const all = frameFor().frame.nodes.length;
    const { frame, world } = frameFor({ filter: "kind:module" });
    expect(frame.focus).toBe("filter");
    expect(frame.nodes.length).toBe(all);
    for (const node of frame.nodes.filter((n) => !n.glass)) {
      const inside = [node.id, ...world.descendants(node.id)];
      expect(inside.some((id) => world.entities.get(id)!.raw.kind === "module")).toBe(true);
    }
    expect(frame.nodes.some((n) => n.glass)).toBe(true);
  });

  it("traces downstream only along the way links point, and stops at the hop limit", () => {
    const bundles = [
      { key: "a|b", a: "a", b: "b", kind: "calls", rels: [0], directed: true, look: {} as never },
      { key: "b|c", a: "b", b: "c", kind: "calls", rels: [1], directed: true, look: {} as never },
      { key: "d|a", a: "d", b: "a", kind: "calls", rels: [2], directed: true, look: {} as never },
    ];
    expect([...runTrace(bundles, { id: "a", dir: "down", hops: 0 }).entities.keys()].sort()).toEqual(["a", "b", "c"]);
    expect([...runTrace(bundles, { id: "a", dir: "down", hops: 1 }).entities.keys()].sort()).toEqual(["a", "b"]);
    expect([...runTrace(bundles, { id: "a", dir: "up", hops: 0 }).entities.keys()].sort()).toEqual(["a", "d"]);
  });

  it("puts a trace in the frame, and in a link that brings it back", () => {
    const { frame, state, world } = frameFor();
    const from = frame.edges[0]!.a;
    const traced = frameFor({ trace: { id: from, dir: "down", hops: 0 } });
    expect(traced.frame.focus).toBe("trace");
    expect(traced.frame.nodes.find((n) => n.id === from)!.glass).toBe(false);
    const view = { ...state, trace: { id: from, dir: "down" as const, hops: 2 }, filter: "risks>0", colorBy: "kind" };
    const back = decodeView(encodeView(view, { open: defaultOpen(world) }));
    expect(back.trace).toEqual(view.trace);
    expect(back.filter).toBe("risks>0");
    expect(back.colorBy).toBe("kind");
  });
});

describe("back and forward", () => {
  it("steps through views and drops the forward ones after a new move", () => {
    const history = new History<string>((a, b) => a === b);
    history.push("a", 0);
    history.push("b", 1000);
    history.push("c", 2000);
    expect(history.back()).toBe("b");
    expect(history.back()).toBe("a");
    expect(history.canBack).toBe(false);
    expect(history.forward()).toBe("b");
    history.push("d", 3000);
    expect(history.canForward).toBe(false);
    expect(history.back()).toBe("b");
  });

  it("counts a burst of changes as one step", () => {
    const history = new History<string>((a, b) => a === b);
    history.push("a", 0);
    history.push("b", 1000);
    history.push("c", 1100);
    expect(history.back()).toBe("a");
  });
});

describe("explode", () => {
  it("opens the system one level per step and reads the level back", async () => {
    const { levels, openLevel, openToLevel, computeVisible } = await import("../src/view/visible");
    const world = tinyWorld();
    const total = levels(world);
    expect(total).toBeGreaterThan(1);
    expect(openToLevel(world, 0).size).toBe(0);
    let before = 0;
    for (let level = 0; level <= total; level++) {
      const open = openToLevel(world, level);
      expect(openLevel(world, open)).toBe(level);
      const shown = computeVisible(world, open, null).size;
      expect(shown).toBeGreaterThan(before);
      before = shown;
    }
    // Everything is on screen at the last level.
    expect(before).toBe(world.entities.size);
  });

  it("keeps every link attached at every level", async () => {
    const { levels, openToLevel } = await import("../src/view/visible");
    const world = tinyWorld();
    for (let level = 0; level <= levels(world); level++) {
      const frame = compose(world, initialState({ open: openToLevel(world, level), strategy: "factory" }), { seed: 7, pinned: new Map() });
      for (const edge of frame.edges) expect(edge.path?.length ?? 0, `${edge.key} at level ${level}`).toBeGreaterThan(1);
    }
  });
});
