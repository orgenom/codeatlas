// Which part a module becomes by what it is for (shape library round 21).
//
// The atlas says what a module is for with a `role:*` tag (the skill sets it;
// the lazy pipeline already writes one per folder), or the older tags tests,
// tooling and ci. Its origin, sensitivity tags and history overlay say the
// rest. Each answer is a part in circuit/roles.ts, with its params read from
// facts the atlas or an overlay holds; a fact nobody measured is left unset,
// so the part stands still and dark instead of guessing.
//
// Order: sensitive first (it is the thing you must not miss), then generated,
// bought in, the role, then heat. Everything else is a chip, finished
// (`polish`), with a date code when a history overlay says when it last
// changed.
import type { EntityNode, World } from "../atlas/world";
import type { Look } from "../style/looks";
import { HERO, heroesOf } from "../view/concepts";
import { linksOf, packageFamily, VARIETY } from "./variety";

/** Role tag (without `role:`) or older tag, to the part it draws as. */
export const ROLES: Record<string, string> = {
  tests: "role-pogo",
  tooling: "role-jtag",
  ci: "role-jtag",
  config: "role-dip",
  ui: "role-oled",
  client: "role-opto",
  adapter: "role-opto",
  schema: "role-passives",
  protocol: "role-passives",
  scheduler: "role-relay",
  telemetry: "role-bargraph",
  // The roles a module's own name already says, so the lazy pipeline can write them without a part per folder.
  core: "role-core",
  library: "role-library",
  driver: "role-driver",
  storage: "role-storage",
  // Hero wave 1 concepts.
  agent: "role-agent",
  model: "role-model",
  bot: "role-bot",
  queue: "role-queue",
  gateway: "role-gateway",
  plugin: "role-plugin",
  auth: "role-auth",
};
const HERO_ROLES = new Set(["agent", "model", "bot", "queue", "gateway", "plugin", "auth"]);
/** The roles this round gave a part of their own (circuit/variety.ts `roleParts`); off, they stay chips. */
export const NEW_ROLES = new Set(["core", "library", "driver", "storage"]);
/** Sensitivity tags drawn on the part, and the part that draws them (the review's pick: D, the secure chip). */
export const SENSITIVE = { tags: ["secret", "payment", "pii", "public-api"], part: "role-secure" };
/**
 * How work comes in, to the entry part that shows it (the review's pick: B, part by trigger). The keys are the
 * survey's trigger kinds (`attrs.trigger` on the entry point), plus a few words a tag may use instead:
 * a person starts it (push button), it is always on and serves requests (rocker switch), or something
 * wakes it (sensor dome).
 */
export const TRIGGERS: Record<string, "person" | "always" | "event"> = {
  person: "person", pipeline: "person", cli: "person", script: "person", manual: "person",
  request: "always", lifecycle: "always", server: "always", daemon: "always", http: "always", grpc: "always", api: "always",
  timer: "event", event: "event", data: "event", cron: "event", schedule: "event", consumer: "event", queue: "event", webhook: "event",
};
/** Print a date code on a plain chip from a history overlay's `age_days` (round 21 option C; the review picked B, without). */
export const DATE_CODE = false;
/** A part hotter than this share of the hottest on the map wears a heatsink. */
export const HOT_FROM = 0.5;

const hottest = new WeakMap<World, number>();
function maxHotspot(world: World): number {
  let max = hottest.get(world);
  if (max == null) {
    max = 0;
    for (const e of world.entities.values()) max = Math.max(max, Number(e.raw.metrics?.hotspot ?? 0));
    hottest.set(world, max);
  }
  return max;
}

const tagsOf = (entity: EntityNode): string[] => entity.raw.tags ?? [];

/** The role an entity says it has: a `role:*` tag first, else an older tag the default stylesheet knows. `role:none` falls through to plain chip. */
export function roleTag(entity: EntityNode): string | null {
  const tags = tagsOf(entity);
  for (const tag of tags) {
    if (tag === "role:none") continue;
    if (tag.startsWith("role:") && ROLES[tag.slice(5)]) return tag.slice(5);
  }
  for (const tag of tags) if (ROLES[tag]) return tag;
  return null;
}

/** How many different things outside it this entity sends to. */
function talksTo(entity: EntityNode, world: World): number {
  const out = new Set<string>();
  for (const rel of world.relationshipsOf(entity.id)) if (rel.from === entity.id && rel.to !== entity.id) out.add(rel.to);
  return out.size;
}

/** A date code (YY-MM) and an age (0 new, 1 a year or more) from a history overlay's `age_days`. */
function dated(entity: EntityNode, now = Date.now()): { date: string; age: number } | null {
  const days = entity.raw.metrics?.age_days;
  if (days == null || !Number.isFinite(days)) return null;
  const when = new Date(now - days * 86_400_000);
  return { date: `${String(when.getUTCFullYear()).slice(2)}-${String(when.getUTCMonth() + 1).padStart(2, "0")}`, age: Math.max(0, Math.min(1, days / 365)) };
}

/**
 * The part a module or package drawn as a chip becomes, with its params, or null to stay a chip as it is.
 * `params` is the look's params so far; what comes back replaces them.
 */
export function roleLook(entity: EntityNode, world: World, params: Look["params"], options: { date?: boolean } = {}): { shape: string; params: Look["params"] } | null {
  const tags = tagsOf(entity);
  const metrics = entity.raw.metrics ?? {};
  const children = entity.children.length;
  const sens = tags.filter((t) => SENSITIVE.tags.includes(t));
  if (sens.length) return { shape: SENSITIVE.part, params: { ...params, sens: sens.join(",") } };
  if (entity.raw.origin === "generated" || tags.includes("role:generated")) {
    // What it is generated from, when a `generates` link says so (the factory's stamping press prints it).
    const source = world.relationships.find((rel) => rel.to === entity.id && rel.raw.kind === "generates");
    const from = source ? world.entities.get(source.from)?.raw.name : undefined;
    return { shape: "role-ghost", params: { ...params, surface: "solid", ...(from ? { from } : {}) } };
  }
  if (entity.raw.origin === "vendored") {
    const version = (entity.raw as { attrs?: Record<string, unknown> }).attrs?.version;
    return { shape: "role-socketed", params: { ...params, opacity: 1, name: entity.raw.name, ...(version != null ? { version: String(version) } : {}) } };
  }
  const max = maxHotspot(world);
  const hot = max > 0 ? Number(metrics.hotspot ?? 0) / max : 0;
  // Hero wave 1 (landmarks or all) upgrades eligible concepts with distinctive silhouettes.
  const hero = heroesOf(world).get(entity.id);
  // Which design each special part is drawn in (shapes/heroStyles.ts), from the heroes knobs.
  if (hero) {
    return {
      shape: `role-${hero}`,
      params: {
        ...params,
        opacity: 1,
        surface: "solid",
        ...heroStyleParams(hero),
      },
    };
  }
  const role = roleTag(entity);
  // New roles (core, library, driver, storage) and hero roles off under HERO.mode==="off" fall through cleanly.
  if (role && !(NEW_ROLES.has(role) && !VARIETY.roleParts) && !(HERO_ROLES.has(role) && HERO.mode === "off")) {
    const shape = ROLES[role]!;
    const out: Look["params"] = { ...params, opacity: 1, surface: "solid" };
    const symbols = Number(metrics.symbols ?? 0);
    if (shape === "role-pogo") out.n = Math.max(1, Number(metrics.test_files ?? 0) || children || 1);
    if (shape === "role-jtag" || shape === "role-oled") out.n = Math.max(1, children || 1);
    if (shape === "role-dip") out.n = Math.max(1, Math.min(16, children || symbols || 4));
    if (shape === "role-opto") out.n = Math.max(1, Math.min(8, talksTo(entity, world)));
    if (shape === "role-passives") {
      out.n = Math.max(1, Math.min(24, children || symbols || 4));
      if (symbols > 0 && metrics.public != null) out.level = Number(metrics.public) / symbols;
    }
    // A core has a bond via per part it holds; a library a contact per part it offers; storage a contact per part it keeps.
    if (shape === "role-core") out.n = Math.max(1, Math.min(16, children || 4));
    if (shape === "role-library") out.n = Math.max(1, Math.min(20, children || symbols || 4));
    if (shape === "role-storage") out.n = Math.max(1, Math.min(16, children || 1));
    // The new parts carry their links too: one pin, pad or leg per thing they talk to.
    if (shape === "role-core" || shape === "role-library" || shape === "role-driver" || shape === "role-storage") out.links = linksOf(entity, world);
    // A driver is the power part, so its tab takes the heat the chip's heatsink would have shown.
    if (shape === "role-driver") out.hot = hot;
    return { shape, params: out };
  }
  if (hot >= HOT_FROM) return { shape: "role-heatsink", params: { ...params, hot, n: Math.round(4 + hot * 6) } };
  // Still a chip (so its name is printed on it), finished (the review's pick B). `DATE_CODE` adds the date code of its
  // last change from a history overlay (pick C). Its package family says how busy it is (circuit/variety.ts).
  const date = (options.date ?? DATE_CODE) ? dated(entity) : null;
  const family = typeof params.family === "string" ? params.family : packageFamily(entity, world);
  let balance: { width?: number; depth?: number } = {};
  if (HERO.subtypes && params.width == null && params.depth == null) {
    let inDeg = 0;
    let outDeg = 0;
    for (const rel of world.relationshipsOf(entity.id)) {
      if (rel.to === entity.id && rel.from !== entity.id) inDeg++;
      if (rel.from === entity.id && rel.to !== entity.id) outDeg++;
    }
    if (inDeg + outDeg > 0) {
      const bal = Math.max(-1, Math.min(1, (outDeg - inDeg) / (inDeg + outDeg)));
      balance = { width: +(1 + 0.12 * bal).toFixed(2), depth: +(1 - 0.12 * bal).toFixed(2) };
    }
  }
  return { shape: "chip", params: { ...params, polish: true, family, links: linksOf(entity, world), ...balance, ...(date ?? {}) } };
}

/** The way work comes into an entry point: its `attrs.trigger`, else the first tag that says, else a person. */
export function triggerOf(entity: EntityNode): "person" | "always" | "event" {
  const attr = (entity.raw as { attrs?: Record<string, unknown> }).attrs?.trigger;
  if (typeof attr === "string" && TRIGGERS[attr.toLowerCase()]) return TRIGGERS[attr.toLowerCase()]!;
  for (const tag of tagsOf(entity)) {
    const word = tag.startsWith("trigger:") ? tag.slice(8) : tag;
    if (TRIGGERS[word]) return TRIGGERS[word]!;
  }
  return "person";
}

/** An entry point drawn as an LED becomes the part for how work comes in; it flashes once per run as the LED did. */
export function entryLook(entity: EntityNode, params: Look["params"]): { shape: string; params: Look["params"] } {
  return { shape: "role-trigger", params: { ...params, trigger: triggerOf(entity), rate: Number(params.pulse_rate ?? 0) } };
}

/** The params that pick a special part's design (shapes/heroStyles.ts), from the heroes knobs. */
export function heroStyleParams(hero: string): Record<string, string> {
  if (hero === "agent") return { agentStyle: HERO.agentStyle };
  const key = HERO_STYLE_KEY[hero];
  return key ? { heroStyle: String(HERO[key]) } : {};
}

/** The heroes knob that picks each special part's design. */
const HERO_STYLE_KEY: Record<string, keyof typeof HERO> = {
  model: "modelStyle",
  bot: "botStyle",
  queue: "queueStyle",
  gateway: "gatewayStyle",
  plugin: "pluginStyle",
  auth: "authStyle",
};
