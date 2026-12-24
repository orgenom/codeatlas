// The scene stage: the only part of the viewer that draws. It is handed frames (see view/compose.ts) and keeps
// three.js objects in step with them, building only what changed and easing everything else into place.
//
// This file owns the renderer and the loop. What stands on the map, the links, the camera's trips, the pointer and
// the rest are parts of their own beside it, which share the stage in scene/stage.ts:
//
//   partsLayer, startMarkers, linksLayer   what is drawn          detail        what is near enough to draw in full
//   trips, storyRide, storyRoutes          where the camera goes  pointing      hover, click, drag
//   names, onPage                          what reads, and where  emphasis, nudges   outlines and small lifts
//   sharedFinishes, compileAside, frameStats                      materials, new shader programs, what a frame costs
import * as THREE from "three";
import { CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import type { Vec3 } from "../layout/types";
import { buildContext } from "../shapes";
import type { Finish } from "../shapes/surfaces";
import type { Theme } from "../style/themes";
import type { Frame } from "../view/compose";
import { Backdrop } from "./backdrop";
import { cameras, type CameraRig } from "./cameras";
import { CompileAside } from "./compileAside";
import { audit } from "./dataref";
import { Detail } from "./detail";
import { Emphasis } from "./emphasis";
import { ExtrasLayer } from "./extrasLayer";
import { Finishing } from "./finishing";
import { FrameStats } from "./frameStats";
import { NO_COVERS, type Covers } from "./framing";
import { isPhone, readGraphics, type Graphics } from "./graphics";
import { InstanceStore } from "./instances";
import { LinksLayer } from "./linksLayer";
import { MarksLayer } from "./marksLayer";
import { Names } from "./names";
import { Nudges } from "./nudges";
import { OnPage } from "./onPage";
import { PartsLayer } from "./partsLayer";
import { PinLayer } from "./pins";
import { Pointing } from "./pointing";
import { ProgramKeeper } from "./programs";
import { SharedFinishes } from "./sharedFinishes";
import type { Quality, SceneCallbacks, SceneOverlay, SceneStats, Stage } from "./stage";
import { StartMarkers } from "./startMarkers";
import { StoryRide } from "./storyRide";
import { StoryRoutes } from "./storyRoutes";
import { CameraTrips } from "./trips";

export type { Pick, Quality, SceneCallbacks, SceneOverlay, SceneStats, StoryRoute } from "./stage";

/** The haze never gets thicker than this at the point the camera looks at (density times distance). */
const HAZE_AT_TARGET = 0.45;
/** A frame costing more than this is not cheap: looping animations then run at a reduced rate. */
const CHEAP_FRAME_MS = 4;

export class SceneView implements Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly camera = new THREE.PerspectiveCamera(40, 1, 0.1, 4000);
  /** The camera controls in use. Swapped when the scheme setting changes. */
  controls!: CameraRig;
  readonly scene = new THREE.Scene();
  readonly clock = new THREE.Clock();
  private readonly labels = new CSS2DRenderer();
  readonly store = new InstanceStore();
  /** Enclosures drawn as copies. Their own store, because picking draws enclosures behind everything else. */
  readonly floorStore = new InstanceStore();
  readonly backLayer = new THREE.Group();
  readonly pins: PinLayer;
  readonly marks = new MarksLayer();
  readonly extras = new ExtrasLayer((ref) => this.callbacks.onSelect(ref));
  /** Shader programs are compiled once and kept: see programs.ts. */
  readonly programs: ProgramKeeper;
  readonly finishing: Finishing;

  readonly finishes = new SharedFinishes(this);
  readonly parts = new PartsLayer(this);
  readonly links = new LinksLayer(this);
  readonly starts = new StartMarkers(this);
  readonly detail = new Detail(this);
  readonly trips = new CameraTrips(this);
  readonly ride = new StoryRide(this);
  readonly routes = new StoryRoutes(this);
  readonly pointing = new Pointing(this);
  readonly names = new Names(this);
  readonly nudges = new Nudges(this);
  readonly page = new OnPage(this);
  readonly emphasis = new Emphasis(this);
  private readonly compile: CompileAside;
  private readonly backdrop = new Backdrop();
  private readonly frames = new FrameStats();

  theme: Theme;
  mode: "space" | "ground" = "space";
  glass!: Finish;
  frame: Frame | null = null;
  /** The direction the scene is framed from. A layout strategy sets it. */
  viewFrom: Vec3 = [0.55, 0.35, 1];
  motion = true;
  /** What bars and panels cover at the screen's edges, in pixels. The app reads them from the page. */
  covers: () => Covers = () => NO_COVERS;
  /** How thick the haze is up close. From far back it thins: see `reachFar`. */
  private haze = 0.004;
  /** A flow is being read: only its own step moves. Trains, pulses and the parts' own animations hold still. */
  private quiet = false;
  private info = false;

  private readonly overlays: SceneOverlay[] = [];
  private readonly afterDraw = new Set<() => void>();
  private running = true;
  private scheme = "";
  /** Set when something changed that the next frame must draw. */
  private dirty = true;
  private linksLoose = true;
  private lastAnimated = 0;
  private lastFrameAt = 0;
  private shadowsFor = "";
  private quality: Quality = "auto";
  private pixelRatio = 1;
  private slowFrames = 0;

  constructor(
    readonly host: HTMLElement,
    theme: Theme,
    readonly callbacks: SceneCallbacks,
    options: { camera?: string; quality?: Quality } = {},
  ) {
    this.theme = theme;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    this.programs = new ProgramKeeper(this.renderer);
    this.compile = new CompileAside(this);
    // Reading each program's log on first use is synchronous time on the main thread; only a developer reads it.
    this.renderer.debug.checkShaderErrors = import.meta.env.DEV;
    this.quality = options.quality ?? "auto";
    this.pixelRatio = this.startingRatio();
    this.renderer.setPixelRatio(this.pixelRatio);
    // A screen reader hears what the canvas is and where the keyboard way through it lives.
    this.renderer.domElement.setAttribute("role", "img");
    this.renderer.domElement.setAttribute("aria-label", "3D map of the codebase. Press / to find a part by name, or open Outline in the bar for the same map as a tree.");
    host.append(this.renderer.domElement);
    this.labels.domElement.className = "pin-layer";
    host.append(this.labels.domElement);
    this.pins = new PinLayer(this.labels.domElement);
    // A name lies over the canvas, so the wheel over a name would do nothing: hand it to the camera.
    this.labels.domElement.addEventListener("wheel", (event) => {
      event.preventDefault();
      this.renderer.domElement.dispatchEvent(new WheelEvent("wheel", event));
    }, { passive: false });
    this.backLayer.add(this.parts.enclosureLayer, this.floorStore.object);

    this.setCamera(options.camera ?? "map");

    this.finishing = new Finishing(this.renderer, this.scene, this.camera);
    this.scene.add(this.backLayer, this.links.edgeLayer, this.store.object, this.parts.nodeLayer, this.starts.startLayer, this.marks.object, this.extras.object, ...this.emphasis.objects, this.ride.landRing);
    this.extras.printFilter = (prints) => this.names.prints(prints);
    this.applyTheme();
    this.pointing.bind();
    // A canvas clears when its size changes, and the page paints the frame before the next draw comes round. So a
    // resize draws there and then: a map whose box grows or shrinks over a transition keeps its picture on screen.
    new ResizeObserver(() => {
      this.resize();
      this.render();
    }).observe(host);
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

  /** Run something after every drawn frame (a page element that keeps beside a spot in the scene). Returns a way to stop. */
  onDrawn(fn: () => void): () => void {
    this.afterDraw.add(fn);
    return () => this.afterDraw.delete(fn);
  }

  /** Ask for a frame. Nothing is drawn while nothing changes. */
  invalidate(): void {
    this.dirty = true;
    this.pointing.pickStale = true;
  }

  repaint(): void {
    this.dirty = true;
  }

  reattach(): void {
    this.linksLoose = true;
  }

  /** Switch what the mouse and keys do, keeping the current view. */
  setCamera(name: string): void {
    const scheme = cameras.getOr(name, "map");
    if (this.scheme === name && this.controls) return;
    const target = this.controls?.target.clone() ?? new THREE.Vector3();
    this.controls?.dispose();
    this.scheme = name;
    this.controls = scheme.create(this.camera, this.renderer.domElement, {
      pointUnder: (x, y) => this.pointing.pointUnder(x, y),
      floor: () => (this.mode === "ground" ? this.parts.floorHeight() : null),
      middle: () => this.trips.freeMiddle(),
      onGrab: () => {
        this.trips.stopFlight();
        this.ride.letGo();
      },
    });
    this.controls.setView(this.camera.position.clone(), target);
    this.invalidate();
  }

  // -- quality ----------------------------------------------------------------------

  private startingRatio(): number {
    const device = window.devicePixelRatio || 1;
    // `aa: super` draws more pixels than the screen has, up to twice, and lets the browser shrink them.
    const extra = Finishing.supersample();
    if (this.quality === "fast") return Math.min(1, device);
    // A phone draws at most two device pixels to the CSS pixel: a third is 2.25 times the pixels, hardly seen there.
    return Math.min(isPhone() ? 2 : Infinity, Math.max(2, device), device * extra);
  }

  /**
   * The look knobs changed (scene/look.ts): lights, tone, shadows, passes, and every shape's materials are made
   * again. The layout and the camera stay as they are.
   */
  restyle(): void {
    this.setPixelRatio(this.startingRatio());
    this.applyTheme();
    this.rebuildAll();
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

  /** What is drawing the scene: the graphics card, or the browser's software stand-in. */
  graphics(): Graphics {
    return readGraphics(this.renderer.getContext());
  }

  stats(): SceneStats {
    const info = this.renderer.info.render;
    const { renders, fps, frameMs, scriptMs } = this.frames.counts;
    let objects = 0;
    this.scene.traverseVisible(() => objects++);
    return {
      fps,
      frameMs,
      scriptMs,
      drawCalls: info.calls,
      triangles: info.triangles,
      pixelRatio: Math.round(this.pixelRatio * 100) / 100,
      renders,
      objects,
      copies: this.store.copies + this.floorStore.copies,
      loose: this.parts.nodeLayer.children.length + this.links.edgeLayer.children.length + this.parts.enclosureLayer.children.length,
    };
  }

  /** How many drawn things stand for nothing. The rule is that this is zero. */
  audit(): string[] {
    return audit(this.scene).map((o) => o.name || o.type);
  }

  private applyTheme(): void {
    const { theme } = this;
    this.finishing.apply(theme);
    this.shadowsFor = ""; // Shadows find the map again on the next frame.
    this.haze = this.mode === "space" ? 0.009 : 0.004;
    this.scene.fog = new THREE.FogExp2(theme.background, this.haze);
    this.glass = buildContext(theme, this.mode).finish("glass", theme.glass, 1);
    this.store.setGlass(this.glass);
    this.floorStore.setGlass(this.glass);
    this.emphasis.colour(theme);
    this.backdrop.apply(this.scene, theme, this.mode);
    this.invalidate();
  }

  private rebuildAll(): void {
    this.finishes.forget();
    const freeOldBodies = this.parts.forget();
    this.links.forget();
    this.starts.clear();
    if (this.frame) this.update(this.frame);
    // Every part was built again from new bodies, so nothing draws with the old ones any more.
    freeOldBodies();
  }

  // -- frames -----------------------------------------------------------------------

  update(frame: Frame): void {
    this.compile.mayBeNew = true;
    const first = this.frame === null;
    if (frame.mode !== this.mode) {
      this.mode = frame.mode;
      this.applyTheme();
      this.parts.forgetEnclosures();
    }
    this.frame = frame;
    this.pointing.stale();
    this.quiet = frame.focus === "flow" || frame.marker != null;
    this.info = frame.info;
    this.marks.update(frame.marks);
    const ctx = buildContext(this.theme, this.mode);
    this.extras.update(frame.extras, this.motion, ctx);
    this.invalidate();
    this.reattach();
    this.names.nameNear(frame);
    this.detail.rescale(frame);

    const snap = first || !this.motion;
    this.parts.sync(frame, ctx, first, snap);
    this.parts.syncEnclosures(frame, ctx, snap);
    this.trips.followMap();
    this.links.sync(frame);
    this.starts.sync(frame);
    this.ride.sync(frame);
    this.routes.reroute();

    this.viewFrom = frame.viewFrom;
    this.store.prune();
    this.floorStore.prune();
    if (first) this.trips.fit(false);
    this.trips.followDive();
  }

  private resize(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.finishing.setSize(w, h, this.pixelRatio);
    this.labels.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.invalidate();
  }

  /** Everything drawn as copies, brought up to date and handed to the graphics card. */
  syncDraws(): void {
    this.detail.update();
    this.links.draw();
    this.store.sync();
    this.floorStore.sync();
  }

  // -- the loop ---------------------------------------------------------------------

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
    // While new programs compile aside, a hover would draw the scene for the picker and compile there and then: it waits a frame.
    if (!this.compile.compiling) this.pointing.answer(started);

    // Ease things towards where the layout put them.
    const dragging = Boolean(this.pointing.drag);
    const calm = this.motion && !this.quiet;
    this.nudges.wave(t);
    const nudging = calm && this.nudges.cues.active(t);
    let animated = this.motion && (this.ride.telling || this.routes.revealing(t) || this.overlays.some((o) => o.active) || (calm && this.marks.moving) || nudging);
    const moving = dragging || this.parts.ease(this.motion ? 1 - Math.exp(-dt * 7) : 1);
    if (calm && !animated) animated = this.parts.stirring();

    const travelled = this.trips.travel(t);
    const rode = this.ride.along(t);
    const cameraMoved = this.controls.update(dt) || travelled || rode;
    if (cameraMoved) this.callbacks.onHeading?.(this.trips.heading());

    const changed = this.dirty || moving || cameraMoved;
    let draw = changed;
    // At rest, decide again what print reads and which links show at this view (scene/legible.ts). Never while the
    // camera moves, and only when it came to rest somewhere new: a still map draws nothing.
    if (!cameraMoved && !this.trips.cameraMove && !dragging && this.names.due() && this.names.settle()) draw = true;
    // Looping animations run at the screen's own rate while a frame is cheap, so they are as smooth as
    // turning the camera. On a map heavy enough that a frame costs real time they drop to about 30 a second.
    if (!draw && animated && started - this.lastAnimated >= (this.frames.counts.frameMs > CHEAP_FRAME_MS ? 32 : 0)) draw = true;
    if (!draw && (this.names.pinsDue || this.nudges.lifted.size > 0)) draw = true; // One last pass so name pins and expired cue nudges settle after motion stops.
    if (!draw) {
      this.lastFrameAt = 0;
      this.frames.roll(started, 0, false);
      return;
    }
    this.dirty = false;
    this.lastAnimated = started;

    if (animated && calm) this.parts.animate(t);
    this.nudges.lift(t, nudging);
    if (moving || this.linksLoose) {
      this.linksLoose = false;
      this.links.follow();
    }
    // Marks sit on stations and belts, so they are placed again when either moved.
    if (moving || this.links.anchorsMoved) this.marks.invalidate();
    this.links.anchorsMoved = false;
    this.marks.place(t, this.camera.position, this.anchors, { motion: calm, all: this.info });
    for (const overlay of this.overlays) overlay.place(t, this.anchors, this.camera.position, this.motion);
    this.emphasis.place();
    this.ride.place(t);
    if (this.routes.revealing(t)) this.routes.reveal(t);
    this.starts.place(t);

    this.reachFar();
    this.shade(moving);
    this.store.face(this.camera.position);
    this.extras.place(this.camera.position);
    this.syncDraws();
    const drawing = performance.now();
    this.pointing.drew(moving || cameraMoved || animated);
    if (this.compile.holds()) {
      // Still compiling: the canvas keeps the last frame, and this one is drawn once the programs are ready.
      this.dirty = true;
      this.lastFrameAt = 0;
      return;
    }
    this.finishing.draw();
    this.programs.keep();
    this.frames.counts.drawMs += performance.now() - drawing;
    // Only the labels layers add are walked for (extras). Name pins place themselves.
    this.labels.render(this.extras.object as unknown as THREE.Scene, this.camera);
    this.pins.render(this.camera, this.host.clientWidth, this.host.clientHeight);
    for (const drawn of this.afterDraw) drawn();
    this.names.seatPins(!changed);

    const steady = moving || cameraMoved;
    if (steady && this.lastFrameAt) this.watchFrameRate(started - this.lastFrameAt);
    this.lastFrameAt = steady ? started : 0;
    this.frames.roll(started, performance.now() - started, true);
  }

  /** Shadows follow the map, not the camera: they are worked out again only when parts moved, came or went. */
  private shade(moving: boolean): void {
    const shape = `${this.parts.nodes.size}|${this.parts.enclosures.size}|${this.store.copies}|${this.floorStore.copies}`;
    if (!moving && shape === this.shadowsFor) return;
    this.shadowsFor = shape;
    if (this.renderer.shadowMap.enabled || this.finishing.wantsBounds) this.finishing.changed(this.parts.sceneBox());
    this.finishing.contacts(this.finishing.wantsFootprints ? this.parts.footprints() : []);
  }

  private readonly anchors = {
    node: (id: string) => this.parts.nodes.get(id)?.position ?? null,
    along: (edge: string, t: number, target: THREE.Vector3) => {
      const record = this.links.edges.get(edge);
      return record ? this.links.pointOn(record, t, target) : null;
    },
    bounds: (edge: string, target: THREE.Vector3) => {
      const record = this.links.edges.get(edge);
      if (!record) return -1;
      target.copy(record.line.center);
      return record.line.radius;
    },
  };

  /**
   * A huge map is thousands of units across. The haze and the far plane were
   * set for a small one, so pulled back far enough to see it all, everything
   * was hazed out and then clipped. Both now follow how far back the camera is:
   * up close nothing changes, and from far away the whole map stays in view.
   */
  private reachFar(): void {
    const distance = this.camera.position.distanceTo(this.controls.target);
    const fog = this.scene.fog as THREE.FogExp2 | null;
    if (fog) fog.density = Math.min(this.haze, HAZE_AT_TARGET / Math.max(1, distance));
    const near = THREE.MathUtils.clamp(distance * 0.01, 0.1, 20);
    const far = Math.max(4000, distance * 6);
    if (Math.abs(near - this.camera.near) > this.camera.near * 0.05 || Math.abs(far - this.camera.far) > this.camera.far * 0.05) {
      this.camera.near = near;
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
  }

  /** New programs are compiling in the background and the canvas still shows the last frame. */
  get compilingLooks(): boolean {
    return this.compile.compiling !== null;
  }

  /** A PNG of the current view. */
  snapshot(): string {
    this.syncDraws();
    this.finishing.draw();
    return this.renderer.domElement.toDataURL("image/png");
  }

  destroy(): void {
    this.running = false;
    this.controls.dispose();
    this.renderer.setAnimationLoop(null);
    this.pointing.dispose();
    for (const overlay of this.overlays) overlay.dispose?.();
    this.overlays.length = 0;
    this.links.dispose();
    this.store.clear();
    this.floorStore.clear();
    this.finishes.forget();
    this.parts.dispose();
    this.emphasis.dispose();
    this.marks.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}
