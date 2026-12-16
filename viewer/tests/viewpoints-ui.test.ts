// Round 22 Phase H: Question-led viewpoints, channel budget, URL aliases, sensitivity rank, shape key, and panel "why" line.
import { describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import "../src/layout/strategies";
import "../src/team";
import { World } from "../src/atlas/world";
import { applyLens, forgetLens, knowLenses, lensesOf, unanswered } from "../src/team/lens";
import { canonicalLens } from "../src/team/lensAlias";
import { emphasisHooks } from "../src/view/compose";
import type { Api } from "../src/ui/api";
import { explainLook, shapeKeyEntries } from "../src/ui/key";
import { compose } from "../src/view/compose";
import { encode, facet } from "../src/view/facets";
import { initialState, Store } from "../src/view/state";
import { decodeView } from "../src/view/url";
import { openToLevel } from "../src/view/visible";
import { Vocab } from "../src/vocab/vocab";
import { ctx, tinyWorld } from "./helpers";

function fakeApi(world: World) {
  const store = new Store(initialState({ open: openToLevel(world, 9), sizeBy: "notes" }));
  const api = {
    world,
    store,
    vocab: Vocab.core(),
    notify: () => undefined,
    explodeTo: (level: number) => {
      store.set({ open: openToLevel(world, level), tierCap: null });
      store.flush();
    },
    reveal: () => undefined,
  } as unknown as Api;
  forgetLens();
  return { api, store };
}

describe("viewpoints, channel budget, and URL aliases (Phase H)", () => {
  it("ships seven question-led viewpoints and never changes sizes", () => {
    const world = tinyWorld();
    const { api, store } = fakeApi(world);
    const ids = [...Vocab.core().lenses().keys()].sort();
    expect(ids).toEqual(["data", "designer", "newcomer", "ops", "programmer", "qa", "security"]);
    for (const lens of Vocab.core().lenses().values()) expect(lens.summary).toMatch(/\?/);
    for (const id of ids) {
      applyLens(api, id);
      expect(store.state.sizeBy).toBe("notes");
    }
  });

  it("folds the old job-title lenses into the viewpoint each joined", () => {
    expect(canonicalLens("lead")).toBe("programmer");
    expect(canonicalLens("artist")).toBe("designer");
    expect(canonicalLens("product")).toBe("newcomer");
    expect(canonicalLens("ops")).toBe("ops");
    const world = tinyWorld();
    const { api, store } = fakeApi(world);
    applyLens(api, "support");
    expect(store.state.role).toBe("newcomer");
  });

  it("stresses the links and names a viewpoint asks about, and nothing else", () => {
    const world = tinyWorld();
    const { api, store } = fakeApi(world);
    knowLenses(api);
    applyLens(api, "ops");
    const emphasis = emphasisHooks.map((hook) => hook(world, store.state)).find(Boolean)!;
    expect(emphasis.link("calls")).toBe("bright");
    expect(emphasis.link("depends_on")).toBe("dim");
    for (const id of emphasis.named) expect(["datastore", "external_service", "interface"]).toContain(world.entities.get(id)!.raw.kind);
    applyLens(api, null);
    expect(emphasisHooks.map((hook) => hook(world, store.state)).find(Boolean)).toBeUndefined();
  });

  it("says why a viewpoint has nothing to show on a map", () => {
    const world = new World(ctx);
    world.addDoc({
      atlas_version: "0.2.0",
      meta: { title: "bare" },
      entities: [
        { id: "sys", kind: "system", name: "sys" },
        { id: "a", kind: "module", name: "a", parent: "sys" },
      ],
      relationships: [],
    });
    const { api } = fakeApi(world);
    const lenses = lensesOf(api);
    expect(unanswered(world, lenses.get("data")!)).toBe("This map has no datastores.");
    expect(unanswered(world, lenses.get("security")!)).toBe("No sensitive data is marked in this map.");
  });

  it("decodes viewpoint= and bounds= URL aliases while keeping role= and lens=", () => {
    const a = decodeView("#viewpoint=security&bounds=network,process");
    expect(a.role).toBe("security");
    expect([...(a.lenses ?? [])]).toEqual(["network", "process"]);
    const b = decodeView("#role=ops&lens=container");
    expect(b.role).toBe("ops");
    expect([...(b.lenses ?? [])]).toEqual(["container"]);
  });

  it("orders sensitivity categories by severity rank rather than entity count", () => {
    const world = new World(ctx);
    world.addDoc({
      atlas_version: "0.2.0",
      meta: { title: "sens-test" },
      entities: [
        { id: "sys", kind: "system", name: "sys" },
        { id: "s1", kind: "module", name: "keys", parent: "sys", tags: ["secret"] },
        { id: "p1", kind: "module", name: "telemetry1", parent: "sys", tags: ["telemetry"] },
        { id: "p2", kind: "module", name: "telemetry2", parent: "sys", tags: ["telemetry"] },
        { id: "p3", kind: "module", name: "telemetry3", parent: "sys", tags: ["telemetry"] },
      ],
      relationships: [],
    });
    const enc = encode(world, { colorBy: "sensitivity", sizeBy: "atlas", baseBy: "atlas" });
    expect(enc.legend?.kind).toBe("category");
    if (enc.legend?.kind === "category") {
      // `secret` has higher rank than `telemetry`, even though `telemetry` appears 3x vs 1x.
      expect(enc.legend.entries[0]!.value).toBe("secret");
      expect(enc.legend.entries[0]!.color).toBe(ctx.theme.tokens.bad);
    }
    expect(facet(world, "sensitivity")?.sourceLine?.(world)).toContain("Sensitivity");
    const tw = tinyWorld();
    expect(facet(tw, "owner")?.sourceLine?.(tw)).toContain("Team");
  });

  it("builds a map-honest shape key and two-clause panel explanation", () => {
    const world = new World(ctx);
    world.addDoc({
      atlas_version: "0.2.0",
      meta: { title: "key-test" },
      entities: [
        { id: "sys", kind: "system", name: "sys" },
        { id: "repo", kind: "repository", name: "app", parent: "sys" },
        { id: "ag", kind: "module", name: "agent", parent: "repo", tags: ["role:agent"], layout: { importance: 0.9 } },
        { id: "db", kind: "datastore", name: "pg", parent: "repo", tech: ["PostgreSQL"] },
        { id: "gw", kind: "interface", name: "api", parent: "repo", attrs: { protocol: "grpc" } },
      ],
      relationships: [
        { from: "gw", to: "ag", kind: "calls" },
        { from: "ag", to: "db", kind: "reads" },
      ],
    });
    const frame = compose(world, initialState({ open: openToLevel(world, 9), strategy: "circuit" }), { seed: 3, pinned: new Map() });
    const entries = shapeKeyEntries(frame, "circuit");
    const families = new Set(entries.map((e) => e.family));
    expect(families.has("hero-agent")).toBe(true);
    expect(families.has("store")).toBe(true);
    expect(families.has("gate")).toBe(true);
    // Never a row for a shape this frame does not draw, and every row counts what is drawn.
    expect(families.has("external")).toBe(false);
    const drawnShapes = new Set(frame.nodes.map((n) => n.look.shape));
    const floors = new Set(frame.enclosures.map((e) => String(e.look.params.floor ?? "")));
    for (const e of entries) {
      expect(e.tier === "floor" ? floors.has(e.shape) : drawnShapes.has(e.shape)).toBe(true);
      expect(e.count).toBeGreaterThan(0);
      expect(e.glyph).not.toMatch(/^#/);
    }
    const drawnTotal = frame.nodes.filter((n) => entries.some((e) => e.shape === n.look.shape)).length;
    expect(entries.filter((e) => e.tier !== "floor").reduce((n, e) => n + e.count, 0)).toBeGreaterThanOrEqual(drawnTotal);
    // What a viewpoint asks about comes first.
    const asked = shapeKeyEntries(frame, "circuit", true, new Set(["db"]));
    expect(asked[0]!.family).toBe("store");

    const whyDb = explainLook(world.entities.get("db")!, world, frame, "circuit", "atlas");
    expect(whyDb.shape).toBe("Drawn as a database: where data is kept");
    expect(whyDb.colour).toBe("Colour: the colour for a datastore");

    const whyColored = explainLook(world.entities.get("db")!, world, frame, "circuit", "fan_in");
    expect(whyColored.colour).toMatch(/^Links in: 1(, .+)?$/);
    // No jargon from the old line.
    for (const line of [whyDb.shape, whyDb.colour]) expect(line).not.toMatch(/Atlas colour|IC package|SMD|lens/i);
  });
});
