// Round 22 Phase H: Question-led viewpoints, channel budget, URL aliases, sensitivity rank, shape key, and panel "why" line.
import { describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import "../src/layout/strategies";
import "../src/team";
import { World } from "../src/atlas/world";
import { applyLens, forgetLens, VIEWPOINTS } from "../src/team/lens";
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
  it("exposes question-led primary viewpoints and preserves sizeBy under applyLens", () => {
    expect(Object.keys(VIEWPOINTS)).toEqual(
      expect.arrayContaining(["newcomer", "programmer", "designer", "qa", "ops", "security", "product", "data"]),
    );
    const world = tinyWorld();
    const { api, store } = fakeApi(world);
    for (const id of Object.keys(VIEWPOINTS)) {
      applyLens(api, id);
      expect(store.state.sizeBy).toBe("notes");
    }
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
    const entries = shapeKeyEntries(frame, "circuit", false);
    const families = new Set(entries.map((e) => e.family));
    expect(families.has("hero-agent")).toBe(true);
    expect(families.has("store")).toBe(true);
    expect(families.has("gate")).toBe(true);
    // Should never list shapes absent from this frame.
    expect(families.has("external")).toBe(false);

    const whyDb = explainLook(world.entities.get("db")!, world, frame, "circuit", "atlas", false);
    expect(whyDb.shape).toContain("relational database");
    expect(whyDb.colour).toContain("Atlas colour");

    const whyColored = explainLook(world.entities.get("db")!, world, frame, "circuit", "fan_in", false);
    expect(whyColored.colour).toBe("Links in: 1");
  });
});
