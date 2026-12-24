import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAtlas } from "../src/atlas/load";
import { isBinding } from "../src/atlas/types";
import { CHILD_SEPARATOR } from "../src/atlas/world";
import { Cascade, readPath } from "../src/style/cascade";
import { resolveLooks } from "../src/style/looks";
import { bundleEdges } from "../src/view/edges";
import { computeVisible, defaultOpen, nearestVisible, reveal } from "../src/view/visible";
import { atlas, ctx, readJson, repo, tinyWorld } from "./helpers";

interface Golden {
  shape: string | null;
  params: Record<string, unknown>;
  expanded?: Golden;
}

// The cascade must agree with the Python reference implementation. The
// fixtures are written by `npm run gen` from `codeatlas resolve`.
describe("style cascade parity with Python", () => {
  for (const name of ["tiny", "mailer", "valid-base"]) {
    it(name, () => {
      const folder = name === "valid-base" ? "examples/invalid" : "examples/tiny";
      const doc = readJson(`${folder}/${name}.atlas.json`) as ReturnType<typeof atlas>;
      const golden = readJson(`viewer/tests/fixtures/${name}.resolved.json`) as {
        entities: Record<string, Golden>;
        relationships: Golden[];
        groups: Record<string, Golden>;
      };
      const raw = new Cascade(doc, ctx.vocab).resolveAll();
      const plain = (look: { shape: string | null; params: object; expanded?: { shape: string | null; params: object } }) => ({
        shape: look.shape,
        params: look.params,
        ...(look.expanded ? { expanded: { shape: look.expanded.shape, params: look.expanded.params } } : {}),
      });
      expect(Object.fromEntries([...raw.entities].map(([k, v]) => [k, plain(v)]))).toEqual(golden.entities);
      expect(raw.relationships.map(plain)).toEqual(golden.relationships);
      expect(Object.fromEntries([...raw.groups].map(([k, v]) => [k, plain(v)]))).toEqual(golden.groups);
    });
  }
});

describe("looks", () => {
  const doc = atlas("examples/tiny/tiny.atlas.json");
  const looks = resolveLooks(doc, ctx);

  it("evaluates every binding to a plain value", () => {
    for (const look of looks.entities.values()) {
      for (const value of Object.values(look.params)) expect(isBinding(value)).toBe(false);
    }
  });

  it("scales a metric into the rule's range, larger metric taller", () => {
    const height = (id: string) => looks.entities.get(id)!.params.height as number;
    expect(height("todo/server/store")).toBeGreaterThan(height("todo/server/mailer"));
    expect(height("todo/server/store")).toBeLessThanOrEqual(4);
    expect(height("todo/server/mailer")).toBeGreaterThanOrEqual(0.5);
  });

  it("turns colour tokens into hex, honouring the atlas's overrides elsewhere", () => {
    expect(looks.entities.get("todo/db")!.params.color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("gives every entity an enclosure for when it is open", () => {
    expect(looks.entities.get("todo/server")!.expanded.shape).toBe("plate");
    expect(looks.entities.get("todo/server")!.expanded.params.padding).toBe(1);
  });

  it("falls back when the viewer has no builder for a shape", () => {
    const none = resolveLooks(doc, { ...ctx, hasBuilder: (n) => n === "block" || n === "line" || n === "plate" });
    expect(none.entities.get("todo/db")!.shape).toBe("block");
    expect(none.entities.get("todo/db")!.requested).toBe("drum");
  });

  it("reads binding paths safely", () => {
    expect(readPath({ metrics: { loc: 3 } }, "metrics.loc")).toBe(3);
    expect(readPath({ tech: ["a"] }, "tech.0")).toBe("a");
    expect(readPath({ tech: ["a"] }, "tech.4")).toBeNull();
    expect(readPath({}, "constructor.name")).toBeNull();
  });
});

describe("loading", () => {
  const folder = resolve(repo, "examples/invalid");
  // E001 is a file that is not JSON. The loader takes an already parsed value, so it is skipped.
  const files = readdirSync(folder).filter((f) => f.endsWith(".atlas.json") && !f.startsWith("E001"));

  it("never throws on the invalid fixtures, and explains structural errors", () => {
    for (const file of files) {
      const loaded = loadAtlas(readJson(`examples/invalid/${file}`));
      if (file.startsWith("E100") || file.startsWith("E101")) {
        expect(loaded.atlas, file).toBeNull();
        expect(loaded.problems.length, file).toBeGreaterThan(0);
      }
    }
  });

  it("reads every 0.x format up to its own and refuses a newer one", () => {
    const base = readJson("examples/invalid/valid-base.atlas.json") as Record<string, unknown>;
    for (const version of ["0.1.0", "0.1.7", "0.2.0"]) {
      expect(loadAtlas({ ...base, atlas_version: version }).atlas, version).not.toBeNull();
    }
    for (const version of ["0.0.1", "0.3.0", "1.0.0"]) {
      expect(loadAtlas({ ...base, atlas_version: version }).atlas, version).toBeNull();
    }
  });

  it("reads a later patch of its format, and says what it left out", () => {
    const doc = structuredClone(readJson("examples/tiny/tiny.atlas.json")) as Record<string, unknown> & { entities: Record<string, unknown>[]; stories: { beats: Record<string, unknown>[] }[] };
    const plain = loadAtlas(doc).atlas!;
    doc.mood = "calm";
    doc.entities[1]!.weather = { now: "rain" };
    doc.stories[0]!.beats[0]!.mood = "calm";
    const later = loadAtlas({ ...doc, atlas_version: "0.2.99" });
    expect(later.problems.map((p) => p.code)).toEqual(["W104"]);
    expect(later.problems[0]!.message).toContain("mood (2 times), weather (1 time)");
    expect({ ...later.atlas, atlas_version: null }).toEqual({ ...plain, atlas_version: null });
    // In a format this viewer knows, the same field is a typo.
    expect(loadAtlas(doc).problems.every((p) => p.code === "E100")).toBe(true);
  });

  it("says only that the format is newer when it cannot read it", () => {
    const base = readJson("examples/invalid/valid-base.atlas.json") as Record<string, unknown>;
    expect(loadAtlas({ ...base, atlas_version: "0.3.0", mood: 1 }).problems.map((p) => p.code)).toEqual(["E101"]);
  });

  it("repairs dangling references instead of failing", () => {
    for (const file of files.filter((f) => /^E20[2-9]|^E210/.test(f))) {
      const loaded = loadAtlas(readJson(`examples/invalid/${file}`));
      expect(loaded.atlas, file).not.toBeNull();
    }
    const cycle = loadAtlas(readJson("examples/invalid/E203-parent-cycle.atlas.json"));
    expect(cycle.problems.some((p) => p.message.includes("cycle"))).toBe(true);
  });

  it("does not modify its input", () => {
    const value = readJson("examples/invalid/E204-unknown-relationship-end.atlas.json");
    const before = JSON.stringify(value);
    loadAtlas(value);
    expect(JSON.stringify(value)).toBe(before);
  });
});

describe("world, level of detail and edges", () => {
  it("shows only roots until something is opened", () => {
    const world = tinyWorld();
    const visible = computeVisible(world, new Set(), null);
    expect([...visible.keys()]).toEqual(["todo"]);
  });

  it("opens a small atlas fully by default", () => {
    const world = tinyWorld();
    const visible = computeVisible(world, defaultOpen(world), null);
    expect(visible.size).toBe(world.entities.size);
  });

  it("hides tiers below the cap, whatever is open", () => {
    const world = tinyWorld();
    const visible = computeVisible(world, defaultOpen(world), 3);
    expect(visible.has("todo/server/service/add")).toBe(false);
    expect(visible.get("todo/server/service")!.expanded).toBe(false);
  });

  it("lifts relationships to visible ancestors and bundles them", () => {
    const world = tinyWorld();
    const open = new Set(["todo"]);
    const visible = computeVisible(world, open, null);
    expect(nearestVisible(world, visible, "todo/server/store")).toBe("todo/server");
    const bundles = bundleEdges(world, visible);
    for (const b of bundles) {
      expect(visible.has(b.a) && visible.has(b.b)).toBe(true);
      expect(b.a).not.toBe(b.b);
    }
    const writes = bundles.find((b) => b.a === "todo/server" && b.b === "todo/db" && b.kind === "writes");
    expect(writes).toBeDefined();
    // Fully open, nothing is bundled away.
    const all = bundleEdges(world, computeVisible(world, defaultOpen(world), null));
    expect(all.reduce((n, b) => n + b.rels.length, 0)).toBeGreaterThanOrEqual(
      bundles.reduce((n, b) => n + b.rels.length, 0),
    );
  });

  it("reveals an entity by opening its ancestors", () => {
    const world = tinyWorld();
    const open = reveal(world, new Set(), "todo/server/store/sqlite");
    expect(computeVisible(world, open, null).has("todo/server/store/sqlite")).toBe(true);
  });

  it("merges a child atlas under the linking entity with namespaced ids", () => {
    const world = tinyWorld();
    const before = world.entities.size;
    const child = atlas("examples/tiny/mailer.atlas.json");
    world.addDoc(child, { under: "todo/server/mailer" });
    expect(world.entities.size).toBe(before + child.entities.length);
    const prefix = `todo/server/mailer${CHILD_SEPARATOR}`;
    const added = [...world.entities.keys()].filter((id) => id.startsWith(prefix));
    expect(added.length).toBe(child.entities.length);
    expect(world.entities.get("todo/server/mailer")!.children.length).toBeGreaterThan(0);
    for (const id of world.entities.get("todo/server/mailer")!.children) {
      expect(world.entities.get(id)!.parent).toBe("todo/server/mailer");
    }
    expect(world.loadedChildren.has("todo/server/mailer")).toBe(true);
  });
});
