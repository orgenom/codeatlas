// The shape key and the two-clause "why it looks like this" explanation (Round 22 Phase H).
// Every entry comes strictly from what is actually drawn on the current map so the key
// stays honest and compact without listing absent parts.
import type { EntityNode, World } from "../atlas/world";
import type { Frame } from "../view/compose";
import { BOARD } from "../view/board";
import { heroConcept, interfaceSubtype, linkTreatment, storeSubtype } from "../view/concepts";
import { emptyLine, facet, format } from "../view/facets";
import { LINK_KINDS, linkKindOf, type LinkKind, type WirePattern } from "../view/linkKinds";
import { isGrey } from "../view/standout";
import { h } from "./dom";

export interface ShapeKeyEntry {
  /** The shape as the frame names it (or the floor pattern). */
  shape: string;
  family: string;
  /** A plain glyph for the family; the key never shows a colour the map may not be drawing. */
  glyph: string;
  /** The family's colour, for the `swatch` key (UI knob `key`), the way 0.4.0 drew it. */
  swatch: string;
  label: string;
  detail: string;
  /** How many of it the frame draws. */
  count: number;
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

/** A plain glyph per family, drawn in the text colour: the key says what a shape is, not what colour it is today. */
const GLYPHS: Record<string, string> = {
  logic: "■",
  store: "≡",
  gate: "▶",
  external: "◆",
  person: "●",
  shared: "━",
  "floor-dots": "⠿",
  "floor-grid": "▦",
  "floor-dashes": "┅",
};
const glyphOf = (family: string) => GLYPHS[family] ?? (family.startsWith("hero-") ? "★" : "■");

/**
 * The shape key, built from the frame as drawn (round 22 research, report 01 F11): one row per shape that is on
 * screen, with how many there are, never a row for a shape the map does not draw. `first` holds the ids the
 * viewpoint asks about; the shapes they are drawn as come first, then the most common.
 */
export function shapeKeyEntries(frame: Frame, _strategy: string, plain = true, first?: ReadonlySet<string>): ShapeKeyEntry[] {
  const rows = new Map<string, ShapeKeyEntry & { asked: boolean }>();
  const count = (key: string, make: () => ShapeKeyEntry, asked: boolean) => {
    const row = rows.get(key);
    if (row) {
      row.count += 1;
      row.asked ||= asked;
    } else rows.set(key, { ...make(), asked });
  };
  for (const node of frame.nodes) {
    const rule = SHAPE_RULES[node.look.shape];
    if (!rule) continue;
    const label = plain ? rule.plainLabel : rule.label;
    const detail = plain ? rule.plainDetail : rule.detail;
    // Two shapes that mean the same to a reader (a chip and a machine are both "Working part") share a row.
    count(`${label}|${detail}`, () => ({ shape: node.look.shape, family: rule.family, glyph: glyphOf(rule.family), swatch: rule.swatch, label, detail, count: 1, tier: rule.tier }), first?.has(node.id) ?? false);
  }
  for (const enc of frame.enclosures) {
    const floor = typeof enc.look.params.floor === "string" ? enc.look.params.floor : "";
    const fr = FLOOR_RULES[floor];
    if (!fr) continue;
    count(`floor-${floor}`, () => ({ shape: floor, family: `floor-${floor}`, glyph: glyphOf(`floor-${floor}`), swatch: fr.swatch, label: fr.label, detail: fr.detail, count: 1, tier: "floor" }), first?.has(enc.id) ?? false);
  }
  return [...rows.values()]
    .sort((a, b) => Number(b.asked) - Number(a.asked) || Number(a.tier === "floor") - Number(b.tier === "floor") || b.count - a.count || a.label.localeCompare(b.label))
    .map(({ asked: _asked, ...row }) => row);
}

export interface LinkKeyEntry {
  kind: LinkKind;
  /** As this view draws it: a circuit's wire has the kind's own pattern, a factory's belt a coloured edge. */
  color: string;
  pattern: WirePattern;
  /** How many wires of it are drawn. Several links between the same two parts share a wire. */
  count: number;
}

/** The kinds of link on screen, in the table's order (view/linkKinds.ts), each as it is drawn here. A kind drawn in no colour of its own has no row. */
export function linkKeyEntries(frame: Frame, dark = true): LinkKeyEntry[] {
  const rows = new Map<LinkKind, LinkKeyEntry>();
  for (const { look } of frame.edges) {
    const relation = typeof look.params.relKind === "string" ? look.params.relKind : "";
    if (!relation) continue;
    const kind = linkKindOf(relation);
    const wire = look.shape === "trace" && BOARD.wires === "kinds";
    const belt = wire ? undefined : linkTreatment(relation);
    if (belt && !belt.accent) continue;
    const row = rows.get(kind);
    if (row) row.count += 1;
    else rows.set(kind, { kind, color: belt?.accent ?? (dark ? kind.color : kind.light), pattern: belt ? (belt.dashed ? "short" : "solid") : look.params.unpatterned ? "solid" : kind.pattern, count: 1 });
  }
  return LINK_KINDS.flatMap((kind) => rows.get(kind) ?? []);
}

/** What size and colour say about ordinary parts, when this view draws them so; else null. */
export function plainPartsNote(frame: Frame): string | null {
  const drawn = frame.nodes.filter((n) => SHAPE_RULES[n.look.shape]?.family === "logic");
  const tall = drawn.some((n) => n.look.params.tall != null);
  const grey = drawn.some((n) => isGrey(n.look.params));
  const says = [grey && "Grey is ordinary code.", tall && "The taller it is, the more lines it has."].filter(Boolean);
  return says.length ? says.join(" ") : null;
}

const FAMILY_WORDS: Record<string, string> = {
  sop: "a small chip: few links",
  gull: "a chip with legs on two sides: a moderate number of links",
  qfn: "a flat square chip: many links or data",
  bga: "a ball-grid chip: seven links or more",
};

const STORE_WORDS: Record<string, string> = {
  relational: "a database",
  kv: "a key-value cache",
  queue: "a message queue",
  search: "a search index",
  vector: "a vector store",
  blob: "file storage",
};

const article = (noun: string) => `${/^[aeiou]/i.test(noun) ? "an" : "a"} ${noun}`;

/** Where a facet's values come from, said plainly for the "why" line. */
const SOURCE_WORDS: Record<string, string> = {
  git: "from git history",
  code: "from the code",
  runtime: "from live data",
  derived: "worked out from the map",
  overlay: "from an overlay file",
  atlas: "from the atlas",
  owners: "from CODEOWNERS and the team file",
  tags: "from its tags",
  tests: "from the test files",
};

/**
 * The "why it looks like this" line for a selected part, in two plain clauses (round 22 research, report 10):
 *   1. `shape`: what its shape says it is, from facts in the atlas.
 *   2. `colour`: what its colour stands for now, with where that comes from, or why it has none.
 */
export function explainLook(
  entity: EntityNode,
  world: World,
  frame: Frame | null,
  _strategy: string,
  colorBy: string,
  plain = true,
): { shape: string; colour: string } {
  const drawn = frame?.nodes.find((n) => n.id === entity.id);
  const shapeName = drawn?.look.shape ?? "";
  const params = drawn?.look.params ?? {};
  const kind = entity.raw.kind.replace(/_/g, " ");
  const lines = Number((entity.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);

  let shape: string;
  const hero = heroConcept(entity, world);
  const rule = SHAPE_RULES[shapeName];
  const open = entity.children.length > 0 && (frame?.enclosures.some((e) => e.id === entity.id) ?? false);
  const inside = drawn?.more && drawn.inside ? `, ${drawn.inside} inside` : "";
  if (open) {
    shape = `An open area: its ${entity.children.length} part${entity.children.length === 1 ? "" : "s"} sit on it`;
  } else if (rule?.tier === "hero") {
    shape = `Drawn as ${article(rule.plainLabel === "Auth" ? "security guard" : rule.plainLabel.toLowerCase())}${hero ? `, because its tags or tech say ${hero}` : ""}`;
  } else if (entity.raw.kind === "datastore") {
    shape = `Drawn as ${STORE_WORDS[storeSubtype(entity)] ?? "a data store"}: where data is kept${inside}`;
  } else if (entity.raw.kind === "interface") {
    const proto = interfaceSubtype(entity);
    shape = proto !== "generic" ? `An entry point (${proto.toUpperCase()}): where requests arrive` : "An entry point: where requests arrive";
  } else if (entity.children.length > 0 && drawn?.more) {
    shape = `Closed: ${drawn.inside} part${drawn.inside === 1 ? "" : "s"} inside, open it to see them`;
  } else if (typeof params.family === "string" && FAMILY_WORDS[params.family]) {
    const deg = world.relationshipsOf(entity.id).length;
    shape = `Drawn as ${FAMILY_WORDS[params.family]}${deg ? ` (${deg} here)` : ""}`;
  } else if (rule) {
    shape = plain ? `${rule.plainLabel}: ${rule.plainDetail.charAt(0).toLowerCase()}${rule.plainDetail.slice(1)}` : `${rule.label}: ${rule.detail}`;
  } else if (entity.children.length > 0) {
    const n = world.descendants(entity.id).length;
    shape = `${article(kind).replace(/^a/, "A")} with ${n} part${n === 1 ? "" : "s"} inside`;
  } else {
    shape = article(kind).replace(/^a/, "A");
  }
  if (params.tall != null && lines) shape += `, as tall as its ${lines.toLocaleString("en")} line${lines === 1 ? "" : "s"}`;

  let colour: string;
  if (colorBy === "atlas") {
    colour = open || entity.children.length > 0 ? "Colour: this area's own colour" : isGrey(params) ? "Colour: grey, as ordinary code is" : `Colour: the colour for ${article(kind)}`;
  } else {
    const f = facet(world, colorBy);
    const rawVal = f?.value(entity, world) ?? null;
    const from = f?.source ? SOURCE_WORDS[f.source] : undefined;
    if (!f) colour = `Colour: ${colorBy}`;
    else if (rawVal == null) {
      // Say "none here" when other parts have a value, and why the whole map has none when nothing does.
      const anywhere = [...world.entities.values()].some((e) => f.value(e, world) != null);
      colour = anywhere ? `No ${f.label.toLowerCase()} recorded for this part` : `No ${f.label.toLowerCase()} colour: ${emptyLine(world, colorBy).replace(/\.$/, "").replace(/^./, (c) => c.toLowerCase())}`;
    }
    else colour = `${f.label}: ${format(rawVal, f.unit)}${from ? `, ${from}` : ""}`;
  }
  return { shape, colour };
}

/** Strokes that stand for each pattern in a box 26 by 10: how high it sits, how thick it is, its dashes. */
const STROKES: Record<WirePattern, readonly (readonly [y: number, width: number, dash?: string])[]> = {
  solid: [[5, 3]],
  long: [[5, 3, "7 3"]],
  short: [[5, 3, "3 3"]],
  dots: [[5, 4, "0.1 6"]],
  double: [[3, 1.5], [7, 1.5]],
  thin: [[5, 1.5]],
};
const SVG = "http://www.w3.org/2000/svg";

/** A short length of a wire as the map draws it. */
function wireSample({ color, pattern }: LinkKeyEntry): SVGElement {
  const make = (tag: string, attrs: Record<string, string | number>) => {
    const el = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, String(value));
    return el;
  };
  const box = make("svg", { class: "key-wire", viewBox: "0 0 26 10", width: 26, height: 10, "aria-hidden": "true" });
  for (const [y, width, dash] of STROKES[pattern]) box.append(make("line", { x1: 2, x2: 24, y1: y, y2: y, stroke: color, "stroke-width": width, "stroke-linecap": pattern === "dots" ? "round" : "butt", ...(dash ? { "stroke-dasharray": dash } : {}) }));
  return box;
}

/**
 * The shape key: a mark, the plain name, how many are drawn, and one line on what it is. How it is laid out
 * (rows, chips, cards, bars; a glyph or the family's colour) is the style sheet's, from UI knob `key`.
 */
export function renderShapeKey(entries: ShapeKeyEntry[], links: LinkKeyEntry[] = [], note: string | null = null): HTMLElement {
  if (!entries.length) return h("p", { class: "hint" }, "No parts in view.");
  const most = Math.max(...entries.map((e) => e.count));
  const row = (e: ShapeKeyEntry) =>
    h(
      "div",
      { class: "key-row", role: "listitem", title: e.detail, style: `--key-swatch:${e.swatch};--key-share:${(e.count / most).toFixed(3)}` },
      h("span", { class: "key-glyph", "aria-hidden": "true" }, e.glyph),
      h("strong", {}, e.label, h("span", { class: "key-count" }, ` × ${e.count}`)),
      h("span", { class: "hint key-detail" }, e.detail),
      h("i", { class: "key-bar", "aria-hidden": "true" }),
    );
  const wire = (e: LinkKeyEntry) =>
    h("div", { class: "key-row is-link", role: "listitem", title: e.kind.detail }, wireSample(e), h("strong", {}, e.kind.label, h("span", { class: "key-count" }, ` × ${e.count}`)), h("span", { class: "hint key-detail" }, e.kind.detail));
  return h(
    "div",
    {},
    h("div", { class: "key-list", role: "list", "aria-label": "Shape key" }, entries.map(row)),
    note && h("p", { class: "hint key-note" }, note),
    links.length > 0 && h("div", { class: "key-list key-links", role: "list", "aria-label": "What the lines mean" }, links.map(wire)),
  );
}
