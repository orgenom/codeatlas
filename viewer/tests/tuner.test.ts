// The tuner's data: the row table against the knobs the viewer registers, and the frame fingerprint a capture
// uses to skip a picture that matches another option's.
import { afterEach, describe, expect, it } from "vitest";
import "../src/app";
import { knobs } from "../src/knobs";
import { SMALL, SMALL_DEFAULT } from "../src/circuit/small";
import { PLAN } from "../src/circuit/floorplan";
import { PICKED as VARIETY_PICKED, VARIETY } from "../src/circuit/variety";
import { compose } from "../src/view/compose";
import { frameSignature } from "../src/view/signature";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { KNOB_SETS, optionsOf, ROWS, same } from "../src/tuner/rows";
import { tinyWorld } from "./helpers";

/** Registered knob objects that are not about how a map looks, so the tuner leaves them out. None today. */
const NOT_LOOKS = new Set<string>();

describe("the tuner's rows", () => {
  it("has a row or a stated reason for every field of every registered knob object", () => {
    const names = knobs.names();
    for (const name of names) {
      if (NOT_LOOKS.has(name)) continue;
      const set = KNOB_SETS.find((s) => s.name === name);
      expect(set, `knobs "${name}" has no group on the tuner page`).toBeDefined();
      const object = knobs.get(name)!;
      const covered = new Set([...set!.rows.map((r) => r.field), ...Object.keys(set!.hidden ?? {})]);
      for (const field of Object.keys(object)) expect(covered.has(field), `${name}.${field} has no row and is not marked hidden`).toBe(true);
    }
  });

  it("only has rows for knob objects that exist, and fields they have", () => {
    for (const set of KNOB_SETS) {
      const object = knobs.get(set.name);
      expect(object, `${set.name} is not registered`).toBeDefined();
      for (const row of set.rows) expect(row.field in object!, `${set.name}.${row.field} is not a field`).toBe(true);
    }
  });

  it("registers every set the brief lists, at least 100 rows in all", () => {
    for (const name of ["circuit-variety", "circuit-small", "circuit-chassis", "circuit-cut", "circuit-plan", "circuit-trace", "circuit-feedback", "circuit-mark", "circuit-pour", "circuit-finger", "doors", "reveal", "factory", "factory-xray", "look", "story", "embed", "fit"])
      expect(KNOB_SETS.some((s) => s.name === name), name).toBe(true);
    expect(ROWS.length).toBeGreaterThanOrEqual(100);
  });

  it("offers the picked and the today value among each row's options, and a hint in words", () => {
    const ids = new Set<string>();
    for (const row of ROWS) {
      expect(ids.has(row.id), `${row.id} twice`).toBe(false);
      ids.add(row.id);
      const options = optionsOf(row);
      expect(options.some((o) => same(o.value, row.picked)), `${row.id}: no option is the pick ${String(row.picked)}`).toBe(true);
      expect(options.some((o) => same(o.value, row.today)), `${row.id}: no option is today's ${String(row.today)}`).toBe(true);
      expect(options.length, `${row.id} has nothing to compare`).toBeGreaterThan(1);
      expect(row.hint.length, row.id).toBeGreaterThan(20);
      expect(row.label.length, row.id).toBeGreaterThan(2);
      if (row.kind === "number" || row.kind === "range") {
        expect(typeof row.picked, row.id).toBe("number");
        expect(row.picked as number, `${row.id} pick inside its range`).toBeGreaterThanOrEqual(row.min!);
        expect(row.picked as number, `${row.id} pick inside its range`).toBeLessThanOrEqual(row.max!);
      }
    }
  });

  it("reads the picked values from the code, so a row cannot drift from what ships", () => {
    const pkg = ROWS.find((r) => r.id === "circuit-variety.package")!;
    expect(pkg.picked).toBe(VARIETY_PICKED.package);
    const wrap = ROWS.find((r) => r.id === "circuit-small.wrap")!;
    expect(wrap.picked).toBe(SMALL_DEFAULT.wrap);
  });

});

describe("the frame fingerprint", () => {
  const frame = () => {
    const world = tinyWorld();
    return compose(world, initialState({ open: openToLevel(world, 9), strategy: "circuit" }), { seed: 7, pinned: new Map() });
  };
  afterEach(() => {
    Object.assign(SMALL, SMALL_DEFAULT);
    Object.assign(VARIETY, VARIETY_PICKED);
  });

  it("is the same for the same knobs", () => {
    expect(frameSignature(frame()).all).toBe(frameSignature(frame()).all);
  });

  it("changes when a knob changes what is drawn", () => {
    const before = frameSignature(frame());
    SMALL.gap = SMALL_DEFAULT.gap * 3;
    const spaced = frameSignature(frame());
    expect(spaced.all).not.toBe(before.all);
    Object.assign(SMALL, SMALL_DEFAULT);
    VARIETY.package = "today";
    expect(frameSignature(frame()).looks).not.toBe(before.looks);
  });

  it("does not change for a knob this map does not reach", () => {
    const before = frameSignature(frame()).all;
    const share = PLAN.share;
    PLAN.share = 0.6;
    try {
      // The big-board plan starts at 2000 parts; the tiny map has a handful.
      expect(frameSignature(frame()).all).toBe(before);
    } finally {
      PLAN.share = share;
    }
  });

  it("sees where marks sit, not only how many there are", () => {
    const at = (offset: [number, number, number]) => ({
      nodes: [],
      enclosures: [],
      edges: [],
      extras: [],
      starts: [],
      marks: [{ ref: { type: "note", id: "n1" }, kind: "pip", color: "#fff", size: [0.13, 0.05, 0.13], on: { node: "a", offset }, reach: 30, glass: false }],
    }) as unknown as Parameters<typeof frameSignature>[0];
    expect(frameSignature(at([0, 1, 0.4])).all).not.toBe(frameSignature(at([0, 1, -0.4])).all);
    expect(frameSignature(at([0, 1, 0.4])).all).toBe(frameSignature(at([0, 1, 0.4])).all);
  });

  it("names the shapes a frame draws, for the knobs a builder reads", () => {
    const sig = frameSignature(frame());
    expect(sig.shapes).toContain("trace");
    expect(sig.counts.nodes).toBeGreaterThan(0);
  });
});
