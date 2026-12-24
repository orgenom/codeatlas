// What a thing is, from its own facts: which special part, what kind of store, what kind of interface. Both the circuit
// and the factory skins read it. Every answer comes from explicit tags, attrs, relationship kinds, or
// unambiguous technology markers — never from arbitrary guesses or name hashes.
import { linkKindOf } from "./linkKinds";
import type { EntityNode, World } from "../atlas/world";
import { knobs } from "../knobs";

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

/** How many parts at most are drawn as special parts on one map: the most important first. */
export const HERO = { max: 12 };
export type HeroKnobs = typeof HERO;

knobs.register("heroes", HERO);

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

/** What a belt or a wire adds for a kind of link: the kind's own colour (view/linkKinds.ts). Calls and plain dependencies add nothing. */
export function linkTreatment(kind: string): LinkTreatment {
  const { id, color } = linkKindOf(kind);
  if (id === "calls" || id === "uses") return {};
  if (id === "messages") return { accent: color, dashed: true, tote: true };
  return id === "checks" ? { accent: color, dashed: true } : { accent: color };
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
  const key = `${world.entities.size}|${HERO.max}`;
  const kept = heroCache.get(world);
  if (kept && kept.key === key) return kept.map;

  const candidates: { entity: EntityNode; concept: HeroConcept }[] = [];
  for (const entity of world.entities.values()) {
    const concept = heroConcept(entity, world);
    if (concept) candidates.push({ entity, concept });
  }
  const degree = (id: string) => world.relationshipsOf(id).length;
  candidates.sort(
    (a, b) =>
      Number(b.entity.raw.layout?.importance ?? 0.5) - Number(a.entity.raw.layout?.importance ?? 0.5) ||
      degree(b.entity.id) - degree(a.entity.id) ||
      a.entity.id.localeCompare(b.entity.id),
  );
  const picked = new Map<string, HeroConcept>();
  for (const { entity, concept } of candidates) {
    if (picked.size >= HERO.max) break;
    picked.set(entity.id, concept);
  }
  heroCache.set(world, { key, map: picked });
  return picked;
}
