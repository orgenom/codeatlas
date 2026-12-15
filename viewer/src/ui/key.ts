// The shape key and the two-clause "why it looks like this" explanation (Round 22 Phase H).
// Every entry comes strictly from what is actually drawn on the current map so the key
// stays honest and compact without listing absent parts.
import type { EntityNode, World } from "../atlas/world";
import type { Frame } from "../view/compose";
import { heroConcept, interfaceSubtype, storeSubtype } from "../view/concepts";
import { emptyLine, facet, format } from "../view/facets";
import { h } from "./dom";

export interface ShapeKeyEntry {
  family: string;
  label: string;
  detail: string;
  swatch: string;
  tier: "base" | "hero" | "floor";
}

interface KeyRule {
  family: string;
  label: string;
  plainLabel: string;
  detail: string;
  plainDetail: string;
  swatch: string;
  tier: "base" | "hero";
}

const SHAPE_RULES: Record<string, KeyRule> = {
  // Base 6 families (far view)
  chip: { family: "logic", label: "Code module", plainLabel: "Working part", detail: "IC package: legs reflect connections", plainDetail: "Part that processes requests", swatch: "#5aa9ff", tier: "base" },
  module: { family: "logic", label: "Closed board", plainLabel: "Service bundle", detail: "Folded module carrying what is inside", plainDetail: "Group of parts folded up", swatch: "#5aa9ff", tier: "base" },
  package: { family: "logic", label: "Closed package", plainLabel: "Area bundle", detail: "Glass lid over its packed interior", plainDetail: "Section folded up", swatch: "#5aa9ff", tier: "base" },
  rom: { family: "logic", label: "Document / spec", plainLabel: "Document", detail: "Read-only configuration or doc chip", plainDetail: "Config or guide", swatch: "#7d8aa3", tier: "base" },
  smd: { family: "logic", label: "Symbol / helper", plainLabel: "Small part", detail: "Surface-mount symbol or utility", plainDetail: "Helper inside a file", swatch: "#7d8aa3", tier: "base" },
  crystal: { family: "logic", label: "Coordinator / hub", plainLabel: "Coordinator", detail: "Central router or scheduler", plainDetail: "Routes work between parts", swatch: "#f59e0b", tier: "base" },
  machine: { family: "logic", label: "Work station", plainLabel: "Working part", detail: "Factory machine receiving work on the left", plainDetail: "Part that processes work", swatch: "#5aa9ff", tier: "base" },
  cabinet: { family: "logic", label: "Document cabinet", plainLabel: "Document", detail: "Specs and config drawers", plainDetail: "Config or documentation", swatch: "#7d8aa3", tier: "base" },
  clock: { family: "logic", label: "Scheduled job", plainLabel: "Timer job", detail: "Recurring or background task", plainDetail: "Runs on a schedule", swatch: "#f59e0b", tier: "base" },
  sorter: { family: "logic", label: "Hub / router", plainLabel: "Coordinator", detail: "Distributes work across paths", plainDetail: "Routes work across parts", swatch: "#f59e0b", tier: "base" },

  memory: { family: "store", label: "Datastore", plainLabel: "Data store", detail: "Bank of chips; stripe shows engine", plainDetail: "Where data is saved", swatch: "#38bdf8", tier: "base" },
  tanks: { family: "store", label: "Storage tanks", plainLabel: "Data store", detail: "Tank farm, one vessel per table", plainDetail: "Where data is kept", swatch: "#38bdf8", tier: "base" },
  racks: { family: "store", label: "Pallet racks", plainLabel: "Cache / queue", detail: "Indexed shelves for fast stores or queues", plainDetail: "Fast storage or message queue", swatch: "#38bdf8", tier: "base" },

  header: { family: "gate", label: "Entry interface", plainLabel: "Entry point", detail: "Pin header on the left edge (protocol tagged)", plainDetail: "Where external requests arrive", swatch: "#4fd18b", tier: "base" },
  led: { family: "gate", label: "Entry trigger", plainLabel: "Entry point", detail: "Trigger lamp on the intake side", plainDetail: "Starts a flow", swatch: "#4fd18b", tier: "base" },
  dock: { family: "gate", label: "Loading dock", plainLabel: "Entry point", detail: "Dock doors receiving inbound traffic", plainDetail: "Where requests arrive", swatch: "#4fd18b", tier: "base" },
  gatehouse: { family: "gate", label: "Gatehouse", plainLabel: "Entry point", detail: "Guarded entry barrier per route", plainDetail: "Controls incoming requests", swatch: "#4fd18b", tier: "base" },

  jack: { family: "external", label: "Outside service", plainLabel: "External API", detail: "Socket on the right edge (hosts/ports)", plainDetail: "Third-party service called out to", swatch: "#c58cff", tier: "base" },
  truck: { family: "external", label: "External service", plainLabel: "External API", detail: "Delivery truck backed to its bay", plainDetail: "Third-party dependency", swatch: "#c58cff", tier: "base" },
  container: { family: "external", label: "External container", plainLabel: "External API", detail: "Shipping container off-site dependency", plainDetail: "External integration", swatch: "#c58cff", tier: "base" },

  standee: { family: "person", label: "Actor / team", plainLabel: "Person", detail: "Someone who uses or triggers the system", plainDetail: "User or operator", swatch: "#ffc857", tier: "base" },
  worker: { family: "person", label: "Operator", plainLabel: "Person", detail: "Hard-hat actor on the floor", plainDetail: "User or operator", swatch: "#ffc857", tier: "base" },

  rail: { family: "shared", label: "Shared rail", plainLabel: "Shared utility", detail: "Bus bar running along the back edge", plainDetail: "Shared by most of the map", swatch: "#94a3b8", tier: "base" },
  main: { family: "shared", label: "Utility main", plainLabel: "Shared utility", detail: "Overhead supply pipe along the back", plainDetail: "Shared dependency", swatch: "#94a3b8", tier: "base" },

  // Wave-1 hero silhouettes
  "role-agent": { family: "hero-agent", label: "AI Agent", plainLabel: "AI Agent", detail: "Autonomous agent orchestration module", plainDetail: "Autonomous AI workflow", swatch: "#38bdf8", tier: "hero" },
  "frole-agent": { family: "hero-agent", label: "AI Agent", plainLabel: "AI Agent", detail: "Autonomous gantry agent station", plainDetail: "Autonomous AI workflow", swatch: "#38bdf8", tier: "hero" },
  "role-model": { family: "hero-model", label: "LLM / Model", plainLabel: "AI Model", detail: "Language or embedding model provider", plainDetail: "AI model service", swatch: "#c58cff", tier: "hero" },
  "frole-model": { family: "hero-model", label: "LLM / Model", plainLabel: "AI Model", detail: "Model reactor vessel", plainDetail: "AI model service", swatch: "#c58cff", tier: "hero" },
  "role-bot": { family: "hero-bot", label: "Chat / Bot", plainLabel: "Bot", detail: "Chat platform transceiver", plainDetail: "Bot interface", swatch: "#4fd18b", tier: "hero" },
  "frole-bot": { family: "hero-bot", label: "Chat / Bot", plainLabel: "Bot", detail: "Signal mast relay station", plainDetail: "Bot interface", swatch: "#4fd18b", tier: "hero" },
  "role-queue": { family: "hero-queue", label: "Queue / Bus", plainLabel: "Message queue", detail: "FIFO buffer rack / broker", plainDetail: "Message broker", swatch: "#a78bfa", tier: "hero" },
  "frole-queue": { family: "hero-queue", label: "Queue / Bus", plainLabel: "Message queue", detail: "Serial staging hoppers", plainDetail: "Message broker", swatch: "#a78bfa", tier: "hero" },
  "role-gateway": { family: "hero-gateway", label: "Gateway / Proxy", plainLabel: "Gateway", detail: "Shielded edge routing bridge", plainDetail: "Edge proxy / gateway", swatch: "#4fd18b", tier: "hero" },
  "frole-gateway": { family: "hero-gateway", label: "Gateway / Proxy", plainLabel: "Gateway", detail: "Pass-through manifold bridge", plainDetail: "Edge proxy / gateway", swatch: "#4fd18b", tier: "hero" },
  "role-plugin": { family: "hero-plugin", label: "Plugin / Extension", plainLabel: "Plugin", detail: "Keyed cartridge bay", plainDetail: "Extension module", swatch: "#f59e0b", tier: "hero" },
  "frole-plugin": { family: "hero-plugin", label: "Plugin / Extension", plainLabel: "Plugin", detail: "Tool-changer docking magazine", plainDetail: "Extension module", swatch: "#f59e0b", tier: "hero" },
  "role-auth": { family: "hero-auth", label: "Auth / Security", plainLabel: "Auth", detail: "Key isolator for identity/tokens", plainDetail: "Authentication guard", swatch: "#ff6b6b", tier: "hero" },
  "frole-auth": { family: "hero-auth", label: "Auth / Security", plainLabel: "Auth", detail: "Armored security checkpoint", plainDetail: "Authentication guard", swatch: "#ff6b6b", tier: "hero" },
};

const FLOOR_RULES: Record<string, { label: string; detail: string; swatch: string }> = {
  dots: { label: "Dotted floor", detail: "Tests, tooling, or CI area", swatch: "#7d8aa3" },
  grid: { label: "Grid floor", detail: "Datastore area", swatch: "#38bdf8" },
  dashes: { label: "Dashed floor", detail: "External integrations area", swatch: "#c58cff" },
};

/** Build a compact key describing only shapes and floor patterns present in the current frame. */
export function shapeKeyEntries(frame: Frame, _strategy: string, plain = false): ShapeKeyEntry[] {
  const seen = new Set<string>();
  const out: ShapeKeyEntry[] = [];
  for (const node of frame.nodes) {
    const rule = SHAPE_RULES[node.look.shape];
    if (!rule || seen.has(rule.family)) continue;
    seen.add(rule.family);
    out.push({
      family: rule.family,
      label: plain ? rule.plainLabel : rule.label,
      detail: plain ? rule.plainDetail : rule.detail,
      swatch: rule.swatch,
      tier: rule.tier,
    });
  }
  for (const enc of frame.enclosures) {
    const floor = typeof enc.look.params.floor === "string" ? enc.look.params.floor : "";
    const fr = FLOOR_RULES[floor];
    if (!fr || seen.has(`floor-${floor}`)) continue;
    seen.add(`floor-${floor}`);
    out.push({
      family: `floor-${floor}`,
      label: fr.label,
      detail: fr.detail,
      swatch: fr.swatch,
      tier: "floor",
    });
  }
  return out;
}

const FAMILY_WORDS: Record<string, string> = {
  sop: "small-outline package (few links)",
  gull: "gull-wing chip (moderate links)",
  qfn: "quad flat package (multi-link/data)",
  bga: "ball-grid array (7+ links)",
};

const STORE_WORDS: Record<string, string> = {
  relational: "relational database",
  kv: "key-value cache",
  queue: "message queue / broker",
  search: "search index",
  vector: "vector store",
  blob: "object / file storage",
};

/**
 * Two-clause explanation for a selected entity:
 *   1. `shape` — why it has its drawn shape (facts in the atlas).
 *   2. `colour` — what the current colour represents.
 */
export function explainLook(
  entity: EntityNode,
  world: World,
  frame: Frame | null,
  _strategy: string,
  colorBy: string,
  plain = false,
): { shape: string; colour: string } {
  const drawn = frame?.nodes.find((n) => n.id === entity.id);
  const shapeName = drawn?.look.shape ?? "";
  const params = drawn?.look.params ?? {};

  let shape = "";
  const hero = heroConcept(entity, world);
  if (shapeName.startsWith("role-") || shapeName.startsWith("frole-")) {
    const rule = SHAPE_RULES[shapeName];
    shape = rule ? `${rule.label}: ${hero ? `detected from tags/tech (${hero})` : rule.detail}` : `Role shape (${shapeName})`;
  } else if (entity.raw.kind === "datastore") {
    const sub = storeSubtype(entity);
    const kindWord = STORE_WORDS[sub] ?? "datastore";
    shape = plain ? `Data store (${kindWord})` : `Drawn as a ${kindWord} (${shapeName || "store"})`;
  } else if (entity.raw.kind === "interface") {
    const proto = interfaceSubtype(entity);
    shape = proto !== "generic" ? `${proto.toUpperCase()} interface (${shapeName || "entry"})` : `Interface entry point`;
  } else if (entity.children.length > 0 && frame?.enclosures.some((e) => e.id === entity.id)) {
    shape = plain ? "Open area holding its inner parts" : `Container with ${entity.children.length} items inside`;
  } else if (typeof params.family === "string" && FAMILY_WORDS[params.family]) {
    const deg = world.relationshipsOf(entity.id).length;
    shape = `${FAMILY_WORDS[params.family]}${deg ? ` · ${deg} links` : ""}`;
  } else if (shapeName && SHAPE_RULES[shapeName]) {
    const rule = SHAPE_RULES[shapeName]!;
    shape = plain ? `${rule.plainLabel}: ${rule.plainDetail}` : `${rule.label}: ${rule.detail}`;
  } else {
    shape = `${entity.raw.kind.replace(/_/g, " ")} shape`;
  }

  let colour: string;
  if (colorBy === "atlas") {
    colour = "Atlas colour by kind and area";
  } else {
    const f = facet(world, colorBy);
    const rawVal = f?.value(entity, world) ?? null;
    if (!f) colour = `Coloured by ${colorBy}`;
    else if (rawVal == null) colour = `${f.label}: not recorded (${emptyLine(world, colorBy).replace(/\.$/, "")})`;
    else colour = `${f.label}: ${format(rawVal, f.unit)}`;
  }
  return { shape, colour };
}

/** Render a compact Shape Key panel/tray fragment. */
export function renderShapeKey(entries: ShapeKeyEntry[]): HTMLElement {
  if (!entries.length) return h("p", { class: "hint" }, "No parts in view.");
  const base = entries.filter((e) => e.tier === "base");
  const extra = entries.filter((e) => e.tier !== "base");
  const row = (e: ShapeKeyEntry) =>
    h(
      "div",
      { class: "key-row" },
      h("i", { class: "key-swatch", style: `background:${e.swatch}` }),
      h("strong", {}, e.label),
      h("span", { class: "hint" }, e.detail),
    );
  return h(
    "div",
    { class: "key-list" },
    base.map(row),
    extra.length > 0 &&
      h(
        "details",
        { class: "key-more" },
        h("summary", {}, `Heroes & area floors (${extra.length})`),
        h("div", { class: "key-list" }, extra.map(row)),
      ),
  );
}
