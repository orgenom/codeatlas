// The floorplan: a big board is budgeted from the top down, so its size does
// not depend on what is open, and the most linked-to things are rails.
import { describe, expect, it } from "vitest";
import { synthAtlas } from "../bench/synth";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import "../src/circuit";
import { arrayCell, family, FLOORPLAN_FROM, PLAN, planOf } from "../src/circuit/floorplan";
import "../src/layout/strategies";
import { strategies, type Placement } from "../src/layout/types";
import { skins } from "../src/style/skins";
import { bundleEdges, detailEdges } from "../src/view/edges";
import { buildLayoutInput, treeOf } from "../src/view/layoutInput";
import { RAIL_MIN, railsOf, railUsers } from "../src/view/rails";
import { compose } from "../src/view/compose";
import { initialState } from "../src/view/state";
import { computeVisible, levels, openToLevel } from "../src/view/visible";
import { ctx, tinyWorld } from "./helpers";

function synthWorld(modules: number, hub = 0): World {
  const atlas = synthAtlas(modules) as unknown as { entities: { id: string; kind: string }[]; relationships: Record<string, unknown>[] };
  // A hub: one module that `hub` others depend on, the way every driver includes module.h.
  const mods = atlas.entities.filter((e) => e.kind === "module");
  for (let i = 1; i <= hub; i++) atlas.relationships.push({ id: `hub${i}`, kind: "depends_on", from: mods[i]!.id, to: mods[0]!.id });
  const loaded = loadAtlas(atlas);
  const world = new World(ctx);
  world.addDoc(loaded.atlas!);
  return world;
}

function layoutAt(world: World, level: number): Placement {
  const skin = skins.get("circuit")!;
  const lookOf = (id: string) => skin.entity!(world.entities.get(id)!.look, world.entities.get(id)!, world);
  const visible = computeVisible(world, openToLevel(world, level), null);
  return strategies.get("circuit")!.layout(buildLayoutInput(world, visible, { seed: 7, pinned: new Map(), lookOf }));
}

describe("the floorplan", () => {
  it("leaves a small map to the line arrangement", () => {
    expect(planOf(treeOf(tinyWorld()))).toBeNull();
    expect(planOf(treeOf(synthWorld(FLOORPLAN_FROM - 500)))).toBeNull();
  });

  it("gives a big map one outline that does not depend on what is open", () => {
    const world = synthWorld(4000);
    const plan = planOf(treeOf(world))!;
    expect(plan).not.toBeNull();
    const deep = levels(world);
    const sizes = new Set<string>();
    const seen = new Map<string, string>();
    for (let level = 1; level <= deep; level++) {
      const placement = layoutAt(world, level);
      const top = [...placement.values()].find((p) => !p.parent)!;
      sizes.add(`${top.size[0].toFixed(2)}x${top.size[2].toFixed(2)}`);
      // Every container is where it was at the level before, open or closed.
      for (const p of placement.values()) {
        if (!world.entities.get(p.id)!.children.length) continue;
        const at = `${p.center[0].toFixed(2)},${p.center[2].toFixed(2)}`;
        if (seen.has(p.id)) expect(at, p.id).toBe(seen.get(p.id));
        seen.set(p.id, at);
      }
    }
    expect(sizes.size).toBe(1);
  });

  it("covers about the share of the board it was asked for, where the line arrangement covered a fraction of a percent", () => {
    const world = synthWorld(4000);
    const placement = layoutAt(world, 9);
    const top = [...placement.values()].find((p) => !p.parent)!;
    let chips = 0;
    for (const p of placement.values()) if (!p.expanded) chips += p.size[0] * p.size[2];
    const cover = chips / (top.size[0] * top.size[2]);
    expect(cover).toBeGreaterThan(PLAN.share * 0.6);
    expect(cover).toBeLessThan(PLAN.share * 1.6);
  });

  it("keeps every thing inside its container and keeps sibling zones apart", () => {
    const world = synthWorld(4000);
    const placement = layoutAt(world, 9);
    const kids = new Map<string, string[]>();
    for (const p of placement.values()) {
      if (!p.parent) continue;
      const q = placement.get(p.parent)!;
      expect(Math.abs(p.center[0] - q.center[0]) + p.size[0] / 2, p.id).toBeLessThanOrEqual(q.size[0] / 2 + 0.01);
      expect(Math.abs(p.center[2] - q.center[2]) + p.size[2] / 2, p.id).toBeLessThanOrEqual(q.size[2] / 2 + 0.01);
      if (p.expanded) kids.set(p.parent, [...(kids.get(p.parent) ?? []), p.id]);
    }
    for (const list of kids.values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const [a, b] = [placement.get(list[i]!)!, placement.get(list[j]!)!];
          const apart = Math.abs(a.center[0] - b.center[0]) >= (a.size[0] + b.size[0]) / 2 - 0.01 || Math.abs(a.center[2] - b.center[2]) >= (a.size[2] + b.size[2]) / 2 - 0.01;
          expect(apart, `${a.id} and ${b.id}`).toBe(true);
        }
      }
    }
  });

  it("draws a closed folder as a package that fills the folder's outline", () => {
    const world = synthWorld(4000);
    const plan = planOf(treeOf(world))!;
    const placement = layoutAt(world, 2);
    const closed = [...placement.values()].filter((p) => !p.expanded && world.entities.get(p.id)!.children.length);
    expect(closed.length).toBeGreaterThan(0);
    for (const p of closed) {
      const outline = plan.rect.get(p.id)!;
      expect(skins.get("circuit")!.entity!(world.entities.get(p.id)!.look, world.entities.get(p.id)!, world).shape).toBe("package");
      expect(p.size[0]).toBeGreaterThan(outline.w * 0.8);
      expect(p.size[0]).toBeLessThanOrEqual(outline.w);
      expect(p.size[2]).toBeLessThanOrEqual(outline.d);
    }
  });
});

/** A board of plain zones, one zone every other zone uses, and a zone of look-alike ports. */
function boardWorld(beside: string[] = []): World {
  const entities: Record<string, unknown>[] = [{ id: "os", kind: "repository", name: "os" }];
  const relationships: Record<string, unknown>[] = [];
  const add = (id: string, kind: string, parent: string, name = id.split("/").pop()) => entities.push({ id, kind, name, parent });
  const zones = ["drivers", "fs", "net", "mm", "sound"];
  add("os/shared", "package", "os");
  for (let m = 0; m < 300; m++) add(`os/shared/h${m}`, "module", "os/shared");
  for (const zone of zones) {
    add(`os/${zone}`, "package", "os");
    for (let m = 0; m < 300; m++) {
      add(`os/${zone}/m${m}`, "module", `os/${zone}`);
      relationships.push({ id: `l${relationships.length}`, kind: "depends_on", from: `os/${zone}/m${m}`, to: `os/shared/h${(m * 7) % 300}` });
    }
  }
  for (const zone of beside) {
    add(`os/${zone}`, "package", "os");
    for (let m = 0; m < 60; m++) add(`os/${zone}/m${m}`, "module", `os/${zone}`);
  }
  // A folder of source files the way they come: many of two endings and a few odd ones.
  add("os/lib", "package", "os");
  for (let m = 0; m < 20; m++) add(`os/lib/s${m}.c`, "module", "os/lib");
  for (let m = 0; m < 9; m++) add(`os/lib/s${m}.h`, "module", "os/lib");
  for (const odd of ["Makefile", "Kconfig", "notes.txt"]) add(`os/lib/${odd.toLowerCase()}`, "module", "os/lib", odd);
  add("os/ports", "package", "os");
  for (const port of ["alpha", "arm", "mips", "ppc", "riscv", "s390", "sparc", "x86"]) {
    add(`os/ports/${port}`, "package", "os/ports");
    for (const part of ["boot", "kernel", "mm", port === "x86" ? "kvm" : "lib"]) {
      add(`os/ports/${port}/${part}`, "package", `os/ports/${port}`);
      for (let m = 0; m < (port === "x86" ? 30 : 12); m++) add(`os/ports/${port}/${part}/m${m}`, "module", `os/ports/${port}/${part}`);
    }
  }
  const loaded = loadAtlas({ ...(synthAtlas(10) as object), entities, relationships });
  const world = new World(ctx);
  world.addDoc(loaded.atlas!);
  return world;
}

describe("arrays of look-alike parts", () => {
  it("stands each family of look-alike files together, the odd ones first, and draws its members as cells", () => {
    const world = boardWorld();
    const plan = planOf(treeOf(world))!;
    const order = plan.loose.get("os/lib")!.map((id) => world.entities.get(id)!.raw.name);
    expect(order.slice(0, 3)).toEqual(["Kconfig", "Makefile", "notes.txt"]);
    expect(order.slice(3, 23).every((n) => n.endsWith(".c"))).toBe(true);
    expect(order.slice(23).every((n) => n.endsWith(".h"))).toBe(true);
    expect(plan.arrays.get("os/lib/s3.c")).toBe("c");
    expect(plan.arrays.get("os/lib/s3.h")).toBe("h");
    expect(plan.arrays.has("os/lib/makefile")).toBe(false);
    // Files with nothing in common but their folder are not an array.
    expect(plan.arrays.has("os/drivers/m1")).toBe(false);
    const skin = skins.get("circuit")!;
    const lookOf = (id: string) => skin.entity!(world.entities.get(id)!.look, world.entities.get(id)!, world);
    const cell = lookOf("os/lib/s3.c");
    expect(cell.shape).toBe("cell");
    expect(lookOf("os/lib/makefile").shape).not.toBe("cell");
    // A cell fits the room its part has, and members of one family carry the same stripe.
    const room = plan.cells.get("os/lib")!;
    expect(Number(cell.params.side)).toBeLessThanOrEqual(Math.min(...room));
    expect(Number(cell.params.side)).toBeGreaterThan(Math.min(...room) * 0.75);
    expect(lookOf("os/lib/s7.c").params.stripe).toBe(cell.params.stripe);
    expect(arrayCell(plan, "os/lib")).toBe(cell.params.side);
    expect(family("pci.H")).toBe("h");
    expect(family("Makefile")).toBe("makefile");
  });
});

describe("the strip beside the product", () => {
  it("puts tools, samples and docs in a strip at the end of the board's longer side, clear of the product", () => {
    const beside = ["tools", "samples", "docs"];
    const plan = planOf(treeOf(boardWorld(beside)))!;
    expect([...plan.aside].sort()).toEqual(beside.map((z) => `os/${z}`).sort());
    const product = ["shared", "drivers", "fs", "net", "mm", "sound", "ports"].map((z) => plan.rect.get(`os/${z}`)!);
    const edge = Math.max(...product.map((r) => r.x + r.w));
    for (const zone of beside) {
      const r = plan.rect.get(`os/${zone}`)!;
      expect(r.x).toBeGreaterThanOrEqual(edge);
      expect(r.x + r.w).toBeLessThanOrEqual(plan.board.x + plan.board.w + 1e-6);
    }
    // The spine still crosses everything that is product.
    expect(plan.spine).toBe("os/shared");
    expect(plan.rect.get("os/shared")!.w).toBeGreaterThan(edge - plan.board.x - 4);
  });

  it("has no strip when nothing stands beside the product, or when most of the map does", () => {
    expect(planOf(treeOf(boardWorld()))!.aside.size).toBe(0);
    expect(planOf(treeOf(synthWorld(3000)))!.aside.size).toBe(0);
  });
});

describe("the backplane and card slots", () => {
  it("makes the zone every other zone uses a spine across the board, with zones on both sides", () => {
    const world = boardWorld();
    const plan = planOf(treeOf(world))!;
    expect(plan.spine).toBe("os/shared");
    expect(plan.cut.get("os")).toBe("backplane");
    const spine = plan.rect.get("os/shared")!;
    // It runs the length of the board's longer side.
    expect(spine.w).toBeGreaterThan(plan.board.w * 0.9);
    const above = ["drivers", "fs", "net", "mm", "sound", "ports"].filter((z) => plan.rect.get(`os/${z}`)!.z < spine.z);
    expect(above.length).toBeGreaterThan(0);
    expect(above.length).toBeLessThan(6);
  });

  it("lines look-alike folders up as cards, with the same folder in the same place on every card", () => {
    const world = boardWorld();
    const plan = planOf(treeOf(world))!;
    expect(plan.cut.get("os/ports")).toBe("slots");
    expect(plan.cut.get("os/drivers")).toBeUndefined();
    const ports = ["alpha", "arm", "mips", "ppc", "riscv", "s390", "sparc", "x86"].map((p) => plan.rect.get(`os/ports/${p}`)!);
    // In name order along the row, all the same depth.
    for (let i = 1; i < ports.length; i++) {
      expect(ports[i]!.x).toBeGreaterThan(ports[i - 1]!.x);
      expect(Math.abs(ports[i]!.d - ports[0]!.d)).toBeLessThan(1);
    }
    // `boot` is the first folder on every card: nearest the card's own corner.
    for (const port of ["alpha", "mips", "x86"]) {
      const card = plan.rect.get(`os/ports/${port}`)!;
      const boot = plan.rect.get(`os/ports/${port}/boot`)!;
      const mm = plan.rect.get(`os/ports/${port}/mm`)!;
      expect(boot.x - card.x + (boot.z - card.z)).toBeLessThan(mm.x - card.x + (mm.z - card.z));
    }
  });

  it("finds no spine on a board whose zones mostly keep to themselves", () => {
    const plan = planOf(treeOf(synthWorld(4000)))!;
    expect(plan.spine).toBeNull();
    expect([...plan.cut.values()]).not.toContain("backplane");
  });
});

describe("rails", () => {
  it("has none on a small map, or without something that many things link to", () => {
    expect(railsOf(tinyWorld()).size).toBe(0);
    expect(railsOf(synthWorld(3000)).size).toBe(0);
  });

  it("makes the thing everything links to a rail, drawn as one and not wired", () => {
    const world = synthWorld(3000, RAIL_MIN + 50);
    const rails = railsOf(world);
    expect(rails.size).toBe(1);
    const [id, users] = [...rails][0]!;
    expect(users).toBeGreaterThanOrEqual(RAIL_MIN);
    expect(skins.get("circuit")!.entity!(world.entities.get(id)!.look, world.entities.get(id)!, world).shape).toBe("rail");
    const visible = computeVisible(world, openToLevel(world, 9), null);
    const wires = bundleEdges(world, visible);
    expect(wires.some((b) => b.b === id)).toBe(false);
    // A thing that uses the rail gets that link back when it is picked.
    const user = world.relationships.find((r) => r.to === id)!.from;
    expect(detailEdges(world, visible, user, new Set(wires.map((b) => b.key))).some((b) => b.b === id)).toBe(true);
    // Picking the rail itself does not fan out hundreds of wires.
    expect(detailEdges(world, visible, id, new Set()).filter((b) => b.b === id).length).toBe(0);
  });

  it("lights the parts that use a picked rail and dims the rest", () => {
    const world = synthWorld(3000, RAIL_MIN + 50);
    const id = [...railsOf(world).keys()][0]!;
    expect(railUsers(world, id).length).toBeGreaterThanOrEqual(RAIL_MIN);
    expect(railUsers(world, world.relationships.find((r) => r.to === id)!.from)).toEqual([]);
    const frame = compose(world, initialState({ open: openToLevel(world, 9), strategy: "circuit", selection: { type: "entity", id } }), { seed: 7, pinned: new Map() });
    const users = new Set(railUsers(world, id));
    const solid = frame.nodes.filter((n) => !n.glass).map((n) => n.id);
    expect(solid.filter((n) => users.has(n)).length).toBeGreaterThanOrEqual(RAIL_MIN);
    expect(frame.nodes.some((n) => n.glass)).toBe(true);
    expect(frame.edges.filter((e) => e.b === id).length).toBe(0);
  });
});
