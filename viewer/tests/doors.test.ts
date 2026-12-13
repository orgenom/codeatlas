// A link written at a container goes on to its door once the container stands open.
import { afterEach, describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/layout/strategies";
import { World } from "../src/atlas/world";
import { compose } from "../src/view/compose";
import { DOORS, throughDoor } from "../src/view/doors";
import { bundleEdges } from "../src/view/edges";
import { initialState } from "../src/view/state";
import { computeVisible } from "../src/view/visible";
import { atlas, ctx } from "./helpers";

const FRONT = "shop/edge/frontend";
const PROXY = "shop/edge/proxy";

function demo(): World {
  const world = new World(ctx);
  world.addDoc(atlas("examples/otel-demo/otel-demo.atlas.json"));
  return world;
}
const opened = (world: World, ...ids: string[]) => new Set([...ids, ...ids.flatMap((id) => world.ancestors(id))]);
const ends = (world: World, open: Set<string>) =>
  bundleEdges(world, computeVisible(world, open, null))
    .filter((b) => b.a === PROXY && b.b.startsWith(FRONT))
    .map((b) => b.b);

afterEach(() => {
  DOORS.on = true;
});

describe("doors", () => {
  it("ends a link on a closed container", () => {
    const world = demo();
    expect(ends(world, opened(world, PROXY))).toEqual([FRONT]);
  });

  it("carries it on to where work enters once the container is open", () => {
    const world = demo();
    // Pages is the first stage inside the frontend: nothing inside links to it but its tests.
    expect(ends(world, opened(world, `${FRONT}/pages`))).toEqual([`${FRONT}/pages`]);
  });

  it("goes through a door that stands open too, and stops at one that is hidden", () => {
    const world = demo();
    const visible = computeVisible(world, opened(world, `${FRONT}/pages`), null);
    const door = throughDoor(world, visible, FRONT, "in");
    expect(visible.has(door)).toBe(true);
    expect(visible.get(door)!.expanded).toBe(false);
    visible.delete(`${FRONT}/pages`);
    expect(throughDoor(world, visible, FRONT, "in")).toBe(FRONT);
  });

  it("never picks tests or tooling as a door", () => {
    const world = demo();
    const visible = computeVisible(world, opened(world, `${FRONT}/pages`), null);
    expect(throughDoor(world, visible, FRONT, "in")).not.toBe(`${FRONT}/e2e`);
    expect(throughDoor(world, visible, FRONT, "out")).not.toBe(`${FRONT}/e2e`);
  });

  it("leaves a link that was written at a part alone", () => {
    const world = demo();
    const bundles = bundleEdges(world, computeVisible(world, opened(world, `${FRONT}/pages`), null));
    // The gateways call services directly: still drawn from the gateways.
    expect(bundles.some((b) => b.a === `${FRONT}/rpc-gateways` && b.kind === "calls")).toBe(true);
  });

  it("can be switched off", () => {
    const world = demo();
    DOORS.on = false;
    expect(ends(world, opened(world, `${FRONT}/pages`))).toEqual([FRONT]);
  });

  it("draws the wire up to the part", () => {
    const world = demo();
    const frame = compose(world, initialState({ open: opened(world, `${FRONT}/pages`), strategy: "circuit" }), { seed: 7, pinned: new Map() });
    const edge = frame.edges.find((e) => e.a === PROXY && e.b === `${FRONT}/pages`)!;
    const part = frame.nodes.find((n) => n.id === `${FRONT}/pages`)!;
    const end = edge.path![edge.path!.length - 1]!;
    // The last point is on the part's own outline, not out on the zone's.
    expect(Math.abs(end[0] - part.center[0])).toBeLessThanOrEqual(part.size[0] / 2 + 0.6);
    expect(Math.abs(end[2] - part.center[2])).toBeLessThanOrEqual(part.size[2] / 2 + 0.6);
  });
});
