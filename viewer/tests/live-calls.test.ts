import { describe, expect, it } from "vitest";
import type { CallRow, LiveState } from "../src/live/model";
import { tinyWorld } from "./helpers";

// Single calls drawn as comets: when each leaves, how long it is held, what comes back.

const COLORS = { bead: "#6ea8fe", failed: "#ff5c5c", info: "#9aa4b2", warn: "#ffc857", error: "#ff5c5c", work: "#fff1c9" };

async function stage() {
  await import("../src/layout/strategies");
  const { Beads, dwell, girth, MOST_CALLS } = await import("../src/live/beads");
  const { compose } = await import("../src/view/compose");
  const { initialState } = await import("../src/view/state");
  const { openToLevel } = await import("../src/view/visible");
  const world = tinyWorld();
  const frame = compose(world, initialState({ open: openToLevel(world, 9) }), { seed: 7, pinned: new Map() });
  const beads = new Beads(COLORS);
  beads.setFrame(frame);
  return { world, frame, beads, dwell, girth, MOST_CALLS };
}

/** Step the clock in small steps, as frames would. */
function run(beads: { advance(now: number): void }, from: number, to: number, each?: (now: number) => void): void {
  for (let now = from; now <= to + 1e-9; now += 0.05) {
    beads.advance(now);
    each?.(now);
  }
}

describe("time stretched for the eye", () => {
  it("holds a slow call longer than a fast one, and never for ever", async () => {
    const { dwell } = await stage();
    expect(dwell(null)).toBeCloseTo(0.06);
    expect(dwell(5)).toBeLessThan(dwell(50));
    expect(dwell(50)).toBeLessThan(dwell(500));
    expect(dwell(600_000)).toBeLessThanOrEqual(3.06);
  });

  it("draws a call fatter for more bytes, and plain when the span does not say", async () => {
    const { girth } = await stage();
    expect(girth(null)).toBe(1);
    expect(girth(300)).toBeLessThan(girth(30_000));
    expect(girth(1e12)).toBe(2);
  });
});

describe("a request drawn hop by hop", () => {
  it("starts a call when the one above it lands, holds it while the callee works, and brings the failure back up", async () => {
    const { world, frame, beads, dwell } = await stage();
    const [first, second] = frame.bundles;
    expect(first && second).toBeTruthy();
    // A request from outside lands on `a`, which calls `b`; that call fails after 200 ms.
    const rows: CallRow[] = [
      [1, null, null, first!.a, 100.0, 5, 0, 1200],
      [2, 1, first!.a, first!.b, 100.004, 200, 1, 48_000],
    ];
    beads.add(world, { edges: [], entities: {}, logs: [], calls: rows }, 10);
    expect(beads.inFlight).toBe(2);

    let landedAt = 0;
    let worked = 0;
    run(beads, 10, 20, (now) => {
      if (!landedAt && beads.working(first!.b) > 0) landedAt = now;
      worked = Math.max(worked, beads.working(first!.b));
    });
    // The drop takes 0.6 s, then the call takes its leg: it cannot have landed before both.
    expect(landedAt).toBeGreaterThan(10 + 0.6 + 0.4);
    expect(worked).toBe(1);
    expect(beads.inFlight).toBe(0);
    expect(beads.working(first!.b)).toBe(0);
    expect(dwell(200)).toBeGreaterThan(1);
  });

  it("keeps the caller waiting until the call below it has replied", async () => {
    const { world, frame, beads } = await stage();
    const link = frame.bundles[0]!;
    const next = frame.bundles.find((b) => b.a === link.b || b.b === link.b && b.key !== link.key);
    const far = next ? (next.a === link.b ? next.b : next.a) : link.a;
    beads.add(world, { edges: [], entities: {}, logs: [], calls: [[1, null, link.a, link.b, 5, 1, 0, null], [2, 1, link.b, far, 5.001, 900, 0, null]] }, 0);
    let both = false;
    let upperGoneFirst = false;
    run(beads, 0, 12, () => {
      if (beads.inFlight === 2 && beads.working(link.b) === 1) both = true;
      if (beads.inFlight === 1 && beads.working(link.b) === 0 && beads.working(far) === 1) upperGoneFirst = true;
    });
    expect(both).toBe(true);
    expect(upperGoneFirst).toBe(false);
    expect(beads.inFlight).toBe(0);
  });

  it("draws sums as one-way comets when the source sends no single calls", async () => {
    const { world, frame, beads } = await stage();
    const link = frame.bundles[0]!;
    beads.add(world, { edges: [[link.a, link.b, 30, 2]], entities: {}, logs: [] }, 0);
    expect(beads.inFlight).toBe(4);
    run(beads, 0, 4);
    expect(beads.inFlight).toBe(0);
  });

  it("leaves a whole request out when there is no room, never half of one", async () => {
    const { world, frame, beads, MOST_CALLS } = await stage();
    const link = frame.bundles[0]!;
    const rows: CallRow[] = [];
    for (let i = 0; i < MOST_CALLS + 20; i++) rows.push([i + 1, null, link.a, link.b, i * 0.0001, 2, 0, null]);
    rows.push([9001, MOST_CALLS + 20, link.b, link.a, 1, 2, 0, null]);
    beads.add(world, { edges: [], entities: {}, logs: [], calls: rows, per_dot: 4 }, 0);
    expect(beads.inFlight).toBe(MOST_CALLS);
    expect(beads.perDot).toBe(4);
  });
});

describe("the map while live is on", () => {
  it("hides flow trains and styled pulses, also while a flow is being read", async () => {
    await import("../src/layout/strategies");
    const { live } = await import("../src/live/store");
    await import("../src/live/layer");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const world = tinyWorld();
    const open = openToLevel(world, 9);
    // The factory floor has trains of its own to hide. A circuit board has none: only a played flow rides its traces.
    const strategy = "factory";
    const before = compose(world, initialState({ open, strategy }), { seed: 7, pinned: new Map() });
    expect(before.marks.some((m) => m.kind === "crate")).toBe(true);
    expect(compose(world, initialState({ open, strategy: "circuit" }), { seed: 7, pinned: new Map() }).marks.filter((m) => m.kind === "crate" || m.kind === "load")).toEqual([]);
    const shown = { t: 1000, windows: [60, 300, 900], entities: {}, edges: [], issues: [] } as LiveState;
    Object.assign(live, { status: "live", latest: shown, shown, window: 0 });
    try {
      const on = compose(world, initialState({ open, strategy, show: new Set(["live"]) }), { seed: 7, pinned: new Map() });
      expect(on.marks.filter((m) => m.kind === "crate" || m.kind === "load")).toEqual([]);
      const played = compose(world, initialState({ open, strategy, show: new Set(["live"]), flow: { id: world.flows[0]!.id, step: 1 } }), { seed: 7, pinned: new Map() });
      expect(played.marks.filter((m) => m.kind === "crate" || m.kind === "load")).toEqual([]);
    } finally {
      Object.assign(live, { status: "off", latest: null, shown: null });
    }
  });

  it("warms the copper of a link with its traffic on a circuit, and leaves an idle link plain", async () => {
    await import("../src/layout/strategies");
    await import("../src/circuit");
    const { live } = await import("../src/live/store");
    await import("../src/live/layer");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const world = tinyWorld();
    const open = openToLevel(world, 9);
    const plain = compose(world, initialState({ open, strategy: "circuit" }), { seed: 7, pinned: new Map() });
    const busy = plain.bundles[0]!;
    const shown = { t: 1000, windows: [60, 300, 900], entities: {}, edges: [{ a: busy.a, b: busy.b, w: [[600, 0, 5, 10, 6]], drawn: true }], issues: [] } as unknown as LiveState;
    Object.assign(live, { status: "live", latest: shown, shown, window: 0 });
    try {
      const frame = compose(world, initialState({ open, strategy: "circuit", show: new Set(["live"]) }), { seed: 7, pinned: new Map() });
      const rails = frame.edges.filter((e) => e.look.params.rail);
      expect(rails.map((e) => e.key)).toEqual([busy.key]);
      expect(String(rails[0]!.look.params.rail)).toMatch(/^#[ef][0-9a-f]{5}$/); // Hot copper, not the accent blue.
    } finally {
      Object.assign(live, { status: "off", latest: null, shown: null });
    }
  });
});

describe("Live switches itself on", () => {
  it("adds the layer once a stream is open, and leaves everything else alone", async () => {
    const { withLive } = await import("../src/live/index");
    expect([...withLive(new Set(["health"]), "live")!].sort()).toEqual(["health", "live"]);
    expect(withLive(new Set(["live"]), "live")).toBeNull();
    expect(withLive(new Set(), "snapshot")).toBeNull();
    expect(withLive(new Set(), "connecting")).toBeNull();
  });

  it("joins what a fresh view shows, so a role pick or a reset keeps it", async () => {
    const { DEFAULT_SHOW, showByDefault } = await import("../src/view/state");
    showByDefault("live", true);
    showByDefault("live", true);
    expect(DEFAULT_SHOW).toEqual(["live"]);
    showByDefault("live", false);
    expect(DEFAULT_SHOW).toEqual([]);
  });
});

describe("a story step drawn as a call", () => {
  it("is a comet while it travels, then one light where it is read", async () => {
    const THREE = await import("three");
    const { Beads } = await import("../src/live/beads");
    type Anchors = Parameters<InstanceType<typeof Beads>["place"]>[1];
    type Step = import("../src/live/beads").StoryStep;
    const anchors = {
      node: () => new THREE.Vector3(10, 0, 0),
      along: (_edge: string, t: number, target: InstanceType<typeof THREE.Vector3>) => target.set(10 * t, 0, 0),
    } as unknown as Anchors;
    const frame = { nodes: [{ id: "b", size: [1, 1, 1] }], edges: [{ key: "a>b", look: { params: { color: "#3366ff" } } }] } as unknown as Parameters<InstanceType<typeof Beads>["setFrame"]>[0];
    const beads = new Beads(COLORS);
    beads.setFrame(frame);
    let step: Step | null = { edge: "a>b", reversed: false, at: "b", u: 0.5 };
    beads.setStory(() => step);
    const drawn = () => (beads.object.children[0] as unknown as { count: number }).count;
    beads.place(0, anchors);
    const comet = drawn();
    expect(comet).toBeGreaterThan(3);
    step = { ...step, u: 1 };
    // As stories landed before round 19 (MOTION.land "today"): a plate flashes beside the light.
    const { MOTION } = await import("../src/story/motion");
    const land = MOTION.land;
    MOTION.land = "today";
    beads.place(0, anchors);
    expect(drawn()).toBe(2);
    // With the picks (a ring the scene draws): the light alone.
    MOTION.land = "ring";
    beads.place(0, anchors);
    expect(drawn()).toBe(1);
    MOTION.land = land;
    step = null;
    beads.place(0, anchors);
    expect(drawn()).toBe(0);
  });
});

describe("real data with nothing arriving", () => {
  it("says it is waiting and on what, until the first event or a switch to simulated", async () => {
    const { waitingFor } = await import("../src/live/control");
    const otlp = { id: "otlp", adapter: "otlp", status: "ok", message: "listening on http://127.0.0.1:4318", events: 0 };
    const sim = { id: "sim", adapter: "sim", status: "ok", message: "simulated traffic", events: 900, simulated: true };
    expect(waitingFor("live", "live", [otlp, sim])?.detail).toContain("listening on http://127.0.0.1:4318");
    expect(waitingFor("live", "sim", [otlp, sim])).toBeNull();
    expect(waitingFor("live", "live", [{ ...otlp, events: 3 }, sim])).toBeNull();
    expect(waitingFor("connecting", "live", [otlp])).toBeNull();
  });
});
