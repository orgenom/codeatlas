// The shape gallery: every registered shape with live controls for its params.
// It is the workbench for judging and designing shapes, and a builder can be
// developed here without an atlas. `gallery.html?proposals` shows staged
// candidate shapes next to the core shapes they would replace instead.
import * as THREE from "three";
import type { Scalar } from "./atlas/types";
import { detectHost } from "./host";
import { loadPlugins } from "./plugin";
import {
  animations,
  buildContext,
  dispose,
  shapes,
  type Connector,
  type ConnectorShape,
  type EnclosureShape,
  type NodeShape,
} from "./shapes";
import { resolveColor, themes, type Theme } from "./style/themes";
import { h } from "./ui/dom";
import "./ui/style.css";
import { Vocab, type ParamDef } from "./vocab/vocab";

const root = document.getElementById("app")!;
const host = await detectHost();
await loadPlugins(host.plugins);
const vocab = host.vocab ? new Vocab(host.vocab) : Vocab.core();

let theme: Theme = themes.getOr("dark", "dark");
let mode: "space" | "ground" = "space";

// One renderer draws every tile in turn, then each tile copies the picture.
// That keeps the page to a single WebGL context however many shapes there are.
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
const SIZE = { w: 600, h: 400 };
renderer.setSize(SIZE.w, SIZE.h, false);

interface Tile {
  name: string;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
  params: Record<string, Scalar>;
  defs: Record<string, ParamDef>;
  subject: THREE.Object3D | null;
  connector: Connector | null;
  rebuild(): void;
}

const tiles: Tile[] = [];

function literal(def: ParamDef, value: unknown): Scalar {
  if (def.type === "color") return resolveColor(value ?? def.default, theme);
  return (value ?? def.default ?? (def.type === "boolean" ? false : def.type === "string" ? "" : 1)) as Scalar;
}

function control(tile: Tile, name: string, def: ParamDef): HTMLElement | null {
  const change = (value: Scalar) => {
    tile.params[name] = value;
    tile.rebuild();
  };
  let input: HTMLElement;
  const output = h("output", {}, "");
  if (def.type === "number" || def.type === "integer") {
    const step = def.type === "integer" ? "1" : "0.05";
    input = h("input", {
      type: "range",
      min: String(def.min ?? 0),
      max: String(def.max ?? 10),
      step,
      value: String(def.default ?? 1),
      oninput: (event) => {
        const value = Number((event.target as HTMLInputElement).value);
        output.textContent = String(value);
        change(value);
      },
    });
    output.textContent = String(def.default ?? 1);
  } else if (def.type === "enum" || def.type === "color") {
    const options = def.type === "color" ? vocab.themeTokens() : (def.values ?? []);
    input = h(
      "select",
      { onchange: (event) => change((event.target as HTMLSelectElement).value) },
      options.map((value) => {
        const option = h("option", { value }, value);
        option.selected = value === def.default;
        return option;
      }),
    );
  } else if (def.type === "boolean") {
    input = h("input", {
      type: "checkbox",
      checked: Boolean(def.default),
      onchange: (event) => change((event.target as HTMLInputElement).checked),
    });
  } else {
    return null;
  }
  return h("label", { class: "param", title: def.description }, h("span", {}, name), input, output);
}

function makeTile(name: string): HTMLElement {
  const def = vocab.shape(name);
  const shape = shapes.get(name)!;
  const defs = vocab.shapeParams(name);
  const canvas = h("canvas", {});
  canvas.width = SIZE.w;
  canvas.height = SIZE.h;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, SIZE.w / SIZE.h, 0.1, 200);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334466, 1.15));
  const sun = new THREE.DirectionalLight(0xffffff, 1.5);
  sun.position.set(6, 12, 8);
  scene.add(sun);

  const tile: Tile = {
    name,
    scene,
    camera,
    canvas,
    params: Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, d.default as Scalar])),
    defs,
    subject: null,
    connector: null,
    rebuild() {
      if (tile.subject) {
        scene.remove(tile.subject);
        dispose(tile.subject);
      }
      scene.background = new THREE.Color(theme.backgroundEdge);
      const ctx = buildContext(theme, mode);
      const params = Object.fromEntries(Object.entries(defs).map(([k, d]) => [k, literal(d, tile.params[k])]));
      const group = new THREE.Group();
      tile.connector = null;
      let radius = 2;
      if (shape.category === "node") {
        const node = shape as NodeShape;
        group.add(node.build(params, ctx));
        radius = Math.hypot(...node.bounds(params)) / 2;
      } else if (shape.category === "connector") {
        const block = shapes.get("block") as NodeShape;
        const ends = [new THREE.Vector3(-1.6, -0.3, 0), new THREE.Vector3(1.6, 0.3, 0)];
        for (const end of ends) {
          const b = block.build({ width: 0.6, height: 0.6, depth: 0.6, color: theme.tokens.surface!, opacity: 1, surface: "solid" }, ctx);
          b.position.copy(end);
          group.add(b);
        }
        tile.connector = (shape as ConnectorShape).build(params, { ...ctx, directed: true, bundle: 1 });
        tile.connector.setEnds(ends[0]!.clone().setX(-1.3), ends[1]!.clone().setX(1.3));
        group.add(tile.connector.object);
        radius = 2.3;
      } else {
        const size: [number, number, number] = [3.2, mode === "ground" ? 1.2 : 2.2, 2.6];
        group.add((shape as EnclosureShape).build(params, { ...ctx, size }));
        const block = shapes.get("block") as NodeShape;
        for (const x of [-0.8, 0.8]) {
          const b = block.build({ width: 0.7, height: 0.7, depth: 0.7, color: theme.tokens["accent-1"]!, opacity: 1, surface: "solid" }, ctx);
          b.position.set(x, mode === "ground" ? -size[1] / 2 + 0.47 : 0, 0);
          group.add(b);
        }
        radius = 2.6;
      }
      tile.subject = group;
      scene.add(group);
      const distance = (Math.max(0.6, radius) / Math.sin((camera.fov * Math.PI) / 360)) * 1.15;
      camera.position.set(0.55, 0.4, 1).normalize().multiplyScalar(distance);
      camera.lookAt(0, 0, 0);
    },
  };
  tiles.push(tile);
  const rebuild = tile.rebuild;
  // A builder under development will throw sometimes. Show that on its own tile.
  tile.rebuild = () => {
    try {
      rebuild();
      canvas.title = "";
    } catch (error) {
      canvas.title = `This builder failed: ${error instanceof Error ? error.message : String(error)}`;
      console.error(name, error);
    }
  };
  tile.rebuild();
  return h(
    "div",
    { class: "tile surface" },
    canvas,
    h("h2", {}, name, " ", h("span", { class: "chip" }, shape.category)),
    h("p", { class: "meaning" }, def?.meaning ?? "Registered by a plugin, with no definition in the vocabulary."),
    Object.entries(defs).map(([param, d]) => control(tile, param, d)),
  );
}

function applyTheme(): void {
  root.style.setProperty("--bg", theme.background);
  root.style.setProperty("--panel", theme.panel);
  root.style.setProperty("--panel-border", theme.panelBorder);
  for (const [token, value] of Object.entries(theme.tokens)) root.style.setProperty(`--${token}`, value);
  for (const tile of tiles) tile.rebuild();
}

function showGallery(): void {
  const order = { node: 0, connector: 1, enclosure: 2 };
  const names = shapes.names().sort((a, b) => order[shapes.get(a)!.category] - order[shapes.get(b)!.category]);
  root.append(
    h(
      "div",
      { class: "gallery-head" },
      h("h1", {}, "Shape gallery"),
      h("span", { class: "hint" }, `${names.length} shapes`),
      h(
        "select",
        { "aria-label": "Theme", onchange: (e) => ((theme = themes.getOr((e.target as HTMLSelectElement).value, "dark")), applyTheme()) },
        themes.entries().map(([value, t]) => h("option", { value }, t.label)),
      ),
      h(
        "select",
        { "aria-label": "Layout mode", title: "Enclosures draw differently when floating and when on the ground.", onchange: (e) => ((mode = (e.target as HTMLSelectElement).value as typeof mode), applyTheme()) },
        h("option", { value: "space" }, "Floating"),
        h("option", { value: "ground" }, "On the ground"),
      ),
      h("a", { href: "./gallery.html?proposals", title: "Candidate shapes, judged next to the ones they would replace." }, "Proposals"),
      h("a", { href: "./index.html" }, "Back to the viewer"),
    ),
    h("div", { class: "gallery-grid" }, names.map(makeTile)),
  );
  applyTheme();

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime();
    for (const tile of tiles) {
      // Only draw tiles that are on screen.
      const rect = tile.canvas.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight || !tile.subject) continue;
      tile.subject.rotation.y = t * 0.35;
      const inner = tile.subject.children[0];
      if (inner && shapes.get(tile.name)!.category === "node") {
        animations.getOr(String(tile.params.animation ?? "none"), "none")(inner, t * Number(tile.params.animation_speed ?? 1));
        (inner.userData.tick as ((t: number) => void) | undefined)?.(t);
      }
      tile.connector?.tick?.(t);
      renderer.render(tile.scene, tile.camera);
      tile.canvas.getContext("2d")!.drawImage(renderer.domElement, 0, 0);
    }
  });
}

// Proposals live in their own chunk, loaded only here, so the viewer never carries them.
if (new URLSearchParams(location.search).has("proposals")) {
  const { mountProposals } = await import("./proposals/view");
  (window as unknown as { codeatlasProposals: unknown }).codeatlasProposals = mountProposals(root, renderer);
} else {
  showGallery();
}
