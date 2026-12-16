// The visual language of the map (round 9): names printed on parts, a board cut round what it
// carries, a closed container as glass over a model of its contents, a chip with its lid off.
import { describe, expect, it } from "vitest";
import "../src/circuit";
import { CUT, cutBoard, outlineOf, packRects, unpackRects, type Rect } from "../src/circuit/cut";
import { share, wrap } from "../src/circuit/decap";
import { FACES } from "../src/circuit/marking";
import "../src/layout/strategies";
import type { Vec3 } from "../src/layout/types";
import { fitLine } from "../src/scene/prints";
import { shapes, type NodeShape } from "../src/shapes";
import { packMini, unpackMini } from "../src/shapes/mini";
import { hallModel } from "../src/style/factorySkin";
import { compose } from "../src/view/compose";
import "../src/xray";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { FIRST } from "../src/view/firstView";
import { tinyWorld, factoryAsBefore } from "./helpers";

factoryAsBefore();

const frameAt = (level: number, strategy = "circuit", extra: Parameters<typeof initialState>[0] = {}) => {
  const world = tinyWorld();
  return { world, frame: compose(world, initialState({ open: openToLevel(world, level), strategy, ...extra }), { seed: 7, pinned: new Map() }) };
};
const area = (rects: Rect[]) => rects.reduce((sum, r) => sum + (r.x1 - r.x0) * (r.z1 - r.z0), 0);
const box = (x: number, z: number, w: number, d: number): { center: Vec3; size: Vec3 } => ({ center: [x, 0, z], size: [w, 1, d] });

describe("print on a surface", () => {
  // Every letter half as wide as the line is high.
  const measure = (text: string) => text.length * 0.5;

  it("leaves a line that fits alone, squeezes one that nearly fits, and cuts one that does not", () => {
    expect(fitLine("pages", 3, 1, measure)).toEqual({ text: "pages", width: 2.5 });
    expect(fitLine("checkout", 3, 1, measure)).toEqual({ text: "checkout", width: 3 });
    const cut = fitLine("a very long module name", 3, 1, measure);
    expect(cut.text.endsWith("…")).toBe(true);
    expect(cut.text.length).toBeLessThan(12);
    expect(cut.width).toBeLessThanOrEqual(3);
    expect(fitLine("anything", 0.2, 1, measure).text).toBe("");
  });
});

describe("a board cut to fit", () => {
  const board = box(0, 0, 20, 12);

  it("keeps its whole rectangle when what it carries fills it", () => {
    expect(cutBoard(board, [box(0, 0, 18.5, 10.5)], [])).toBeNull();
  });

  it("cuts the bare corner away, and keeps every part, every link and their margin", () => {
    // Parts along the top and down the left: the bottom right is bare.
    const inner = [box(0, -4, 17, 2), box(-7, 2, 3, 6)];
    const path: Vec3[] = [[-5, 0, 2], [2, 0, 2]];
    const rects = cutBoard(board, inner, [path])!;
    expect(rects).not.toBeNull();
    expect(area(rects)).toBeLessThan(20 * 12 * (1 - CUT.worth));
    const has = (x: number, z: number) => rects.some((r) => x >= r.x0 - 1e-6 && x <= r.x1 + 1e-6 && z >= r.z0 - 1e-6 && z <= r.z1 + 1e-6);
    for (const b of inner) {
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) expect(has(b.center[0] + (sx * b.size[0]) / 2, b.center[2] + (sz * b.size[2]) / 2)).toBe(true);
    }
    for (let x = -5; x <= 2; x += 0.5) expect(has(x, 2), `link at ${x}`).toBe(true);
    expect(has(8, 5)).toBe(false);
    // The pieces do not overlap, and the outline is a closed loop: every corner is met by an even number of stretches.
    for (const a of rects) for (const b of rects) if (a !== b) expect(Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-6 && Math.min(a.z1, b.z1) - Math.max(a.z0, b.z0) > 1e-6).toBe(false);
    const ends = new Map<string, number>();
    for (const e of outlineOf(rects)) for (const p of [`${e.x0.toFixed(3)},${e.z0.toFixed(3)}`, `${e.x1.toFixed(3)},${e.z1.toFixed(3)}`]) ends.set(p, (ends.get(p) ?? 0) + 1);
    for (const [point, count] of ends) expect(count % 2, point).toBe(0);
  });

  it("never cuts a hole: a bare patch the outside cannot reach stays", () => {
    const ring = [box(0, -5, 19, 1), box(0, 5, 19, 1), box(-9, 0, 1, 9), box(9, 0, 1, 9)];
    expect(cutBoard(board, ring, [])).toBeNull();
  });

  it("travels to the shape as text", () => {
    const rects = [{ x0: -1.5, z0: -2, x1: 3, z1: 0.25 }];
    expect(unpackRects(packRects(rects))).toEqual(rects);
    expect(unpackRects("nonsense;1,2")).toEqual([]);
  });

  it("is what a small circuit board is drawn with, once its links are routed, and the same look until something moves", () => {
    const world = tinyWorld();
    const state = initialState({ open: openToLevel(world, 9), strategy: "circuit" });
    const cache = { version: 0 };
    const first = compose(world, state, { seed: 7, pinned: new Map(), cache });
    const boards = first.enclosures.filter((e) => e.look.shape === "board");
    expect(boards.length).toBeGreaterThan(0);
    for (const b of boards) {
      const cut = b.look.params.cut;
      if (cut == null) continue;
      const rects = unpackRects(String(cut));
      expect(area(rects)).toBeLessThan(b.size[0] * b.size[2]);
      for (const node of first.nodes.filter((n) => world.isAncestor(b.id, n.id))) {
        expect(rects.some((r) => node.center[0] - b.center[0] >= r.x0 && node.center[0] - b.center[0] <= r.x1 && node.center[2] - b.center[2] >= r.z0 && node.center[2] - b.center[2] <= r.z1), node.id).toBe(true);
      }
    }
    const again = compose(world, state, { seed: 7, pinned: new Map(), cache });
    for (const b of again.enclosures.filter((e) => e.look.shape === "board")) expect(b.look).toBe(boards.find((x) => x.id === b.id)!.look);
  });
});

describe("names marked on the parts", () => {
  it("prints each chip's name on the chip, inside its top, and pins only the landmarks among them", () => {
    const { frame } = frameAt(9);
    const prints = frame.extras.filter((e) => e.kind === "print");
    const chips = frame.nodes.filter((n) => n.look.shape === "chip");
    expect(chips.length).toBeGreaterThanOrEqual(3);
    // A landmark keeps a pin for when its print is too small to read; the scene drops the pin while the print reads (round 22).
    expect(chips.filter((c) => c.label).length).toBeLessThanOrEqual(FIRST.landmarks);
    expect(chips.every((c) => c.look.params.label === "print")).toBe(true);
    let named = 0;
    for (const chip of chips) {
      const print = prints.find((p) => p.key === `mark:${chip.id}`);
      if (!print || print.kind !== "print") continue;
      named++;
      expect(print.text).toBe(chip.name);
      expect(print.ref).toEqual({ type: "entity", id: chip.id });
      expect(Math.abs(print.at[0] - chip.center[0])).toBeLessThanOrEqual(chip.size[0] / 2);
      expect(Math.abs(print.at[2] - chip.center[2])).toBeLessThanOrEqual(chip.size[2] / 2);
      expect(print.at[0] + print.width).toBeLessThanOrEqual(chip.center[0] + chip.size[0] / 2 + 1e-6);
      expect(print.at[1]).toBeGreaterThan(chip.center[1] + chip.size[1] / 2);
    }
    expect(named).toBeGreaterThan(chips.length / 2);
  });

  it("prints each open area's name in its corner, with how much it holds", () => {
    const { frame, world } = frameAt(9);
    const zones = frame.enclosures.filter((e) => e.look.shape === "zone");
    expect(zones.length).toBeGreaterThan(0);
    for (const zone of zones) {
      // The print names it; the pin stands by for when the print is too small to read at the current view (round 22).
      expect(zone.look.params.label).toBe("print");
      const print = frame.extras.find((e) => e.key === `mark:${zone.id}`);
      expect(print?.kind, zone.id).toBe("print");
      if (print?.kind !== "print") continue;
      expect(print.text.startsWith(world.entities.get(zone.id)!.raw.name.toUpperCase())).toBe(true);
      expect(print.text).toMatch(/· \d+ parts?$/);
      expect(print.at[0]).toBeGreaterThan(zone.center[0] - zone.size[0] / 2);
      expect(print.at[2]).toBeLessThan(zone.center[2] - zone.size[2] / 2 + Number(zone.look.params.padding));
    }
  });

  it("writes only inside the part: every face lies within the shape's bounds", () => {
    // label "never": the factory paints a name only when names are painted on (factory/signs.ts).
    const params = { width: 1.4, height: 1.2, depth: 0.9, size: 1.1, radius: 1, bands: 2, tables: 5, w: 6, h: 0.5, d: 4, label: "never" };
    for (const [name, marking] of Object.entries(FACES)) {
      const [w, h, d] = (shapes.get(name) as NodeShape).bounds(params);
      const face = marking.face(params);
      expect(face.x0, name).toBeGreaterThanOrEqual(-w / 2);
      expect(face.x1, name).toBeLessThanOrEqual(w / 2);
      expect(face.z0, name).toBeGreaterThanOrEqual(-d / 2);
      expect(face.z1, name).toBeLessThanOrEqual(d / 2);
      expect(face.y, name).toBeLessThanOrEqual(h / 2 + 1e-6);
      expect(face.x1 - face.x0, name).toBeGreaterThan(0);
    }
  });

  it("leaves the factory floor as it was: no print there", () => {
    expect(frameAt(9, "factory").frame.extras.filter((e) => e.kind === "print")).toEqual([]);
  });
});

describe("glass over a model of what is inside", () => {
  it("packs a model into a param and back", () => {
    const items = [{ x: -1.25, z: 0.5, w: 1, d: 0.75, h: 0.3, color: "#5aa9ff" }, { x: 0, z: 0, w: 4, d: 3, h: 0, color: "#c58bff" }];
    expect(unpackMini(packMini(items))).toEqual(items);
    expect(unpackMini("1,2,3;x,y,z,1,1,red")).toEqual([]);
  });

  it("draws a closed container on the factory floor as a hall with one block per child, each inside the hall", () => {
    const { frame, world } = frameAt(1, "factory");
    const closed = frame.nodes.filter((n) => world.entities.get(n.id)!.children.length && n.look.shape === "hall");
    expect(closed.length).toBeGreaterThan(0);
    for (const node of closed) {
      const entity = world.entities.get(node.id)!;
      const model = unpackMini(String(node.look.params.mini));
      expect(model.length).toBe(entity.children.length);
      const [w, h, d] = [Number(node.look.params.width ?? 1), Number(node.look.params.height ?? 1), Number(node.look.params.depth ?? 1)];
      for (const m of model) {
        expect(Math.abs(m.x) + m.w / 2).toBeLessThanOrEqual(w / 2 + 0.006);
        expect(Math.abs(m.z) + m.d / 2).toBeLessThanOrEqual(d / 2 + 0.006);
        expect(m.h).toBeLessThanOrEqual(h);
      }
      // The same size as the block it replaces, so the line does not move.
      expect((shapes.get("hall") as NodeShape).bounds(node.look.params)).toEqual((shapes.get("block") as NodeShape).bounds(node.look.params));
      expect(hallModel(entity, world, w, h, d).map((m) => m.color)).toEqual(entity.children.map((id) => String(world.entities.get(id)!.look.params.color ?? "#888888")));
    }
  });
});

describe("a chip with its lid off", () => {
  it("shares a rectangle by weight, in order, with nothing left over", () => {
    const rects = share({ x: 0, z: 0, w: 4, d: 2 }, [4, 2, 1, 1]);
    expect(rects.length).toBe(4);
    expect(rects.reduce((sum, r) => sum + r.w * r.d, 0)).toBeCloseTo(8);
    expect(rects[0]!.w * rects[0]!.d).toBeCloseTo(4);
    expect(rects[1]!.w * rects[1]!.d).toBeCloseTo(2);
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(-1e-9);
      expect(r.x + r.w).toBeLessThanOrEqual(4 + 1e-9);
      expect(r.z + r.d).toBeLessThanOrEqual(2 + 1e-9);
    }
    expect(share({ x: 0, z: 0, w: 1, d: 1 }, [])).toEqual([]);
  });

  it("opens above the part on a board, and the factory on its own lifted floor, with the same refs", () => {
    const world = tinyWorld();
    const id = [...world.entities.values()].find((e) => !e.children.length && (world.files.get(e.id)?.length ?? 0) > 1)?.id ?? [...world.entities.values()].find((e) => !e.children.length && (e.raw.source?.length ?? 0) > 0)!.id;
    const open = openToLevel(world, 9);
    const at = (strategy: string) => compose(world, initialState({ open, strategy, xray: id }), { seed: 7, pinned: new Map() });
    const board = at("circuit").extras.filter((e) => e.key.startsWith(`xray:${id}:`));
    const floor = at("factory").extras.filter((e) => e.key.startsWith(`xray:${id}:`));
    expect(board.some((e) => e.key === `xray:${id}:tray`)).toBe(true);
    expect(board.some((e) => e.key === `xray:${id}:lid`)).toBe(true);
    expect(floor.some((e) => e.key === `xray:${id}:tray`)).toBe(true);
    // The same files answer in both.
    const files = (list: typeof board) => [...new Set(list.filter((e) => e.kind === "box" && e.ref.type === "file").map((e) => e.ref.index))].sort();
    expect(files(board)).toEqual(files(floor));
    expect(files(board).length).toBeGreaterThan(0);
    const node = at("circuit").nodes.find((n) => n.id === id)!;
    for (const e of board) if (e.kind === "box") expect(e.center[1]).toBeGreaterThan(node.center[1] + node.size[1] / 2);
  });
  it("breaks a sentence into lines and cuts what does not fit", () => {
    expect(wrap("one two three four", 9, 4)).toEqual(["one two", "three", "four"]);
    const cut = wrap("one two three four five six", 9, 2);
    expect(cut.length).toBe(2);
    expect(cut[1]!.endsWith("…")).toBe(true);
    expect(wrap("anything", 3, 2)).toEqual([]);
  });

  it("names every link on a pad, what uses the part on the left and what it uses on the right", () => {
    const world = tinyWorld();
    const open = openToLevel(world, 9);
    const base = compose(world, initialState({ open, strategy: "circuit" }), { seed: 7, pinned: new Map() });
    const id = base.nodes.map((n) => n.id).sort((a, b) => base.bundles.filter((x) => x.a === b || x.b === b).length - base.bundles.filter((x) => x.a === a || x.b === a).length)[0]!;
    const frame = compose(world, initialState({ open, strategy: "circuit", xray: id }), { seed: 7, pinned: new Map() });
    const mine = frame.bundles.filter((b) => b.a === id || b.b === id);
    const pads = frame.extras.filter((e) => e.kind === "box" && e.key.startsWith(`xray:${id}:pad:`));
    expect(mine.length).toBeGreaterThan(0);
    expect(pads.length).toBe(mine.length);
    for (const pad of pads) expect(mine.some((b) => pad.ref.type === "edge" && pad.ref.id === b.key)).toBe(true);
    const tray = frame.extras.find((e) => e.key === `xray:${id}:tray`)!;
    const node = frame.nodes.find((n) => n.id === id)!;
    if (tray.kind !== "box") throw new Error("the tray is a box");
    for (const pad of pads) {
      if (pad.kind !== "box") continue;
      const out = mine.find((b) => pad.ref.type === "edge" && b.key === pad.ref.id)!.rels.some((r) => world.relationships[r]!.from === id);
      expect(Math.sign(pad.center[0] - node.center[0])).toBe(out ? 1 : -1);
      expect(Math.abs(pad.center[0] - tray.center[0])).toBeLessThan(tray.size[0] / 2);
    }
    // Its own name is on the strip, so it gets no tag.
    expect(node.label).toBe(false);
  });

  it("opens a thing with nothing inside too, and stands clear of taller neighbours", () => {
    const world = tinyWorld();
    const open = openToLevel(world, 9);
    const base = compose(world, initialState({ open, strategy: "circuit" }), { seed: 7, pinned: new Map() });
    const empty = base.nodes.find((n) => !(world.files.get(n.id)?.length) && !world.entities.get(n.id)!.children.length && !(world.entities.get(n.id)!.raw.source ?? []).length);
    for (const node of empty ? [empty, base.nodes[0]!] : [base.nodes[0]!]) {
      const frame = compose(world, initialState({ open, strategy: "circuit", xray: node.id }), { seed: 7, pinned: new Map() });
      const tray = frame.extras.find((e) => e.key === `xray:${node.id}:tray`);
      expect(tray?.kind).toBe("box");
      if (tray?.kind !== "box") continue;
      for (const other of frame.nodes) {
        const under = Math.abs(other.center[0] - tray.center[0]) < tray.size[0] / 2 && Math.abs(other.center[2] - tray.center[2]) < tray.size[2] / 2;
        if (under) expect(other.center[1] + other.size[1] / 2).toBeLessThan(tray.center[1]);
        if (under && !other.selected) expect(other.label).toBe(false);
      }
    }
  });
});
