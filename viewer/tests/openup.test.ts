// Opening up a part (opening-up study, round 14): what a click inside an opened
// part does and how the map says so before the click.
import { describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/layout/strategies";
import { World } from "../src/atlas/world";
import type { DataRef } from "../src/scene/dataref";
import { ExtrasLayer } from "../src/scene/extrasLayer";
import { affordance, insideXray, isGround } from "../src/ui/affordance";
import { describer } from "../src/ui/describe";
import { compose, type Frame } from "../src/view/compose";
import { initialState, type ViewState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import "../src/xray";
import { opensTo } from "../src/xray/styles";
import { atlas, ctx, tinyWorld } from "./helpers";

const PART = "todo/server/service";

function setup(over: Partial<ViewState> = {}, world = tinyWorld()) {
  // As api.xray does: an opened part closes, so its tray holds what it held.
  const open = new Set(openToLevel(world, 9));
  if (over.xray) for (const id of [over.xray, ...world.descendants(over.xray)]) open.delete(id);
  const state = initialState({ open, strategy: "circuit", ...over });
  const frame = compose(world, state, { seed: 7, pinned: new Map() });
  const calls: string[] = [];
  const api = {
    world,
    store: { state, set: (patch: Partial<ViewState>) => calls.push(`set ${Object.keys(patch).join(",")}`) },
    frame: () => frame,
    xray: (id: string | null) => calls.push(`xray ${id}`),
    reveal: (id: string) => calls.push(`reveal ${id}`),
    select: () => calls.push("select"),
    highlight: (items: unknown) => calls.push(`highlight ${JSON.stringify(items)}`),
    showNote: () => calls.push("showNote"),
  } as never;
  return { world, state, frame, api, calls };
}

const boxesOf = (frame: Frame, id: string) => frame.extras.filter((e) => e.key.startsWith(`xray:${id}:`));

describe("what opens", () => {
  it("a person has nothing inside; a part with notes, files or children has", () => {
    const world = tinyWorld();
    expect(opensTo(world, "todo/client")).toBe(false);
    expect(opensTo(world, PART)).toBe(true);
    expect(opensTo(world, "todo/server")).toBe(true);
    // A part the atlas knows only by name: no notes, no files, no children.
    const bare = new World(ctx);
    const doc = atlas("examples/tiny/tiny.atlas.json");
    for (const e of doc.entities) if (e.id === "todo/mail") (e as { notes?: unknown }).notes = [];
    bare.addDoc(doc);
    expect(opensTo(bare, "todo/mail")).toBe(false);
  });

  it("the card of a part with nothing inside says so and names who it talks to", () => {
    const { api } = setup();
    const ref: DataRef = { type: "entity", id: "todo/client" };
    const rows = describer(ref)!.card(ref, api)!.rows!;
    expect(rows.find((r) => r.label === "Inside")?.value).toMatch(/^nothing: an? /);
    expect(rows.some((r) => r.label === "Uses" || r.label === "Used by")).toBe(true);
  });

  it("parts that open carry a seam; people do not", () => {
    const { frame } = setup();
    const seams = new Set(frame.extras.filter((e) => e.key.startsWith("seam:")).map((e) => e.ref.id));
    expect(seams.size).toBeGreaterThan(0);
    expect(seams.has("todo/client")).toBe(false);
    for (const id of seams) expect(opensTo(tinyWorld(), id)).toBe(true);
  });
});

describe("an opened part", () => {
  it("leaves its neighbours as glass and keeps its own links solid", () => {
    const { frame } = setup({ xray: PART, selection: { type: "entity", id: PART } });
    expect(frame.focus).toBe("xray");
    expect(frame.nodes.filter((n) => n.id !== PART && !n.glass).map((n) => n.id)).toEqual([]);
    const own = frame.edges.filter((e) => e.a === PART || e.b === PART);
    expect(own.length).toBeGreaterThan(0);
    expect(own.every((e) => !e.glass)).toBe(true);
  });

  it("prints a key, has a tab that puts it back, and rims round every spot that acts", () => {
    const { frame } = setup({ xray: PART, selection: { type: "entity", id: PART } });
    const extras = boxesOf(frame, PART);
    const key = extras.find((e) => e.key === `xray:${PART}:key`);
    expect(key?.kind === "print" && key.text).toMatch(/^CLICK .*legs: links/);
    expect(extras.find((e) => e.key === `xray:${PART}:close`)?.ref).toEqual({ type: "entity", id: PART, part: "close" });
    // Every note square and every pad has a rim or a row with the same ref.
    for (const spot of extras.filter((e) => /:(note|pad):/.test(e.key) && !/:(rim|row):/.test(e.key) && e.kind === "box")) {
      expect(extras.some((e) => e !== spot && e.kind === "box" && JSON.stringify(e.ref) === JSON.stringify(spot.ref) && /:(rim|row):/.test(e.key))).toBe(true);
    }
  });

  it("knows its own spots from its neighbours, and the ground from both", () => {
    const { frame, api } = setup({ xray: PART, selection: { type: "entity", id: PART } });
    const pad = boxesOf(frame, PART).find((e) => e.key.includes(":pad:"))!.ref;
    expect(insideXray(pad, api)).toBe(true);
    expect(insideXray({ type: "entity", id: PART, part: "pip", index: 0 }, api)).toBe(true);
    expect(insideXray({ type: "file", id: PART, index: -1 }, api)).toBe(true);
    const neighbour = frame.nodes.find((n) => n.id !== PART)!.id;
    expect(insideXray({ type: "entity", id: neighbour }, api)).toBe(false);
    expect(isGround({ type: "entity", id: "todo/server", part: "floor" }, api)).toBe(true);
    // Over the part's own die nothing new happens; a pad says where its link goes; a neighbour says it puts the part back.
    expect(affordance({ type: "entity", id: PART }, api)).toEqual({ acts: false, verb: null });
    expect(affordance({ type: "entity", id: "todo/server", part: "floor" }, api).acts).toBe(false);
    expect(affordance(pad, api).verb).toMatch(/^Click · the link (to|from) /);
    expect(affordance({ type: "entity", id: PART, part: "pip", index: 0 }, api).verb).toBe("Click · read the note");
    expect(affordance({ type: "entity", id: neighbour }, api).verb).toMatch(/^Click · put .* back and pick /);
  });

  it("a pad's card names both ends and offers the way there; the tab puts the part back", () => {
    const { frame, api, calls } = setup({ xray: PART, selection: { type: "entity", id: PART } });
    const pad = boxesOf(frame, PART).find((e) => e.key.includes(":pad:"))!.ref;
    const card = describer(pad)!.card(pad, api)!;
    expect(card.title).toContain("→");
    expect(card.buttons?.[0]?.label).toMatch(/^Go to .+/);
    expect(card.buttons?.[0]?.key).toBe("G");
    describer(pad)!.clickInside!(pad, api);
    expect(calls.some((c) => c.startsWith("highlight"))).toBe(true);
    card.buttons![0]!.run();
    expect(calls).toContain(`xray null`);
    const close: DataRef = { type: "entity", id: PART, part: "close" };
    describer(close)!.clickInside!(close, api);
    expect(calls.filter((c) => c === "xray null").length).toBe(2);
  });

  it("a note's card is the whole note with its sources, and its Details opens the panel at the note", () => {
    const { api, world } = setup({ xray: PART });
    const ref: DataRef = { type: "entity", id: PART, part: "pip", index: 0 };
    const card = describer(ref)!.card(ref, api)!;
    expect(card.text).toBe(world.entities.get(PART)!.raw.notes![0]!.text);
    expect(card.rows?.[0]?.label).toMatch(/^Sources?$/);
    expect(card.buttons?.map((b) => [b.label, b.details])).toEqual([["Details", true]]);
  });

  it("the hover outline finds the boxes a spot is drawn as", () => {
    const { frame } = setup({ xray: PART, selection: { type: "entity", id: PART } });
    const layer = new ExtrasLayer();
    layer.update(frame.extras, false);
    const pad = boxesOf(frame, PART).find((e) => e.key.includes(":pad:"))!.ref;
    const spot = layer.boxOf(pad);
    expect(spot).not.toBeNull();
    expect(spot!.size.every((v) => v > 0)).toBe(true);
    expect(layer.boxOf({ type: "entity", id: "nowhere", part: "pip" })).toBeNull();
    layer.dispose();
  });
});
