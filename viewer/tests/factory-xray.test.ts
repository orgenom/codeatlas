// How the factory opens a part (round 18): the shared lifted card in factory
// dress. Every option of every knob draws, the card keeps what can be clicked
// (a put-back tab, a key, a row per link, rims), and `card: "stack"` draws the
// stock stack of floors as before.
import { afterEach, describe, expect, it } from "vitest";
import { XCARD, XCARD_PICKED, XCARD_SUGGESTED, XCARD_TODAY, type XCard } from "../src/factory/xray";
import { knobs } from "../src/knobs";
import "../src/layout/strategies";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import "../src/xray";
import type { Overlay } from "../src/atlas/world";
import { readJson, tinyWorld } from "./helpers";

const SAVED = { ...XCARD };
afterEach(() => void Object.assign(XCARD, SAVED));

/** The tiny atlas with its measured files. */
const measured = () => {
  const world = tinyWorld();
  world.applyOverlay(readJson("examples/tiny/tiny.metrics.overlay.json") as Overlay);
  return world;
};

/** Open `id` as api.xray does (it and what is inside it close) and return the card's pieces. */
function opened(id: string, set: Partial<XCard>) {
  Object.assign(XCARD, set);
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

const OPTIONS: { [K in keyof XCard]: XCard[K][] } = {
  card: ["floor", "blueprint", "deck"],
  tie: ["pole", "scissor", "hose", "chains"],
  files: ["station", "pallet", "zone"],
  symbols: ["valves", "list"],
  links: ["belt", "pipe", "arrow"],
  route: ["lanes", "rail", "conveyor", "none"],
  notes: ["stack", "sign", "beacon"],
  name: ["stencil", "plate"],
  children: ["part", "crate"],
  plain: ["board", "words"],
};

describe("the factory's opened part", () => {
  it("is reachable through the knobs registry, opens with the picks, and keeps the old stack of floors as today", () => {
    expect(knobs.get("factory-xray")).toBe(XCARD);
    expect(SAVED).toEqual(XCARD_PICKED);
    expect(XCARD_PICKED).toMatchObject({ card: "deck", tie: "scissor", files: "station", symbols: "list", links: "belt", route: "conveyor", notes: "beacon", name: "plate", children: "part", plain: "board" });
    expect(XCARD_TODAY.card).toBe("stack");
    const { extras } = opened(PARTS.files, XCARD_TODAY);
    expect(extras.some((e) => e.key.endsWith(":tray"))).toBe(false);
    expect(extras.some((e) => e.ref.type === "file")).toBe(true);
  });

  for (const [row, values] of Object.entries(OPTIONS) as [keyof XCard, string[]][]) {
    it(`draws every ${row} option on every kind of part, with unique keys and real sizes`, () => {
      for (const value of values) {
        for (const [kind, id] of Object.entries(PARTS)) {
          if (!id) continue;
          const { extras } = opened(id, { ...XCARD_SUGGESTED, [row]: value });
          const where = `${row}=${value} on ${kind}`;
          expect(extras.length, where).toBeGreaterThan(10);
          const keys = extras.map((e) => e.key);
          expect(new Set(keys).size, where).toBe(keys.length);
          for (const e of extras) {
            if (e.kind === "box") expect(e.size.every((v) => v > 0 && Number.isFinite(v)), `${where} ${e.key}`).toBe(true);
            if (e.kind === "tube") expect(e.points.flat().every(Number.isFinite), `${where} ${e.key}`).toBe(true);
          }
        }
      }
    });
  }

  it("keeps the circuit card's ways in and out: the tab, the key, a row per link, rims round notes", () => {
    const id = PARTS.files;
    const { frame, extras } = opened(id, XCARD_SUGGESTED);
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

  it("answers with the same files as the stack, and stands above the part", () => {
    const id = PARTS.files;
    const files = (list: ReturnType<typeof opened>["extras"]) => [...new Set(list.filter((e) => e.kind === "box" && e.ref.type === "file").map((e) => e.ref.index))].sort();
    const card = opened(id, XCARD_SUGGESTED);
    expect(files(card.extras)).toEqual(files(opened(id, XCARD_TODAY).extras));
    const tray = card.extras.find((e) => e.key === `xray:${id}:tray`)!;
    const part = card.frame.nodes.find((n) => n.id === id)!;
    expect(tray.kind === "box" && tray.center[1]).toBeGreaterThan(part.center[1] + part.size[1] / 2);
  });

  it("prints a plain part's words and lights on its notice board, not under it", () => {
    // A part nobody measured gets a notice board under what the atlas says. Prints write no depth, so words
    // a hair under the board's face were torn or hidden on real GPUs (Opinonion's student model, from afar).
    const id = PARTS.cited ?? leaves.find((e) => !world.files.get(e.id)?.length)!.id;
    const { extras } = opened(id, { ...XCARD_PICKED, plain: "board" });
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

  it("shows a container's children as their map parts, or as crates", () => {
    const id = PARTS.container;
    const kids = world.entities.get(id)!.children;
    const asParts = opened(id, { ...XCARD_SUGGESTED, children: "part" }).extras;
    expect(asParts.filter((e) => e.kind === "part").length).toBe(kids.length);
    const asCrates = opened(id, { ...XCARD_SUGGESTED, children: "crate" }).extras;
    expect(asCrates.filter((e) => e.kind === "part").length).toBe(0);
    for (const kid of kids) expect(asCrates.some((e) => e.ref.type === "entity" && e.ref.id === kid), kid).toBe(true);
  });
});
