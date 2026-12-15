import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { encodeActivity, parseActivity } from "../src/shapes/activity";
import { laneIndex, lanesOf } from "../src/style/lanes";
import { chipActivity, laneActivity, partNumbers, portActivity, stickActivity, tokenRate } from "../src/live/parts";
import type { LiveState } from "../src/live/model";
import "../src/layout/strategies";
import { buildContext, shapes, type NodeShape, type Params } from "../src/shapes";
import { World } from "../src/atlas/world";
import { atlas, ctx, tinyWorld } from "./helpers";

// Live traffic on the parts of the circuit layout that had none: memory, jacks,
// headers, and the small ones. The server sends per-part sums (`parts`), the
// page turns them into an activity string per shape, and the shape lights it.

function state(part: Partial<LiveState>): LiveState {
  return { t: 1000, windows: [60, 300, 900], entities: {}, edges: [], issues: [], ...part };
}

describe("lanes from routes", () => {
  it("names a lane by the step after what every route shares", () => {
    const routes = ["GET /api/cart", "POST /api/cart/items", "GET /api/products/{id}", "/api/data"];
    expect(lanesOf(routes)).toEqual(["cart", "products", "data"]);
    expect(laneIndex("/api/products/{productId}", routes)).toBe(1);
    expect(laneIndex("/api/cart", routes)).toBe(0);
    expect(laneIndex("/other", routes)).toBeNull();
  });

  it("keeps a lane per route when they share nothing, and one for a lone route", () => {
    expect(lanesOf(["/a", "/b/c"])).toEqual(["a", "b"]);
    expect(lanesOf(["/health"])).toEqual(["health"]);
    // A route that ends where another goes on shares nothing past it.
    expect(lanesOf(["/v1/x", "/v1"])).toEqual(["v1"]);
  });
});

describe("activity strings", () => {
  it("round-trip rates, writes and failures in steps", () => {
    const text = encodeActivity([
      { rate: 2.4, write: false, bad: false },
      { rate: 0.3, write: true, bad: true },
      { rate: 0, write: true, bad: true },
    ]);
    expect(text).toBe("2,0.25w!,0");
    expect(parseActivity(text)).toEqual([
      { rate: 2, write: false, bad: false },
      { rate: 0.25, write: true, bad: true },
      { rate: 0, write: false, bad: false },
    ]);
    expect(parseActivity(undefined)).toEqual([]);
  });
});

describe("per-part numbers", () => {
  const s = state({
    error_threshold: 0.01,
    entities: {
      "todo/server/http": {
        w: [[180, 12, 5, 9, 6]],
        parts: { "/api/cart": [[120, 0, 0]], "/api/products/{id}": [[60, 12, 0]] },
      },
      "todo/mail": { w: [[90, 0, 5, 9, 6]], parts: { "/send": [[60, 0, 60]], "/bounce": [[30, 0, 0]] }, tokens: [[6000, 1200]] },
      "todo/db/todo": { w: [[120, 0, 2, 3, 2]], parts: { "": [[120, 0, 90]] } },
      "todo/db": { level: 0.5, pool: [7, 20] },
    },
  });

  it("sorts parts busiest first, with their failing and writing shares", () => {
    const parts = partNumbers(s, "todo/server/http", 0);
    expect(parts.map((p) => p.key)).toEqual(["/api/cart", "/api/products/{id}"]);
    expect(parts[1]!.errors).toBeCloseTo(0.2);
    expect(parts[0]!.rate).toBe(2);
  });

  it("puts calls in the lane of their route, with routes from the atlas", () => {
    const world = tinyWorld();
    world.entities.get("todo/server/http")!.raw.runtime = { routes: ["GET /api/products/{id}", "GET /api/cart"] };
    // Products is the first lane, cart the second; the products lane fails.
    expect(laneActivity(world, s, "todo/server/http", 3, 0, 0.01)).toBe("1!,2,0");
  });

  it("deals named calls to lanes in name order without routes", () => {
    expect(laneActivity(tinyWorld(), s, "todo/server/http", 2, 0, 0.01)).toBe("2,1!");
  });

  it("lights a port per endpoint, and counts an AI service's tokens", () => {
    expect(portActivity(s, "todo/mail", 3, 0, 0.01)).toBe("0.5,1w,0");
    expect(tokenRate(s, "todo/mail", 0)).toBe(120);
  });

  it("lights a chip per table, warm when most calls wrote", () => {
    expect(chipActivity(tinyWorld(), s, "todo/db", 0, 0.01)).toBe("2w");
    expect(stickActivity(s, "todo/db/todo", 0, 0.01)).toBe("2w");
    expect(chipActivity(tinyWorld(), state({}), "todo/db", 0, 0.01)).toBeNull();
  });
});

describe("the feed reaches circuit parts", () => {
  /** The tiny atlas with its database's one table left out, so the database is a memory carrier of its own. */
  function storeWorld(): World {
    const world = new World(ctx);
    const doc = atlas("examples/tiny/tiny.atlas.json");
    doc.entities = doc.entities.filter((e) => e.id !== "todo/db/todo") as typeof doc.entities;
    doc.relationships = (doc.relationships ?? []).filter((r) => r.from !== "todo/db/todo" && r.to !== "todo/db/todo");
    world.addDoc(doc);
    return world;
  }

  it("fills a memory carrier's capacitor, blinks a jack, glows a header, per part", async () => {
    const { live } = await import("../src/live/store");
    await import("../src/live/layer");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const world = storeWorld();
    live.loadSnapshot({
      live: state({
        entities: {
          "todo/db": { level: 0.66, pool: [15, 16], w: [[120, 0, 2, 3, 2]], parts: { "": [[120, 0, 90]] } },
          "todo/mail": { w: [[120, 0, 5, 10, 6]], parts: { "/send": [[120, 0, 0]] } },
          "todo/server/http": { w: [[600, 6, 5, 10, 6]], parts: { "/todos": [[600, 6, 0]] } },
        },
      }),
    });
    const looks = (show: string[]) => {
      const frame = compose(world, initialState({ open: openToLevel(world, 9), show: new Set(show), strategy: "circuit" }), { seed: 7, pinned: new Map() });
      return new Map(frame.nodes.map((n) => [n.id, n.look]));
    };
    const on = looks(["live"]);
    expect([on.get("todo/db")?.shape, on.get("todo/mail")?.shape, on.get("todo/server/http")?.shape]).toEqual(["memory", "jack", "header"]);
    expect(on.get("todo/db")!.params).toMatchObject({ monitored: true, fill: 0.65, pool: 0.95, activity: "2w" });
    expect(on.get("todo/mail")!.params).toMatchObject({ rate: 2, activity: "2" });
    expect(on.get("todo/server/http")!.params).toMatchObject({ rate: 10, activity: "10,0" });
    const off = looks([]);
    expect(off.get("todo/db")!.params.monitored).not.toBe(true);
    expect(off.get("todo/mail")!.params.activity).toBeUndefined();
    live.close();
  });

  it("lights a table's stick on an open store", async () => {
    const { live } = await import("../src/live/store");
    await import("../src/live/layer");
    const { compose } = await import("../src/view/compose");
    const { initialState } = await import("../src/view/state");
    const { openToLevel } = await import("../src/view/visible");
    const world = tinyWorld();
    live.loadSnapshot({ live: state({ entities: { "todo/db/todo": { w: [[120, 0, 2, 3, 2]], parts: { "": [[120, 0, 0]] } } } }) });
    const frame = compose(world, initialState({ open: openToLevel(world, 9), show: new Set(["live"]), strategy: "circuit" }), { seed: 7, pinned: new Map() });
    const stick = frame.nodes.find((n) => n.id === "todo/db/todo")!.look;
    expect(stick.shape).toBe("memory");
    expect(stick.params).toMatchObject({ stick: true, activity: "2" });
    expect(stick.params.monitored).not.toBe(true);
    live.close();
  });
});

describe("the parts light what they are fed", () => {
  const build = buildContext(ctx.theme, "ground");
  const size = (o: THREE.Object3D) => new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3());
  const node = (name: string) => shapes.get(name) as NodeShape;
  const lights = (o: THREE.Object3D) => {
    const out: THREE.Mesh[] = [];
    o.traverse((c) => c instanceof THREE.Mesh && c.userData.decoration && out.push(c));
    return out;
  };

  it("draws inside its bounds and ticks, with every live param set", () => {
    const cases: [string, Params][] = [
      ["memory", { bands: 2, tables: 4, monitored: true, fill: 0.5, pool: 0.8, activity: "2,0.5w,0,3!" }],
      ["memory", { stick: true, columns: 4, activity: "1w" }],
      ["header", { lanes: 4, rate: 3, activity: "1,0,2!,0.25" }],
      ["jack", { endpoints: 3, callers: 2, rate: 2, activity: "1,0,4!", tokens: 300 }],
      ["smd", { symbol: "function", rate: 2 }],
      ["standee", { stories: 2, rate: 1 }],
      ["standee", { stories: 0, rate: 1 }],
      ["rom", { pages: 5, rate: 3 }],
      ["module", { floors: 6, rate: 4 }],
    ];
    for (const [name, params] of cases) {
      const shape = node(name);
      const built = shape.build(params, build);
      expect(built.userData.tick, `${name} moves`).toBeTypeOf("function");
      built.userData.tick(0.4);
      built.userData.tick(1.7);
      const [w, h, d] = shape.bounds(params);
      const got = size(built);
      expect(got.x, `${name} width`).toBeLessThanOrEqual(w * 1.05 + 0.05);
      expect(got.y, `${name} height`).toBeLessThanOrEqual(h * 1.05 + 0.05);
      expect(got.z, `${name} depth`).toBeLessThanOrEqual(d * 1.05 + 0.05);
    }
  });

  it("lights only the busy parts, red where they fail", () => {
    const bad = new THREE.Color(ctx.theme.tokens.bad ?? "#ff6b6b").getHexString();
    const header = lights(node("header").build({ lanes: 4, activity: "1,0,2!,0" }, build));
    expect(header).toHaveLength(2);
    expect(header.filter((m) => (m.material as THREE.MeshBasicMaterial).color.getHexString() === bad)).toHaveLength(1);
    const chips = lights(node("memory").build({ bands: 1, tables: 3, activity: "1,0,1w" }, build));
    expect(chips).toHaveLength(2);
    // A quiet part does not move, so it can still be drawn from shared copies.
    expect(node("memory").build({ bands: 1, tables: 3, activity: "0,0,0" }, build).userData.tick).toBeUndefined();
    expect(node("smd").build({ symbol: "class" }, build).userData.tick).toBeUndefined();
  });

  it("lights one contact finger per eighth of the pool in use", () => {
    const count = (pool: number) => {
      let n = 0;
      node("memory").build({ bands: 1, tables: 2, pool }, build).traverse((c) => {
        if (c instanceof THREE.Mesh && c.geometry.attributes.position && (c.material as THREE.MeshBasicMaterial).color?.getHexString() === "ffc857") n++;
      });
      return n;
    };
    // 80% in use: the lit fingers turn yellow.
    expect(count(0.8)).toBe(1);
    expect(count(0.5)).toBe(0);
  });
});
