// The variety tuner: the viewer's own map in an embedded frame on the left, every knob that makes one map look
// different from the next on the right (memory/tuner-pages.md: the map frozen, the options scrolling, details under).
//
// It draws the real app, served by `codeatlas view`, not a mock: changing a row writes to the same object the
// layout draws with (`knobs.get` in the frame) and calls `debug().retune()`, which rebuilds the looks and the
// layout but never moves the camera. "Copy picks" copies the three knob objects so a pick can be pasted into
// circuit/variety.ts, circuit/small.ts or factory/knobs.ts.
//
// This is a development page, like gallery.html: open it from `codeatlas view`, or from the dev server.
import { h } from "./ui/dom";
import "./ui/tuner.css";
import "./layout/strategies";
import { strategies } from "./layout/types";
import { FLOORPLAN_FROM } from "./circuit/floorplan";
import { PICKED as VARIETY_PICKS, TODAY as VARIETY_TODAY } from "./circuit/variety";
import { SMALL_DEFAULT } from "./circuit/small";
import { FACTORY as FACTORY_PICKS, TODAY as FACTORY_TODAY } from "./factory/knobs";

// -- the frame's app, as much of it as this page uses ----------------------------------------------------------

interface KnobObject {
  [field: string]: unknown;
}
interface WorldEntity {
  raw: { kind: string; tags?: string[]; origin?: string };
  children: string[];
}
interface WorldLike {
  entities: Map<string, WorldEntity>;
  roots: string[];
}
interface FrameDebug {
  world?: WorldLike;
  knobs(name: string): KnobObject | undefined;
  /** Rebuild every look, layout and route, and draw again. The camera stays where it is. */
  retune(light?: boolean): void;
  restyle(): void;
  api: { fit(): void };
  store: { state: { strategy: string }; set(patch: { strategy?: string }): void };
}
interface FrameApp {
  debug(): FrameDebug;
}

function appOf(frame: HTMLIFrameElement | null): FrameApp | null {
  try {
    return ((frame?.contentWindow as unknown as { codeatlas?: FrameApp } | null)?.codeatlas ?? null) as FrameApp | null;
  } catch {
    return null;
  }
}

// -- the rows ----------------------------------------------------------------------------------------------------

interface Choice {
  value: string | number | boolean;
  label: string;
}
interface Row {
  group: string;
  knob: string;
  field: string;
  label: string;
  hint: string;
  kind: "enum" | "boolean" | "number";
  choices?: Choice[];
  min?: number;
  max?: number;
  step?: number;
}

const VARIETY_ROWS: Row[] = [
  {
    group: "Base shapes",
    knob: "circuit-variety",
    field: "package",
    label: "Package family",
    hint: "A plain module's base package. By links: few connections is a small-outline part, a few a gull-wing chip, many a ball grid. By language: scripted parts a small outline, compiled a gull-wing, data a quad flat. Today: one chip.",
    kind: "enum",
    choices: [
      { value: "today", label: "Today: one chip" },
      { value: "links", label: "By links" },
      { value: "tech", label: "By language" },
    ],
  },
  {
    group: "Base shapes",
    knob: "circuit-variety",
    field: "roleParts",
    label: "Parts for new roles",
    hint: "The parts for core, library, driver and storage. The lazy pipeline writes those role tags; off, those modules stay plain chips.",
    kind: "boolean",
  },
  {
    group: "Board",
    knob: "circuit-variety",
    field: "masks",
    label: "Solder mask colour",
    hint: "By name: a board keeps its colour between maps. By place: boards take the colours in the order they stand, as before.",
    kind: "enum",
    choices: [
      { value: "hash", label: "By name (stable)" },
      { value: "index", label: "By place (today)" },
    ],
  },
  {
    group: "Board",
    knob: "circuit-variety",
    field: "fiducial",
    label: "Fiducials",
    hint: "Gold fiducials in the board's corners, where a pick-and-place machine reads them. One per corner the cut kept.",
    kind: "boolean",
  },
  {
    group: "Areas",
    knob: "circuit-variety",
    field: "zone",
    label: "Area floor",
    hint: "The copper pour under an open area. Auto reads what stands on it: a test area is dotted, a store ruled, a room of outside things dashed, anything else hatch.",
    kind: "enum",
    choices: [
      { value: "auto", label: "From what is on it" },
      { value: "hatch", label: "Hatch" },
      { value: "grid", label: "Grid" },
      { value: "dots", label: "Dots" },
      { value: "dashes", label: "Dashes" },
      { value: "plain", label: "Plain pour" },
    ],
  },
  {
    group: "Areas",
    knob: "circuit-variety",
    field: "stitch",
    label: "Stitching vias",
    hint: "A row of small gold vias round a poured area's edge, tying it to the board's ground.",
    kind: "boolean",
  },
];

const SMALL_ROWS: Row[] = [
  { group: "Small-board layout", knob: "circuit-small", field: "wrap", label: "Rows", hint: "How a long strip of parts is broken: one row, rows that start at the left, or centred rows.", kind: "enum", choices: [{ value: "false", label: "One row" }, { value: "left", label: "Rows from the left" }, { value: "centre", label: "Centred rows" }] },
  { group: "Small-board layout", knob: "circuit-small", field: "pack", label: "Pack shallower", hint: "When a board breaks into rows, try shallower columns too and keep the placement that covers the least floor.", kind: "boolean" },
  { group: "Small-board layout", knob: "circuit-small", field: "cut", label: "Cut to fit", hint: "Cut the bare corners and bays off a board after routing, so its edge follows what it carries.", kind: "boolean" },
  { group: "Small-board layout", knob: "circuit-small", field: "feedback", label: "Feedback traces", hint: "Draw a link that runs right to left in tinned copper, so loops and answers stand out from the flow.", kind: "boolean" },
  { group: "Small-board layout", knob: "circuit-small", field: "roles", label: "Role parts", hint: "Draw a module as the part for what it is for (round 21). Off: every module is today's chip.", kind: "boolean" },
  { group: "Small-board layout", knob: "circuit-small", field: "titleBlock", label: "Title block", hint: "A board's title block and one gold edge finger per link that leaves it.", kind: "boolean" },
  { group: "Small-board layout", knob: "circuit-small", field: "storesBelow", label: "Stores below", hint: "Datastores and their tables along the front edge, the way ground is drawn at the bottom.", kind: "boolean" },
  { group: "Small-board layout", knob: "circuit-small", field: "railFrom", label: "Rail from", hint: "A part this many others link to becomes a bus bar with no wires drawn to it. 0: never.", kind: "number", min: 0, max: 20, step: 1 },
];

const FACTORY_ROWS: Row[] = [
  ["floor", "Open areas", "Plate", "bays", ["plate", "bays", "partitions"]],
  ["building", "Repository", "Plate", "building", ["plate", "building"]],
  ["closed", "Closed container", "Hall", "shed", ["hall", "shed", "roof"]],
  ["machine", "Module", "Bar", "machine", ["bar", "machine", "press"]],
  ["store", "Datastore", "Drum", "tanks", ["drum", "tanks", "racks"]],
  ["table", "Table", "Shelf", "store", ["shelf", "store", "totes"]],
  ["gate", "Interface", "Arch", "gatehouse", ["arch", "dock", "gatehouse"]],
  ["orb", "Outside service", "Globe", "truck", ["globe", "truck", "container"]],
  ["tablet", "Document", "Tablet", "cabinet", ["tablet", "cabinet", "board"]],
  ["beacon", "Job", "Beacon", "arm", ["beacon", "clock", "arm"]],
  ["pebble", "Symbol", "Pebble", "bin", ["pebble", "crate", "bin"]],
  ["figure", "Person", "Cutout", "worker", ["cutout", "worker"]],
  ["hub", "Hub", "Turntable", "sorter", ["turntable", "sorter"]],
  ["belt", "Belts", "Railed", "roller", ["railed", "roller", "overhead"]],
  ["goods", "What rides", "Trains", "tote", ["trains", "tote", "none"]],
  ["route", "Belts find their way", "Today", "aisles", ["today", "aisles"]],
  ["plan", "The plan", "Line", "flow", ["line", "cells", "flow"]],
  ["names", "Names", "Pins", "painted", ["pins", "painted"]],
  ["colour", "Colour", "Kind", "safety", ["kind", "safety"]],
].map(([field, label, fallback, pick, values]): Row => ({
  group: "Factory",
  knob: "factory",
  field: field as string,
  label: label as string,
  hint: `Today: ${String(fallback).toLowerCase()}. The factory's pick: ${String(pick).toLowerCase()}.`,
  kind: "enum",
  choices: (values as string[]).map((value) => ({ value, label: value[0]!.toUpperCase() + value.slice(1) })),
}));

FACTORY_ROWS.push(
  { group: "Factory", knob: "factory", field: "mains", label: "Utility main from", hint: "Something this many others use becomes a utility main with no belts to it. 0: never.", kind: "number", min: 0, max: 20, step: 1 },
  { group: "Factory", knob: "factory", field: "arrows", label: "Aisle arrows", hint: "Painted arrows down the aisles in the direction the work goes.", kind: "boolean" },
  { group: "Factory", knob: "factory", field: "roles", label: "Role parts", hint: "A machine is the station for what its module is for (round 21).", kind: "boolean" },
  { group: "Factory", knob: "factory", field: "dressing", label: "Dressing", hint: "A floor plan sign by the door, a dock door per link that leaves, bollards and walkway lines.", kind: "boolean" },
);

// -- state ------------------------------------------------------------------------------------------------------

const root = document.getElementById("tuner")!;
const facts = h("span", { class: "facts" }, "waiting for the frame");
const layout = h("select", {}, strategies.entries().map(([name, s]) => h("option", { value: name }, s.label))) as HTMLSelectElement;
const viewport = h("div", { class: "viewport" });
const rowsBox = h("div", { class: "rows" });
const status = h("span", { class: "status" }, "");
const notes = new Map<Row, HTMLElement>();
const controls = new Map<Row, HTMLInputElement | HTMLSelectElement>();

let liveFrame: HTMLIFrameElement | null = null;
let live: FrameApp | null = null;
let compareFrame: HTMLIFrameElement | null = null;
let compareCell: HTMLElement | null = null;
let comparing = false;

function frame(caption: string): { frame: HTMLIFrameElement; cell: HTMLElement } {
  const el = document.createElement("iframe");
  el.src = "./index.html?embed=1&full=0&corner=page";
  el.title = `${caption} map`;
  return { frame: el, cell: h("div", { class: "cell" }, el, h("span", { class: "caption" }, caption)) };
}

function frameApp(): FrameDebug | null {
  return live?.debug() ?? null;
}

async function whenReady(frame: HTMLIFrameElement): Promise<FrameApp | null> {
  for (let i = 0; i < 600; i++) {
    const app = appOf(frame);
    if (app?.debug().world) return app;
    await new Promise((done) => window.setTimeout(done, 100));
  }
  return null;
}

// -- facts and "no effect here" notes ---------------------------------------------------------------------------

interface Measures {
  things: number;
  boards: number;
  parts: number;
  plain: number;
  newRoles: number;
  areas: number;
  small: boolean;
}

function measure(world: WorldLike | undefined): Measures | null {
  if (!world) return null;
  const all = [...world.entities.values()];
  const parts = all.filter((e) => !e.children.length).length;
  const tags = (e: WorldEntity) => e.raw.tags ?? [];
  return {
    things: all.length,
    boards: all.filter((e) => e.raw.kind === "repository").length,
    parts,
    plain: all.filter((e) => e.raw.kind === "module" && !tags(e).some((t) => t.startsWith("role:") || ["tests", "tooling", "ci"].includes(t)) && e.raw.origin !== "generated" && e.raw.origin !== "vendored").length,
    newRoles: all.filter((e) => tags(e).some((t) => ["role:core", "role:library", "role:driver", "role:storage"].includes(t))).length,
    areas: all.filter((e) => e.children.length && e.raw.kind !== "repository" && e.raw.kind !== "system").length,
    small: parts < FLOORPLAN_FROM,
  };
}

function noteFor(row: Row, m: Measures | null): string {
  if (!m) return "";
  if (row.knob === "circuit-variety") {
    if (row.field === "package") return m.plain ? `${m.plain} plain modules` : "no plain modules here";
    if (row.field === "roleParts") return m.newRoles ? `${m.newRoles} new roles` : "no core, library, driver or storage roles";
    if (row.field === "masks") return m.boards > 1 ? `${m.boards} boards` : "one board";
    if (row.field === "fiducial") return m.boards ? `${m.boards} boards` : "no boards";
    if (row.field === "zone" || row.field === "stitch") return !m.small ? "big boards mark areas out" : m.areas ? `${m.areas} areas` : "no open areas";
  }
  if (row.knob === "circuit-small" && !m.small) return "big boards use the plan";
  return "";
}

function refreshFacts(): void {
  const m = measure(frameApp()?.world);
  facts.textContent = m ? `${m.things} things · ${m.boards} boards · ${m.parts} parts · ${m.small ? "small-board layout" : "planned boards"}` : "waiting for the frame";
  for (const [row, note] of notes) {
    const text = noteFor(row, m);
    note.textContent = text;
    (note.parentElement?.parentElement as HTMLElement | null)?.classList.toggle("idle", text.startsWith("no ") || text === "one board" || text === "big boards mark areas out");
  }
}

// -- applying a row ----------------------------------------------------------------------------------------------

function setField(row: Row, value: unknown): void {
  const app = live?.debug();
  if (!app) return;
  const target = app.knobs(row.knob);
  if (!target) return;
  target[row.field] = value;
  app.retune(false);
  refreshFacts();
  status.textContent = "";
}

function syncControls(): void {
  const app = live?.debug();
  if (!app) return;
  for (const [row, control] of controls) {
    const value = app.knobs(row.knob)?.[row.field];
    if (value == null) continue;
    if (control instanceof HTMLSelectElement) control.value = String(value);
    else if (control instanceof HTMLInputElement) {
      if (control.type === "checkbox") control.checked = Boolean(value);
      else control.value = String(value);
    }
  }
}

// -- rows on the page --------------------------------------------------------------------------------------------

function rowsFor(strategy: string): Row[] {
  return strategy === "factory" ? [...FACTORY_ROWS] : [...VARIETY_ROWS, ...SMALL_ROWS];
}

function rowElement(row: Row): HTMLElement {
  let control: HTMLInputElement | HTMLSelectElement;
  if (row.kind === "enum" && row.choices) {
    const select = h(
      "select",
      {},
      row.choices.map((choice) => h("option", { value: String(choice.value) }, choice.label)),
    ) as HTMLSelectElement;
    select.addEventListener("change", () => {
      const choice = row.choices!.find((c) => String(c.value) === select.value);
      setField(row, choice ? choice.value : select.value);
    });
    control = select;
  } else if (row.kind === "boolean") {
    const box = h("input", { type: "checkbox" }) as HTMLInputElement;
    box.addEventListener("change", () => setField(row, box.checked));
    control = box;
  } else {
    const input = h("input", { type: "number", min: String(row.min ?? 0), max: String(row.max ?? 1), step: String(row.step ?? 1) }) as HTMLInputElement;
    input.addEventListener("change", () => setField(row, Number(input.value)));
    control = input;
  }
  controls.set(row, control);
  const note = h("span", { class: "row-soft" }, "");
  notes.set(row, note);
  return h("div", { class: "row" }, h("div", { class: "row-label" }, h("span", {}, row.label), note), control, h("div", { class: "row-hint" }, row.hint));
}

function buildRows(strategy = live?.debug().store.state.strategy ?? "circuit"): void {
  rowsBox.replaceChildren();
  controls.clear();
  notes.clear();
  let group = "";
  for (const row of rowsFor(strategy)) {
    if (row.group !== group) {
      group = row.group;
      rowsBox.append(h("div", { class: "group" }, group));
    }
    rowsBox.append(rowElement(row));
  }
  syncControls();
  refreshFacts();
}

// -- presets, compare and copy -----------------------------------------------------------------------------------

function apply(knob: string, values: object): void {
  const target = live?.debug().knobs(knob);
  if (target) Object.assign(target, values);
}

function retune(): void {
  live?.debug().retune(false);
  syncControls();
  refreshFacts();
}

function picks(): void {
  apply("circuit-variety", VARIETY_PICKS);
  apply("circuit-small", SMALL_DEFAULT);
  apply("factory", FACTORY_PICKS);
  retune();
  status.textContent = "Back on the picks";
}

function before(): void {
  apply("circuit-variety", VARIETY_TODAY);
  apply("factory", FACTORY_TODAY);
  retune();
  status.textContent = "Before this round";
}

function fit(): void {
  live?.debug().api.fit();
}

function openCompare(): void {
  if (comparing) return;
  comparing = true;
  const made = frame("Before this round");
  compareFrame = made.frame;
  compareCell = made.cell;
  viewport.classList.add("compare");
  viewport.append(compareCell);
  compareBtn.classList.add("on");
  // The live frame is half as wide now, so frame both sides again: a cropped pick beside a whole map is no comparison.
  window.requestAnimationFrame(() => live?.debug().api.fit());
  void whenReady(compareFrame).then((app) => {
    if (!app) return;
    Object.assign(app.debug().knobs("circuit-variety") ?? {}, VARIETY_TODAY);
    app.debug().retune(false);
    app.debug().api.fit();
  });
}

function closeCompare(): void {
  comparing = false;
  compareCell?.remove();
  compareCell = null;
  compareFrame = null;
  viewport.classList.remove("compare");
  compareBtn.classList.remove("on");
  window.requestAnimationFrame(() => live?.debug().api.fit());
}

function toggleCompare(): void {
  if (comparing) closeCompare();
  else openCompare();
}

async function copyPicks(): Promise<void> {
  const app = live?.debug();
  const read = (name: string, fallback: object): unknown => (app ? { ...(app.knobs(name) ?? fallback) } : fallback);
  const text = JSON.stringify({ variety: read("circuit-variety", VARIETY_PICKS), small: read("circuit-small", SMALL_DEFAULT), factory: read("factory", FACTORY_PICKS) }, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = "Copied the picks";
  } catch {
    window.prompt("Copy the picks", text);
  }
}

// -- the page ----------------------------------------------------------------------------------------------------

const copyBtn = h("button", { class: "primary", onclick: () => void copyPicks() }, "Copy picks");
const copyBox = h(
  "div",
  { class: "copy" },
  h("div", { class: "copy-head" }, h("strong", {}, "Copy picks"), copyBtn, status),
  h("p", {}, "Every row writes to the frame's own knobs and draws again; the camera never moves. Paste what it copies into circuit/variety.ts, circuit/small.ts or factory/knobs.ts."),
);

const picksBtn = h("button", { onclick: picks }, "Picks");
const beforeBtn = h("button", { onclick: before }, "Before this round");
const compareBtn = h("button", { onclick: toggleCompare }, "Compare");
const fitBtn = h("button", { onclick: fit }, "Fit");
const stage = h(
  "div",
  { class: "stage" },
  h("div", { class: "topbar" }, h("span", { class: "title" }, "Variety tuner"), h("span", { class: "tag" }, "dev page"), facts, h("label", { class: "layout-pick" }, "Layout", layout)),
  viewport,
  h("div", { class: "bottombar" }, picksBtn, beforeBtn, compareBtn, fitBtn, h("span", { class: "facts" }, "An option change never refits; Fit does, and Compare frames both sides.")),
);

const details = h(
  "div",
  { class: "details" },
  h("h3", {}, "About this round"),
  h("p", {}, "Round 21 gave a module the part for what it is for. A module whose role nobody wrote was still the same chip on every map. This round adds package families, a part for core, library, driver and storage, area floors and board dressing; the factory gets a twin of each new part."),
  h("h3", {}, "What the rows do"),
  h("p", {}, "Base shapes: a plain module's package says how many things it links to (or what it is written in). The feet, pads and balls are the package's own, one per link, so a leg still means a connection."),
  h("p", {}, "Areas: an open area's pour pattern says what stands on it, read from the kinds and tags of everything inside. Board: the mask colour either follows the board's name or its place; fiducials mark the corners the cut kept."),
  h("p", {}, "Small-board layout rows are circuit/small.ts, the round-21 layout knobs. The factory's rows are factory/knobs.ts, unchanged, shown here when the frame draws the factory."),
  h("h3", {}, "Findings"),
  h("p", {}, "Rows whose fact is not on this map say so beside their label (no plain modules here, one board, big boards mark areas out). Nothing is drawn for a fact nobody measured."),
  h("h3", {}, "How it was made"),
  h("p", {}, "The frame is index.html in embed mode (corner controls off). The page reads the frame's app through codeatlas.debug(): knobs(name) for the object, retune(false) after each change, api.fit() only when Fit is pressed. Compare opens a second frame at the before-this-round shape values for the same map."),
  h("p", {}, "Open this page from codeatlas view so the frame has an atlas; as plain files it shows the welcome screen."),
);

const side = h("div", { class: "side" }, copyBox, rowsBox, details);
root.replaceChildren(stage, side);

// The live map.
const liveMade = frame("Picks");
liveFrame = liveMade.frame;
viewport.append(liveMade.cell);
layout.addEventListener("change", () => {
  live?.debug().store.set({ strategy: layout.value });
  buildRows(layout.value);
});

void whenReady(liveFrame).then((app) => {
  live = app;
  if (!app) {
    facts.textContent = "no atlas: open this page from codeatlas view";
    return;
  }
  layout.value = app.debug().store.state.strategy;
  buildRows();
  syncControls();
  refreshFacts();
});
