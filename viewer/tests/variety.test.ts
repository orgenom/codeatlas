// Variety round: package families for plain modules, the four new role parts and their factory twins, area
// floors and board fiducials. Every choice reads a fact; none is random.
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import { board, zone } from "../src/circuit/boards";
import { roleLook } from "../src/circuit/role";
import { FR4 } from "../src/circuit/kit";
import { linksOf, packageFamily, zonePattern } from "../src/circuit/variety";
import { World } from "../src/atlas/world";
import { loadAtlas } from "../src/atlas/load";
import { buildContext, shapes, type EnclosureShape, type NodeShape } from "../src/shapes";
import { ctx } from "./helpers";

function worldOf(entities: Record<string, unknown>[], relationships: Record<string, unknown>[] = []): World {
  const loaded = loadAtlas({
    atlas_version: "0.2.0",
    meta: { title: "variety" },
    entities: [{ id: "r", kind: "repository", name: "r" }, ...entities.map((e) => ({ kind: "module", parent: "r", ...e }))],
    relationships,
  });
  if (!loaded.atlas) throw new Error(JSON.stringify(loaded.problems));
  const world = new World(ctx);
  world.addDoc(loaded.atlas);
  return world;
}

const meshes = (o: THREE.Object3D): number => {
  let n = 0;
  o.traverse((c) => void ((c as THREE.Mesh).isMesh && n++));
  return n;
};

const vertices = (o: THREE.Object3D): number => {
  let n = 0;
  o.traverse((c) => {
    const mesh = c as THREE.Mesh;
    if (mesh.isMesh) n += mesh.geometry.getAttribute("position").count;
  });
  return n;
};

describe("package families", () => {
  it("reads the number of things a module talks to", () => {
    const hub = Array.from({ length: 7 }, (_, i) => `r/m${i}`);
    const world = worldOf(
      [{ id: "r/a", name: "a" }, { id: "r/hub", name: "hub" }, { id: "r/mid", name: "mid" }, ...hub.map((id) => ({ id, name: id }))],
      [
        { id: "a1", kind: "depends_on", from: "r/a", to: "r/m0" },
        // The same two parts twice: one thing to talk to.
        { id: "a2", kind: "calls", from: "r/a", to: "r/m0" },
        { id: "a3", kind: "calls", from: "r/m1", to: "r/a" },
        ...hub.map((id, i) => ({ id: `h${i}`, kind: "calls", from: "r/hub", to: id })),
        ...hub.slice(0, 3).map((id, i) => ({ id: `m${i}`, kind: "calls", from: "r/mid", to: id })),
      ],
    );
    expect(linksOf(world.entities.get("r/a")!, world)).toBe(2);
    expect(packageFamily(world.entities.get("r/a")!, world)).toBe("sop");
    expect(packageFamily(world.entities.get("r/mid")!, world)).toBe("gull");
    expect(packageFamily(world.entities.get("r/hub")!, world)).toBe("bga");
  });

  it("draws the family's feet, one per link, on the base chip", () => {
    const build = buildContext(ctx.theme, "ground");
    const parts = shapes.get("chip") as NodeShape;
    const chip = (params: Record<string, unknown>) => parts.build({ color: "#3388ff", ...params }, build);
    const plain = meshes(chip({}));
    // Each family adds its own feet (and its pin-one mark): one more draw than the plain chip's body and legs.
    expect(meshes(chip({ family: "sop", links: 4 }))).toBe(plain + 2);
    expect(meshes(chip({ family: "bga", links: 9 }))).toBe(plain + 1);
    // The feet come from the links: more of them, more geometry, and with no links only the pin-one dimple is left.
    expect(vertices(chip({ family: "sop", links: 8 }))).toBeGreaterThan(vertices(chip({ family: "sop", links: 4 })));
    expect(vertices(chip({ family: "bga", links: 9 }))).toBeGreaterThan(vertices(chip({ family: "bga", links: 4 })));
    expect(meshes(chip({ family: "sop", links: 0 }))).toBe(plain + 1);
  });
});

describe("the four new roles", () => {
  const world = worldOf([{ id: "r/core", name: "core", tags: ["role:core"] }, { id: "r/lib", name: "library", tags: ["role:library"] }, { id: "r/drv", name: "driver", tags: ["role:driver"] }, { id: "r/store", name: "storage", tags: ["role:storage"] }]);

  it("draws the part and carries its facts", () => {
    const look = (id: string) => roleLook(world.entities.get(id)!, world, { color: "#888888" })!;
    expect(look("r/core").shape).toBe("role-core");
    expect(look("r/lib").shape).toBe("role-library");
    expect(look("r/drv").shape).toBe("role-driver");
    expect(look("r/store").shape).toBe("role-storage");
    expect(look("r/core").params.n).toBeGreaterThan(0);
  });

  it("every new part builds on both layouts", () => {
    const build = buildContext(ctx.theme, "ground");
    for (const name of ["core", "library", "driver", "storage"]) {
      const circuit = shapes.get(`role-${name}`) as NodeShape;
      expect(circuit, name).toBeTruthy();
      expect(circuit.build({ color: "#3388ff", n: 4, links: 4, hot: 0.6 }, build).children.length, name).toBeGreaterThan(0);
      const factory = shapes.get(`frole-${name}`) as NodeShape;
      expect(factory, `frole-${name}`).toBeTruthy();
      expect(factory.build({ color: "#3388ff", n: 4, links: 4, hot: 0.6 }, build).children.length, `frole-${name}`).toBeGreaterThan(0);
    }
  });
});

describe("area floors and board dressing", () => {
  it("reads the floor from what stands on it", () => {
    const area = (child: Record<string, unknown>) => {
      const loaded = loadAtlas({
        atlas_version: "0.2.0",
        meta: { title: "one" },
        entities: [
          { id: "r", kind: "repository", name: "r" },
          { id: "r/p", kind: "package", parent: "r", name: "p" },
          { id: "r/p/c", kind: "module", parent: "r/p", name: "c", ...child },
        ],
      });
      if (!loaded.atlas) throw new Error(JSON.stringify(loaded.problems));
      const world = new World(ctx);
      world.addDoc(loaded.atlas);
      return { entity: world.entities.get("r/p")!, world };
    };
    const floor = (child: Record<string, unknown>) => {
      const made = area(child);
      return zonePattern(made.entity, made.world);
    };
    expect(floor({ tags: ["tests"] })).toBe("dots");
    expect(floor({ kind: "datastore" })).toBe("grid");
    expect(floor({ kind: "external_service" })).toBe("dashes");
    expect(floor({})).toBe("hatch");
  });

  it("adds a fiducial pair per corner the board keeps, and stitching to a pour", () => {
    const build = { ...buildContext(ctx.theme, "ground"), size: [20, 0.6, 10] as [number, number, number] };
    const plain = meshes((board as EnclosureShape).build({ color: FR4 }, build));
    const dressed = meshes((board as EnclosureShape).build({ color: FR4, fiducial: true }, build));
    expect(dressed).toBe(plain + 8);
    const area = { ...buildContext(ctx.theme, "ground"), size: [8, 0.1, 6] as [number, number, number] };
    const bare = meshes((zone as EnclosureShape).build({ color: "#2f6fd0", pour: true }, area));
    const stitched = meshes((zone as EnclosureShape).build({ color: "#2f6fd0", pour: true, stitch: true }, area));
    expect(stitched).toBe(bare + 1);
  });
});
