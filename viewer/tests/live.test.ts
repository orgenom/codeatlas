import { describe, expect, it } from "vitest";
import type { Look } from "../src/style/looks";
import type { Bundle } from "../src/view/edges";
import { computeVisible } from "../src/view/visible";
import {
  band,
  fmtBytes,
  fmtMs,
  fmtRate,
  fmtShare,
  heatStep,
  type LiveState,
  onBelts,
  own,
  realLevels,
  rolled,
  stepTimes,
  type FlowTraces,
} from "../src/live/model";
import { tinyWorld, factoryAsBefore } from "./helpers";

factoryAsBefore();

// Live data is sums the server keeps; these check what the page makes of them.

function state(part: Partial<LiveState>): LiveState {
  return { t: 1000, windows: [60, 300, 900], entities: {}, edges: [], issues: [], ...part };
}

describe("numbers for one thing", () => {
  it("turns a window's count into a rate and a share that failed", () => {
    const s = state({ entities: { "todo/server/api": { w: [[120, 6, 10, 40, 15]] } } });
    const n = own(s, "todo/server/api", 0)!;
    expect(n.rate).toBe(2);
    expect(n.errors).toBeCloseTo(0.05);
    expect(n.p95).toBe(40);
    expect(n.derived).toBe(false);
  });

  it("falls back to a backend's own sums, and says so", () => {
    const s = state({ entities: { "todo/server/api": { stat: { rate: 3, errors: 0.3, p95_ms: 80 } } } });
    const n = own(s, "todo/server/api", 0)!;
    expect(n.derived).toBe(true);
    expect(n.rate).toBe(3);
    expect(n.errors).toBeCloseTo(0.1);
    expect(n.p95).toBe(80);
  });

  it("has nothing for a thing with no data", () => {
    expect(own(state({}), "todo/server/api", 0)).toBeNull();
  });
});

describe("a closed box counts a request once", () => {
  it("subtracts calls between two things inside it", () => {
    const world = tinyWorld();
    const s = state({
      entities: {
        "todo/server/api": { w: [[60, 0, 5, 10, 6]] },
        "todo/server/service/add": { w: [[60, 6, 5, 50, 6]] },
      },
      edges: [{ a: "todo/server/api", b: "todo/server/service/add", w: [[60, 6, 5, 50, 6]] }],
    });
    const n = rolled(world, s, "todo/server", 0)!;
    // 120 arrivals, but 60 of them were the api calling the service: one request each.
    expect(n.count).toBe(60);
    expect(n.rate).toBe(1);
    expect(n.failed).toBe(0);
    // The slowest member stands for the box.
    expect(n.p95).toBe(50);
  });
});

describe("live links on the belts as drawn", () => {
  it("lays a call onto the belt between the nearest things on screen, and keeps an undrawn one as drift", () => {
    const world = tinyWorld();
    const visible = computeVisible(world, new Set(["todo"]), null);
    const look = {} as Look;
    const bundles: Bundle[] = [{ key: "k", a: "todo/server", b: "todo/db", kind: "writes", rels: [], directed: true, look }];
    const s = state({
      edges: [
        { a: "todo/server/store", b: "todo/db/todo", w: [[30, 3, 1, 4, 2]] },
        { a: "todo/server/mailer", b: "todo/mail", w: [[6, 0, 1, 2, 1]], drawn: false },
      ],
    });
    const { belts, drift } = onBelts(world, visible, bundles, s, 0);
    expect(belts.get("k")?.rate).toBeCloseTo(0.5);
    expect(belts.get("k")?.forward).toBe(30);
    expect(drift).toHaveLength(1);
    expect(drift[0]!.a).toBe("todo/server");
    // The mail provider sits inside a closed "outside" group at this depth.
    expect(drift[0]!.b).toBe("todo/outside");
  });
});

describe("small helpers", () => {
  it("steps heat on a log scale so quiet belts still show", () => {
    expect(heatStep(0, 100)).toBe(0);
    expect(heatStep(0.1, 100)).toBe(1);
    expect(heatStep(100, 100)).toBe(5);
  });

  it("bands a tank's level", () => {
    expect([band(0.5), band(0.8), band(0.95)]).toEqual(["ok", "warn", "bad"]);
  });

  it("formats rates, times, shares and sizes for people", () => {
    expect(fmtRate(250)).toBe("250/s");
    expect(fmtRate(0.5)).toBe("30/min");
    expect(fmtMs(1500)).toBe("1.5 s");
    expect(fmtMs(null)).toBe("–");
    expect(fmtShare(0.05)).toBe("5.0%");
    expect(fmtBytes(42e9)).toBe("42.0 GB");
  });
});

describe("the Time view in real time", () => {
  const traces = (offsets: (number | null)[][]): FlowTraces => ({
    flow: "f",
    steps: offsets[0]!.map((_, i) => `s${i}`),
    conformance: { reached: offsets.length, followed: offsets.length, partial: 0, share: 1 },
    traces: offsets.map((o, t) => ({
      id: `t${t}`,
      start: 0,
      duration_ms: 100,
      error: false,
      hits: o.length,
      steps: o.map((ms) => (ms == null ? null : { entity: "e", name: "n", offset_ms: ms, duration_ms: 5, error: false })),
    })),
  });

  it("takes the median moment of each step over the traces", () => {
    const times = stepTimes(traces([[0, 10, 100], [0, 20, 300], [0, 30, null]]));
    expect(times.at).toEqual([0, 20, 200]);
    expect(times.traces).toBe(3);
  });

  it("places steps at their real moments, never touching", () => {
    const levels = realLevels([0, 1, 100], 10)!;
    expect(levels[0]).toBe(0);
    expect(levels[2]).toBe(20);
    expect(levels[1]).toBeGreaterThanOrEqual(2);
    expect(realLevels([0, null], 10)).toBeNull();
  });
});

describe("what the live layer draws", () => {
  it("names the thing behind every part, and every part has a card to show", async () => {
    const THREE = await import("three");
    await import("../src/layout/strategies");
    const { live } = await import("../src/live/store");
    await import("../src/live/layer");
    await import("../src/live/describe");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const { describer } = await import("../src/ui/describe");
    const { audit } = await import("../src/scene/dataref");
    const { ExtrasLayer } = await import("../src/scene/extrasLayer");
    const world = tinyWorld();
    const shown = state({
      error_threshold: 0.01,
      entities: {
        "todo/server/api": { w: [[120, 30, 10, 40, 15]] },
        "todo/client": { w: [[60, 0, 5, 10, 6]] },
        "todo/db": { level: 0.95, gauges: { used: { value: 95, t: 1000 }, limit: { value: 100, t: 1000 } } },
      },
      edges: [{ a: "todo/client", b: "todo/db", w: [[60, 0, 5, 10, 6]], drawn: false }],
      issues: [{ key: "boom", entity: "todo/server/api", title: "Boom", message: "It broke", frames: [], first: 900, last: 990, counts: [3, 3, 3], total: 3 }],
    } as Partial<LiveState>);
    Object.assign(live, { status: "snapshot", latest: shown, shown, window: 0 });
    try {
      const frame = compose(world, initialState({ open: openToLevel(world, 9), show: new Set(["live"]) }), { seed: 7, pinned: new Map() });
      const drawn = [...frame.extras, ...frame.marks].filter((x) => ["meter", "ring", "issue", "tank", "drift"].includes(x.ref.part ?? ""));
      expect(new Set(drawn.map((x) => x.ref.part))).toEqual(new Set(["meter", "ring", "issue", "tank", "drift"]));
      const api = { world, store: { state: { show: new Set(["live"]) } }, frame: () => frame, select: () => {} } as never;
      for (const part of drawn) {
        const answer = describer(part.ref);
        expect(answer, JSON.stringify(part.ref)).toBeDefined();
        expect(answer!.card(part.ref, api), JSON.stringify(part.ref)).not.toBeNull();
      }
      const layer = new ExtrasLayer();
      layer.update(frame.extras.filter((e) => drawn.includes(e)), { reduced: true } as never);
      expect(audit(new THREE.Group().add(layer.object))).toEqual([]);
    } finally {
      Object.assign(live, { status: "off", latest: null, shown: null });
    }
  });
});

describe("shapes with gauges of their own", () => {
  it("rounds rates and levels so shapes rebuild only when traffic really moves", async () => {
    const { rateStep, levelStep } = await import("../src/live/layer");
    expect([rateStep(0), rateStep(0.1), rateStep(0.6), rateStep(3.4), rateStep(99)]).toEqual([0, 0.25, 0.5, 3, 20]);
    expect([levelStep(0.66), levelStep(1.2)]).toEqual([0.65, 1]);
  });

  it("feeds a drum's tank, and an outside service's and a way in's call rate", async () => {
    const { live } = await import("../src/live/store");
    await import("../src/live/layer");
    await import("../src/layout/strategies");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const world = tinyWorld();
    live.loadSnapshot({
      live: state({
        entities: {
          "todo/db": { level: 0.66 },
          "todo/mail": { w: [[120, 0, 5, 10, 6]] },
          "todo/server/http": { w: [[600, 6, 5, 10, 6]] },
        },
      }),
    });
    const closed = (open: Set<string>, id: string) => (open.delete(id), open);
    const shapes = (show: string[]) => {
      const frame = compose(world, initialState({ open: closed(openToLevel(world, 9), "todo/db"), show: new Set(show), strategy: "factory" }), { seed: 7, pinned: new Map() });
      return new Map(frame.nodes.map((n) => [n.id, n.look]));
    };
    const on = shapes(["live"]);
    const db = on.get("todo/db");
    if (db?.shape === "drum") expect(db.params).toMatchObject({ monitored: true, fill: 0.65 });
    const mail = on.get("todo/mail");
    if (mail?.shape === "orb") expect(mail.params.rate).toBe(2);
    const http = on.get("todo/server/http");
    if (http?.shape === "gate") expect(http.params.rate).toBe(10);
    expect([db?.shape, mail?.shape, http?.shape]).toEqual(["drum", "orb", "gate"]);
    // Live off: the atlas's own params stand.
    const off = shapes([]);
    expect(off.get("todo/db")?.params.monitored).not.toBe(true);
    live.close();
  });
});

describe("the Traffic controls", () => {
  it("moves load by ratio, so 0.1 and 100 requests a second are both easy to reach", async () => {
    const { logScale, linear } = await import("../src/live/model");
    const load = logScale(0.1, 500);
    expect(load.to(0)).toBeCloseTo(0.1);
    expect(load.to(1000)).toBeCloseTo(500);
    expect(load.to(load.from(4))).toBeCloseTo(4, 0);
    expect(linear(0, 10, 0.1).to(2.345)).toBeCloseTo(2.3);
  });

  it("merges changes that wait to be sent, flow by flow", async () => {
    const { merge } = await import("../src/live/model");
    const a = merge({ load: 3, flows: { x: { share: 1 } } }, { flows: { y: { share: 2 } }, spikes: { every: 60 } });
    expect(merge(a, { flows: { x: { share: 0 } }, spikes: { factor: 3 } })).toEqual({ load: 3, flows: { x: { share: 0 }, y: { share: 2 } }, spikes: { every: 60, factor: 3 } });
  });
});
