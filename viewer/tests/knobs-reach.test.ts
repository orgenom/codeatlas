// Four settings drew the same picture on every situation of the smart tuner (round 22). Each reaches a map the
// tuner did not show: these tests keep a map each one changes, so none can go quietly dead.
import { afterEach, describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import "../src/team";
import type { Atlas } from "../src/atlas/types";
import { loadAtlas } from "../src/atlas/load";
import { World } from "../src/atlas/world";
import { CHASSIS } from "../src/circuit/chassis";
import { layoutSmall } from "../src/circuit/footprint";
import { SMALL, SMALL_DEFAULT } from "../src/circuit/small";
import { strategies } from "../src/layout/types";
import { lensesOf, unanswered } from "../src/team/lens";
import type { Api } from "../src/ui/api";
import { compose } from "../src/view/compose";
import { frameSignature } from "../src/view/signature";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { Vocab } from "../src/vocab/vocab";
import { atlas, ctx, tinyWorld } from "./helpers";

const CHASSIS_SIDE = CHASSIS.side;

// A map whose parts have outgrown the columns is placed by circuit/small.ts and circuit/chassis.ts: here, every map.
strategies.register("outgrown", { ...strategies.get("circuit")!, layout: (input) => layoutSmall(input) });

/** The OpenTelemetry demo, with the container archetypes `codeatlas assemble` gives it today (the shipped copy predates them). */
function otel(archetypes = false): Atlas {
  const doc = atlas("examples/otel-demo/otel-demo.atlas.json");
  if (archetypes) {
    const labels: Record<string, string> = { shop: "block", "shop/people": "grid", "shop/ai": "strip" };
    for (const e of doc.entities) if (labels[e.id]) e.layout = { ...(e.layout ?? {}), archetype: labels[e.id] as never };
  }
  return doc;
}

/** Four repositories on one system, a person and an outside service: boards on a chassis. */
function system(): Atlas {
  const entities: Record<string, unknown>[] = [
    { id: "sys", kind: "system", name: "Sys", summary: "A system." },
    { id: "user", kind: "actor", name: "User", parent: "sys", summary: "A user." },
  ];
  const relationships: Record<string, unknown>[] = [];
  for (const repo of ["web", "api", "jobs", "pay"]) {
    entities.push({ id: repo, kind: "repository", name: repo, parent: "sys", summary: "A repository." });
    for (let i = 0; i < 4; i++) entities.push({ id: `${repo}/m${i}`, kind: "module", name: `${repo}${i}`, parent: repo, summary: "A module." });
  }
  entities.push({ id: "pay/stripe", kind: "external_service", name: "Stripe", parent: "pay", summary: "Payments." });
  entities.push({ id: "web/entry", kind: "interface", name: "Entry", parent: "web", summary: "The way in.", tags: ["entry-point"] });
  const pairs = [["user", "web/entry"], ["web/entry", "web/m0"], ["web/m0", "api/m0"], ["api/m0", "api/m1"], ["api/m1", "jobs/m0"], ["jobs/m0", "pay/m0"], ["pay/m0", "pay/stripe"], ["api/m2", "pay/m1"], ["web/m1", "api/m2"], ["jobs/m1", "api/m3"], ["pay/m2", "jobs/m2"]];
  for (const [from, to] of pairs) relationships.push({ from, to, kind: "calls" });
  const loaded = loadAtlas({ atlas_version: "0.2.0", meta: { title: "system" }, sources: [], entities, relationships });
  if (!loaded.atlas) throw new Error(JSON.stringify(loaded.problems));
  return loaded.atlas;
}

function signature(doc: Atlas, strategy: string, level = 2): string {
  const world = new World(ctx);
  world.addDoc(doc);
  return frameSignature(compose(world, initialState({ open: openToLevel(world, level), strategy }), { seed: 7, pinned: new Map() })).all;
}

function changes(doc: Atlas, strategy: string, set: () => void): boolean {
  const before = signature(doc, strategy);
  set();
  return signature(doc, strategy) !== before;
}

afterEach(() => {
  Object.assign(SMALL, SMALL_DEFAULT);
  CHASSIS.side = CHASSIS_SIDE;
});

describe("settings that only some maps reach", () => {
  it("chassis.side moves boards on a map of several repositories", () => {
    const doc = system();
    expect(changes(doc, "factory", () => (CHASSIS.side = 0))).toBe(true);
    // One repository has no chassis: nothing to move.
    expect(changes(otel(), "factory", () => (CHASSIS.side = 0))).toBe(false);
  });

  it("bandGuard reshapes the factory's OpenTelemetry floor", () => {
    expect(changes(otel(), "factory", () => (SMALL.bandGuard = !SMALL_DEFAULT.bandGuard))).toBe(true);
  });

  it("blockAtRoots reaches a repository that assemble calls a tangle", () => {
    expect(changes(otel(true), "outgrown", () => (SMALL.blockAtRoots = !SMALL_DEFAULT.blockAtRoots))).toBe(true);
    // Without the archetype there is nothing for it to allow.
    expect(changes(otel(false), "outgrown", () => (SMALL.blockAtRoots = !SMALL_DEFAULT.blockAtRoots))).toBe(false);
  });

  it("ui.unavailable has a viewpoint to grey on the shipped maps", () => {
    for (const world of [tinyWorld(), (() => { const w = new World(ctx); w.addDoc(otel()); return w; })()]) {
      const lenses = lensesOf({ world, vocab: Vocab.core() } as unknown as Api);
      expect(unanswered(world, lenses.get("qa")!)).toMatch(/tests/);
    }
  });
});
