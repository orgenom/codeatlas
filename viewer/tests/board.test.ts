// The board as picked in the board study (view/board.ts): columns, parts set apart by what they are for, wires that say
// what a link does, closed areas that show what is in them, an opened part's file list, and the board going dark.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import "../src/layout/strategies";
import "../src/xray";
import type { Atlas } from "../src/atlas/types";
import { World } from "../src/atlas/world";
import { biggest } from "../src/circuit/lids";
import { wireLook } from "../src/circuit/wire";
import { wholeNames } from "../src/scene/legible";
import { shapes } from "../src/shapes";
import { explainLook, linkKeyEntries, plainPartsNote } from "../src/ui/key";
import { BOARD, PICKED, TODAY } from "../src/view/board";
import { compose, type Frame, type FrameNode } from "../src/view/compose";
import { GROUP_OF, LINK_KINDS, linkKindOf } from "../src/view/linkKinds";
import { heightForLines, isImportant, isPlain, isSpecial } from "../src/view/standout";
import { themes } from "../src/style/themes";
import { initialState, type ViewState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import coreBundle from "../src/vocab/core.vocab.json";
import { isGenerated } from "../src/xray/fileList";
import { atlas, ctx, repo } from "./helpers";

const MAPS = ["examples/tiny/tiny.atlas.json", "src/codeatlas/showcase/codeatlas.atlas.json", "examples/otel-demo/otel-demo.atlas.json"];
const OTEL = MAPS[2]!;

const worldOf = (doc: Atlas) => {
  const world = new World(ctx);
  world.addDoc(doc);
  return world;
};
const at = (world: World, level: number, over: Partial<ViewState> = {}, pinned = new Map<string, [number, number, number]>()) =>
  compose(world, initialState({ open: openToLevel(world, level), strategy: "circuit", ...over }), { seed: 7, pinned });
const open = (path: string, level = 9, over: Partial<ViewState> = {}) => at(worldOf(atlas(path)), level, over);
const part = (frame: Frame, id: string) => frame.nodes.find((n) => n.id === id)!;

type Box = { id: string; center: readonly number[]; size: readonly number[] };
const over = (a: Box, b: Box, slack = 0.01) => [0, 2].every((k) => Math.abs(a.center[k]! - b.center[k]!) < (a.size[k]! + b.size[k]!) / 2 - slack);
const within = (a: Box, b: Box, slack = 0.02) => [0, 2].every((k) => Math.abs(a.center[k]! - b.center[k]!) + a.size[k]! / 2 <= b.size[k]! / 2 + slack);

/** A small document made by hand: modules `sys/repo/m0..` and whatever else is given. */
function doc(entities: Record<string, unknown>[], relationships: Record<string, unknown>[] = []): Atlas {
  return { atlas_version: "0.2.0", meta: { title: "t" }, entities: [{ id: "sys", kind: "system", name: "sys" }, { id: "repo", kind: "repository", name: "app", parent: "sys" }, ...entities], relationships } as unknown as Atlas;
}

afterEach(() => void Object.assign(BOARD, PICKED));

describe("columns", () => {
  it.each(MAPS)("%s: no part stands on another, each stands in its area, and opening moves nothing", (path) => {
    const world = worldOf(atlas(path));
    const all = at(world, 9);
    for (const [i, a] of all.nodes.entries()) for (const b of all.nodes.slice(i + 1)) expect(over(a, b), `${a.id} on ${b.id}`).toBe(false);
    const areas = new Map(all.enclosures.map((e) => [e.id, e]));
    for (const n of all.nodes) {
      const area = areas.get(world.entities.get(n.id)?.parent ?? "");
      if (area) expect(within(n, area), `${n.id} in ${area.id}`).toBe(true);
    }
    const spot = new Map([...all.nodes, ...all.enclosures].map((n) => [n.id, n.center]));
    for (const level of [1, 2]) for (const n of at(world, level).nodes) {
      const there = spot.get(n.id);
      if (!there) continue;
      expect(n.center[0], `${n.id} at level ${level}`).toBeCloseTo(there[0], 3);
      expect(n.center[2], `${n.id} at level ${level}`).toBeCloseTo(there[2], 3);
    }
  });

  it("covers much more of the board with parts than the production line does", () => {
    const cover = () => {
      const { nodes } = open(OTEL);
      const span = (k: 0 | 2) => Math.max(...nodes.map((n) => n.center[k] + n.size[k] / 2)) - Math.min(...nodes.map((n) => n.center[k] - n.size[k] / 2));
      return nodes.reduce((sum, n) => sum + n.size[0] * n.size[2], 0) / (span(0) * span(2));
    };
    const columns = cover();
    Object.assign(BOARD, TODAY);
    expect(columns).toBeGreaterThan(cover() * 2);
  });

  it("gives a dragged part's area room for it", () => {
    const world = worldOf(atlas(OTEL));
    const id = "shop/ai/agent";
    // Where a person drops a part is kept against the middle of its area.
    const moved = at(world, 9, {}, new Map([[id, [9, 0, 9]]]));
    const area = moved.enclosures.find((e) => e.id === "shop/ai")!;
    expect(part(moved, id).center[0] - area.center[0]).toBeCloseTo(9, 2);
    expect(within(part(moved, id), area)).toBe(true);
  });

  it("leaves the factory's line and big planned boards to their own placers", () => {
    const factory = () => open(OTEL, 9, { strategy: "factory" }).nodes.map((n) => `${n.id}@${n.center.map((v) => v.toFixed(2))}`);
    const picked = factory();
    BOARD.place = "flow";
    expect(factory()).toEqual(picked);
  });
});

describe("parts set apart", () => {
  it("draws special parts big, ordinary code grey, and code as tall as it has lines", () => {
    const frame = open(OTEL);
    const grown = (n: FrameNode) => Number(n.look.params.grow ?? 1);
    const [special, plain] = [frame.nodes.filter((n) => isSpecial(n.look.shape)), frame.nodes.filter((n) => isPlain(n.look.shape))];
    expect(special.length).toBeGreaterThan(0);
    expect(plain.length).toBeGreaterThan(0);
    for (const n of special) expect(grown(n)).toBeCloseTo(BOARD.grow * BOARD.special, 1);
    for (const n of plain) expect(grown(n)).toBeCloseTo(BOARD.grow, 2);
    expect(new Set(plain.map((n) => n.look.params.color)).size).toBe(1);
    expect(special.map((n) => n.look.params.color)).not.toContain(plain[0]!.look.params.color);
    expect(new Set(plain.map((n) => n.look.params.tall)).size).toBeGreaterThan(1);
    expect(isImportant("memory")).toBe(true);
  });

  it("rises with lines, from a wafer to a tower", () => {
    const heights = [0, 20, 100, 500, 5000, 1e6].map(heightForLines);
    expect(heights).toEqual([...heights].sort((a, b) => a - b));
    expect([heights[0], heights.at(-1)]).toEqual([0.3, 2.6]);
  });

  it("keeps the colour and the height a reader chose", () => {
    const grey = open(OTEL).nodes.find((n) => isPlain(n.look.shape))!;
    const lens = part(open(OTEL, 9, { colorBy: "fan_in", sizeBy: "fan_in" }), grey.id);
    expect(lens.look.params.color).not.toBe(grey.look.params.color);
    expect(lens.look.params.tall).toBeUndefined();
  });

  it("measures a part as large as it is drawn", () => {
    const chip = shapes.get("chip")!;
    if (chip.category !== "node") throw new Error("a chip is a part");
    const [w, h, d] = chip.bounds({});
    const big = chip.bounds({ grow: 2, tall: 1.5 });
    expect(big.map((v, i) => v / [w, h, d][i]!)).toEqual([2, 3, 2].map((v) => expect.closeTo(v, 6)));
  });
});

describe("wires say what a link does", () => {
  it("names a group for every relationship kind of the format, each group with its own colours and pattern", () => {
    const kinds = Object.keys(coreBundle.packs.core.relationship_kinds);
    expect(kinds.length).toBeGreaterThan(5);
    for (const kind of Object.keys(GROUP_OF)) expect(kinds, `${kind} is in the vocabulary`).toContain(kind);
    expect(new Set(kinds.map((k) => linkKindOf(k).id)).size).toBe(LINK_KINDS.length);
    for (const field of ["color", "light", "pattern", "label"] as const) expect(new Set(LINK_KINDS.map((k) => k[field])).size).toBe(LINK_KINDS.length);
    expect(linkKindOf("a-pack's-own").id).toBe("uses");
  });

  it("draws one solid bus on a planned board, and plain copper with the pick off", () => {
    expect(wireLook({ relKind: "reads" }, true)).toMatchObject({ pattern: "long", color: linkKindOf("reads").color });
    expect(wireLook({ relKind: "reads", unpatterned: true }, false)).toEqual({ pattern: "solid", width: 1, color: linkKindOf("reads").light });
    BOARD.wires = "copper";
    expect(wireLook({ relKind: "reads" }, true)).toBeNull();
  });

  it("has a key row for each kind on screen and none for a kind that is not", () => {
    const made = doc(
      [
        { id: "a", kind: "module", name: "a", parent: "repo", metrics: { loc: 1200 } },
        { id: "b", kind: "module", name: "b", parent: "repo", metrics: { loc: 40 } },
        { id: "db", kind: "datastore", name: "db", parent: "repo" },
      ],
      [{ from: "a", to: "b", kind: "calls" }, { from: "a", to: "db", kind: "writes" }],
    );
    const world = worldOf(made);
    const frame = at(world, 9);
    expect(linkKeyEntries(frame).map((e) => [e.kind.id, e.count])).toEqual([["calls", 1], ["writes", 1]]);
    expect(linkKeyEntries(frame, false)[0]!.color).toBe(linkKindOf("calls").light);
    // The factory gives a colour of its own to some kinds only.
    expect(linkKeyEntries(at(world, 9, { strategy: "factory" })).map((e) => e.kind.id)).toEqual(["writes"]);
    expect(plainPartsNote(frame)).toMatch(/Grey is ordinary code.*taller/);
    const why = explainLook(world.entities.get("a")!, world, frame, "circuit", "atlas");
    expect(why.shape).toMatch(/as tall as its 1,200 lines$/);
    expect(why.colour).toBe("Colour: grey, as ordinary code is");
  });
});

describe("closed areas", () => {
  const says = (n: FrameNode) => n.look.params.says;

  it("shows a small model of what is inside, and coloured, named areas on the first level", () => {
    expect(open(OTEL, 1).nodes.filter((n) => n.look.shape === "glasslid").map(says)).toContain("models");
    const world = worldOf(atlas(OTEL));
    const first = at(world, 0);
    expect(first.nodes.map(says)).toContain("areas");
    const printed = first.extras.flatMap((e) => (e.kind === "print" ? [e.text] : [])).join(" ");
    const board = world.entities.get(first.nodes.find((n) => says(n) === "areas")!.id)!;
    for (const { raw } of board.children.map((c) => world.entities.get(typeof c === "string" ? c : (c as { id: string }).id)!).filter((e) => e.children.length)) for (const word of raw.name.split(" ")) expect(printed).toContain(word);
  });

  it("has a flat glass roof in the factory", () => {
    expect(open(OTEL, 1, { strategy: "factory" }).nodes.filter((n) => n.look.shape === "shed").map(says)).toContain("glass");
  });

  it("breaks a name where that prints it largest, never inside a word", () => {
    expect(biggest("Build, run and CI", 4, 9).lines.length).toBeGreaterThan(1);
    expect(biggest("Build, run and CI", 30, 2).lines).toEqual(["Build, run and CI"]);
    for (const w of [1, 3, 8]) expect(biggest("Files beside the atlas", w, 4).lines.join(" ")).toBe("Files beside the atlas");
    // Room kept for a line under the name comes out of the name.
    expect(biggest("Tests", 20, 2, 0).size).toBeGreaterThan(biggest("Tests", 20, 2).size);
  });

  it("shows all the lines of a name or none", () => {
    const [ai, assistant, people] = [{ lineOf: "ai" }, { lineOf: "ai" }, { lineOf: undefined }];
    expect(wholeNames([ai, assistant, people], [assistant, people])).toEqual([people]);
    expect(wholeNames([ai, assistant, people], [ai, assistant])).toEqual([ai, assistant]);
  });
});

describe("an opened part's files", () => {
  it("tells a file a tool wrote by its name", () => {
    for (const path of ["a/b.gen.json", "x_pb2.py", "package-lock.json", "uv.lock", "m.min.js", "generated/a.ts", "t.schema.json"]) expect(isGenerated(path), path).toBe(true);
    for (const path of ["a/view.ts", "general.py", "lock.ts", "schema.py"]) expect(isGenerated(path), path).toBe(false);
  });

  it("lists the files longest first, and folds the generated ones into one line", () => {
    const file = (path: string, loc: number) => ({ path, loc, source: "repo" });
    const files = [file("a/small.ts", 20), file("a/big.ts", 900), file("a/api.gen.json", 5000), file("a/other.gen.json", 700)];
    const world = worldOf(doc([{ id: "a", kind: "package", name: "a", parent: "repo", metrics: { loc: 6620 } }]));
    world.files.set("a", files);
    const printed = at(world, 9, { xray: "a" }).extras.flatMap((e) => (e.kind === "print" && e.key.startsWith("xray:") ? [e] : []));
    const name = (text: string) => printed.find((p) => p.text === text);
    expect(name("big.ts"), printed.map((p) => p.text).join(" | ")).toBeDefined();
    expect(name("big.ts")!.at[2]).toBeLessThan(name("small.ts")!.at[2]);
    expect(name("api.gen.json")).toBeUndefined();
    expect(printed.some((p) => p.text === "2 files · generated, 5,700 lines")).toBe(true);
  });
});

describe("an opened part's card", () => {
  it("prints light on its dark board in the light theme too, clear of its areas' name tags", () => {
    const dark = ctx.theme;
    const world = new World({ ...ctx, theme: themes.getOr("light", "light") });
    world.addDoc(atlas(OTEL));
    expect(world.theme).not.toBe(dark);
    const frame = at(world, 9, { xray: "shop/ai/agent" });
    const button = frame.extras.find((e) => e.kind === "print" && e.key.endsWith(":details:name"));
    expect(button?.kind === "print" && button.color).toBe("#e8edf6");
    expect(frame.enclosures.find((e) => e.id === "shop/ai")!.label).toBe(false);
  });
});

describe("selecting a part", () => {
  const floors = (frame: Frame) => new Map(frame.enclosures.map((e) => [e.id, String(e.look.params.color)]));
  /** How much of its brightness a floor keeps. */
  const light = (hex: string) => [1, 3, 5].reduce((sum, i) => sum + parseInt(hex.slice(i, i + 2), 16), 0);

  it("takes the board back, into the pale in the light theme, and the area of what is lit the least", () => {
    const rest = floors(open(OTEL));
    const selection = { type: "entity", id: "shop/ai/agent" } as const;
    const picked = floors(open(OTEL, 9, { selection }));
    const left = (id: string) => light(picked.get(id)!) / light(rest.get(id)!);
    expect(left("shop")).toBeLessThan(0.6);
    expect(left("shop/telemetry")).toBeLessThan(0.6);
    expect(left("shop/ai")).toBeGreaterThan(left("shop/telemetry") + 0.1);
    const pale = new World({ ...ctx, theme: themes.getOr("light", "light") });
    pale.addDoc(atlas(OTEL));
    expect(light(floors(at(pale, 9, { selection })).get("shop")!)).toBeGreaterThan(light(floors(at(pale, 9)).get("shop")!));
    BOARD.dim = "parts";
    expect(floors(open(OTEL, 9, { selection })).get("shop/telemetry")).toBe(rest.get("shop/telemetry"));
  });
});

it("reads maps that are in the repository", () => {
  for (const path of MAPS) expect(existsSync(resolve(repo, path)), path).toBe(true);
});

describe("names close in, and a board for a phone", () => {
  it("a closed area says what stands in it and where, for names once the reader is near", () => {
    const frame = open(OTEL, 1);
    const all = open(OTEL, 9);
    const closed = frame.nodes.filter((n) => n.within?.length);
    expect(closed.length).toBeGreaterThan(3);
    for (const n of closed) for (const w of n.within!) {
      expect(w.name).not.toBe("");
      const later = all.nodes.find((m) => m.id === w.id);
      if (later) for (const k of [0, 2]) expect(w.center[k]!, w.id).toBeCloseTo(later.center[k]!, 0);
    }
  });

  it.each(MAPS.slice(1))("%s: planned upright, the board is taller than wide and nothing stands on anything", (path) => {
    const map = atlas(path);
    const world = worldOf({ ...map, layout: { ...map.layout, aspect: 0.5 } } as Atlas);
    const frame = at(world, 9);
    const [x, z] = [0, 2].map((k) => Math.max(...frame.nodes.map((n) => n.center[k]! + n.size[k]! / 2)) - Math.min(...frame.nodes.map((n) => n.center[k]! - n.size[k]! / 2)));
    expect(x! / z!).toBeLessThan(0.8);
    for (const [i, a] of frame.nodes.entries()) for (const b of frame.nodes.slice(i + 1)) expect(over(a, b), `${a.id} on ${b.id}`).toBe(false);
  });
});
