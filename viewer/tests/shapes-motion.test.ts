// Round 22 Phases F & G: Semantic hero wave 1, subtypes, link kinds, factory families, and one-shot cues.
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import { World } from "../src/atlas/world";
import type { Atlas, Entity, Relationship } from "../src/atlas/types";
import { FACTORY, PICKED as FACTORY_PICKED } from "../src/factory/knobs";
import { TWIN } from "../src/factory/roles";
import { buildContext, shapes, type NodeShape } from "../src/shapes";
import { compose } from "../src/view/compose";
import {
  dominantRelKind,
  HERO,
  HERO_PICKED,
  heroConcept,
  heroesOf,
  interfaceSubtype,
  linkTreatment,
  storeSubtype,
} from "../src/view/concepts";
import { CUE, CUE_PICKED, CueTracker } from "../src/view/cues";
import { initialState } from "../src/view/state";
import { openToLevel } from "../src/view/visible";
import { atlas, ctx as baseCtx } from "./helpers";

afterEach(() => {
  Object.assign(HERO, HERO_PICKED);
  Object.assign(CUE, CUE_PICKED);
  Object.assign(FACTORY, FACTORY_PICKED);
});

const makeWorld = (entities: Entity[], relationships: Relationship[] = []) => {
  const world = new World(baseCtx);
  world.addDoc({
    atlas_version: "0.2.0",
    meta: { title: "shapes-motion" },
    entities: entities as Atlas["entities"],
    relationships,
    groups: [],
  });
  return world;
};

describe("semantic concepts resolver (Phase F)", () => {
  it("classifies store engines and interface protocols from facts", () => {
    const world = makeWorld([
      { id: "sys", kind: "system", name: "sys" },
      { id: "s-pg", kind: "datastore", name: "db", parent: "sys", tech: ["PostgreSQL"] },
      { id: "s-kv", kind: "datastore", name: "cache", parent: "sys", tech: ["Redis"] },
      { id: "s-q", kind: "datastore", name: "broker", parent: "sys", tech: ["Kafka"] },
      { id: "s-es", kind: "datastore", name: "idx", parent: "sys", tech: ["Elasticsearch"] },
      { id: "s-vec", kind: "datastore", name: "vec", parent: "sys", tech: ["Qdrant"] },
      { id: "s-blob", kind: "datastore", name: "files", parent: "sys", tech: ["S3"] },
      { id: "s-gen", kind: "datastore", name: "plain", parent: "sys" },
      { id: "i-grpc", kind: "interface", name: "rpc", parent: "sys", attrs: { protocol: "grpc" } },
      { id: "i-mcp", kind: "interface", name: "tools", parent: "sys", tech: ["FastMCP"] },
      { id: "i-gql", kind: "interface", name: "gql", parent: "sys", attrs: { protocol: "graphql" } },
      { id: "i-ws", kind: "interface", name: "live", parent: "sys", attrs: { protocol: "websocket" } },
      { id: "i-gen", kind: "interface", name: "plain", parent: "sys" },
    ]);
    expect(storeSubtype(world.entities.get("s-pg")!)).toBe("relational");
    expect(storeSubtype(world.entities.get("s-kv")!)).toBe("kv");
    expect(storeSubtype(world.entities.get("s-q")!)).toBe("queue");
    expect(storeSubtype(world.entities.get("s-es")!)).toBe("search");
    expect(storeSubtype(world.entities.get("s-vec")!)).toBe("vector");
    expect(storeSubtype(world.entities.get("s-blob")!)).toBe("blob");
    expect(storeSubtype(world.entities.get("s-gen")!)).toBe("generic");

    expect(interfaceSubtype(world.entities.get("i-grpc")!)).toBe("grpc");
    expect(interfaceSubtype(world.entities.get("i-mcp")!)).toBe("mcp");
    expect(interfaceSubtype(world.entities.get("i-gql")!)).toBe("graphql");
    expect(interfaceSubtype(world.entities.get("i-ws")!)).toBe("websocket");
    expect(interfaceSubtype(world.entities.get("i-gen")!)).toBe("generic");
  });

  it("maps relationship kinds and dominant bundle kinds cleanly", () => {
    expect(linkTreatment("reads")).toEqual({ accent: "#38bdf8" });
    expect(linkTreatment("writes")).toEqual({ accent: "#f59e0b" });
    expect(linkTreatment("notifies")).toEqual({ accent: "#a78bfa", dashed: true, tote: true });
    expect(linkTreatment("verifies")).toEqual({ accent: "#4fd18b", dashed: true });
    expect(linkTreatment("generates")).toEqual({ accent: "#e3b341", dashed: true });
    expect(dominantRelKind([])).toBeUndefined();
    expect(
      dominantRelKind([
        { raw: { kind: "reads" } },
        { raw: { kind: "writes" } },
        { raw: { kind: "writes" } },
      ]),
    ).toBe("writes");
    expect(
      dominantRelKind([{ raw: { kind: "writes" } }, { raw: { kind: "reads" } }]),
    ).toBe("reads");
  });

  it("detects all 7 wave-1 hero concepts and enforces HERO.mode and HERO.max", () => {
    const world = makeWorld(
      [
        { id: "sys", kind: "system", name: "sys" },
        { id: "repo", kind: "repository", name: "repo", parent: "sys" },
        { id: "a", kind: "module", name: "planner", parent: "repo", tech: ["LangGraph"], layout: { importance: 0.9 } },
        { id: "m", kind: "external_service", name: "llm", parent: "repo", tech: ["OpenAI"], layout: { importance: 0.85 } },
        { id: "b", kind: "module", name: "bot", parent: "repo", tech: ["discord.py"], layout: { importance: 0.8 } },
        { id: "q", kind: "datastore", name: "events", parent: "repo", tech: ["Kafka"], layout: { importance: 0.82 } },
        { id: "g", kind: "module", name: "proxy", parent: "repo", tech: ["nginx"], layout: { importance: 0.78 } },
        { id: "p", kind: "module", name: "ext", parent: "repo", tags: ["role:plugin"], layout: { importance: 0.75 } },
        { id: "u", kind: "module", name: "sso", parent: "repo", tech: ["oauth2"], layout: { importance: 0.72 } },
      ],
      [
        { from: "a", to: "m", kind: "calls" },
        { from: "b", to: "a", kind: "calls" },
        { from: "g", to: "u", kind: "verifies" },
      ],
    );
    expect(heroConcept(world.entities.get("a")!)).toBe("agent");
    expect(heroConcept(world.entities.get("m")!)).toBe("model");
    expect(heroConcept(world.entities.get("b")!)).toBe("bot");
    expect(heroConcept(world.entities.get("q")!)).toBe("queue");
    expect(heroConcept(world.entities.get("g")!)).toBe("gateway");
    expect(heroConcept(world.entities.get("p")!)).toBe("plugin");
    expect(heroConcept(world.entities.get("u")!)).toBe("auth");

    HERO.mode = "off";
    expect(heroesOf(world).size).toBe(0);

    HERO.mode = "all";
    HERO.max = 4;
    expect(heroesOf(world).size).toBe(4);

    HERO.mode = "landmarks";
    HERO.max = 6;
    const picked = heroesOf(world);
    expect(picked.size).toBeGreaterThan(0);
    expect(picked.size).toBeLessThanOrEqual(6);
    expect(picked.get("a")).toBe("agent");
  });
});

describe("Wave 1 hero shapes, factory twins, machine families, and skin composition", () => {
  const build = buildContext(baseCtx.theme, "ground");
  const HERO_CONCEPTS = ["agent", "model", "bot", "queue", "gateway", "plugin", "auth"] as const;
  const params = { color: "#5aa9ff", opacity: 1, surface: "solid", size: 1, height: 1, w: 1.4, h: 0.9, d: 1.0 };

  it.each(HERO_CONCEPTS)("builds circuit role-%s and its factory twin within bounds", (name) => {
    expect(TWIN[`role-${name}`]).toBe(`frole-${name}`);
    for (const shapeName of [`role-${name}`, `frole-${name}`]) {
      const shape = shapes.get(shapeName) as NodeShape | undefined;
      expect(shape, shapeName).toBeDefined();
      const [w, h, d] = shape!.bounds(params);
      const built = shape!.build(params, build);
      built.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(built);
      expect(Math.max(-box.min.x, box.max.x)).toBeLessThanOrEqual(w / 2 + 0.15);
      expect(Math.max(-box.min.z, box.max.z)).toBeLessThanOrEqual(d / 2 + 0.15);
      expect(box.max.y - box.min.y).toBeLessThanOrEqual(h + 0.2);
    }
  });

  it("renders all 3 agent styles and distinct factory machine package families", () => {
    const countMeshes = (obj: THREE.Object3D): number => {
      let n = 0;
      obj.traverse((c) => {
        if ((c as THREE.Mesh).isMesh) {
          const g = (c as THREE.Mesh).geometry;
          n += g.attributes.position ? g.attributes.position.count : 1;
        }
      });
      return n;
    };
    const agent = shapes.get("role-agent") as NodeShape;
    const beamVerts = countMeshes(agent.build({ ...params, agentStyle: "beam" }, build));
    const visorVerts = countMeshes(agent.build({ ...params, agentStyle: "visor" }, build));
    const towerVerts = countMeshes(agent.build({ ...params, agentStyle: "tower" }, build));
    expect(towerVerts).not.toBe(beamVerts);
    expect(visorVerts).toBeGreaterThan(0);

    const machine = shapes.get("machine") as NodeShape;
    const vertsByFamily = ["sop", "gull", "qfn", "bga"].map((family) =>
      countMeshes(machine.build({ ...params, family }, build)),
    );
    expect(new Set(vertsByFamily).size).toBeGreaterThanOrEqual(3);
  });

  it("wires hero concepts, subtypes, and relKinds through circuit and factory skins", () => {
    const world = makeWorld(
      [
        { id: "sys", kind: "system", name: "sys" },
        { id: "repo", kind: "repository", name: "app", parent: "sys" },
        { id: "ag", kind: "module", name: "agent", parent: "repo", tags: ["role:agent"], layout: { importance: 0.95 } },
        { id: "llm", kind: "external_service", name: "openai", parent: "repo", tech: ["OpenAI"], layout: { importance: 0.9 } },
        { id: "kv", kind: "datastore", name: "redis", parent: "repo", tech: ["Redis"] },
        { id: "api", kind: "interface", name: "grpc-api", parent: "repo", attrs: { protocol: "grpc" } },
      ],
      [
        { from: "ag", to: "llm", kind: "calls" },
        { from: "ag", to: "kv", kind: "reads" },
        { from: "api", to: "ag", kind: "notifies" },
      ],
    );

    const circuit = compose(world, initialState({ open: openToLevel(world, 9), strategy: "circuit" }), { seed: 3, pinned: new Map() });
    const cNodes = new Map(circuit.nodes.map((n) => [n.id, n]));
    expect(cNodes.get("ag")?.look.shape).toBe("role-agent");
    expect(cNodes.get("llm")?.look.shape).toBe("role-model");
    expect(cNodes.get("kv")?.look.params.subtype).toBe("kv");
    expect(cNodes.get("api")?.look.params.subtype).toBe("grpc");
    expect(circuit.edges.some((e) => e.look.params.relKind === "reads" || e.look.params.relKind === "notifies")).toBe(true);

    const factory = compose(world, initialState({ open: openToLevel(world, 9), strategy: "factory" }), { seed: 3, pinned: new Map() });
    const fNodes = new Map(factory.nodes.map((n) => [n.id, n]));
    expect(fNodes.get("ag")?.look.shape).toBe("frole-agent");
    expect(fNodes.get("llm")?.look.shape).toBe("frole-model");
    expect(fNodes.get("kv")?.look.shape).toBe("racks");
    expect(factory.edges.some((e) => e.look.params.relKind === "reads" || e.look.params.relKind === "notifies")).toBe(true);
  });
});

describe("CueTracker one-shot timing (Phase G)", () => {
  it("reports progress inside active windows and idles at zero after expiry", () => {
    const tracker = new CueTracker();
    expect(tracker.active(0)).toBe(false);
    tracker.trigger("node-1", "hover", 1.0, 0.2);
    expect(tracker.active(1.0)).toBe(true);
    expect(tracker.phase("node-1", 1.1)?.kind).toBe("hover");
    expect(tracker.phase("node-1", 1.1)?.t).toBeCloseTo(0.5, 5);
    expect(tracker.phase("node-1", 1.25)).toBeNull();
    expect(tracker.active(1.25)).toBe(false);
    tracker.prune(1.25);
    expect(tracker.phase("node-1", 1.1)).toBeNull();

    tracker.triggerWave(["n1", "n2", "n3"], 2.0, 0.1, 0.2);
    expect(tracker.phase("n1", 2.1)?.kind).toBe("boot");
    expect(tracker.phase("n3", 2.1)).toBeNull();
    expect(tracker.phase("n3", 2.3)?.t).toBeCloseTo(0.5, 5);
    expect(tracker.active(2.5)).toBe(false);
  });
});

describe("heroes on the OpenTelemetry demo", () => {
  const otel = () => {
    const world = new World(baseCtx);
    world.addDoc(atlas("examples/otel-demo/otel-demo.atlas.json"));
    return world;
  };

  it("does not make a gateway of a web server that serves docs or images", () => {
    const world = otel();
    expect(heroConcept(world.entities.get("shop/telemetry/docs")!)).toBeNull();
    expect(heroConcept(world.entities.get("shop/edge/image-provider")!)).toBeNull();
    expect(heroConcept(world.entities.get("shop/edge/front-door")!)).toBe("gateway");
    expect(heroConcept(world.entities.get("shop/edge/proxy")!)).toBe("gateway");
  });

  it("draws the broker as the queue, not the code that publishes to it or the topic inside it", () => {
    const world = otel();
    expect(heroConcept(world.entities.get("shop/data/kafka")!)).toBe("queue");
    expect(heroConcept(world.entities.get("shop/services/checkout/kafka")!)).toBeNull();
    expect(heroConcept(world.entities.get("shop/data/kafka/orders")!)).toBeNull();
  });

  it("picks the agent and the model it calls", () => {
    const world = otel();
    const heroes = heroesOf(world);
    expect(heroes.get("shop/ai/agent")).toBe("agent");
    expect(heroes.get("shop/ai/llm")).toBe("model");
    expect([...heroes.values()].filter((c) => c === "gateway").length).toBeLessThanOrEqual(3);
  });
});
