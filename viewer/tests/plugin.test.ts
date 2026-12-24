// The plugin API: every registry the core uses is reachable from a plugin, and
// the worked example in examples/plugin registers a shape, a facet, a layer and
// describers that obey the same rules as the core's own.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import * as THREE from "three";
import { beforeAll, describe, expect, it } from "vitest";
import "../src/layout/strategies";
import "../src/structures";
import "../src/xray";
import { World } from "../src/atlas/world";
import { registerPlugin, viewer } from "../src/plugin";
import { Registry } from "../src/registry";
import { audit } from "../src/scene/dataref";
import { ExtrasLayer } from "../src/scene/extrasLayer";
import type { Api } from "../src/ui/api";
import { describer } from "../src/ui/describe";
import { compose } from "../src/view/compose";
import { encode, facetNames } from "../src/view/facets";
import { initialState, type Selection } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { atlas, ctx, repo, tinyWorld } from "./helpers";

const src = resolve(import.meta.dirname, "../src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? sourceFiles(join(dir, d.name)) : d.name.endsWith(".ts") ? [join(dir, d.name)] : []));
}

/** Registries a plugin is not meant to reach, and why. Everything else must be on the API. */
const NOT_FOR_PLUGINS: Record<string, string> = {
  "proposals/registry.ts:proposals": "Candidate core shapes for the gallery's proposals view only, kept out of the runtime on purpose (docs/notes/shape-generation.md).",
};

describe("the plugin API", () => {
  it("reaches every registry in the viewer, as the same object the core registers into", async () => {
    const exposed = new Set<unknown>(Object.values(viewer).filter((v) => v instanceof Registry));
    const found: string[] = [];
    for (const file of sourceFiles(src)) {
      for (const [, name] of readFileSync(file, "utf8").matchAll(/export const (\w+) = new Registry/g)) {
        const module = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
        found.push(name!);
        if (`${relative(src, file).replaceAll("\\", "/")}:${name}` in NOT_FOR_PLUGINS) continue;
        expect(exposed.has(module[name!]), `${relative(src, file)}: ${name} is not on the plugin API`).toBe(true);
      }
    }
    const all = ["shapes", "surfaces", "animations", "scales", "strategies", "routers", "cameras", "themes", "panelSections", "settings", "skins", "layers", "facets", "describers"];
    expect(found.sort()).toEqual(expect.arrayContaining(all.sort()));
    expect(viewer.apiVersion).toBe(2);
  });

  it("keeps a version 1 plugin working, and refuses one written for a newer viewer by name", async () => {
    let seen: unknown = null;
    await registerPlugin({ register: (v) => void (seen = v.shapes) });
    expect(seen).toBe(viewer.shapes);
    await expect(registerPlugin({ apiVersion: 3, register: () => {} })).rejects.toThrow(/needs plugin API version 3/);
    await expect(registerPlugin({ apiVersion: "2", register: () => {} })).rejects.toThrow(/not a whole number/);
    await expect(registerPlugin({})).rejects.toThrow(/register\(viewer\)/);
  });
});

describe("an opened part's pieces", () => {
  it("can be spread, changed in one place and registered for a layout", () => {
    const stock = viewer.xrayStyles.get("factory")!;
    const dress = { ...viewer.xray.factory, tie: viewer.xray.circuit.tie };
    viewer.xrayStyles.register("factory", (ctx, id, floors) => viewer.xray.liftedCard(ctx, id, floors, dress));
    try {
      const world = tinyWorld();
      const id = [...world.entities.values()].find((e) => !e.children.length)!.id;
      const keys = compose(world, initialState({ open: openToLevel(world, 9), strategy: "factory", xray: id }), { seed: 7, pinned: new Map() }).extras.map((e) => e.key);
      expect(keys).toContain(`xray:${id}:tray`);
      expect(keys.some((k) => k.includes(":tie:arm:")), "no scissor lift").toBe(false);
    } finally {
      viewer.xrayStyles.register("factory", stock);
    }
  });
});

describe("the neon example plugin", () => {
  let world: World;

  beforeAll(async () => {
    const neon = (await import(pathToFileURL(resolve(repo, "examples/plugin/spire.plugin.js")).href)) as Parameters<typeof registerPlugin>[0];
    expect(neon.apiVersion).toBe(2);
    await registerPlugin(neon);
    world = new World(ctx);
    world.addDoc(atlas("examples/plugin/neon.atlas.json"));
  });

  const frameOf = (open: number, patch: Parameters<typeof initialState>[0] = {}) =>
    compose(world, initialState({ open: openToLevel(world, open), show: new Set(["neon:glow"]), ...patch }), { seed: 7, pinned: new Map() });

  /** Just enough of the app for a describer to answer. */
  function apiFor(selected: Selection[]): Api {
    return { world, select: (s: Selection) => selected.push(s), frame: () => null } as unknown as Api;
  }

  it("registers its shape, facet, layer and describer in the core's registries", () => {
    expect(viewer.shapes.has("neon:spire")).toBe(true);
    expect(viewer.layers.get("neon:glow")!.available(world)).toBe(true);
    expect(facetNames(world)).toContain("neon:shaders");
    expect(viewer.describers.has("neon:beam")).toBe(true);
  });

  it("offers its facet for height like any other", () => {
    const encoding = encode(world, { colorBy: "atlas", sizeBy: "neon:shaders", baseBy: "atlas" });
    expect(encoding.channels("renderer").find((c) => c.channel === "height")?.value).toBe("2 shaders");
  });

  it("draws a beam over each shader, or one over the closed box that holds them, only when switched on", () => {
    const open = frameOf(9);
    const beams = open.extras.filter((e) => e.ref.type === "neon:beam");
    expect(beams.map((b) => b.ref.id).sort()).toEqual(["renderer/bloom", "renderer/tonemap"]);
    const closed = frameOf(0).extras.filter((e) => e.ref.type === "neon:beam");
    expect(closed.map((b) => b.ref.id)).toEqual(["renderer"]);
    expect(frameOf(9, { show: new Set() }).extras.filter((e) => e.ref.type === "neon:beam")).toEqual([]);
  });

  it("draws nothing inert: every mesh is tagged, and every part has a describer with something to say", () => {
    for (const level of [0, 9]) {
      const frame = frameOf(level);
      const beams = frame.extras.filter((e) => e.ref.type === "neon:beam");
      expect(beams.length).toBeGreaterThan(0);
      const layer = new ExtrasLayer();
      layer.update(beams, { reduced: true } as never);
      expect(audit(new THREE.Group().add(layer.object))).toEqual([]);
      for (const beam of beams) {
        const answer = describer(beam.ref);
        expect(answer, JSON.stringify(beam.ref)).toBeDefined();
        const card = answer!.card(beam.ref, apiFor([]));
        expect(card?.title).toBe(world.entities.get(beam.ref.id)!.raw.name);
        expect(card?.rows?.[0]?.value).toMatch(/lines$/);
        const selected: Selection[] = [];
        answer!.click(beam.ref, apiFor(selected));
        expect(selected).toEqual([{ type: "entity", id: beam.ref.id }]);
      }
    }
  });

  it("adds a row to the core's own card for a thing that holds shaders", () => {
    const card = describer({ type: "entity", id: "renderer" })!.card({ type: "entity", id: "renderer" }, apiFor([]));
    expect(card?.rows).toContainEqual({ label: "Shaders inside", value: "2" });
  });
});
