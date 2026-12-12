// The Show tray's choices: what is hidden leaves the frame, nothing moves.
import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import "../src/structures/marksLayers";
import { compose } from "../src/view/compose";
import { presets } from "../src/view/presets";
import { initialState } from "../src/view/state";
import { decodeView, encodeView } from "../src/view/url";
import { partsOf } from "../src/view/visibility";
import { openToLevel } from "../src/view/visible";
import { tinyWorld } from "./helpers";

const world = tinyWorld();
const frameOf = (patch: Parameters<typeof initialState>[0] = {}) =>
  compose(world, initialState({ open: openToLevel(world, 9), ...patch }), { seed: 7, pinned: new Map() });
const kindOf = (key: string) => key.slice(key.lastIndexOf("|") + 1);

describe("showing and hiding", () => {
  const all = frameOf();

  it("records what each kind the frame drew, for the tray", () => {
    expect(all.inventory!.edgeKinds.size).toBeGreaterThan(0);
    expect([...all.inventory!.edgeKinds.values()].reduce((a, b) => a + b, 0)).toBe(all.edges.length);
    expect(all.inventory!.hidden).toBe(0);
  });

  it("leaves out one kind of link, and moves nothing", () => {
    const kind = kindOf(all.edges[0]!.key);
    const frame = frameOf({ hide: new Set([`edge:${kind}`]) });
    expect(frame.edges.some((e) => kindOf(e.key) === kind)).toBe(false);
    expect(frame.edges.length).toBe(all.edges.filter((e) => kindOf(e.key) !== kind).length);
    for (const n of frame.nodes) expect(n.center).toEqual(all.nodes.find((m) => m.id === n.id)!.center);
    expect(frame.marks.every((m) => !("edge" in m.on) || frame.edges.some((e) => e.key === (m.on as { edge: string }).edge))).toBe(true);
    expect(frame.trunks.every((t) => t.edges.length >= 2 && t.edges.every((k) => frame.edges.some((e) => e.key === k)))).toBe(true);
    // The tray still offers the kind it switched off.
    expect(frame.inventory!.edgeKinds.has(kind)).toBe(true);
  });

  it("leaves out unproven links, marks of a kind, and start pins", () => {
    const frame = frameOf({ hide: new Set(["edge:inferred", "starts", ...[...all.inventory!.markKinds.keys()].map((k) => `mark:${k}`)]) });
    expect(frame.edges.some((e) => e.inferred)).toBe(false);
    expect(frame.marks).toEqual([]);
    expect(frame.starts).toEqual([]);
  });

  it("hides a part, or shows only one, with everything inside it", () => {
    const parts = partsOf(world);
    expect(parts.length).toBeGreaterThan(1);
    const [first, second] = [parts[0]!, parts[1]!];
    const inside = (id: string, part: string) => id === part || world.isAncestor(part, id);
    const hidden = frameOf({ hide: new Set([`root:${first}`]) });
    expect(hidden.nodes.some((n) => inside(n.id, first))).toBe(false);
    expect(hidden.nodes.some((n) => inside(n.id, second))).toBe(true);
    expect(hidden.edges.every((e) => !inside(e.a, first) && !inside(e.b, first))).toBe(true);
    const only = frameOf({ isolate: second });
    expect(only.nodes.length).toBeGreaterThan(0);
    expect(only.nodes.every((n) => inside(n.id, second))).toBe(true);
  });

  it("can switch off an always-on layer", () => {
    const flow = world.flows[0]!.id;
    const on = frameOf({ flow: { id: flow, step: 1 } });
    const layer = on.marks.find((m) => m.kind === "switch") ? "+switches" : null;
    if (!layer) return;
    const off = frameOf({ flow: { id: flow, step: 1 }, hide: new Set([`layer:${layer}`]) });
    expect(off.marks.some((m) => m.kind === "switch")).toBe(false);
  });

  it("keeps the choices in the address", () => {
    const state = initialState({ hide: new Set(["edge:calls", "root:x"]), isolate: "todo" });
    const back = decodeView(encodeView(state, { open: new Set() }));
    expect([...back.hide!]).toEqual(["edge:calls", "root:x"]);
    expect(back.isolate).toBe("todo");
  });

  it("has views that set the choices in one go", () => {
    const state = initialState();
    const calm = presets.get("calm")!.apply(state, world);
    expect(calm.hide!.has("edge:inferred")).toBe(true);
    const structure = presets.get("structure")!.apply(state, world);
    const frame = frameOf({ ...structure });
    expect(frame.edges).toEqual([]);
    expect(frame.marks).toEqual([]);
    const back = presets.get("default")!.apply({ ...state, ...structure } as never, world);
    expect(back.hide!.size).toBe(0);
  });
});
