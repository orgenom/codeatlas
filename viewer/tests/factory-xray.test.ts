// How the factory opens a part: the shared lifted card in factory dress (factory/xray.ts). The card keeps what can be
// clicked (a put-back tab, a key, a row per link, rims) on every kind of part.
import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import "../src/xray";
import type { Overlay } from "../src/atlas/world";
import { readJson, tinyWorld } from "./helpers";

/** The tiny atlas with its measured files. */
const measured = () => {
  const world = tinyWorld();
  world.applyOverlay(readJson("examples/tiny/tiny.metrics.overlay.json") as Overlay);
  return world;
};

/** Open `id` as api.xray does (it and what is inside it close) and return the card's pieces. */
function opened(id: string) {
  const world = measured();
  const open = new Set(openToLevel(world, 9));
  for (const x of [id, ...world.descendants(id)]) open.delete(x);
  const frame = compose(world, initialState({ open, strategy: "factory", xray: id }), { seed: 7, pinned: new Map() });
  return { world, frame, extras: frame.extras.filter((e) => e.key.startsWith(`xray:${id}:`)) };
}

const world = measured();
const leaves = [...world.entities.values()].filter((e) => !e.children.length);
/** A part with measured files, a container, and a part the atlas only cites. */
const PARTS = {
  files: leaves.find((e) => (world.files.get(e.id)?.length ?? 0) > 1)!.id,
  symbols: leaves.find((e) => world.files.get(e.id)?.length === 1 && (world.files.get(e.id)![0]!.symbols?.length ?? 0) >= 2)?.id,
  container: [...world.entities.values()].find((e) => e.children.length > 1 && e.parent)!.id,
  cited: leaves.find((e) => !world.files.get(e.id)?.length && (e.raw.source?.length ?? 0) > 0)?.id,
};

describe("the factory's opened part", () => {
  it("draws every kind of part with unique keys and real sizes", () => {
    for (const [kind, id] of Object.entries(PARTS)) {
      if (!id) continue;
      const { extras } = opened(id);
      expect(extras.length, kind).toBeGreaterThan(10);
      const keys = extras.map((e) => e.key);
      expect(new Set(keys).size, kind).toBe(keys.length);
      for (const e of extras) {
        if (e.kind === "box") expect(e.size.every((v) => v > 0 && Number.isFinite(v)), `${kind} ${e.key}`).toBe(true);
        if (e.kind === "tube") expect(e.points.flat().every(Number.isFinite), `${kind} ${e.key}`).toBe(true);
      }
    }
  });

  it("keeps the circuit card's ways in and out: the tab, the key, a row per link, rims round notes", () => {
    const id = PARTS.files;
    const { frame, extras } = opened(id);
    expect(extras.find((e) => e.key === `xray:${id}:close`)?.ref).toEqual({ type: "entity", id, part: "close" });
    expect(extras.find((e) => e.key === `xray:${id}:details`)?.ref).toEqual({ type: "entity", id, part: "details" });
    const key = extras.find((e) => e.key === `xray:${id}:key`);
    expect(key?.kind === "print" && key.text).toMatch(/^CLICK .*belts: links.*stations: files/);
    const links = frame.bundles.filter((b) => b.a === id || b.b === id);
    expect(links.length).toBeGreaterThan(0);
    for (const b of links) expect(extras.some((e) => e.key === `xray:${id}:row:${b.key}`), b.key).toBe(true);
    for (const spot of extras.filter((e) => /:note:\d+$/.test(e.key))) {
      expect(extras.some((e) => /:rim:/.test(e.key) && JSON.stringify(e.ref) === JSON.stringify(spot.ref))).toBe(true);
    }
  });

  it("shows every measured file, and stands above the part", () => {
    const id = PARTS.files;
    const card = opened(id);
    const shown = new Set(card.extras.filter((e) => e.kind === "box" && e.ref.type === "file").map((e) => e.ref.index));
    expect(shown.size).toBe(card.world.files.get(id)!.length);
    const tray = card.extras.find((e) => e.key === `xray:${id}:tray`)!;
    const part = card.frame.nodes.find((n) => n.id === id)!;
    expect(tray.kind === "box" && tray.center[1]).toBeGreaterThan(part.center[1] + part.size[1] / 2);
  });

  it("prints a plain part's words and lights on its notice board, not under it", () => {
    // A part nobody measured gets a notice board under what the atlas says. Prints write no depth, so words
    // a hair under the board's face were torn or hidden on real GPUs (Opinonion's student model, from afar).
    const id = PARTS.cited ?? leaves.find((e) => !world.files.get(e.id)?.length)!.id;
    const { extras } = opened(id);
    const board = extras.filter((e) => e.kind === "box" && /:board(:edge:\d+)?$/.test(e.key));
    expect(board.length).toBe(5);
    const top = Math.max(...board.map((e) => (e.kind === "box" ? e.center[1] + e.size[1] / 2 : 0)));
    const face = board.find((e) => e.key.endsWith(":board"))!;
    if (face.kind !== "box") throw new Error("the board is a box");
    const [x, , z] = face.center;
    const [w, , d] = face.size;
    const over = (p: [number, number, number]) => Math.abs(p[0] - x) <= w / 2 && Math.abs(p[2] - z) <= d / 2;
    const words = extras.filter((e) => e.kind === "print" && over(e.at));
    expect(words.length).toBeGreaterThan(0);
    for (const e of words) if (e.kind === "print") expect(e.at[1], e.key).toBeGreaterThan(top);
    const signs = extras.filter((e) => e.kind === "box" && /:note:\d+/.test(e.key) && !/:rim:/.test(e.key) && over(e.center));
    for (const e of signs) if (e.kind === "box") expect(e.center[1] - e.size[1] / 2, e.key).toBeGreaterThanOrEqual(top - 1e-6);
  });

  it("shows a container's children as their map parts", () => {
    const id = PARTS.container;
    expect(opened(id).extras.filter((e) => e.kind === "part").length).toBe(world.entities.get(id)!.children.length);
  });
});
