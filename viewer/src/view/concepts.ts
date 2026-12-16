// Shared fact-to-concept resolver and knobs read by both Circuit and Factory skins.
// Every variant and hero choice comes from explicit tags, attrs, relationship kinds, or
// unambiguous technology markers — never from arbitrary guesses or name hashes.
import type { EntityNode, World } from "../atlas/world";
import { knobs } from "../knobs";
import { rankLandmarks, type LandmarkFacts } from "./landmarks";

export type HeroConcept = "agent" | "model" | "bot" | "queue" | "gateway" | "plugin" | "auth";
export type StoreSubtype = "relational" | "kv" | "queue" | "search" | "vector" | "blob" | "generic";
export type InterfaceSubtype =
  | "http"
  | "grpc"
  | "graphql"
  | "websocket"
  | "cli"
  | "mcp"
  | "queue"
  | "generic";

export const HERO_SUGGESTED = {
  /** Which entities may upgrade to hero silhouettes: off, top landmarks only, or all matches. */
  mode: "landmarks" as "off" | "landmarks" | "all",
  /** Maximum heroes shown per map (inside the landmark budget). */
  max: 6,
  /** Reflect relationship kinds (`reads`, `writes`, `notifies`, `verifies`, `generates`) on traces and belts. */
  linkKinds: true,
  /** Show store engines, interface protocols, chip balance, and factory machine family subtypes. */
  subtypes: true,
  /** Hero design for AI agents: BEAM legs, visor dome, dual-rack tower, or one of the further designs in shapes/heroStyles.ts. */
  /** Mechs first (round 22 review: "make an AI agent more into an actual mech robot"). */
  agentStyle: "mech" as "beam" | "visor" | "tower" | "mech" | "assault" | "walker" | "frame" | "tank" | "spider" | "drone" | "sentinel" | "arm" | "rover",
  /** Design for a model: today's jar or a further design (shapes/heroStyles.ts). */
  modelStyle: "today" as "today" | "brain" | "monolith" | "tensor" | "reactor" | "crystal",
  /** A mech with a speech bubble by default (round 22 review). */
  botStyle: "talk-mech" as "today" | "talk-mech" | "talk-assault" | "talk-walker" | "talk-frame" | "talk-tank" | "speech" | "dish" | "terminal" | "antenna" | "puck",
  queueStyle: "today" as "today" | "tube" | "conveyor" | "stack" | "ring" | "hopper",
  gatewayStyle: "today" as "today" | "arch" | "turnstile" | "portcullis" | "valve" | "router",
  pluginStyle: "today" as "today" | "puzzle" | "socket" | "dock" | "brick" | "stick",
  authStyle: "today" as "today" | "padlock" | "vault" | "keycard" | "shield" | "print",
};
export type HeroKnobs = typeof HERO_SUGGESTED;

export const HERO_TODAY: HeroKnobs = {
  mode: "off",
  max: 6,
  linkKinds: false,
  subtypes: false,
  agentStyle: "beam",
  modelStyle: "today",
  botStyle: "today",
  queueStyle: "today",
  gatewayStyle: "today",
  pluginStyle: "today",
  authStyle: "today",
};

/** The review's picks on the smart tuner (2026-12-16): the humanoid frame mech, and the same frame with a speech bubble for chat bots. */
export const HERO_PICKED: HeroKnobs = { ...HERO_SUGGESTED, mode: "all", max: 12, agentStyle: "frame", botStyle: "talk-frame", modelStyle: "brain", queueStyle: "conveyor", gatewayStyle: "turnstile", pluginStyle: "dock", authStyle: "padlock" };
export const HERO: HeroKnobs = { ...HERO_PICKED };

knobs.register("heroes", HERO as unknown as Record<string, unknown>);

const bagOf = (entity: EntityNode): Set<string> => {
  const out = new Set<string>();
  for (const t of entity.raw.tech ?? []) out.add(t.toLowerCase());
  for (const t of entity.raw.tags ?? []) out.add(t.toLowerCase());
  const attrs = (entity.raw as { attrs?: Record<string, unknown> }).attrs ?? {};
  for (const key of ["engine", "family", "protocol", "provider"]) {
    const val = attrs[key];
    if (typeof val === "string" && val.trim()) out.add(val.trim().toLowerCase());
  }
  return out;
};

const ENGINE_SUBTYPE: Record<string, StoreSubtype> = {
  postgresql: "relational",
  postgres: "relational",
  mysql: "relational",
  mariadb: "relational",
  sqlite: "relational",
  sqlserver: "relational",
  cockroachdb: "relational",
  duckdb: "relational",
  relational: "relational",
  redis: "kv",
  valkey: "kv",
  memcached: "kv",
  etcd: "kv",
  kv: "kv",
  kafka: "queue",
  rabbitmq: "queue",
  nats: "queue",
  pulsar: "queue",
  sqs: "queue",
  queue: "queue",
  elasticsearch: "search",
  opensearch: "search",
  meilisearch: "search",
  typesense: "search",
  solr: "search",
  search: "search",
  qdrant: "vector",
  weaviate: "vector",
  chroma: "vector",
  milvus: "vector",
  pinecone: "vector",
  pgvector: "vector",
  vector: "vector",
  s3: "blob",
  gcs: "blob",
  minio: "blob",
  filesystem: "blob",
  blob: "blob",
};

export function storeSubtype(entity: EntityNode): StoreSubtype {
  const attrs = (entity.raw as { attrs?: Record<string, unknown> }).attrs ?? {};
  for (const key of ["engine", "family"]) {
    const val = attrs[key];
    if (typeof val === "string") {
      const hit = ENGINE_SUBTYPE[val.trim().toLowerCase()];
      if (hit) return hit;
    }
  }
  const bag = bagOf(entity);
  if (bag.has("role:cache")) return "kv";
  if (bag.has("role:queue")) return "queue";
  if (bag.has("role:search")) return "search";
  for (const token of bag) {
    if (ENGINE_SUBTYPE[token]) return ENGINE_SUBTYPE[token]!;
  }
  return "generic";
}

const PROTO_SUBTYPE: Record<string, InterfaceSubtype> = {
  http: "http",
  https: "http",
  rest: "http",
  grpc: "grpc",
  protobuf: "grpc",
  graphql: "graphql",
  websocket: "websocket",
  ws: "websocket",
  wss: "websocket",
  cli: "cli",
  mcp: "mcp",
  fastmcp: "mcp",
  amqp: "queue",
  kafka: "queue",
  nats: "queue",
};

export function interfaceSubtype(entity: EntityNode): InterfaceSubtype {
  const attrs = (entity.raw as { attrs?: Record<string, unknown> }).attrs ?? {};
  const proto = attrs.protocol;
  if (typeof proto === "string") {
    const hit = PROTO_SUBTYPE[proto.trim().toLowerCase()];
    if (hit) return hit;
  }
  for (const token of bagOf(entity)) {
    if (PROTO_SUBTYPE[token]) return PROTO_SUBTYPE[token]!;
  }
  return "generic";
}

export interface LinkTreatment {
  accent?: string;
  dashed?: boolean;
  tote?: boolean;
}

const LINK_TREATMENTS: Record<string, LinkTreatment> = {
  reads: { accent: "#38bdf8" },
  writes: { accent: "#f59e0b" },
  notifies: { accent: "#a78bfa", dashed: true, tote: true },
  publishes: { accent: "#a78bfa", dashed: true, tote: true },
  consumes: { accent: "#a78bfa", dashed: true, tote: true },
  verifies: { accent: "#4fd18b", dashed: true },
  generates: { accent: "#e3b341", dashed: true },
};

export function linkTreatment(kind: string): LinkTreatment {
  return LINK_TREATMENTS[kind] ?? {};
}

export function dominantRelKind(
  rels: readonly (number | { raw: { kind: string } })[],
  world?: World,
): string | undefined {
  if (!rels.length) return undefined;
  const counts = new Map<string, number>();
  for (const r of rels) {
    const kind = typeof r === "number" ? world?.relationships[r]?.raw.kind : r?.raw?.kind;
    if (kind) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  let best: string | undefined;
  let bestCount = 0;
  for (const [kind, n] of counts) {
    if (n > bestCount || (n === bestCount && (!best || kind < best))) {
      best = kind;
      bestCount = n;
    }
  }
  return best;
}

const AGENT_TECH = new Set([
  "langgraph", "langchain", "crewai", "autogen", "semantic-kernel",
  "openai-agents", "pydantic-ai", "smolagents", "llamaindex", "mastra", "google-adk",
]);
const MODEL_TECH = new Set([
  "openai", "openai api", "anthropic", "gemini", "ollama", "bedrock", "vertex", "mistral", "azure-openai",
]);
const BOT_TECH = new Set(["discord.py", "discord", "nextcord", "py-cord", "slack-bolt", "slack_sdk", "telegraf", "twitchio"]);
const QUEUE_TECH = new Set(["kafka", "sarama", "rabbitmq", "amqp", "nats", "pulsar", "bullmq"]);
/** Proxies whose only job is to stand in front of other services. */
const GATEWAY_TECH = new Set(["envoy", "traefik", "haproxy", "kong", "istio", "linkerd", "apisix", "tyk"]);
/** Web servers: as often a static file server (docs, images) as a gateway, so they count only with a word that says gateway. */
const WEB_SERVER_TECH = new Set(["nginx", "caddy", "apache", "httpd"]);
const GATEWAY_WORDS = new Set(["gateway", "proxy", "ingress", "edge", "router", "lb", "loadbalancer", "front", "door"]);
const PLUGIN_TECH = new Set(["gdextension"]);
const AUTH_TECH = new Set(["oauth", "oauth2", "jwt", "keycloak", "auth0", "oidc", "identityserver"]);

/** Kinds that are never a hero: data inside a store, code symbols, files and the containers that hold whole systems. */
const NEVER_HERO = new Set(["table", "symbol", "artifact", "file", "repository", "system", "cluster", "actor"]);
/** A queue hero is the broker itself, not the code that talks to it. */
const QUEUE_KINDS = new Set(["datastore", "broker", "external_service"]);

const wordsOf = (entity: EntityNode): Set<string> =>
  new Set(`${entity.id.split("/").pop() ?? ""} ${entity.raw.name ?? ""}`.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));

/**
 * The hero an entity may draw as, from its own facts only: a role tag (as a person or `codeatlas enrich` set it)
 * or a technology that means one thing. A web server alone (nginx serving a docs site or images) is not a gateway,
 * a module that publishes to Kafka is not the queue, and tables, symbols and files are never heroes.
 */
export function heroConcept(entity: EntityNode, _world?: World): HeroConcept | null {
  const kind = entity.raw.kind;
  if (NEVER_HERO.has(kind)) return null;
  const tags = entity.raw.tags ?? [];
  for (const tag of tags) {
    if (tag === "role:agent") return "agent";
    if (tag === "role:model") return "model";
    if (tag === "role:bot") return "bot";
    if (tag === "role:queue" && QUEUE_KINDS.has(kind)) return "queue";
    if (tag === "role:gateway") return "gateway";
    if (tag === "role:plugin") return "plugin";
    if (tag === "role:auth") return "auth";
  }
  const bag = bagOf(entity);
  const has = (set: Set<string>) => [...bag].some((t) => set.has(t));
  if (has(AGENT_TECH)) return "agent";
  if (has(MODEL_TECH)) return "model";
  if (has(BOT_TECH)) return "bot";
  if (QUEUE_KINDS.has(kind) && has(QUEUE_TECH)) return "queue";
  if (has(GATEWAY_TECH)) return "gateway";
  if (has(WEB_SERVER_TECH) && [...wordsOf(entity)].some((w) => GATEWAY_WORDS.has(w))) return "gateway";
  if (has(PLUGIN_TECH)) return "plugin";
  if (has(AUTH_TECH)) return "auth";
  return null;
}

const heroCache = new WeakMap<World, { key: string; map: Map<string, HeroConcept> }>();

export function heroesOf(world: World): Map<string, HeroConcept> {
  if (HERO.mode === "off" || HERO.max <= 0) return new Map();
  const key = `${world.entities.size}|${HERO.mode}|${HERO.max}`;
  const kept = heroCache.get(world);
  if (kept && kept.key === key) return kept.map;

  const candidates: { entity: EntityNode; concept: HeroConcept }[] = [];
  for (const entity of world.entities.values()) {
    const concept = heroConcept(entity, world);
    if (concept) candidates.push({ entity, concept });
  }
  const degree = (id: string) => world.relationshipsOf(id).length;
  let allowed: Set<string> | null = null;
  if (HERO.mode === "landmarks" && candidates.length) {
    const facts: LandmarkFacts[] = [...world.entities.values()]
      .filter((e) => !e.children.length || e.raw.kind === "datastore" || e.raw.kind === "interface")
      .map((e) => ({
        id: e.id,
        kind: e.raw.kind,
        tags: e.raw.tags ?? [],
        importance: Number(e.raw.layout?.importance ?? 0.5),
        area: 1,
        degree: degree(e.id),
      }));
    allowed = new Set(rankLandmarks(facts, 8));
  }
  candidates.sort(
    (a, b) =>
      Number(b.entity.raw.layout?.importance ?? 0.5) - Number(a.entity.raw.layout?.importance ?? 0.5) ||
      degree(b.entity.id) - degree(a.entity.id) ||
      a.entity.id.localeCompare(b.entity.id),
  );
  const picked = new Map<string, HeroConcept>();
  for (const { entity, concept } of candidates) {
    if (picked.size >= HERO.max) break;
    if (allowed && !allowed.has(entity.id) && Number(entity.raw.layout?.importance ?? 0) < 0.8) {
      continue;
    }
    picked.set(entity.id, concept);
  }
  heroCache.set(world, { key, map: picked });
  return picked;
}
