import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { World } from "../src/atlas/world";
import { emptyRoute, loneStory, storiesOf } from "../src/story/model";
import { BEATS, chainAt, compileScene, cutScenes, fromOf, MOVES, passAt, SCENES, sceneSeconds, scenesOf, type Scene } from "../src/story/scenes";
import { atlas, ctx, tinyWorld } from "./helpers";

function otelWorld(): World {
  const world = new World(ctx);
  world.addDoc(atlas("examples/otel-demo/otel-demo.atlas.json"));
  return world;
}
const world = otelWorld();
const stories = storiesOf(world);
const story = (id: string) => stories.find((s) => s.id === id)!;
const flow = (id: string) => world.flows.find((f) => f.id === id)!;
const one = (id: string): Scene => compileScene(world, loneStory(flow(id)).beats, emptyRoute());
const real = (scene: Scene) => scene.legs.filter((l) => !l.ghost && !l.road);

describe("cutting a story into scenes", () => {
  it("makes one scene per top-level beat, with the moments before it folded in", () => {
    const buys = story("shop/shopper-buys");
    const groups = cutScenes(buys);
    expect(groups.map((g) => g.map((b) => b.kind))).toEqual([["flow"], ["repeat"], ["flow"], ["moment", "flow"], ["choice"]]);
  });

  it("gives moments after the last beat to its scene, and a story of moments one scene", () => {
    const asks = story("shop/shopper-asks-assistant");
    expect(cutScenes(asks).map((g) => g.map((b) => b.kind))).toEqual([["moment", "flow"], ["repeat", "moment"]]);
    const tiny = tinyWorld();
    const only = { ...storiesOf(tiny)[0]!, beats: storiesOf(tiny)[0]!.beats.filter((b) => b.kind === "moment") };
    expect(cutScenes(only).length).toBeLessThanOrEqual(1);
  });

  it("keeps every story of the demo to a handful of scenes", () => {
    for (const s of stories) {
      const scenes = scenesOf(world, s, emptyRoute());
      expect(scenes.length, s.id).toBeGreaterThan(0);
      expect(scenes.length, s.id).toBeLessThanOrEqual(8);
      expect(sceneSeconds(scenes), s.id).toBeLessThan(90);
      for (const scene of scenes) expect(scene.sentence.length, `${s.id} ${scene.index}`).toBeGreaterThan(0);
    }
  });

  it("says a composite beat with the atlas's own sentence", () => {
    const scenes = scenesOf(world, story("shop/shopper-buys"), emptyRoute());
    expect(scenes[1]!.sentence).toContain("For each product they look at");
    expect(scenes[1]!.title).toBe("Per product looked at, 3 times");
  });
});

describe("a flow as a scene", () => {
  it("draws a step from the other end of its link, so a hub shows its spokes", () => {
    const placed = flow("shop/order-placed");
    const checkout = placed.steps.findIndex((s) => s.at === "shop/services/checkout/main");
    // Payment is called by checkout, not by the quote service the step before it sits at.
    const payment = placed.steps.findIndex((s) => s.at.startsWith("shop/services/payment"));
    expect(fromOf(world, placed.steps, payment)).toBe(placed.steps[checkout]!.at);
  });

  it("turns each step that asks or gives into a question and an answer, in order", () => {
    const scene = one("shop/shop-opens");
    expect(scene.needs.map((n) => [n.asks, n.gives])).toEqual([
      ["the home page", "the page shell"],
      ["the product list", "every product"],
      ["prices in their currency", "prices converted"],
    ]);
    for (const need of scene.needs) {
      expect(need.written).toBe(true);
      expect(need.tShow).toBeLessThanOrEqual(need.tAsk);
      // A beat per need: the question is held at the part before it answers, and the answer is held after.
      expect(need.tFill - need.tAsk).toBeGreaterThanOrEqual(SCENES.ask - 1e-9);
      expect(need.tFill).toBeLessThan(scene.seconds);
    }
    expect(scene.needs[1]!.tShow).toBeGreaterThanOrEqual(scene.needs[0]!.tFill + SCENES.hold - 1e-9);
  });

  it("plays a step that neither asks nor gives thin and fast", () => {
    const scene = one("shop/shop-opens");
    const proxy = real(scene).find((l) => l.to === "shop/edge/proxy")!;
    const catalog = real(scene).find((l) => l.to === "shop/services/product-catalog/main" && !l.back)!;
    expect(proxy.thin).toBe(true);
    expect(catalog.thin).toBe(false);
    expect(proxy.t1 - proxy.t0).toBeCloseTo((catalog.t1 - catalog.t0) * SCENES.quick);
  });

  it("makes hops inside one part of the code quick", () => {
    const scene = one("shop/item-added");
    const inside = real(scene).filter((l) => l.inside);
    expect(inside.length).toBeGreaterThan(0);
    for (const leg of inside) expect(leg.thin).toBe(true);
  });

  it("moves each kind of link its own way", () => {
    expect(MOVES.calls).toBe("call");
    const scene = one("shop/order-placed");
    const legs = real(scene);
    // A call whose next step does not go deeper comes straight back to the caller.
    const out = legs.find((l) => l.to === "shop/services/payment/charge" && !l.back)!;
    const home = legs.find((l) => l.from === "shop/services/payment/charge" && l.back)!;
    // Both name the relationship they travel, so the stage can follow its wire: the way back runs along it backwards.
    expect(out.via).not.toBeNull();
    expect([home.via, home.reversed]).toEqual([out.via, !out.reversed]);
    expect(out.move).toBe("call");
    expect(home.to).toBe(out.from);
    expect(home.t0).toBeGreaterThanOrEqual(out.t1);
    // The answer is given before the call comes back with it.
    const need = scene.needs.find((n) => n.at === "shop/services/payment/charge")!;
    expect(need.tFill).toBeLessThanOrEqual(home.t0);
    // A write lands with a ring closing over the store; a read opens the place read; a queue is a hand-off.
    const kept = one("shop/item-added");
    expect(kept.marks.some((m) => m.type === "close" && m.at === "shop/data/valkey")).toBe(true);
    const accounted = one("shop/order-accounted");
    expect(accounted.marks.some((m) => m.type === "open" && m.at === "shop/data/kafka/orders")).toBe(true);
    expect(MOVES.consumes).toBe("queue");
  });

  it("names the parts it passes through, in the order it reaches them", () => {
    const scene = one("shop/shipping-previewed");
    const names = scene.chain.map((c) => world.entities.get(c.part)!.raw.name);
    expect(names.slice(-3)).toEqual(["shipping", "quote", "currency"]);
    expect(chainAt(scene, 0)).toBe(-1);
    expect(chainAt(scene, scene.seconds)).toBe(scene.chain.length - 1);
  });

  it("says a flow that names no needs from its captions, and leaves where it starts alone", () => {
    const tiny = tinyWorld();
    const add = tiny.flows.find((f) => f.id === "add-todo")!;
    const scene = compileScene(tiny, loneStory(add).beats, emptyRoute());
    expect(scene.needs.length).toBeGreaterThan(0);
    for (const need of scene.needs) expect(need.written).toBe(false);
    expect(scene.needs.some((n) => n.at === add.steps[0]!.at)).toBe(false);
    // Nothing is pass-through when the atlas does not say what is: every hop between parts is drawn in full.
    expect(scene.legs.filter((l) => !l.inside && !l.back).every((l) => !l.thin)).toBe(true);
  });
});

describe("the shape of a beat, carried by movement", () => {
  const scenes = scenesOf(world, story("shop/shopper-buys"), emptyRoute());

  it("plays a loop once, then each later pass as a fast, faint echo with a counter", () => {
    const loop = scenes[1]!;
    const counter = loop.marks.find((m) => m.type === "loop")!;
    if (counter.type !== "loop") throw new Error("no counter");
    expect(counter.of).toBe(3);
    expect(counter.ticks).toHaveLength(3);
    expect(passAt(counter, counter.ticks[1]! + 0.01)).toBe(2);
    const first = loop.legs.filter((l) => !l.ghost && l.t1 <= counter.ticks[1]!);
    const echo = loop.legs.filter((l) => l.ghost && l.t0 >= counter.ticks[1]! && l.t1 <= counter.ticks[2]!);
    expect(echo.length).toBe(first.length);
    expect(counter.ticks[2]! - counter.ticks[1]!).toBeLessThan((counter.ticks[1]! - counter.ticks[0]!) * 0.5);
    // Echoes ask nothing again.
    expect(loop.needs.every((n) => n.tShow < counter.ticks[1]!)).toBe(true);
  });

  it("plays side-by-side tracks in one scene, each starting a beat after the one before", () => {
    const end = scenes[4]!;
    const tracks = [...new Set(real(end).map((l) => l.track))].sort();
    expect(tracks).toEqual([0, 1]);
    const start = (track: number) => Math.min(...real(end).filter((l) => l.track === track).map((l) => l.t0));
    expect(start(1) - start(0)).toBeGreaterThan(0);
    expect(start(1)).toBeLessThan(Math.max(...real(end).filter((l) => l.track === 0).map((l) => l.t1)));
  });

  it("plays the branch taken and draws the other as a dashed road that can be taken instead", () => {
    const end = scenes[4]!;
    expect(end.forks).toHaveLength(1);
    expect(end.forks[0]!.taken).toBe(0);
    const roads = end.legs.filter((l) => l.road);
    expect(roads.length).toBeGreaterThan(0);
    const way = end.marks.find((m) => m.type === "way")!;
    if (way.type !== "way") throw new Error("no way");
    expect(way.text).toBe("the card is declined");
    const route = emptyRoute();
    route.choices.set(way.path, way.index);
    const other = scenesOf(world, story("shop/shopper-buys"), route)[4]!;
    expect(other.forks[0]!.taken).toBe(1);
    expect(other.needs.map((n) => n.gives)).toContain("card error page");
  });

  it("puts what the person says where the map draws them", () => {
    const order = scenesOf(world, story("shop/shopper-buys"), emptyRoute(), "shop/people/shopper")[3]!;
    const said = order.marks.find((m) => m.type === "moment")!;
    expect(said.at).toBe("shop/people/shopper");
    expect(order.steps.find((s) => s.person)?.text).toContain("address");
  });
});

describe("extending scenes", () => {
  const saved = { ...SCENES };
  beforeAll(() => void (BEATS.pause = (_beat, cx) => cx.t + 5));
  afterAll(() => {
    delete BEATS.pause;
    Object.assign(SCENES, saved);
  });

  it("lays a new kind of beat down through the registry", () => {
    const base = one("shop/ads-shown");
    const beats = [...loneStory(flow("shop/ads-shown")).beats, { kind: "pause", path: "9", caption: null, notes: [], doc: 0 } as never];
    expect(compileScene(world, beats, emptyRoute()).seconds).toBeCloseTo(base.seconds + 5);
  });

  it("times everything from its knobs", () => {
    const before = one("shop/ads-shown").seconds;
    SCENES.hold = saved.hold + 1;
    expect(one("shop/ads-shown").seconds).toBeCloseTo(before + 1);
  });
});
