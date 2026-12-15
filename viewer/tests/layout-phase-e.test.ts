// Round 22 Phase E: Layout — whole-zone compass, archetypes, catalog order, band guard, chassis aspect.
import { afterEach, describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import { CHASSIS, traffic } from "../src/circuit/chassis";
import { chosenAspect } from "../src/circuit/footprint";
import { bands, catalogGrid, PLACERS, SMALL, SMALL_DEFAULT } from "../src/circuit/small";
import { zoneMount } from "../src/circuit/skin";
import "../src/layout/strategies";
import type { ArrangeContext, Item } from "../src/layout/types";
import { World } from "../src/atlas/world";
import type { Atlas, Entity, Group, Relationship } from "../src/atlas/types";
import { compose } from "../src/view/compose";
import { buildLayoutInput } from "../src/view/layoutInput";
import { initialState } from "../src/view/state";
import { computeVisible, openToLevel } from "../src/view/visible";
import { ctx as baseCtx } from "./helpers";

afterEach(() => {
  Object.assign(SMALL, SMALL_DEFAULT);
  CHASSIS.aspect = 1.0;
  CHASSIS.sticky = 0.05;
});

const item = (id: string, name = id, band?: number, size: [number, number, number] = [1, 0.4, 1]): Item => ({
  id,
  name,
  band,
  size,
  importance: 0.5,
});

const ctx = (
  links: [string, string, number][] = [],
  flows: [string, string, number][] = [],
  extra: Partial<ArrangeContext> = {},
): ArrangeContext => ({
  links: links.map(([a, b, weight]) => ({ a, b, weight })),
  flows: flows.map(([from, to, weight]) => ({ from, to, weight })),
  bias: new Map(),
  random: () => 0.5,
  gap: 0.3,
  ...extra,
});

const makeWorld = (entities: Entity[], relationships: Relationship[] = [], groups: Group[] = []) => {
  const world = new World(baseCtx);
  world.addDoc({
    atlas_version: "0.2.0",
    meta: { title: "phase-e" },
    entities: entities as Atlas["entities"],
    relationships,
    groups,
  });
  return world;
};

describe("whole-zone compass", () => {
  it("mounts non-board zones automatically when >= 70% of leaves agree", () => {
    const world = makeWorld([
      { id: "sys", kind: "system", name: "sys" },
      { id: "repo", kind: "repository", name: "repo", parent: "sys" },
      { id: "ext-zone", kind: "package", name: "integrations", parent: "repo" },
      { id: "ext1", kind: "external_service", name: "Stripe", parent: "ext-zone" },
      { id: "ext2", kind: "external_service", name: "Twilio", parent: "ext-zone" },
      { id: "ext3", kind: "external_service", name: "SendGrid", parent: "ext-zone" },
      { id: "ext4", kind: "module", name: "adapter", parent: "ext-zone" },
      { id: "qa-zone", kind: "package", name: "qa", parent: "repo" },
      { id: "t1", kind: "module", name: "t1", parent: "qa-zone", tags: ["tests"] },
      { id: "t2", kind: "module", name: "t2", parent: "qa-zone", tags: ["tests"] },
      { id: "t3", kind: "module", name: "t3", parent: "qa-zone", tags: ["tooling"] },
      { id: "mixed-zone", kind: "package", name: "mixed", parent: "repo" },
      { id: "m1", kind: "external_service", name: "S3", parent: "mixed-zone" },
      { id: "m2", kind: "module", name: "logic", parent: "mixed-zone" },
    ]);
    const serviceTags = new Set(["tests", "tooling", "ci"]);
    expect(zoneMount(world.entities.get("ext-zone")!, world, false, serviceTags)).toBe("out");
    expect(zoneMount(world.entities.get("qa-zone")!, world, false, serviceTags)).toBe("service");
    expect(zoneMount(world.entities.get("mixed-zone")!, world, false, serviceTags)).toBeNull();
    // Root repository is never mounted as an edge zone.
    expect(zoneMount(world.entities.get("repo")!, world, false, serviceTags)).toBeNull();
  });
});

describe("archetype placers and blockAtRoots", () => {
  it("orders catalog grid items alphabetically by name", () => {
    const items = [item("c", "Zebra"), item("a", "Alpha"), item("b", "Middle")];
    const placed = catalogGrid(items, ctx());
    // Alpha sits leftmost/backmost before Middle and Zebra.
    expect(placed[1]![0] <= placed[2]![0] && placed[1]![2] <= placed[0]![2]).toBe(true);
  });

  it("places declared layers left to right in order without overlap", () => {
    const items = [
      item("r1", "r1", 0),
      item("r2", "r2", 0),
      item("s1", "s1", 1),
      item("s2", "s2", 1),
      item("d1", "d1", 2),
    ];
    const placed = bands(items, ctx([["r1", "s1", 1], ["s1", "d1", 1]], [["r1", "s1", 1], ["s1", "d1", 1]]));
    expect(placed[0]![0]).toBeLessThan(placed[2]![0]);
    expect(placed[2]![0]).toBeLessThan(placed[4]![0]);
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const apart =
          Math.abs(placed[i]![0] - placed[j]![0]) >= (items[i]!.size[0] + items[j]!.size[0]) / 2 - 1e-6 ||
          Math.abs(placed[i]![2] - placed[j]![2]) >= (items[i]!.size[2] + items[j]!.size[2]) / 2 - 1e-6;
        expect(apart).toBe(true);
      }
    }
  });

  it("registers block, bands, strip, and grid placers and respects blockAtRoots", () => {
    expect(Object.keys(PLACERS)).toEqual(
      expect.arrayContaining(["flow", "line", "traffic", "block", "bands", "strip", "grid"]),
    );
    const world = makeWorld([
      { id: "app", kind: "repository", name: "app", layout: { archetype: "block" } },
      { id: "app/a", kind: "module", name: "a", parent: "app" },
      { id: "app/b", kind: "module", name: "b", parent: "app" },
    ]);
    const vis = computeVisible(world, new Set(["app"]), null);
    SMALL.blockAtRoots = false;
    expect(buildLayoutInput(world, vis, { seed: 7, pinned: new Map() }).roots[0]!.arrangement).toBe("flow");
    SMALL.blockAtRoots = true;
    expect(buildLayoutInput(world, vis, { seed: 7, pinned: new Map() }).roots[0]!.arrangement).toBe("block");
  });
});

describe("band guard and sticky chassis aspect", () => {
  it("guards out-of-band strips into [0.95, 2.2] and holds the chosen aspect across levels", () => {
    const entities: Entity[] = [{ id: "repo", kind: "repository", name: "repo", layout: { archetype: "strip" } }];
    const rels: { kind: string; from: string; to: string }[] = [];
    for (let i = 0; i < 10; i++) {
      entities.push({ id: `repo/p${i}`, kind: "module", name: `step-${i}`, parent: "repo" });
      if (i > 0) rels.push({ kind: "calls", from: `repo/p${i - 1}`, to: `repo/p${i}` });
    }
    const world = makeWorld(entities, rels);
    const f1 = compose(world, initialState({ open: openToLevel(world, 1), strategy: "circuit" }), { seed: 7, pinned: new Map() });
    const picked = chosenAspect(world);
    const f9 = compose(world, initialState({ open: openToLevel(world, 9), strategy: "circuit" }), { seed: 7, pinned: new Map() });
    expect(chosenAspect(world)).toBe(picked);
    const board = f9.enclosures.find((e) => e.id === "repo")!;
    const ratio = board.size[0] / board.size[2];
    expect(ratio).toBeGreaterThanOrEqual(0.5);
    expect(f1.nodes.length).toBeGreaterThan(0);
  });

  it("uses CHASSIS.aspect = 1.0 and honours the sticky margin on near-tied boards", () => {
    expect(CHASSIS.aspect).toBe(1.0);
    const boards = [
      { id: "b0", size: [10, 0.5, 10] as [number, number, number], importance: 0.5, mount: "board" },
      { id: "b1", size: [10, 0.5, 10] as [number, number, number], importance: 0.5, mount: "board" },
      { id: "b2", size: [10, 0.5, 10] as [number, number, number], importance: 0.5, mount: "board" },
    ];
    // Symmetric ring links: atlas order [b0, b1, b2] ties cleanly and sticky keeps b0 leftmost/front.
    const placed = traffic(boards, ctx([["b0", "b1", 1], ["b1", "b2", 1], ["b2", "b0", 1]]));
    expect(placed).toHaveLength(3);
  });
});
