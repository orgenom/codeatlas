// The Parts view: every part the circuit and the factory can draw, built from made-up facts, so a shape can be
// judged without an atlas that happens to hold one. Each tile names the part, says in plain words which fact
// picks it, has a few controls for the facts it reads (links, how many, how hot) and shows it twice: near, and
// as big as it stands in the frame at the view on show (at Fit, after Fit).
//
// It draws in this page with one renderer of its own (the gallery's way: one WebGL context, each tile copies
// the picture), using this page's own copy of the builders and knobs. The lighting is plain: the map's room
// light, shadows and passes are not here, its materials are.
import * as THREE from "three";
import "../layout/strategies";
import type { Scalar } from "../atlas/types";
import { knobs } from "../knobs";
import { buildContext, dispose, shapes, type ConnectorShape, type EnclosureShape, type NodeShape } from "../shapes";
import { themes } from "../style/themes";
import { h } from "../ui/dom";
import type { Row, Value } from "./rows";

type Params = Record<string, Scalar>;

interface Control {
  param: string;
  label: string;
  kind: "number" | "enum" | "boolean";
  min?: number;
  max?: number;
  step?: number;
  values?: string[];
}

export interface PartSpec {
  shape: string;
  group: string;
  /** The fact that picks it, in plain words. */
  why: string;
  params?: Params;
  controls?: Control[];
  label?: string;
}

const LINKS: Control = { param: "links", label: "Links", kind: "number", min: 0, max: 25, step: 1 };
const COUNT: Control = { param: "n", label: "How many", kind: "number", min: 1, max: 16, step: 1 };
const HOT: Control = { param: "hot", label: "How hot", kind: "number", min: 0, max: 1, step: 0.1 };
const FAMILY: Control = { param: "family", label: "Package", kind: "enum", values: ["sop", "gull", "qfn", "bga"] };
const TRIGGER: Control = { param: "trigger", label: "Work comes", kind: "enum", values: ["person", "always", "event"] };

/** Why each role part is drawn, by its circuit name; a factory twin says the same (factory/roles.ts TWIN). */
const ROLE_WHY: Record<string, string> = {
  pogo: "A module tagged role:tests (or tests).",
  jtag: "A module tagged role:tooling or role:ci.",
  dip: "A module tagged role:config.",
  oled: "A module tagged role:ui.",
  opto: "A module tagged role:client or role:adapter.",
  passives: "A module tagged role:schema or role:protocol.",
  relay: "A module tagged role:scheduler.",
  bargraph: "A module tagged role:telemetry.",
  core: "A module tagged role:core.",
  library: "A module tagged role:library.",
  driver: "A module tagged role:driver.",
  storage: "A module tagged role:storage.",
  secure: "A module tagged secret, payment, pii or public-api.",
  ghost: "Generated code (origin: generated).",
  socketed: "Bought-in code (origin: vendored).",
  heatsink: "A module hotter than half the hottest one (a history overlay's hot spots).",
  trigger: "An entry point: how work comes in (a person, always on, or an event).",
};
const FACTORY_TWIN: Record<string, string> = { dial: "bargraph", canmodule: "socketed", shieldcan: "secure", labelled: "ghost" };
const CONTROLS: Record<string, Control[]> = {
  pogo: [COUNT], jtag: [COUNT], dip: [COUNT], oled: [COUNT], opto: [COUNT], passives: [COUNT],
  core: [COUNT, LINKS], library: [COUNT, LINKS], driver: [LINKS, HOT], storage: [COUNT, LINKS], heatsink: [HOT], trigger: [TRIGGER],
};

/** Every part, in the order the view shows them. Built from the registries, so a new role part shows up by itself. */
export function catalogue(): PartSpec[] {
  const out: PartSpec[] = [];
  const has = (name: string) => shapes.has(name);
  // Plain modules: the four package families (circuit/variety.ts), picked by links or by language.
  for (const [family, why] of [
    ["sop", "A plain module with one or two links (or written in a scripting language)."],
    ["gull", "A plain module with three to six links (or compiled)."],
    ["qfn", "A plain module written in a data language (by language only)."],
    ["bga", "A plain module with seven links or more."],
  ] as const)
    out.push({ shape: "chip", label: `chip: ${family}`, group: "Circuit: plain modules", why, params: { family, links: family === "bga" ? 9 : family === "gull" ? 4 : 2, polish: true }, controls: [FAMILY, LINKS] });
  const base: [string, string, Params?][] = [
    ["crystal", "A hub: something many parts meet at."],
    ["led", "A job or a scheduled task, before its trigger is known."],
    ["smd", "A symbol drawn on its own: a function or a class."],
    ["memory", "A datastore."],
    ["memory", "A table in a datastore.", { stick: true }],
    ["header", "An interface or an API."],
    ["jack", "An outside service."],
    ["rom", "A document or a config file."],
    ["standee", "A person (an actor)."],
    ["rail", "A part so many others link to that it is drawn as a rail (Rail from)."],
    ["module", "A module standing straight on a board or the chassis, outside any area."],
    ["package", "A closed container on a big board: what is inside is not shown."],
    ["glasslid", "A closed container on a small board, its insides under glass."],
  ];
  for (const [shape, why, params] of base) if (has(shape)) out.push({ shape, label: params?.stick ? "memory: table" : shape, group: "Circuit: base kinds", why, params });
  for (const name of shapes.names().filter((n) => n.startsWith("role-")).sort()) {
    const key = name.slice(5);
    out.push({ shape: name, group: "Circuit: parts by role", why: ROLE_WHY[key] ?? "A candidate: no fact picks it today.", controls: CONTROLS[key] ?? [COUNT] });
  }
  const factory: [string, string][] = [
    ["machine", "A module (Factory › Module: machine)."],
    ["shed", "A closed container (Factory › Closed container: shed)."],
    ["tanks", "A datastore (Datastore: tanks)."],
    ["racks", "A datastore (Datastore: racks)."],
    ["totes", "A table (Table: totes)."],
    ["gatehouse", "An interface (Interface: gatehouse)."],
    ["dock", "An interface (Interface: dock doors)."],
    ["truck", "An outside service (Outside service: truck)."],
    ["container", "An outside service (Outside service: container)."],
    ["cabinet", "A document (Document: cabinet)."],
    ["notices", "A document (Document: notice board)."],
    ["clock", "A job (Job: clock)."],
    ["arm", "A job (Job: robot arm)."],
    ["crate", "A symbol (Symbol: crate)."],
    ["bin", "A symbol (Symbol: bin)."],
    ["worker", "A person (Person: worker)."],
    ["sorter", "A hub (Hub: sorter)."],
    ["main", "Something many others use: a utility main (Utility main from)."],
  ];
  for (const [shape, why] of factory) if (has(shape)) out.push({ shape, group: "Factory: kinds", why });
  for (const name of shapes.names().filter((n) => n.startsWith("frole-")).sort()) {
    const key = name.slice(6);
    const twin = FACTORY_TWIN[key] ?? key;
    out.push({ shape: name, group: "Factory: parts by role", why: ROLE_WHY[twin] ?? "A candidate: no fact picks it today.", controls: CONTROLS[twin] ?? [COUNT] });
  }
  return out;
}

const BASE: Params = { color: "#5aa9ff", opacity: 1, surface: "solid", width: 1, height: 1, depth: 1, n: 4, links: 4, hot: 0.6, trigger: "person", name: "part", label: "never", users: 9 };

export interface PartsView {
  readonly open: boolean;
  show(): void;
  close(): void;
  /** A picture of the parts a row reaches, drawn with the row at a value, for the compare grid. */
  pictureFor(row: Row, value: Value): Promise<string | null>;
}

const NEAR = { w: 300, h: 200 };

/** `pixelsPerUnit` asks the frame how many pixels a map unit spans at the view on show. */
export function openParts(viewport: HTMLElement, pixelsPerUnit: () => number): PartsView {
  let renderer: THREE.WebGLRenderer | null = null;
  let panel: HTMLElement | null = null;
  let open = false;
  let queue: (() => void)[] = [];
  let timer = 0;
  let ppu = 18;

  const theme = () => themes.getOr("dark", "dark");
  const draw = () => (renderer ??= new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }));

  function lights(scene: THREE.Scene): void {
    scene.add(new THREE.HemisphereLight(0xffffff, 0x334466, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-5, 12, 8);
    scene.add(sun);
  }

  /** The part, its connector ends or its enclosure, as one object; and its size. */
  function subject(spec: PartSpec, params: Params): { object: THREE.Object3D; size: THREE.Vector3 } {
    const shape = shapes.get(spec.shape)!;
    const ctx = buildContext(theme(), "ground");
    const group = new THREE.Group();
    if (shape.category === "node") {
      const node = shape as NodeShape;
      group.add(node.build(params, ctx));
    } else if (shape.category === "connector") {
      const block = shapes.get("chip") as NodeShape;
      const ends = [new THREE.Vector3(-1.4, 0, 0), new THREE.Vector3(1.4, 0, 0.6)];
      if (params.feedback) ends.reverse();
      for (const end of ends) {
        const b = block.build({ ...BASE, width: 0.6, height: 0.4, depth: 0.6, links: 1 }, ctx);
        b.position.copy(end);
        group.add(b);
      }
      const connector = (shape as ConnectorShape).build(params, { ...ctx, directed: true, bundle: 1 });
      connector.setEnds(ends[0]!.clone().setX(ends[0]!.x + 0.4 * Math.sign(ends[1]!.x - ends[0]!.x)), ends[1]!.clone().setX(ends[1]!.x - 0.4 * Math.sign(ends[1]!.x - ends[0]!.x)));
      group.add(connector.object);
    } else {
      const size: [number, number, number] = [4, 0.6, 2.6];
      group.add((shape as EnclosureShape).build(params, { ...ctx, size }));
    }
    const box = new THREE.Box3().setFromObject(group);
    return { object: group, size: box.isEmpty() ? new THREE.Vector3(1, 1, 1) : box.getSize(new THREE.Vector3()) };
  }

  /** Draw a subject from a direction at a size, into a 2D canvas. `unit` fixes the pixels per map unit (the far view). */
  function picture(target: HTMLCanvasElement, object: THREE.Object3D, size: THREE.Vector3, from: THREE.Vector3, w: number, hgt: number, unit?: number): void {
    const r = draw();
    r.setPixelRatio(1);
    r.setSize(w, hgt, false);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(theme().backgroundEdge);
    lights(scene);
    const centre = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
    scene.add(object);
    const camera = new THREE.PerspectiveCamera(unit ? 12 : 34, w / hgt, 0.05, 400);
    const half = Math.tan((camera.fov * Math.PI) / 360);
    const distance = unit ? hgt / (2 * unit * half) : (Math.max(size.x, size.y, size.z) * 0.62) / half + 0.5;
    camera.position.copy(centre).addScaledVector(from.clone().normalize(), distance);
    camera.lookAt(centre);
    r.render(scene, camera);
    target.width = w;
    target.height = hgt;
    target.getContext("2d")!.drawImage(r.domElement, 0, 0);
    scene.remove(object);
  }

  const nearFrom = new THREE.Vector3(-0.55, 0.75, 1);
  /** The map camera at Fit looks from the front, 50 degrees up (scene/framing.ts). */
  const farFrom = new THREE.Vector3(0, Math.sin((50 * Math.PI) / 180), Math.cos((50 * Math.PI) / 180));

  function tile(spec: PartSpec): HTMLElement {
    const params: Params = { ...BASE, ...spec.params };
    const near = h("canvas", { class: "part-near", "aria-label": `${spec.label ?? spec.shape}, near` } as never) as HTMLCanvasElement;
    const far = h("canvas", { class: "part-far", "aria-label": `${spec.label ?? spec.shape}, as big as on the map` } as never) as HTMLCanvasElement;
    const note = h("span", { class: "soft" }, "");
    const redraw = () => {
      try {
        const made = subject(spec, params);
        picture(near, made.object, made.size, nearFrom, NEAR.w, NEAR.h);
        const extent = Math.max(made.size.x, made.size.z, made.size.y * 0.8);
        const px = Math.max(12, Math.min(220, Math.ceil(extent * ppu * 1.3) + 6));
        picture(far, made.object, made.size, farFrom, px, px, ppu);
        note.textContent = `${made.size.x.toFixed(1)} × ${made.size.z.toFixed(1)} units`;
        dispose(made.object);
      } catch (error) {
        note.textContent = `This builder failed: ${error instanceof Error ? error.message : String(error)}`;
      }
    };
    const controls = (spec.controls ?? []).map((c) => {
      let input: HTMLInputElement | HTMLSelectElement;
      if (c.kind === "enum") input = h("select", { "aria-label": c.label }, (c.values ?? []).map((v) => h("option", { value: v }, v))) as HTMLSelectElement;
      else if (c.kind === "boolean") input = h("input", { type: "checkbox", "aria-label": c.label }) as HTMLInputElement;
      else input = h("input", { type: "range", min: String(c.min ?? 0), max: String(c.max ?? 10), step: String(c.step ?? 1), "aria-label": c.label }) as HTMLInputElement;
      const shown = h("output", {}, String(params[c.param] ?? ""));
      if (input instanceof HTMLSelectElement || input.type !== "checkbox") input.value = String(params[c.param] ?? "");
      input.addEventListener("input", () => {
        params[c.param] = input instanceof HTMLSelectElement ? input.value : input.type === "checkbox" ? input.checked : Number(input.value);
        shown.textContent = String(params[c.param]);
        redraw();
      });
      return h("label", { class: "part-control" }, h("span", {}, c.label), input, shown);
    });
    queue.push(redraw);
    return h(
      "div",
      { class: "part" },
      h("div", { class: "part-pictures" }, near, h("div", { class: "part-far-box", title: "As big as it stands in the frame at the view on show" }, far)),
      h("div", { class: "part-name" }, spec.label ?? spec.shape, " ", note),
      h("p", { class: "part-why" }, spec.why),
      controls,
    );
  }

  function pump(): void {
    const next = queue.shift();
    if (!next || !open) return;
    next();
    timer = window.setTimeout(pump, 0);
  }

  function show(): void {
    if (open) return;
    open = true;
    ppu = Math.max(2, pixelsPerUnit());
    const groups = new Map<string, PartSpec[]>();
    for (const spec of catalogue()) groups.set(spec.group, [...(groups.get(spec.group) ?? []), spec]);
    queue = [];
    panel = h(
      "div",
      { class: "parts", role: "region", "aria-label": "Parts" },
      h("div", { class: "parts-head" }, h("strong", {}, "Parts"), h("span", { class: "soft" }, `Every part the layouts can draw, from made-up facts. The small picture is as big as it would stand in the frame at the view on show (${ppu.toFixed(0)} px per map unit). Plain lighting.`), h("button", { class: "primary", onclick: () => close() }, "Back to the map")),
      [...groups].map(([group, list]) => h("section", {}, h("h3", {}, `${group} (${list.length})`), h("div", { class: "parts-grid" }, list.map(tile)))),
    );
    viewport.append(panel);
    pump();
  }

  function close(): void {
    open = false;
    window.clearTimeout(timer);
    panel?.remove();
    panel = null;
  }

  /** The shapes a set's builders draw, as a little scene, for the compare grid's Parts row. */
  async function pictureFor(row: Row, value: Value): Promise<string | null> {
    const knob = knobs.get(row.knob);
    if (!knob) return null;
    const specs: PartSpec[] =
      row.set.probe === "always"
        ? [{ shape: "chip", group: "", why: "", params: { family: "gull", links: 4, polish: true } }, { shape: "role-core", group: "", why: "" }]
        : (row.set.builders ?? []).map((shape): PartSpec =>
            shape === "trace"
              ? { shape, group: "", why: "", params: { color: "#c87533", width: 2, feedback: row.knob === "circuit-feedback" } }
              : shape === "zone"
                ? { shape, group: "", why: "", params: { color: "#3ddbc0", opacity: 1, pour: true, floor: "hatch", stitch: true, thickness: 0.02, padding: 0.35, label: "never" } }
                : { shape, group: "", why: "", params: { color: "#2e7d4f", opacity: 1, thickness: 0.3, padding: 0.7, title: true, fingers: 6, fiducial: true, label: "never" } },
          );
    if (!specs.length) return null;
    const now = knob[row.field];
    try {
      knob[row.field] = value;
      const group = new THREE.Group();
      let x = 0;
      for (const spec of specs) {
        const made = subject(spec, { ...BASE, ...spec.params });
        made.object.position.x = x + made.size.x / 2;
        x += made.size.x + 0.6;
        group.add(made.object);
      }
      group.position.x = -x / 2;
      const holder = new THREE.Group();
      holder.add(group);
      const canvas = document.createElement("canvas");
      const size = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3());
      picture(canvas, holder, size, nearFrom, 480, 300);
      dispose(holder);
      return canvas.toDataURL("image/png");
    } finally {
      knob[row.field] = now;
      await new Promise((done) => window.setTimeout(done, 0));
    }
  }

  return {
    get open() {
      return open;
    },
    show,
    close,
    pictureFor,
  };
}

