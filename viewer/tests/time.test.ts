// Computed metrics, git history over time, the station X-ray and the shared
// time scrubber: what the overlays beside an atlas add to the map.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import "../src/structures/overlays";
import "../src/xray";
import type { Overlay } from "../src/atlas/world";
import { audit } from "../src/scene/dataref";
import { ExtrasLayer } from "../src/scene/extrasLayer";
import { stopIndex } from "../src/time/clock";
import { momentAt, place } from "../src/time";
import { describers } from "../src/ui/describe";
import { compose } from "../src/view/compose";
import { facet, facetNames } from "../src/view/facets";
import { compileFormula } from "../src/view/formula";
import { initialState } from "../src/view/state";
import { decodeView, encodeView } from "../src/view/url";
import { openToLevel } from "../src/view/visible";
import { floorFor, floorsOf } from "../src/xray";
import { readJson, tinyWorld } from "./helpers";

const history = () => readJson("examples/tiny/tiny.overlay.json") as Overlay;
const code = () => readJson("examples/tiny/tiny.metrics.overlay.json") as Overlay;

function withOverlays() {
  const world = tinyWorld();
  world.applyOverlay(code());
  world.applyOverlay(history());
  return world;
}

const metric = (world: ReturnType<typeof tinyWorld>, id: string, name: string) =>
  (world.entities.get(id)!.raw.metrics as Record<string, number | undefined> | undefined)?.[name];

describe("formulas for derived metrics", () => {
  it("reads names, follows precedence and calls the few functions", () => {
    const f = compileFormula("churn * log2(complexity + 2)")!;
    expect(f.names.sort()).toEqual(["churn", "complexity"]);
    expect(f.evaluate((n) => ({ churn: 3, complexity: 6 })[n])).toBeCloseTo(9);
    expect(compileFormula("-a + b * 2")!.evaluate((n) => ({ a: 1, b: 4 })[n])).toBe(7);
    expect(compileFormula("max(a, b) / 2")!.evaluate((n) => ({ a: 1, b: 4 })[n])).toBe(2);
  });

  it("gives null for a missing value and for text that does not parse", () => {
    expect(compileFormula("a * b")!.evaluate((n) => (n === "a" ? 2 : null))).toBeNull();
    expect(compileFormula("a +")).toBeNull();
    expect(compileFormula("evil(a)")).toBeNull();
    expect(compileFormula("a; b")).toBeNull();
  });
});

describe("overlays beside the atlas", () => {
  it("merges code and history metrics, facts and files onto entities", () => {
    const world = withOverlays();
    expect(world.overlays.map((o) => o.kind)).toEqual(["code", "history"]);
    expect(metric(world, "todo/server/store", "loc")).toBeGreaterThan(0);
    expect(metric(world, "todo/server/store", "churn")).toBeGreaterThan(0);
    expect(world.files.get("todo/server/store")?.[0]?.symbols?.length).toBeGreaterThan(2);
    expect(world.facts.get("todo/server/store")?.owner).toBeTruthy();
    expect(world.timeline?.dates.length).toBeGreaterThan(5);
  });

  it("offers derived metrics as facets, with polarity, but not the main author", () => {
    const world = withOverlays();
    const names = facetNames(world);
    expect(names).toContain("change_risk");
    // The history's main author is a person: never a colour (responsibility, not surveillance; tests/person-facts.test.ts).
    expect(names).not.toContain("owner");
    const risk = facet(world, "change_risk")!;
    expect(risk.better).toBe("low");
    expect(risk.value(world.entities.get("todo/server/store")!, world)).toBeGreaterThan(0);
    expect(facet(world, "owner")).toBeNull();
  });
});

describe("winding the map back", () => {
  it("puts each series value at its date and restores now", () => {
    const world = withOverlays();
    const now = metric(world, "todo/server/store", "churn");
    const dates = world.timeline!.dates;
    expect(world.setTime(dates[2]!)).toBe(true);
    const then = metric(world, "todo/server/store", "churn");
    expect(then).toBeLessThanOrEqual(now!);
    expect(world.setTime(dates[2]!)).toBe(false);
    expect(world.setTime(null)).toBe(true);
    expect(metric(world, "todo/server/store", "churn")).toBe(now);
  });

  it("knows what was not written yet, and never at now", () => {
    const world = withOverlays();
    const audit = Date.parse("2026-07-19T10:00:00Z") / 1000;
    world.setTime(audit - 86400 * 30);
    expect(world.unborn("todo/server/audit")).toBe(true);
    expect(world.unborn("todo/server/store")).toBe(false);
    world.setTime(null);
    expect(world.unborn("todo/server/audit")).toBe(false);
  });

  it("finds the stop a time falls on", () => {
    expect(stopIndex([10, 20, 30], null)).toBe(2);
    expect(stopIndex([10, 20, 30], 25)).toBe(1);
    expect(stopIndex([10, 20, 30], 5)).toBe(0);
  });

  it("keeps the date in the link", () => {
    const state = initialState({ time: Date.parse("2026-02-01T00:00:00Z") / 1000, xray: "todo/server/store" });
    const back = decodeView(encodeView(state, { open: state.open }));
    expect(back.xray).toBe("todo/server/store");
    expect(new Date((back.time ?? 0) * 1000).toISOString().slice(0, 10)).toBe("2026-02-01");
  });
});

describe("the station X-ray", () => {
  it("stacks one file's symbols on the file, nested inside their class", () => {
    const world = withOverlays();
    const floors = floorsOf(world, "todo/server/store");
    expect(floors[0]).toMatchObject({ kind: "file" });
    const symbols = floors.filter((f) => f.kind === "symbol");
    expect(symbols.length).toBe(7);
    expect(symbols.filter((f) => f.kind === "symbol" && f.nested).length).toBe(5);
  });

  it("stacks children when there are no measured files", () => {
    const world = withOverlays();
    expect(floorsOf(world, "todo/server").every((f) => f.kind === "entity")).toBe(true);
  });

  it("points evidence at the narrowest symbol that holds its lines", () => {
    const world = withOverlays();
    const floors = floorsOf(world, "todo/server/store");
    const file = floors[0]!.kind === "file" ? floors[0]!.file : null;
    const at = (lines?: [number, number]) => floorFor(floors, [{ source: file!.source, path: file!.path, lines } as never]);
    const insert = floors.findIndex((f) => f.kind === "symbol" && f.file.symbols![f.sub]!.name === "insert" && f.file.symbols![f.sub]!.line === 23);
    expect(at([24, 25])).toBe(insert);
    expect(at()).toBe(0);
    expect(floorFor(floors, [{ source: "other", path: "x.py" } as never])).toBe(-1);
  });

  it("draws nothing inert, and every part has a describer", () => {
    const world = withOverlays();
    const frame = compose(world, initialState({ open: openToLevel(world, 9), xray: "todo/server/store" }), { seed: 7, pinned: new Map() });
    const mine = frame.extras.filter((e) => e.key.startsWith("xray:"));
    expect(mine.length).toBeGreaterThan(5);
    // Floor labels are HTML pins; a bare stand-in element is enough here.
    const element = () => ({ style: {}, className: "", textContent: "", addEventListener() {}, setAttribute() {}, remove() {} });
    (globalThis as { document?: unknown }).document ??= { createElement: element };
    const layer = new ExtrasLayer();
    layer.update(mine, { reduced: true } as never);
    expect(audit(new THREE.Group().add(layer.object))).toEqual([]);
    for (const e of mine) {
      const part = e.ref.part ? `${e.ref.type}.${e.ref.part}` : e.ref.type;
      expect(describers.has(part) || describers.has(e.ref.type), part).toBe(true);
    }
  });
});

describe("the timeline track", () => {
  const stops = { min: 10, max: 40, stops: [10, 20, 30, 40] };
  it("puts each stop in the middle of its column, now last", () => {
    expect(place(stops, 10)).toBeCloseTo(0.125);
    expect(place(stops, 25)).toBeCloseTo(0.375);
    expect(place(stops, null)).toBeCloseTo(0.875);
  });

  it("reads a point on the track as the stop under it, and the last column as now", () => {
    expect(momentAt(stops, 0)).toBe(10);
    expect(momentAt(stops, 0.49)).toBe(20);
    expect(momentAt(stops, 0.8)).toBeNull();
    expect(momentAt(stops, -3)).toBe(10);
    expect(momentAt(stops, 7)).toBeNull();
  });

  it("is continuous for a clock without stops", () => {
    const live = { min: 100, max: 200 };
    expect(momentAt(live, 0.5)).toBe(150);
    expect(momentAt(live, 1)).toBeNull();
    expect(place(live, 150)).toBeCloseTo(0.5);
    expect(place(live, null)).toBe(1);
  });
});
