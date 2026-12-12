// The scene stage: the only part of the viewer that draws. It is handed frames
// (see view/compose.ts) and keeps three.js objects in step with them, building
// only what changed and easing everything else into place.
import * as THREE from "three";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import type { Vec3 } from "../layout/types";
import {
  animations,
  buildContext,
  dispose,
  shapes,
  type Connector,
  type ConnectorContext,
  type ConnectorShape,
  type EnclosureShape,
  type NodeShape,
  type BuildContext,
  type Params,
} from "../shapes";
import type { Finish } from "../shapes/surfaces";
import { mixHex, type Theme } from "../style/themes";
import type { Frame, FrameEdge, FrameEnclosure, FrameNode } from "../view/compose";
import { cameras, type CameraRig } from "./cameras";
import { audit, exempt, refKey, tag, type DataRef } from "./dataref";
import { ExtrasLayer } from "./extrasLayer";
import { MarksLayer, type MarkAnchors } from "./marksLayer";
import { Batch } from "./batch";
import { crossings } from "./crossings";
import { IdPicker } from "./picker";

/**
 * Something drawn over the frame that changes between frames, such as live
 * traffic. It is placed every drawn frame from the same anchors as marks, and
 * keeps the scene drawing while `active`. Its meshes carry DataRefs like
 * everything else (an instanced mesh answers per copy through `userData.refs`).
 */
export interface SceneOverlay {
  readonly object: THREE.Object3D;
  readonly active: boolean;
  place(t: number, anchors: MarkAnchors, camera: THREE.Vector3, motion: boolean): void;
  dispose?(): void;
}

/** What the pointer is on. Everything drawn answers with one of these. */
export type Pick = DataRef;

export interface SceneCallbacks {
  onHover(pick: Pick | null, x: number, y: number): void;
  onSelect(pick: Pick | null): void;
  /** A right click that did not move: offer what can be done with the thing, at this place on the page. */
  onMenu(pick: Pick | null, x: number, y: number): void;
  /** Double click: open or close a container. */
  onOpen(pick: Pick): void;
  /** A shape was dragged by this much in world space. */
  onDragEnd(id: string, delta: Vec3): void;
  /** A builder threw. The scene drew the neutral shape for its category instead. */
  onBuildError(shape: string, error: unknown): void;
}

/** How sharp to draw. `auto` starts sharp and gives up resolution if frames come slowly. */
export type Quality = "auto" | "sharp" | "fast";

export interface SceneStats {
  /** Frames drawn in the last second. Zero when nothing is changing, which is the point. */
  fps: number;
  /** Milliseconds of script per drawn frame, averaged over the last second. */
  frameMs: number;
  drawCalls: number;
  triangles: number;
  /** Canvas pixels per screen pixel. */
  pixelRatio: number;
  /** Frames drawn since the scene was made. */
  renders: number;
}

interface NodeRecord {
  root: THREE.Group;
  /** The part animations move, so they never fight the layout. */
  inner: THREE.Group;
  signature: string;
  target: THREE.Vector3;
  size: Vec3;
  glass: boolean;
  animate: (object: THREE.Object3D, t: number) => void;
  /** False for the `none` animation, so a still scene can stop drawing. */
  animated: boolean;
  speed: number;
  tick?: (t: number) => void;
  pin: Pin;
  name: string;
  label: boolean;
}

interface EnclosureRecord {
  root: THREE.Group;
  signature: string;
  target: THREE.Vector3;
  size: Vec3;
  glass: boolean;
  pin: Pin;
}

interface EdgeRecord {
  connector: Connector;
  signature: string;
  a: string;
  b: string;
  glass: boolean;
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** The route the layout gave this link, or null when it is drawn straight between its ends. */
  path: Vec3[] | null;
}

/** The shared stretch of a trunk (view/trunks.ts), drawn once over the belts that ride it. */
interface TrunkRecord {
  connector: Connector;
  signature: string;
  points: Vec3[];
}

/** The marker at a starting point: chevrons on the floor pointing in, and a "Start" pin. */
interface StartRecord {
  root: THREE.Group;
  chevrons: THREE.Mesh[];
  pin: Pin;
  glass: boolean;
  primary: boolean;
}

/** One flat chevron pointing along +x, lying on the floor. Shared by every start marker. */
const CHEVRON = (() => {
  const shape = new THREE.Shape();
  shape.moveTo(-0.16, -0.3);
  shape.lineTo(0.0, -0.3);
  shape.lineTo(0.2, 0);
  shape.lineTo(0.0, 0.3);
  shape.lineTo(-0.16, 0.3);
  shape.lineTo(0.04, 0);
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.rotateX(-Math.PI / 2);
  geometry.userData.shared = true;
  return geometry;
})();

interface Pin {
  object: CSS2DObject;
  element: HTMLElement;
}

/** How solid a link nobody cited a source for is drawn: a ghost of its own shape. */
const INFERRED_OPACITY = 0.4;
const v3 = (v: Vec3) => new THREE.Vector3(v[0], v[1], v[2]);
const UNIT_BOX = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
/** The ring on a closed container. One geometry for all of them. */
const BADGE = new THREE.TorusGeometry(0.14, 0.028, 8, 24);
BADGE.userData.shared = true;

/** Dispose everything under an object, shared or not: for templates nothing uses any more. */
function disposeShared(root: THREE.Object3D): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) m.dispose();
  });
}

/** Swap an object's materials for glass, or put the originals back. */
function setGlass(root: THREE.Object3D, on: boolean, glass: Finish): void {
  root.traverse((child) => {
    if (child.userData.decoration) {
      child.visible = !on;
      return;
    }
    const drawable = child as THREE.Mesh | THREE.Line;
    if (!(drawable as THREE.Mesh).isMesh && !(drawable as THREE.Line).isLine) return;
    if (on) {
      drawable.userData.solid ??= drawable.material;
      drawable.material = (drawable as THREE.Mesh).isMesh ? glass.fill : glass.edge!;
    } else if (drawable.userData.solid) {
      drawable.material = drawable.userData.solid as THREE.Material;
      delete drawable.userData.solid;
    }
  });
}

/** Where the line from one box's centre towards a point leaves the box. */
function exitPoint(center: THREE.Vector3, size: Vec3, towards: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const d = out.copy(towards).sub(center);
  let t = 1;
  const half = [size[0] / 2, size[1] / 2, size[2] / 2];
  const parts = [d.x, d.y, d.z];
  for (let i = 0; i < 3; i++) {
    const p = Math.abs(parts[i]!);
    if (p > 1e-9) t = Math.min(t, half[i]! / p);
  }
  return out.copy(center).addScaledVector(d, Math.min(1, t));
}

export class SceneView {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.1, 4000);
  /** The camera controls in use. Swapped when the scheme setting changes. */
  controls!: CameraRig;
  private readonly labels = new CSS2DRenderer();
  private readonly scene = new THREE.Scene();
  private readonly nodeLayer = new THREE.Group();
  private readonly edgeLayer = new THREE.Group();
  /** The links as drawn: their meshes merged into a few instanced draws. See scene/batch.ts. */
  private readonly edgeBatch = new Batch(this.edgeLayer);
  /** Node bodies by look, copied for every node that has that look. See `nodeBody`. */
  private nodeTemplates = new Map<string, THREE.Object3D>();
  private badge: THREE.MeshBasicMaterial | null = null;
  /** Materials links share, by finish. Shared so links of one look can be drawn together. */
  private edgeFinishes = new Map<string, Finish>();
  private readonly enclosureLayer = new THREE.Group();
  private readonly nodes = new Map<string, NodeRecord>();
  private readonly enclosures = new Map<string, EnclosureRecord>();
  private readonly edges = new Map<string, EdgeRecord>();
  private readonly trunks = new Map<string, TrunkRecord>();
  private readonly starts = new Map<string, StartRecord>();
  private readonly startLayer = new THREE.Group();
  private readonly raycaster = new THREE.Raycaster();
  private readonly clock = new THREE.Clock();
  private readonly selectionBox = exempt(new THREE.LineSegments(UNIT_BOX, new THREE.LineBasicMaterial()), "selection");
  private readonly hoverBox = exempt(new THREE.LineSegments(UNIT_BOX, new THREE.LineBasicMaterial({ transparent: true, opacity: 0.5 })), "hover");
  private readonly litBox = exempt(new THREE.LineSegments(UNIT_BOX, new THREE.LineBasicMaterial({ transparent: true })), "flow-highlight");
  private readonly marker = new THREE.Group();
  private readonly marks = new MarksLayer();
  private readonly extras = new ExtrasLayer((ref) => this.callbacks.onSelect(ref));
  private readonly picker = new IdPicker();
  private readonly overlays: SceneOverlay[] = [];
  private stars: THREE.Points | null = null;
  private info = false;

  private theme: Theme;
  private mode: "space" | "ground" = "space";
  private glass!: Finish;
  private frame: Frame | null = null;
  /** The direction the scene is framed from. A layout strategy sets it. */
  viewFrom: Vec3 = [0.55, 0.35, 1];
  private motion = true;
  private markerState: { edge: string | null; reversed: boolean; at: string; started: number } | null = null;
  private cameraMove: { from: THREE.Vector3; to: THREE.Vector3; targetFrom: THREE.Vector3; targetTo: THREE.Vector3; started: number } | null = null;
  private pointer = { x: 0, y: 0, moved: false, down: false, downX: 0, downY: 0 };
  private drag: { id: string; plane: THREE.Plane; offset: THREE.Vector3; start: THREE.Vector3 } | null = null;
  private hovered: string | null = null;
  private hoverRef: Pick | null = null;
  private hoverPinned: string | null = null;
  private hoverEvent: PointerEvent | null = null;
  private running = true;
  private scheme = "";
  /** Set when something changed that the next frame must draw. */
  private dirty = true;
  private routesStale = true;
  private lastAnimated = 0;
  private quality: Quality = "auto";
  private pixelRatio = 1;
  private slowFrames = 0;
  private lastFrameAt = 0;
  private counters = { renders: 0, window: 0, windowMs: 0, since: 0, fps: 0, frameMs: 0 };

  constructor(
    private readonly host: HTMLElement,
    theme: Theme,
    private readonly callbacks: SceneCallbacks,
    options: { camera?: string; quality?: Quality } = {},
  ) {
    this.theme = theme;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    this.quality = options.quality ?? "auto";
    this.pixelRatio = this.startingRatio();
    this.renderer.setPixelRatio(this.pixelRatio);
    host.append(this.renderer.domElement);
    this.labels.domElement.className = "pin-layer";
    host.append(this.labels.domElement);

    this.setCamera(options.camera ?? "free");

    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x334466, 1.15));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(6, 12, 8);
    this.scene.add(sun, this.enclosureLayer, this.edgeLayer, this.edgeBatch.object, this.nodeLayer, this.startLayer, this.marks.object, this.extras.object, this.selectionBox, this.hoverBox, this.litBox, this.marker);
    this.selectionBox.visible = this.hoverBox.visible = this.litBox.visible = this.marker.visible = false;
    this.marker.add(
      new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff })),
      new THREE.Mesh(
        new THREE.SphereGeometry(0.3, 16, 12),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }),
      ),
    );

    this.applyTheme();
    this.bindPointer();
    new ResizeObserver(() => this.resize()).observe(host);
    this.resize();
    this.renderer.setAnimationLoop(() => this.render());
  }

  // -- theme and mode ---------------------------------------------------------------

  setTheme(theme: Theme): void {
    this.theme = theme;
    this.applyTheme();
    this.rebuildAll();
  }

  setMotion(on: boolean): void {
    this.motion = on;
    this.invalidate();
  }

  /** Ask for a frame. Nothing is drawn while nothing changes. */
  /** Draw something that changes between frames. Returns a function that takes it away again. */
  addOverlay(overlay: SceneOverlay): () => void {
    this.overlays.push(overlay);
    this.scene.add(overlay.object);
    this.invalidate();
    return () => {
      const at = this.overlays.indexOf(overlay);
      if (at >= 0) this.overlays.splice(at, 1);
      this.scene.remove(overlay.object);
      overlay.dispose?.();
      this.invalidate();
    };
  }

  invalidate(): void {
    this.dirty = true;
  }

  /** Switch what the mouse and keys do, keeping the current view. */
  setCamera(name: string): void {
    const scheme = cameras.getOr(name, "free");
    if (this.scheme === name && this.controls) return;
    const target = this.controls?.target.clone() ?? new THREE.Vector3();
    this.controls?.dispose();
    this.scheme = name;
    this.controls = scheme.create(this.camera, this.renderer.domElement, {
      pointUnder: (x, y) => this.pointUnder(x, y),
      onGrab: () => (this.cameraMove = null),
    });
    this.controls.setView(this.camera.position.clone(), target);
    this.invalidate();
  }

  // -- quality ----------------------------------------------------------------------

  private startingRatio(): number {
    const device = window.devicePixelRatio || 1;
    return this.quality === "fast" ? Math.min(1, device) : Math.min(2, device);
  }

  setQuality(quality: Quality): void {
    this.quality = quality;
    this.slowFrames = 0;
    this.setPixelRatio(this.startingRatio());
  }

  private setPixelRatio(ratio: number): void {
    if (ratio === this.pixelRatio) return;
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.resize();
  }

  /**
   * In `auto`, a run of slow frames while the picture is moving trades
   * resolution for speed, one step at a time. It never steps back up by
   * itself, so the picture does not flicker between two sharpnesses.
   */
  private watchFrameRate(interval: number): void {
    if (this.quality !== "auto" || this.pixelRatio <= 0.75) return;
    this.slowFrames = interval > 30 && interval < 400 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames < 20) return;
    this.slowFrames = 0;
    this.setPixelRatio(Math.max(0.75, this.pixelRatio * 0.75));
  }

  stats(): SceneStats {
    const info = this.renderer.info.render;
    return {
      fps: this.counters.fps,
      frameMs: this.counters.frameMs,
      drawCalls: info.calls,
      triangles: info.triangles,
      pixelRatio: Math.round(this.pixelRatio * 100) / 100,
      renders: this.counters.renders,
    };
  }

  private applyTheme(): void {
    const { theme } = this;
    this.scene.background = new THREE.Color(theme.background);
    this.scene.fog = new THREE.FogExp2(theme.background, this.mode === "space" ? 0.009 : 0.004);
    this.glass = buildContext(theme, this.mode).finish("glass", theme.glass, 1);
    (this.selectionBox.material as THREE.LineBasicMaterial).color.set(theme.tokens.ink ?? "#ffffff");
    (this.hoverBox.material as THREE.LineBasicMaterial).color.set(theme.tokens.ink ?? "#ffffff");
    (this.litBox.material as THREE.LineBasicMaterial).color.set(theme.tokens.warn ?? "#ffc857");
    for (const child of this.marker.children) {
      ((child as THREE.Mesh).material as THREE.MeshBasicMaterial).color.set(theme.tokens.warn ?? "#ffc857");
    }
    this.buildStars();
    this.invalidate();
  }

  /** Faint points far away. In a floating space they are the only cue for depth and rotation. */
  private buildStars(): void {
    if (this.stars) {
      this.scene.remove(this.stars);
      dispose(this.stars);
      this.stars = null;
    }
    if (this.mode !== "space") return;
    const positions = new Float32Array(900 * 3);
    let seed = 1234567;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    for (let i = 0; i < 900; i++) {
      const p = new THREE.Vector3(random(), random(), random()).normalize().multiplyScalar(260 + Math.abs(random()) * 500);
      positions.set([p.x, p.y, p.z], i * 3);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.stars = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        color: this.theme.tokens.muted ?? "#888888",
        size: 1.6,
        sizeAttenuation: false,
        transparent: true,
        opacity: this.theme.dark ? 0.55 : 0.3,
        fog: false,
      }),
    );
    exempt(this.stars, "backdrop");
    this.scene.add(this.stars);
  }

  private rebuildAll(): void {
    this.forgetEdgeFinishes();
    const templates = this.nodeTemplates;
    this.nodeTemplates = new Map();
    for (const record of this.nodes.values()) record.signature = "";
    for (const record of this.enclosures.values()) record.signature = "";
    for (const record of this.edges.values()) record.signature = "";
    for (const record of this.trunks.values()) record.signature = "";
    for (const id of [...this.starts.keys()]) this.removeStart(id);
    if (this.frame) this.update(this.frame);
    // Every node was built again from new templates, so nothing draws with the old ones any more.
    for (const template of templates.values()) disposeShared(template);
  }

  // -- frames -----------------------------------------------------------------------

  update(frame: Frame): void {
    const first = this.frame === null;
    if (frame.mode !== this.mode) {
      this.mode = frame.mode;
      this.applyTheme();
      for (const record of this.enclosures.values()) record.signature = "";
    }
    this.frame = frame;
    this.info = frame.info;
    this.marks.update(frame.marks);
    this.extras.update(frame.extras, this.motion);
    this.invalidate();
    this.routesStale = true;
    const ctx = buildContext(this.theme, this.mode);
    const snap = first || !this.motion;

    // Nodes.
    const seen = new Set<string>();
    for (const node of frame.nodes) {
      seen.add(node.id);
      const signature = JSON.stringify([node.look.shape, node.look.params, node.tint, node.more]);
      let record = this.nodes.get(node.id);
      if (!record || record.signature !== signature) {
        const previous = record;
        record = this.buildNode(node, ctx, signature);
        // A node that just appeared starts where its container was, so it grows out of it.
        const origin = previous?.root.position ?? this.originFor(node.id, frame) ?? v3(node.center);
        record.root.position.copy(snap ? v3(node.center) : origin);
        if (previous) this.removeNode(node.id);
        this.nodes.set(node.id, record);
        this.nodeLayer.add(record.root);
      }
      record.target.copy(v3(node.center));
      record.size = node.size;
      if (snap) record.root.position.copy(record.target);
      if (record.glass !== node.glass) {
        setGlass(record.inner, node.glass, this.glass);
        record.glass = node.glass;
      }
      record.name = node.name;
      record.label = node.label;
      this.updatePin(record.pin, node.name, node.label || node.id === this.hoverPinned, node.glass, node.selected);
    }
    for (const id of [...this.nodes.keys()]) if (!seen.has(id)) this.removeNode(id);

    // Enclosures.
    const seenEnclosures = new Set<string>();
    for (const enclosure of frame.enclosures) {
      seenEnclosures.add(enclosure.key);
      const rounded = enclosure.size.map((s) => Math.round(s * 50) / 50);
      const signature = JSON.stringify([enclosure.look.shape, enclosure.look.params, rounded, enclosure.depth, enclosure.terrace]);
      let record = this.enclosures.get(enclosure.key);
      if (!record || record.signature !== signature) {
        const position = record?.root.position.clone();
        if (record) this.removeEnclosure(enclosure.key);
        record = this.buildEnclosure(enclosure, ctx, signature);
        record.root.position.copy(position && !snap ? position : v3(enclosure.center));
        this.enclosures.set(enclosure.key, record);
        this.enclosureLayer.add(record.root);
      }
      record.target.copy(v3(enclosure.center));
      record.size = enclosure.size;
      if (snap) record.root.position.copy(record.target);
      if (record.glass !== enclosure.glass) {
        setGlass(record.root, enclosure.glass, this.glass);
        record.glass = enclosure.glass;
      }
      record.pin.object.position.set(0, enclosure.size[1] / 2, 0);
      this.updatePin(record.pin, enclosure.name, enclosure.label, enclosure.glass, enclosure.selected);
    }
    for (const key of [...this.enclosures.keys()]) if (!seenEnclosures.has(key)) this.removeEnclosure(key);

    // Edges.
    const seenEdges = new Set<string>();
    for (const edge of frame.edges) {
      seenEdges.add(edge.key);
      const signature = JSON.stringify([edge.look.shape, edge.look.params, edge.bundle, edge.directed, edge.faint, edge.selected, edge.inferred, frame.routing]);
      let record = this.edges.get(edge.key);
      if (!record || record.signature !== signature) {
        if (record) this.removeEdge(edge.key);
        record = this.buildEdge(edge, { ...ctx, finish: this.edgeFinish }, signature);
        this.edges.set(edge.key, record);
        this.edgeLayer.add(record.connector.object);
      }
      if (record.glass !== edge.glass) {
        setGlass(record.connector.object, edge.glass, this.glass);
        record.glass = edge.glass;
      }
      if (edge.path !== record.path) {
        record.path = edge.path;
        if (edge.path && record.connector.setPath) record.connector.setPath(edge.path.map(v3));
        else if (edge.path) record.connector.setEnds(v3(edge.path[0]!), v3(edge.path[edge.path.length - 1]!));
        // Back to a straight link: forget the old ends so the next frame places it.
        record.from.set(Infinity, 0, 0);
        // A routed link that marks where it crosses a boundary (an arc's portals).
        if (record.connector.setCrossings) {
          const walls = edge.path && frame.routing === "conveyor" ? this.wallsOf(frame) : [];
          record.connector.setCrossings(edge.path ? crossings(edge.path, walls).map((c) => ({ at: v3(c.at), color: c.color })) : []);
        }
      }
      // While its route is being worked out elsewhere a link is not drawn, rather than drawn straight through things.
      record.connector.object.visible = !(frame.routesPending && !edge.path);
    }
    for (const key of [...this.edges.keys()]) if (!seenEdges.has(key)) this.removeEdge(key);
    this.syncTrunks(frame, ctx);
    this.edgeBatch.dirty = true;

    // Starting points.
    const seenStarts = new Set<string>();
    for (const start of frame.starts) {
      seenStarts.add(start.id);
      let record = this.starts.get(start.id);
      if (!record) {
        record = this.buildStart(start.id);
        this.starts.set(start.id, record);
        this.startLayer.add(record.root);
      }
      record.glass = start.glass;
      record.primary = start.primary;
      record.root.scale.setScalar(start.primary ? 1 : 0.6);
      record.pin.element.title = start.flows.length ? `Starts: ${start.flows.join(", ")}` : "Nothing feeds this, so reading starts here";
      this.updatePin(record.pin, "Start", start.primary && !start.glass, false, false);
    }
    for (const id of [...this.starts.keys()]) if (!seenStarts.has(id)) this.removeStart(id);

    // Flow marker.
    const marker = frame.marker;
    if (!marker) {
      this.markerState = null;
    } else if (!this.markerState || this.markerState.at !== marker.at || this.markerState.edge !== marker.edge) {
      this.markerState = { ...marker, started: this.clock.getElapsedTime() };
    }
    if (marker) tag(this.marker, { type: "step", id: marker.flow, part: "marker", index: marker.step, flow: marker.flow });

    this.viewFrom = frame.viewFrom;
    if (first) this.fit(false);
  }

  private originFor(id: string, frame: Frame): THREE.Vector3 | null {
    const parent = frame.visible.get(id)?.parent;
    const record = parent ? (this.nodes.get(parent) ?? this.enclosures.get(`entity:${parent}`)) : null;
    return record ? record.root.position.clone() : null;
  }

  /**
   * Run a builder, falling back to the neutral shape if it throws. A plugin's
   * bug should cost one shape its look, not the whole scene.
   */
  private safely<T>(shape: string, build: () => T, fallback: () => T): T {
    try {
      return build();
    } catch (error) {
      if (!this.reported.has(shape)) {
        this.reported.add(shape);
        this.callbacks.onBuildError(shape, error);
      }
      return fallback();
    }
  }

  private readonly reported = new Set<string>();

  /**
   * A node's body, from a template when another node already has the same look.
   * A scene of hundreds of modules has far fewer distinct looks, and building a
   * shape (its geometry, outline and materials) was most of what an explode step
   * cost after layout. A copy shares the template's geometry and materials, which
   * are marked shared so removing one node never disposes them. Shapes that move
   * themselves (`userData.tick`) are built fresh each time, because a copy would
   * not move.
   */
  private nodeBody(shape: string, params: Params, ctx: BuildContext, build: () => THREE.Object3D): THREE.Object3D {
    const key = `${this.mode}|${shape}|${JSON.stringify(params)}`;
    const template = this.nodeTemplates.get(key);
    if (template) return template.clone();
    const built = build();
    if (built.userData.tick) return built;
    try {
      const copy = built.clone();
      built.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.userData.shared = true;
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        for (const m of Array.isArray(material) ? material : material ? [material] : []) m.userData.shared = true;
      });
      this.nodeTemplates.set(key, built);
      return copy;
    } catch {
      return built; // Something in it cannot be copied. Use it as it is.
    }
  }

  private badgeMaterial(): THREE.Material {
    const color = this.theme.tokens.ink ?? "#ffffff";
    if (this.badge?.color.getHexString() !== new THREE.Color(color).getHexString()) {
      this.badge?.dispose();
      this.badge = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 });
      this.badge.userData.shared = true;
    }
    return this.badge;
  }

  private makePin(pick: Pick, className: string): Pin {
    const element = document.createElement("div");
    element.className = `pin ${className}`;
    element.addEventListener("click", (event) => {
      event.stopPropagation();
      this.callbacks.onSelect(pick);
    });
    element.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      this.callbacks.onOpen(pick);
    });
    const object = new CSS2DObject(element);
    object.center.set(0.5, 1);
    object.visible = false;
    return { object, element };
  }

  private updatePin(pin: Pin, name: string, visible: boolean, glass: boolean, selected: boolean): void {
    pin.object.visible = visible;
    if (!visible) return;
    if (pin.element.textContent !== name) pin.element.textContent = name; // Text only, never HTML.
    pin.element.classList.toggle("is-glass", glass);
    pin.element.classList.toggle("is-selected", selected);
  }

  private buildNode(node: FrameNode, ctx: ReturnType<typeof buildContext>, signature: string): NodeRecord {
    const shape = shapes.getOr(node.look.shape, "block") as NodeShape;
    let params = node.look.params;
    if (node.tint) {
      params = { ...params, color: mixHex(String(params.color), node.tint.color, node.tint.strength) };
    }
    const built = this.nodeBody(node.look.shape, params, ctx, () =>
      this.safely(
        node.look.shape,
        () => shape.build(params, ctx),
        () => (shapes.getOr("block", "block") as NodeShape).build(params, ctx),
      ),
    );
    const inner = new THREE.Group();
    inner.add(built);
    const root = new THREE.Group();
    root.add(inner);
    root.userData.entity = node.id;
    tag(root, { type: "entity", id: node.id, part: "body" });
    if (node.more) {
      // A ring on top is the badge for what is inside. Hovering it says how many, and a click opens the container.
      const ring = new THREE.Mesh(BADGE, this.badgeMaterial());
      ring.rotation.x = Math.PI / 2;
      ring.position.y = node.size[1] / 2 + 0.16;
      ring.userData.decoration = true;
      tag(ring, { type: "entity", id: node.id, part: "badge" });
      root.add(ring);
    }
    const pin = this.makePin({ type: "entity", id: node.id }, "pin-node");
    pin.object.position.set(0, node.size[1] / 2 + 0.25, 0);
    root.add(pin.object);
    const animation = String(params.animation ?? "none");
    const tick = built.userData.tick as ((t: number) => void) | undefined;
    return {
      root,
      inner,
      signature,
      target: new THREE.Vector3(),
      size: node.size,
      glass: false,
      animate: animations.getOr(animation, "none"),
      animated: (animation !== "none" && animations.has(animation)) || Boolean(tick),
      speed: Number(params.animation_speed ?? 1),
      tick,
      pin,
      name: node.name,
      label: node.label,
    };
  }

  private buildEnclosure(enclosure: FrameEnclosure, ctx: ReturnType<typeof buildContext>, signature: string): EnclosureRecord {
    const shape = shapes.getOr(enclosure.look.shape, "plate") as EnclosureShape;
    const root = new THREE.Group();
    const context = { ...ctx, size: enclosure.size, depth: enclosure.depth, terrace: enclosure.terrace };
    root.add(
      this.safely(
        enclosure.look.shape,
        () => shape.build(enclosure.look.params, context),
        () => (shapes.getOr("plate", "plate") as EnclosureShape).build(enclosure.look.params, context),
      ),
    );
    // The whole enclosure answers for its owner: the floor, the walls and the corner marks.
    tag(root, { type: enclosure.type, id: enclosure.id, part: "floor" });
    const pin = this.makePin({ type: enclosure.type, id: enclosure.id }, `pin-enclosure pin-${enclosure.type}`);
    root.add(pin.object);
    return { root, signature, target: new THREE.Vector3(), size: enclosure.size, glass: false, pin };
  }

  /**
   * A link's params as drawn. A link nobody cited a source for keeps its shape
   * but is drawn see-through, a ghost of itself: how solid it looks is how sure
   * the atlas is of it. There is no confidence figure yet, so every guess gets
   * the same ghost.
   */
  private edgeParams(edge: FrameEdge, selected = edge.selected): Record<string, string | number | boolean> {
    let params = edge.look.params;
    const opacity = Number(params.opacity ?? 1) * (edge.inferred ? INFERRED_OPACITY : 1) * (edge.faint ? 0.45 : 1);
    if (opacity !== Number(params.opacity ?? 1)) params = { ...params, opacity: +opacity.toFixed(3) };
    if (selected) params = { ...params, color: this.theme.tokens.ink ?? "#ffffff" };
    return params;
  }

  private buildConnector(edge: FrameEdge, params: Record<string, string | number | boolean>, context: ConnectorContext): Connector {
    const shape = shapes.getOr(edge.look.shape, "line") as ConnectorShape;
    return this.safely(
      edge.look.shape,
      () => shape.build(params, context),
      () => (shapes.getOr("line", "line") as ConnectorShape).build(params, context),
    );
  }

  private buildEdge(edge: FrameEdge, ctx: ReturnType<typeof buildContext>, signature: string): EdgeRecord {
    const context = { ...ctx, directed: edge.directed, bundle: edge.bundle, routing: this.frame?.routing ?? "direct" };
    const connector = this.buildConnector(edge, this.edgeParams(edge), context);
    tag(connector.object, { type: "edge", id: edge.key });
    return {
      connector,
      signature,
      a: edge.a,
      b: edge.b,
      glass: false,
      // Infinity, so the first frame always counts as a move and places the connector.
      from: new THREE.Vector3(Infinity, 0, 0),
      to: new THREE.Vector3(Infinity, 0, 0),
      path: null,
    };
  }

  private removeNode(id: string): void {
    const record = this.nodes.get(id);
    if (!record) return;
    this.nodeLayer.remove(record.root);
    record.pin.element.remove();
    dispose(record.root);
    this.nodes.delete(id);
  }

  private removeEnclosure(key: string): void {
    const record = this.enclosures.get(key);
    if (!record) return;
    this.enclosureLayer.remove(record.root);
    record.pin.element.remove();
    dispose(record.root);
    this.enclosures.delete(key);
  }

  private buildStart(id: string): StartRecord {
    const root = new THREE.Group();
    const color = this.theme.tokens.good ?? "#4fd18b";
    const chevrons = [0, 1, 2].map((i) => {
      // Each chevron has its own material so they can light up one after another.
      const mesh = new THREE.Mesh(
        CHEVRON,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }),
      );
      mesh.position.x = -0.36 * (2 - i);
      root.add(mesh);
      return mesh;
    });
    tag(root, { type: "start", id });
    const pin = this.makePin({ type: "start", id }, "pin-start");
    pin.object.position.set(-0.5, 0.12, 0); // Low, by the chevrons, so it does not cover the name above.
    root.add(pin.object);
    return { root, chevrons, pin, glass: false, primary: true };
  }

  private removeStart(id: string): void {
    const record = this.starts.get(id);
    if (!record) return;
    this.startLayer.remove(record.root);
    record.pin.element.remove();
    dispose(record.root);
    this.starts.delete(id);
  }

  /**
   * Keep each start marker at the upstream side of its station: on the floor
   * in front of the face work enters by, pointing in.
   */
  private placeStarts(t: number): void {
    for (const [id, record] of this.starts) {
      const box = this.boxOf(id);
      record.root.visible = Boolean(box);
      if (!box) continue;
      const y = this.mode === "ground" ? box.position.y - box.size[1] / 2 + 0.04 : box.position.y;
      record.root.position.set(box.position.x - box.size[0] / 2 - 0.3, y, box.position.z);
      record.chevrons.forEach((mesh, i) => {
        const wave = this.motion ? 0.45 + 0.55 * Math.max(0, Math.sin(t * 3.2 - i * 0.9)) : 0.9;
        (mesh.material as THREE.MeshBasicMaterial).opacity = record.glass ? 0.12 : record.primary ? wave : 0.4;
      });
    }
  }

  /** One finish per look, shared by every link that has it. Kept until the theme changes. */
  private readonly edgeFinish = (surface: string, color: string, opacity: number, emphasis = 0): Finish => {
    const key = `${surface}|${color}|${opacity}|${emphasis}`;
    let finish = this.edgeFinishes.get(key);
    if (!finish) {
      finish = buildContext(this.theme, this.mode).finish(surface, color, opacity, emphasis);
      finish.fill.userData.shared = true; // `dispose` leaves shared materials alone.
      if (finish.edge) finish.edge.userData.shared = true;
      this.edgeFinishes.set(key, finish);
    }
    return finish;
  };

  private forgetEdgeFinishes(): void {
    for (const finish of this.edgeFinishes.values()) {
      finish.fill.dispose();
      finish.edge?.dispose();
    }
    this.edgeFinishes = new Map();
  }

  /** The boxes a belt can pass through on the floor: open containers and drawn groups, in their own colours. */
  private wallsOf(frame: Frame): { center: Vec3; size: Vec3; color: string }[] {
    if (this.walls?.frame === frame) return this.walls.list;
    const list = frame.enclosures
      .filter((e) => !e.glass)
      .map((e) => ({ center: e.center, size: e.size, color: String(e.look.params.color ?? this.theme.tokens.muted ?? "#8892a6") }));
    this.walls = { frame, list };
    return list;
  }
  private walls: { frame: Frame; list: { center: Vec3; size: Vec3; color: string }[] } | null = null;

  /**
   * Trunks: where several belts of one look share a stretch of floor, that
   * stretch is drawn once, wider by how many ride it, over their own belts. So
   * links travel as one trunk and split where they join or leave.
   */
  private syncTrunks(frame: Frame, ctx: ReturnType<typeof buildContext>): void {
    const seen = new Set<string>();
    const byKey = new Map(frame.edges.map((e) => [e.key, e]));
    for (const trunk of frame.trunks) {
      const riders = trunk.edges.map((k) => byKey.get(k)).filter((e): e is FrameEdge => Boolean(e));
      const first = riders[0];
      if (!first || riders.length < 2) continue;
      seen.add(trunk.key);
      const bundle = Math.max(...riders.map((e) => e.bundle));
      const faint = riders.every((e) => e.faint);
      const glass = riders.every((e) => e.glass);
      const edge = { ...first, faint, bundle };
      const params = this.edgeParams(edge, false);
      const signature = JSON.stringify([edge.look.shape, params, bundle, riders.length, frame.routing]);
      let record = this.trunks.get(trunk.key);
      if (!record || record.signature !== signature) {
        if (record) this.removeTrunk(trunk.key);
        const context = { ...ctx, finish: this.edgeFinish, directed: false, bundle, routing: frame.routing, trunk: riders.length };
        const connector = this.buildConnector(edge, params, context);
        tag(connector.object, { type: "edge", id: trunk.key, part: "trunk" });
        record = { connector, signature, points: [] };
        this.trunks.set(trunk.key, record);
        this.edgeLayer.add(connector.object);
      }
      if (record.points !== trunk.points) {
        record.points = trunk.points;
        if (record.connector.setPath) record.connector.setPath(trunk.points.map(v3));
        else record.connector.setEnds(v3(trunk.points[0]!), v3(trunk.points[trunk.points.length - 1]!));
      }
      setGlass(record.connector.object, glass, this.glass);
      record.connector.object.visible = !frame.routesPending;
    }
    for (const key of [...this.trunks.keys()]) if (!seen.has(key)) this.removeTrunk(key);
  }

  private removeTrunk(key: string): void {
    const record = this.trunks.get(key);
    if (!record) return;
    this.edgeLayer.remove(record.connector.object);
    dispose(record.connector.object);
    this.trunks.delete(key);
  }

  private removeEdge(key: string): void {
    const record = this.edges.get(key);
    if (!record) return;
    this.edgeLayer.remove(record.connector.object);
    dispose(record.connector.object);
    this.edges.delete(key);
  }

  // -- camera -----------------------------------------------------------------------

  private boxOf(id: string): { position: THREE.Vector3; size: Vec3 } | null {
    const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
    return record ? { position: record.root.position, size: record.size } : null;
  }

  private moveCamera(position: THREE.Vector3, target: THREE.Vector3, animate: boolean): void {
    this.invalidate();
    if (!animate || !this.motion) {
      this.controls.setView(position, target);
      this.cameraMove = null;
      return;
    }
    this.cameraMove = {
      from: this.camera.position.clone(),
      to: position,
      targetFrom: this.controls.target.clone(),
      targetTo: target,
      started: this.clock.getElapsedTime(),
    };
  }

  /** Frame the whole scene. */
  fit(animate = true): void {
    const box = new THREE.Box3();
    const grow = (target: THREE.Vector3, size: Vec3) =>
      box.expandByPoint(target.clone().sub(v3(size).multiplyScalar(0.5))).expandByPoint(target.clone().add(v3(size).multiplyScalar(0.5)));
    for (const record of this.nodes.values()) grow(record.target, record.size);
    for (const record of this.enclosures.values()) grow(record.target, record.size);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const from = v3(this.viewFrom);
    const aspect = Math.min(1, this.camera.aspect);
    // A grounded scene is flat, so the sphere around it overstates what has to fit.
    const snug = this.mode === "ground" ? 0.82 : 1.05;
    const distance = (sphere.radius / Math.sin((this.camera.fov * Math.PI) / 360)) * (snug / aspect);
    this.moveCamera(sphere.center.clone().addScaledVector(from.normalize(), distance), sphere.center, animate);
  }

  /** Bring one thing to the middle of the view, keeping the viewing direction. */
  flyTo(id: string): void {
    const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
    if (!record) return;
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const radius = Math.max(2.5, Math.hypot(...record.size) * 2.2);
    const current = this.camera.position.distanceTo(this.controls.target);
    const distance = Math.min(current, Math.max(radius * 2.4, 9));
    this.moveCamera(record.target.clone().addScaledVector(direction, distance), record.target.clone(), true);
  }

  /** Frame a box in space, keeping the viewing direction. Used for things that are not stations, such as an X-ray's floors. */
  frameBox(center: [number, number, number], size: [number, number, number], room = 1.6): void {
    const half = v3(size).multiplyScalar(0.5);
    const box = new THREE.Box3(v3(center).sub(half), v3(center).add(half));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const distance = (Math.max(3, sphere.radius) / Math.sin((this.camera.fov * Math.PI) / 360)) * room;
    this.moveCamera(sphere.center.clone().addScaledVector(direction, distance), sphere.center, true);
  }

  /** Frame a few things together, keeping the viewing direction. Used to follow a flow. */
  frameThings(ids: string[], room = 2): void {
    const box = new THREE.Box3();
    for (const id of ids) {
      const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
      if (!record) continue;
      const half = v3(record.size).multiplyScalar(0.5);
      box.expandByPoint(record.target.clone().sub(half)).expandByPoint(record.target.clone().add(half));
    }
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    // Leave room around the subject so its surroundings stay in the picture.
    const distance = (Math.max(4, sphere.radius) / Math.sin((this.camera.fov * Math.PI) / 360)) * room;
    this.moveCamera(sphere.center.clone().addScaledVector(direction, distance), sphere.center, true);
  }

  /** Is this thing comfortably on screen? Used to decide whether to move the camera. */
  inView(id: string): boolean {
    const box = this.boxOf(id);
    if (!box) return false;
    const p = box.position.clone().project(this.camera);
    return Math.abs(p.x) < 0.8 && Math.abs(p.y) < 0.75 && p.z < 1;
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  // -- pointer ----------------------------------------------------------------------

  private setRay(clientX: number, clientY: number): void {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1),
      this.camera,
    );
  }

  /** The first shape the ray set by `setRay` hits, with where it hit. */
  private hitNode(): { id: string; point: THREE.Vector3 } | null {
    for (const hit of this.raycaster.intersectObjects(this.nodeLayer.children, true)) {
      if (hit.object.userData.decoration || !(hit.object as THREE.Mesh).isMesh) continue;
      for (let at: THREE.Object3D | null = hit.object; at; at = at.parent) {
        if (at.userData.entity) return { id: at.userData.entity as string, point: hit.point };
      }
    }
    return null;
  }

  private pickNode(event: PointerEvent | MouseEvent): string | null {
    this.setRay(event.clientX, event.clientY);
    return this.hitNode()?.id ?? null;
  }

  /**
   * The point in the scene under a screen position: on a shape, else on the
   * floor of a grounded layout. The camera zooms towards it and turns around it.
   */
  private pointUnder(clientX: number, clientY: number): THREE.Vector3 | null {
    this.setRay(clientX, clientY);
    const hit = this.hitNode();
    if (hit) return hit.point;
    if (this.mode !== "ground" || !this.frame) return null;
    let y = Infinity;
    for (const record of this.enclosures.values()) y = Math.min(y, record.target.y - record.size[1] / 2);
    for (const record of this.nodes.values()) y = Math.min(y, record.target.y - record.size[1] / 2);
    if (!Number.isFinite(y)) return null;
    const point = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    // A grazing ray meets the floor far away, which would make one scroll step a leap.
    return point && point.distanceTo(this.camera.position) < 600 ? point : null;
  }

  /** What is drawn under the pointer, to the pixel. See picker.ts. */
  private pick(event: PointerEvent | MouseEvent): Pick | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.edgeBatch.sync();
    return this.picker.pick(this.renderer, this.scene, this.camera, event.clientX - rect.left, event.clientY - rect.top, this.enclosureLayer);
  }

  /** How many drawn things stand for nothing. The rule is that this is zero. */
  audit(): string[] {
    return audit(this.scene).map((o) => o.name || o.type);
  }

  /** Where the camera is and what it looks at, so a view can be gone back to. */
  pose(): { position: Vec3; target: Vec3 } {
    return { position: this.camera.position.toArray() as Vec3, target: this.controls.target.toArray() as Vec3 };
  }

  setPose(pose: { position: Vec3; target: Vec3 }): void {
    this.moveCamera(v3(pose.position), v3(pose.target), true);
  }

  /**
   * Work out what the pointer is over. Runs at most once a frame however many
   * move events arrived, and changes nothing but the hovered shape's name pin,
   * so sweeping the pointer across the scene costs almost nothing.
   */
  private hover(): void {
    const event = this.hoverEvent!;
    this.hoverEvent = null;
    const pick = this.pick(event);
    const key = refKey(pick);
    this.hoverRef = pick;
    this.renderer.domElement.style.cursor = pick ? "pointer" : "";
    if (key !== this.hovered || pick) this.callbacks.onHover(pick, event.clientX, event.clientY);
    if (key === this.hovered) return;
    this.hovered = key;
    this.invalidate(); // The box around what is hovered has to be redrawn.
    const entity = pick?.type === "entity" ? pick.id : null;
    if (entity === this.hoverPinned) return;
    for (const id of [this.hoverPinned, entity]) {
      const record = id ? this.nodes.get(id) : null;
      if (record) this.updatePin(record.pin, record.name, record.label || id === entity, record.glass, record.pin.element.classList.contains("is-selected"));
    }
    this.hoverPinned = entity;
    this.invalidate();
  }

  private bindPointer(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (event) => {
      this.pointer.down = true;
      this.pointer.downX = event.clientX;
      this.pointer.downY = event.clientY;
      if (event.button !== 0 || !event.shiftKey) return;
      // Shift-drag moves a shape. The new position is saved to the sidecar.
      const id = this.pickNode(event);
      const record = id ? this.nodes.get(id) : null;
      if (!id || !record) return;
      const normal =
        this.mode === "ground" ? new THREE.Vector3(0, 1, 0) : this.camera.getWorldDirection(new THREE.Vector3()).negate();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, record.root.position);
      const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
      if (!hit) return;
      this.drag = { id, plane, offset: record.root.position.clone().sub(hit), start: record.root.position.clone() };
      this.controls.enabled = false;
      dom.setPointerCapture(event.pointerId);
    });
    dom.addEventListener("pointermove", (event) => {
      if (this.drag) {
        this.setRay(event.clientX, event.clientY);
        const hit = this.raycaster.ray.intersectPlane(this.drag.plane, new THREE.Vector3());
        const record = this.nodes.get(this.drag.id);
        if (hit && record) {
          record.target.copy(hit.add(this.drag.offset));
          record.root.position.copy(record.target);
          this.routesStale = true;
          this.invalidate();
        }
        return;
      }
      // While a button is down the camera is being moved, so there is nothing to hover.
      if (!this.pointer.down) this.hoverEvent = event;
    });
    dom.addEventListener("pointerup", (event) => {
      this.pointer.down = false;
      if (this.drag) {
        const record = this.nodes.get(this.drag.id);
        const delta = record ? record.root.position.clone().sub(this.drag.start) : new THREE.Vector3();
        const id = this.drag.id;
        this.drag = null;
        this.controls.enabled = true;
        if (delta.length() > 0.01) this.callbacks.onDragEnd(id, [delta.x, delta.y, delta.z]);
        return;
      }
      // Only a press that stayed put is a click. Anything else moved the camera.
      if (Math.hypot(event.clientX - this.pointer.downX, event.clientY - this.pointer.downY) > 4) return;
      if (event.button === 2) this.callbacks.onMenu(this.pick(event), event.clientX, event.clientY);
      if (event.button !== 0) return;
      this.callbacks.onSelect(this.pick(event));
    });
    dom.addEventListener("pointercancel", () => (this.pointer.down = false));
    dom.addEventListener("pointerleave", () => {
      this.hoverEvent = null;
      if (this.hovered === null) return;
      this.hovered = null;
      this.hoverRef = null;
      const record = this.hoverPinned ? this.nodes.get(this.hoverPinned) : null;
      if (record) this.updatePin(record.pin, record.name, record.label, record.glass, record.pin.element.classList.contains("is-selected"));
      this.hoverPinned = null;
      this.callbacks.onHover(null, 0, 0);
      this.invalidate();
    });
    dom.addEventListener("dblclick", (event) => {
      const pick = this.pick(event);
      if (pick) this.callbacks.onOpen(pick);
    });
  }

  // -- links ------------------------------------------------------------------------

  /**
   * Keep straight links attached to their two ends while those move. A link
   * with a route from the layout (a belt) is placed once, when its route
   * arrives, and is not touched here.
   */
  private updateLinks(): void {
    let moved = false;
    for (const record of this.edges.values()) {
      if (record.path) continue;
      const a = this.boxOf(record.a);
      const b = this.boxOf(record.b);
      if (!a || !b) continue;
      const from = exitPoint(a.position, a.size, b.position, this.scratchA);
      const to = exitPoint(b.position, b.size, a.position, this.scratchB);
      if (from.distanceToSquared(record.from) < 1e-8 && to.distanceToSquared(record.to) < 1e-8) continue;
      record.from.copy(from);
      record.to.copy(to);
      record.connector.setEnds(from, to);
      moved = true;
    }
    if (moved) this.edgeBatch.dirty = true;
  }

  // -- the loop ---------------------------------------------------------------------

  private scratchA = new THREE.Vector3();
  private scratchB = new THREE.Vector3();
  private pinsDue = false;

  /**
   * One turn of the loop. It runs every display frame but only draws when
   * something changed: a tween, the camera, a new frame of data, or an
   * animation. A still scene costs nothing, and a scene whose only motion is a
   * looping animation is drawn at half rate.
   */
  private render(): void {
    if (!this.running) return;
    const started = performance.now();
    const dt = Math.min(0.1, this.clock.getDelta());
    const t = this.clock.getElapsedTime();
    const ease = this.motion ? 1 - Math.exp(-dt * 7) : 1;
    if (this.hoverEvent) this.hover();

    // Ease things towards where the layout put them.
    let moving = Boolean(this.drag);
    let animated = this.motion && (Boolean(this.markerState) || this.marks.moving || this.overlays.some((o) => o.active) || [...this.starts.values()].some((s) => s.primary && !s.glass));
    const settle = (record: { root: THREE.Group; target: THREE.Vector3 }) => {
      const far = record.root.position.distanceToSquared(record.target);
      if (far === 0) return;
      if (far < 1e-7) record.root.position.copy(record.target);
      else record.root.position.lerp(record.target, ease);
      moving = true;
    };
    for (const record of this.nodes.values()) {
      if (!this.drag) settle(record);
      if (record.animated && !record.glass) animated ||= this.motion;
    }
    for (const record of this.enclosures.values()) settle(record);

    let cameraMoved = false;
    if (this.cameraMove) {
      const k = Math.min(1, (t - this.cameraMove.started) / 0.7);
      const s = k * k * (3 - 2 * k);
      this.controls.setView(
        this.scratchA.lerpVectors(this.cameraMove.from, this.cameraMove.to, s).clone(),
        new THREE.Vector3().lerpVectors(this.cameraMove.targetFrom, this.cameraMove.targetTo, s),
      );
      if (k >= 1) this.cameraMove = null;
      cameraMoved = true;
    }
    cameraMoved = this.controls.update(dt) || cameraMoved;

    const changed = this.dirty || moving || cameraMoved;
    let draw = changed;
    if (!draw && animated && started - this.lastAnimated >= 32) draw = true;
    if (!draw && this.pinsDue) draw = true; // One last pass so name pins settle after motion stops.
    if (!draw) {
      this.lastFrameAt = 0;
      this.rollStats(started, 0, false);
      return;
    }
    this.dirty = false;
    this.lastAnimated = started;

    if (animated) {
      for (const record of this.nodes.values()) {
        if (!record.animated || record.glass) continue;
        record.animate(record.inner, t * record.speed);
        record.tick?.(t);
      }
    }
    if (moving || this.routesStale) {
      this.routesStale = false;
      this.updateLinks();
    }
    this.marks.place(t, this.camera.position, this.anchors, { motion: this.motion, all: this.info });
    for (const overlay of this.overlays) overlay.place(t, this.anchors, this.camera.position, this.motion);

    this.placeHighlight(this.selectionBox, this.selectedId(), 1.12, 0);
    const hovered = this.hoverRef?.type === "entity" || this.hoverRef?.type === "start" ? this.hoverRef.id : null;
    this.placeHighlight(this.hoverBox, hovered !== this.selectedId() ? hovered : null, 1.06, 0);
    this.placeHighlight(this.litBox, this.frame?.marker?.at ?? null, 1.2, t);
    this.placeMarker(t);
    this.placeStarts(t);

    this.edgeBatch.sync();
    this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
    // Decluttering reads layout from the page, so it runs a few times a second and once at rest.
    if (!changed || this.tickCount++ % 8 === 0) {
      this.declutterPins();
      this.pinsDue = false;
    } else {
      this.pinsDue = true;
    }

    if (moving || cameraMoved) {
      if (this.lastFrameAt) this.watchFrameRate(started - this.lastFrameAt);
      this.lastFrameAt = started;
    } else {
      this.lastFrameAt = 0;
    }
    this.rollStats(started, performance.now() - started, true);
  }

  private rollStats(now: number, ms: number, drew: boolean): void {
    const c = this.counters;
    if (drew) {
      c.renders++;
      c.window++;
      c.windowMs += ms;
    }
    if (now - c.since < 1000) return;
    c.fps = Math.round((c.window * 1000) / (now - c.since));
    c.frameMs = c.window ? Math.round((c.windowMs / c.window) * 10) / 10 : 0;
    c.window = 0;
    c.windowMs = 0;
    c.since = now;
  }

  private tickCount = 0;

  private readonly anchors = {
    node: (id: string) => this.nodes.get(id)?.root.position ?? null,
    along: (edge: string, t: number, target: THREE.Vector3) => this.edges.get(edge)?.connector.pointAt(t, target) ?? null,
  };

  /**
   * Hide the less important of any two pins that overlap. Selected pins win,
   * then shape names, then enclosure names. Runs a few times a second.
   */
  private declutterPins(): void {
    const rank = (el: HTMLElement) =>
      el.classList.contains("is-selected") || el.classList.contains("pin-start") ? 0 : el.classList.contains("pin-enclosure") ? 2 : 1;
    const pins = [...this.nodes.values(), ...this.enclosures.values()]
      .map((r) => r.pin)
      .filter((pin) => pin.object.visible && pin.element.isConnected)
      .concat([...this.starts.values()].map((r) => r.pin).filter((pin) => pin.object.visible && pin.element.isConnected))
      .map((pin) => ({ el: pin.element, rect: pin.element.getBoundingClientRect() }))
      .sort((a, b) => rank(a.el) - rank(b.el));
    const kept: DOMRect[] = [];
    for (const { el, rect } of pins) {
      const clash = kept.some(
        (k) => rect.left < k.right + 4 && rect.right > k.left - 4 && rect.top < k.bottom + 2 && rect.bottom > k.top - 2,
      );
      el.classList.toggle("is-crowded", clash);
      if (!clash) kept.push(rect);
    }
  }

  private selectedId(): string | null {
    const frame = this.frame;
    if (!frame) return null;
    return frame.nodes.find((n) => n.selected)?.id ?? frame.enclosures.find((e) => e.selected && e.type === "entity")?.id ?? null;
  }

  private placeHighlight(box: THREE.LineSegments, id: string | null, grow: number, t: number): void {
    const target = id ? this.boxOf(id) : null;
    box.visible = Boolean(target);
    if (!target) return;
    box.position.copy(target.position);
    box.scale.set(target.size[0] * grow, target.size[1] * grow, target.size[2] * grow);
    if (t) (box.material as THREE.LineBasicMaterial).opacity = this.motion ? 0.55 + 0.45 * Math.sin(t * 4) : 1;
  }

  /** The flow marker travels along the step's edge, then rests above where the step happens. */
  private placeMarker(t: number): void {
    const state = this.markerState;
    const at = state ? this.boxOf(state.at) : null;
    this.marker.visible = Boolean(state && at);
    if (!state || !at) return;
    const rest = this.scratchA.copy(at.position);
    rest.y += at.size[1] / 2 + 0.45;
    const edge = state.edge ? this.edges.get(state.edge) : null;
    const progress = this.motion ? Math.min(1, (t - state.started) / 1.4) : 1;
    if (edge && progress < 1) {
      const eased = progress * progress * (3 - 2 * progress);
      edge.connector.pointAt(state.reversed ? 1 - eased : eased, this.marker.position);
    } else {
      this.marker.position.copy(rest);
    }
    this.marker.scale.setScalar(this.motion ? 1 + 0.15 * Math.sin(t * 5) : 1);
  }

  /** A PNG of the current view. */
  snapshot(): string {
    this.edgeBatch.sync();
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL("image/png");
  }

  destroy(): void {
    this.running = false;
    this.controls.dispose();
    this.renderer.setAnimationLoop(null);
    this.picker.dispose();
    for (const overlay of this.overlays) overlay.dispose?.();
    this.overlays.length = 0;
    this.edgeBatch.dispose();
    for (const key of [...this.trunks.keys()]) this.removeTrunk(key);
    this.forgetEdgeFinishes();
    for (const template of this.nodeTemplates.values()) disposeShared(template);
    this.badge?.dispose();
    this.marks.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}
