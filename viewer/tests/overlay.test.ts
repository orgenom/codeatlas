// The overlay beside an atlas: checked against the schema generated from the
// Python model, left out (and reported) when it does not fit, merged when it does.
import { describe, expect, it } from "vitest";
import { loadOverlay, overlayReferences } from "../src/atlas/overlay";
import { readJson, tinyWorld } from "./helpers";

const FIXTURE = "tests/fixtures/overlay";
const good = () => structuredClone(readJson(`${FIXTURE}/tiny.overlay.json`)) as Record<string, unknown>;

describe("overlays", () => {
  it("loads what `codeatlas history` writes, and names the ids the atlas lacks as the validator does", () => {
    const world = tinyWorld();
    const loaded = loadOverlay(good(), "tiny.overlay.json", (id) => world.entities.has(id));
    expect(loaded.overlay).not.toBeNull();
    expect(loaded.problems.map((p) => [p.severity, p.code])).toEqual([["warning", "W701"]]);
    expect(loaded.problems[0]!.message).toContain("todo/server/renamed");
    const expected = readJson(`${FIXTURE}/tiny.expected.json`) as { unknown: [string, string][] };
    const missing = overlayReferences(loaded.overlay).filter(([, id]) => !world.entities.has(id));
    expect(missing.sort()).toEqual(expected.unknown);
    const applied = world.applyOverlay(loaded.overlay!);
    expect(applied.couplings).toBeGreaterThan(0);
    expect(world.entities.get("todo/server/api")!.raw.metrics!.churn).toBe(5);
  });

  it("leaves out an overlay that does not fit its schema, and says where in which file", () => {
    const bad = good();
    (bad.couplings as Record<string, unknown>[])[0]!.degree = 3;
    bad.coupling = [];
    const loaded = loadOverlay(bad, "tiny.overlay.json");
    expect(loaded.overlay).toBeNull();
    const errors = loaded.problems.filter((p) => p.severity === "error");
    expect(errors.every((p) => p.code === "E100" && p.pointer.startsWith("tiny.overlay.json/"))).toBe(true);
    expect(errors.map((p) => p.pointer)).toContain("tiny.overlay.json/couplings/0/degree");
    expect(errors.some((p) => p.message.includes("'coupling'"))).toBe(true);
    expect(loaded.problems.some((p) => p.severity === "warning" && p.message.includes("left out"))).toBe(true);
  });

  it("leaves out an overlay of a format it does not read", () => {
    const loaded = loadOverlay({ ...good(), overlay_version: "0.7.0" }, "x.overlay.json");
    expect(loaded.overlay).toBeNull();
    expect(loaded.problems.map((p) => p.code)).toEqual(["E101"]);
  });

  it("reads a later patch of its format without what is new in it", () => {
    const later = loadOverlay({ ...good(), overlay_version: "0.1.99", mood: { a: 1 } }, "x.overlay.json");
    expect(later.problems.map((p) => p.code)).toEqual(["W104"]);
    expect(later.overlay).toEqual({ ...good(), overlay_version: "0.1.99" });
  });

  it("accepts the smallest overlay and x- keys, and rejects one with no kind", () => {
    expect(loadOverlay({ overlay_version: "0.1.0", kind: "coverage", "x-tool": 1 }, "o").overlay).not.toBeNull();
    expect(loadOverlay({ overlay_version: "0.1.0" }, "o").overlay).toBeNull();
    expect(loadOverlay([], "o").overlay).toBeNull();
  });

  it("reads a live snapshot (`<name>.runtime.json`) as an overlay of kind runtime, ids in its live state included", () => {
    const world = tinyWorld();
    const snapshot = {
      overlay_version: "0.1.0",
      kind: "runtime",
      window: { start: 1000, end: 1300 },
      sources: [{ id: "demo", adapter: "demo", status: "ok" }],
      errors: [],
      metric_defs: { live_rate: { label: "Requests", unit: "a second" } },
      entities: { "todo/server/http": { metrics: { live_rate: 2.5 } } },
      live: {
        windows: [60, 300, 900],
        entities: { "todo/server/http": { w: [[10, 1, 5, 20, 7]] } },
        edges: [{ a: "todo/server/http", b: "todo/server/gone", w: [], drawn: false }],
        issues: [{ key: "k", entity: null, title: "Boom", message: "", frames: [], first: 1, last: 2, counts: [1], total: 1 }],
        revisions: [{ service: "todo-server", entity: "todo/server/http", running: "abc", key: "vcs", atlas: null, match: null }],
        unplaced: [],
      },
    };
    const loaded = loadOverlay(snapshot, "tiny.runtime.json", (id) => world.entities.has(id));
    expect(loaded.overlay).not.toBeNull();
    expect(loaded.problems.map((p) => [p.code, p.pointer])).toEqual([["W701", "tiny.runtime.json/live/edges/0/b"]]);
    expect(overlayReferences(loaded.overlay).map(([pointer]) => pointer)).toContain("/live/revisions/0/entity");
    expect(loadOverlay({ ...snapshot, window: { start: 1 } }, "tiny.runtime.json").overlay).toBeNull();
  });
});
