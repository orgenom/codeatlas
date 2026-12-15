// The first view (round 22): landmarks, the print floor, region titles, the depth rule, Fit's covers,
// the embed's layout, the trace floor and the header. Everything here is plain arithmetic on facts.
import { afterEach, describe, expect, it } from "vitest";
import "../src/layout/strategies";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { defaultOpen, holdingSalient, isSalient } from "../src/view/visible";
import { rankLandmarks, roleOf, type LandmarkFacts } from "../src/view/landmarks";
import { countsLine, depthBudget, DEPTH_BUDGET, FIRST, headerLine, openingLayout, PICKED, printedLabel, TODAY } from "../src/view/firstView";
import { judgePrint, linkRule, linkWidth, printPx, regionsOf, titleHeight, type Project } from "../src/scene/legible";

import { cornerSide, FIT, FIT_TILTS, FIT_TODAY, fitDirection, frameBox } from "../src/scene/framing";
import { knobs } from "../src/knobs";
import type { Visible } from "../src/view/visible";
import { atlas, ctx, tinyWorld } from "./helpers";
import { World } from "../src/atlas/world";

afterEach(() => void Object.assign(FIRST, PICKED));

const fact = (id: string, patch: Partial<LandmarkFacts> = {}): LandmarkFacts => ({ id, kind: "module", tags: [], importance: 0.5, area: 1, degree: 1, ...patch });

describe("landmarks", () => {
  const many = [
    ...Array.from({ length: 12 }, (_, i) => fact(`m${String(i).padStart(2, "0")}`, { importance: 0.6, area: 4, degree: 6 })),
    fact("db", { kind: "datastore", area: 0.3, degree: 1 }),
    fact("db2", { kind: "datastore", area: 0.3, degree: 1 }),
    fact("db3", { kind: "datastore", area: 0.3 }),
    fact("db4", { kind: "datastore", area: 0.3 }),
    fact("api", { kind: "module", tags: ["entry-point"], area: 0.5 }),
    fact("mail", { kind: "external_service", area: 0.4 }),
  ];

  it("ranks the same way every time, whatever order the facts come in, ties by id", () => {
    const once = rankLandmarks(many, 8);
    expect(rankLandmarks([...many].reverse(), 8)).toEqual(once);
    const tied = [fact("b"), fact("a"), fact("c")];
    expect(rankLandmarks(tied, 2)).toEqual(["a", "b"]);
  });

  it("names where work enters, where data lives and what is outside, but not every datastore", () => {
    const picked = rankLandmarks(many, 8);
    expect(picked).toHaveLength(8);
    expect(picked).toContain("api");
    expect(picked).toContain("mail");
    expect(picked.filter((id) => id.startsWith("db")).length).toBeGreaterThanOrEqual(1);
    expect(picked.filter((id) => id.startsWith("db")).length).toBeLessThanOrEqual(3);
  });

  it("brings in a role even when every other thing scores higher", () => {
    const big = Array.from({ length: 8 }, (_, i) => fact(`big${i}`, { importance: 1, area: 10, degree: 20 }));
    const picked = rankLandmarks([...big, fact("store", { kind: "datastore", importance: 0, area: 0.01, degree: 0 })], 8);
    expect(picked).toContain("store");
    expect(picked).toHaveLength(8);
  });

  it("reads roles from kind and tags", () => {
    expect(roleOf({ kind: "datastore", tags: [] })).toBe("store");
    expect(roleOf({ kind: "module", tags: ["entry-point"] })).toBe("entry");
    expect(roleOf({ kind: "external_service", tags: [] })).toBe("outside");
    expect(roleOf({ kind: "module", tags: [] })).toBeNull();
  });

  it("gives at most the landmark count of plain pins at Fit, and today's dozen with the knob at 0", () => {
    const world = tinyWorld();
    const state = initialState({ open: defaultOpen(world), strategy: "circuit" });
    const picked = compose(world, state, { seed: 7, pinned: new Map() });
    const named = picked.nodes.filter((n) => n.label && !n.selected).length;
    const starts = picked.starts.filter((s) => s.primary).length;
    expect(named).toBeLessThanOrEqual(FIRST.landmarks + starts);
    // The datastore of the tiny example is open, an area: it is named whatever its depth.
    const store = [...world.entities.values()].find((e) => e.raw.kind === "datastore")!;
    const drawn = picked.enclosures.find((e) => e.id === store.id) ?? picked.nodes.find((n) => n.id === store.id);
    expect(drawn?.label).toBe(true);
  });
});

/** A camera looking straight down: one scene unit is `scale` pixels everywhere. */
const flat = (scale: number): Project => (p) => ({ x: p[0] * scale, y: p[2] * scale, ok: true });

describe("print at the current view", () => {
  const name = { key: "mark:a", at: [0, 0, 0] as [number, number, number], height: 0.3, names: "name" as const };

  it("works out the font size a print shows at", () => {
    // 0.3 units at 44 px a unit is a 13.2 px line, a 9.6 px font.
    expect(printPx(flat(44), name.at, 0.3)).toBeCloseTo(9.6, 5);
  });

  it("leaves out print under the floor and keeps print above it", () => {
    const knobsOn = { floor: 12, titles: 0 };
    expect(judgePrint(name, flat(44), null, knobsOn)).toBeNull();
    expect(judgePrint(name, flat(60), null, knobsOn)?.print).toBe(name);
    // With the floor at 0 (today) everything is drawn.
    expect(judgePrint(name, flat(10), null, { floor: 0, titles: 0 })?.print).toBe(name);
  });

  it("judges only the map's own print, not an X-ray card's labels", () => {
    const card = { ...name, key: "xray:a:file:0:name" };
    expect(judgePrint(card, flat(5), null, { floor: 12, titles: 0 })?.print).toBe(card);
  });

  it("grows a region's title to the far-view size at Fit, within its room, from its top edge down", () => {
    const title = { key: "mark:zone", at: [0, 0, 1] as [number, number, number], height: 0.2, names: "title" as const, room: 0.5 };
    // At Fit a unit is 50 px: 0.2 units is a 7.3 px font. 14 px needs 0.385 units.
    const judged = judgePrint(title, flat(50), flat(50), { floor: 12, titles: 14 })!;
    expect(judged.grown).toBe(true);
    expect(judged.print.height).toBeCloseTo(0.385, 2);
    expect(judged.print.at[2] - judged.print.height / 2).toBeCloseTo(title.at[2] - title.height / 2, 5);
    // No more room than the region keeps: it stays at the room's height and, under the floor, is left to its pin.
    expect(titleHeight(0.2, 3, 14, 0.3)).toBeCloseTo(0.3, 5);
    expect(judgePrint({ ...title, room: 0.25 }, flat(30), flat(30), { floor: 12, titles: 14 })).toBeNull();
    // A name is never grown.
    expect(judgePrint({ ...title, names: "name" as const }, flat(100), flat(50), { floor: 12, titles: 14 })!.grown).toBe(false);
  });
});

describe("the depth rule", () => {
  /** A system with three areas: the first two hold modules only, the third hides the datastore. */
  function world(): World {
    const w = new World(ctx);
    const entities = [
      { id: "s", name: "S", kind: "system" },
      ...["a", "b", "c"].map((id, i) => ({ id, name: id.toUpperCase(), kind: "package", parent: "s", layout: { importance: 0.9 - i * 0.3 } })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, name: `a${i}`, kind: "module", parent: "a" })),
      ...Array.from({ length: 6 }, (_, i) => ({ id: `b${i}`, name: `b${i}`, kind: "module", parent: "b" })),
      { id: "c0", name: "c0", kind: "module", parent: "c" },
      { id: "db", name: "db", kind: "datastore", parent: "c" },
    ];
    const doc = atlas("examples/tiny/tiny.atlas.json");
    w.addDoc({ ...doc, entities, relationships: [], flows: [], stories: [], groups: [], notes: [] } as unknown as typeof doc);
    return w;
  }

  it("knows what a reader looks for first and which containers hide it", () => {
    const w = world();
    expect(isSalient(w, "db")).toBe(true);
    expect([...holdingSalient(w)].sort()).toEqual(["c", "s"]);
  });

  it("opens the container that hides a datastore first, within the budget", () => {
    const w = world();
    // A budget of 8: the system (3 areas), then room for the most important area of 6, or the small one that hides the datastore.
    const today = defaultOpen(w, 8);
    expect(today.has("a")).toBe(true);
    expect(today.has("c")).toBe(false);
    const salient = defaultOpen(w, 8, true);
    expect(salient.has("s")).toBe(true);
    expect(salient.has("c")).toBe(true);
    expect(salient.has("a")).toBe(false);
    // Never past the budget.
    let shown = w.roots.length;
    for (const id of salient) shown += w.entities.get(id)!.children.length - 1;
    expect(shown).toBeLessThanOrEqual(8);
  });

  it("takes the budget from the free screen only when asked, and today's 40 otherwise", () => {
    expect(depthBudget(1920, 1000, "fixed")).toBe(DEPTH_BUDGET);
    expect(depthBudget(1366, 700, "screen")).toBe(40);
    expect(depthBudget(390, 750, "screen")).toBe(12);
    expect(depthBudget(2560, 1350, "screen")).toBe(60);
  });
});

describe("Fit", () => {
  it("counts a corner box on whichever edge takes less of the screen", () => {
    const host = { left: 0, top: 0, right: 1920, bottom: 1080, width: 1920, height: 1080 };
    // The mini-map, 130 square near the top right: 142 px of width (7%) costs less than 188 px of height (17%).
    expect(cornerSide({ left: 1778, top: 58, right: 1908, bottom: 188, width: 130, height: 130 }, host)).toBe("right");
    // A wide box along the top left corner costs less as a top cover.
    expect(cornerSide({ left: 10, top: 10, right: 430, bottom: 45, width: 420, height: 35 }, host)).toBe("top");
  });

  it("frames the map clear of a right-hand cover", () => {
    const base = { lo: [-5, 0, -3] as [number, number, number], hi: [5, 0.5, 3] as [number, number, number], direction: fitDirection({ turn: "long", tilt: 50, margin: 0.07, avoidCovers: true }, [0, 1, 1], [-5, 0, -3], [5, 0.5, 3]), fov: 40, width: 1920, height: 1080, margin: 0.07 };
    const open = frameBox({ ...base, covers: { top: 0, right: 0, bottom: 0, left: 0 } });
    const covered = frameBox({ ...base, covers: { top: 0, right: 142, bottom: 0, left: 0 } });
    // The camera slides left with the free part of the screen.
    expect(covered.target[0]).toBeGreaterThan(open.target[0]);
  });

  it("keeps today's tilt, with the steeper one a switch away, and never turns the board", () => {
    expect(FIT_TODAY.tilt).toBe(50);
    expect(FIT.tilt).toBe(FIT_TILTS.today);
    expect(FIT_TILTS.steep).toBe(65);
    expect(knobs.get("fit")).toBe(FIT);
    const style = { turn: "long" as const, tilt: 65, margin: 0.07, avoidCovers: true };
    const d = fitDirection(style, [0, 1, 1], [-5, 0, -3], [5, 0.5, 3]);
    expect((Math.asin(d[1]) * 180) / Math.PI).toBeCloseTo(65, 5);
    expect(d[0]).toBeCloseTo(0, 9);
  });
});

describe("the layout a map opens in", () => {
  const has = (name: string) => name === "circuit" || name === "factory";
  it("opens an embed in circuit even when the atlas asks for factory, unless the address names one", () => {
    expect(openingLayout({ atlas: "factory", embedded: true, has }, "circuit")).toBeNull();
    expect(openingLayout({ atlas: "factory", embedded: true, asked: "factory", has }, "circuit")).toBe("factory");
    expect(openingLayout({ atlas: "factory", embedded: false, has }, "circuit")).toBe("factory");
    expect(openingLayout({ atlas: "factory", embedded: true, has }, "atlas")).toBe("factory");
    expect(openingLayout({ atlas: "factory", saved: "circuit", embedded: false, has })).toBe("circuit");
    expect(openingLayout({ atlas: "nope", embedded: false, has })).toBeNull();
  });
});

describe("links at Fit", () => {
  it("draws a trace's width from its lanes", () => {
    expect(linkWidth("trace", 1, 1)).toBeCloseTo(0.045, 6);
    expect(linkWidth("line", 1, 1)).toBeNull();
  });

  it("widens a bundle between regions to the floor at Fit, in quarter steps", () => {
    // 0.1 units at 10 px a unit is 1 px: twice that is the 2 px floor.
    const rule = linkRule({ width: 0.1, between: true, bundled: true, fitPxPerUnit: 10, nowPxPerUnit: 10, trace: 2, hairlines: "hidden" });
    expect(rule).toEqual({ scale: 2, dim: 1 });
    expect(linkRule({ width: 0.1, between: true, bundled: true, fitPxPerUnit: 13, nowPxPerUnit: 13, trace: 2, hairlines: "hidden" }).scale).toBe(1.75);
    // Already wide enough: as built.
    expect(linkRule({ width: 0.3, between: true, bundled: true, fitPxPerUnit: 10, nowPxPerUnit: 10, trace: 2, hairlines: "hidden" })).toEqual({ scale: 1, dim: 1 });
  });

  it("dims a single faint link between regions rather than thickening it", () => {
    expect(linkRule({ width: 0.05, between: true, bundled: false, fitPxPerUnit: 10, nowPxPerUnit: 10, trace: 2, hairlines: "hidden" })).toEqual({ scale: 1, dim: 0.6 });
  });

  it("leaves out a link inside one area thinner than a pixel, and brings it back closer in", () => {
    expect(linkRule({ width: 0.05, between: false, bundled: false, fitPxPerUnit: 10, nowPxPerUnit: 10, trace: 2, hairlines: "hidden" }).scale).toBe(0);
    expect(linkRule({ width: 0.05, between: false, bundled: false, fitPxPerUnit: 10, nowPxPerUnit: 40, trace: 2, hairlines: "hidden" }).scale).toBe(1);
    expect(linkRule({ width: 0.05, between: false, bundled: false, fitPxPerUnit: 10, nowPxPerUnit: 10, trace: 2, hairlines: "drawn" }).scale).toBe(1);
  });

  it("finds each thing's region: the first container with siblings", () => {
    const v = (id: string, parent: string | null, children: string[]) => [id, { id, parent, children, expanded: children.length > 0, depth: 0 }] as const;
    const visible: Visible = new Map([v("sys", null, ["board"]), v("board", "sys", ["z1", "z2"]), v("z1", "board", ["p1"]), v("z2", "board", ["p2"]), v("p1", "z1", []), v("p2", "z2", [])]);
    const regions = regionsOf(visible);
    expect(regions.get("p1")).toBe("z1");
    expect(regions.get("p2")).toBe("z2");
    expect(regions.get("z1")).toBe("z1");
  });
});

describe("the header", () => {
  it("puts the title and description on one line of at most 60 characters, the rest in the tooltip", () => {
    const short = headerLine("tinytodo", "A todo service");
    expect(short.title + short.rest).toBe("tinytodo · A todo service");
    const long = headerLine("OpenTelemetry Demo", "A web shop made of a dozen services in many languages, with telemetry flowing to a collector");
    expect((long.title + long.rest).length).toBeLessThanOrEqual(60);
    expect(long.rest.endsWith("…")).toBe(true);
    expect(long.full).toContain("collector");
    expect(headerLine("Same", "same").rest).toBe("");
  });

  it("counts parts, entry points, datastores and outside services, leaving out kinds there are none of", () => {
    const line = countsLine([
      { kind: "module", leaf: true, tags: ["entry-point"] },
      { kind: "module", leaf: true },
      { kind: "datastore", leaf: true },
      { kind: "external_service", leaf: true },
      { kind: "package", leaf: false },
    ]);
    expect(line).toBe("4 parts · 1 entry point · 1 datastore · 1 outside");
    expect(countsLine([{ kind: "module", leaf: true }])).toBe("1 part");
  });
});

describe("the knobs", () => {
  it("draws as before with every knob at today's value", () => {
    Object.assign(FIRST, TODAY);
    expect(printedLabel()).toBe("never");
    const world = tinyWorld();
    expect(defaultOpen(world, DEPTH_BUDGET, FIRST.open === "salient")).toEqual(defaultOpen(world));
  });

  it("are registered for the tuner", () => {
    expect(knobs.get("first-view")).toBe(FIRST);
  });
});
