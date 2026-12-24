// What the scene's parts share. SceneView owns the renderer, the camera and the loop, and hands itself to each part
// (partsLayer, linksLayer, trips, pointing ...) as a `Stage`: the things all of them need, and each other. A part
// keeps its own state and changes another's only through its methods.
import * as THREE from "three";
import type { Connector, Params } from "../shapes";
import type { Finish } from "../shapes/surfaces";
import type { Theme } from "../style/themes";
import type { Vec3 } from "../layout/types";
import type { Frame, FrameEdge } from "../view/compose";
import type { LiveBeat } from "../live/beats";
import type { PathLine } from "./pathline";
import type { Covers } from "./framing";
import type { CameraRig } from "./cameras";
import type { InstanceStore, Parts } from "./instances";
import type { Pin, PinLayer } from "./pins";
import type { MarksLayer, MarkAnchors } from "./marksLayer";
import type { ExtrasLayer } from "./extrasLayer";
import type { ProgramKeeper } from "./programs";
import type { DataRef } from "./dataref";
import type { PartsLayer } from "./partsLayer";
import type { StartMarkers } from "./startMarkers";
import type { LinksLayer } from "./linksLayer";
import type { Detail } from "./detail";
import type { CameraTrips } from "./trips";
import type { StoryRide } from "./storyRide";
import type { StoryRoutes } from "./storyRoutes";
import type { Pointing } from "./pointing";
import type { Names } from "./names";
import type { Nudges } from "./nudges";
import type { OnPage } from "./onPage";
import type { SharedFinishes } from "./sharedFinishes";

/** The scene as its parts see it. */
export interface Stage {
  readonly host: HTMLElement;
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: CameraRig;
  readonly clock: THREE.Clock;
  readonly callbacks: SceneCallbacks;
  readonly theme: Theme;
  readonly mode: "space" | "ground";
  /** What a part out of focus is drawn in. */
  readonly glass: Finish;
  /** The frame being shown. */
  readonly frame: Frame | null;
  readonly viewFrom: Vec3;
  /** False when the reader asked for less motion: everything then lands at once. */
  readonly motion: boolean;
  /** What bars and panels cover at the screen's edges, in pixels. */
  readonly covers: () => Covers;

  /** Copies of parts and links, and of enclosures behind them (scene/instances.ts). */
  readonly store: InstanceStore;
  readonly floorStore: InstanceStore;
  readonly backLayer: THREE.Group;
  readonly pins: PinLayer;
  readonly marks: MarksLayer;
  readonly extras: ExtrasLayer;
  readonly programs: ProgramKeeper;
  readonly finishes: SharedFinishes;

  readonly parts: PartsLayer;
  readonly links: LinksLayer;
  readonly starts: StartMarkers;
  readonly detail: Detail;
  readonly trips: CameraTrips;
  readonly ride: StoryRide;
  readonly routes: StoryRoutes;
  readonly pointing: Pointing;
  readonly names: Names;
  readonly nudges: Nudges;
  readonly page: OnPage;

  /** Something changed: draw again, and ask again what is under the pointer. */
  invalidate(): void;
  /** Draw again, though nothing that can be pointed at changed. */
  repaint(): void;
  /** Links have to be attached to their ends again. */
  reattach(): void;
  /** Everything drawn as copies, brought up to date and handed to the graphics card. */
  syncDraws(): void;
}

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
  /** Double click: open a container and fly in, or fly to what was double-clicked. */
  onOpen(pick: Pick): void;
  /** The Details tab beside a picked open container's name (part card pick 13B): open its details. */
  onDetails?(pick: Pick): void;
  /**
   * Whether a click on this does something new. Where it does not, the pointer stays an arrow and nothing
   * is outlined (opening-up study, round 14). Leave it out and everything drawn acts.
   */
  acts?(pick: Pick): boolean;
  /** The camera turned: degrees from straight on (as Fit and Home face), clockwise seen from above. For the compass. */
  onHeading?(degrees: number): void;
  /** The name of something inside a closed container was clicked: open up to it. */
  onReveal?(id: string): void;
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
  /** Milliseconds per drawn frame, averaged over the last second: the viewer's own work and handing the draws to the graphics card. */
  frameMs: number;
  /** The viewer's own work in that: placing, level of detail, pins. What grows if something starts walking the whole map every frame. */
  scriptMs: number;
  drawCalls: number;
  triangles: number;
  /** Canvas pixels per screen pixel. */
  pixelRatio: number;
  /** Frames drawn since the scene was made. */
  renders: number;
  /** Objects the renderer walks each frame. Small however much is drawn: that is the design. */
  objects: number;
  /** Copies drawn through shared draws (scene/instances.ts). */
  copies: number;
  /** Things drawn the old way, one object each, because they cannot be copies. */
  loose: number;
}

/** A story's route on the map: links in travel order, a colour, how strong, dashed (still to come), and whether it draws itself in. */
export interface StoryRoute {
  /** Names the route across calls, so one that is drawing itself in is not started again. */
  id?: string;
  links: { key: string; reversed: boolean }[];
  color: string;
  opacity: number;
  dashed?: boolean;
  /** Draw in over this many seconds, starting after `after` seconds. */
  reveal?: { seconds: number; after?: number };
  /** Clock time the reveal started: set by the scene. */
  revealAt?: number;
}

/**
 * What a record was last checked against. A thing whose look is the same
 * object and whose few numbers are the same has not changed, which is told
 * without building its signature (a long string) at all.
 */
export interface Seen {
  look: object | null;
  x: number;
  y: number;
  s: string;
}

export const unseen = (): Seen => ({ look: null, x: NaN, y: NaN, s: "" });

export function sameAs(seen: Seen, look: object, x: number, y: number, s: string): boolean {
  if (seen.look === look && seen.x === x && seen.y === y && seen.s === s) return true;
  seen.look = look;
  seen.x = x;
  seen.y = y;
  seen.s = s;
  return false;
}

export interface NodeRecord {
  seen: Seen;
  /** Its name in the instance store. */
  key: string;
  /** Where it is drawn right now. Eases towards `target`. */
  position: THREE.Vector3;
  /** Its own objects in the scene, only for a shape that cannot be drawn as copies. */
  root: THREE.Group | null;
  /** What it is drawn from up close, and from far away (one plain box). Null when it has objects of its own. */
  parts: Parts | null;
  far: Parts | null;
  near: boolean;
  /** `far` is the part's family stand-in (view/families.ts), not a plain box: it shows from afar on a map of any size. */
  family?: boolean;
  /** The family part it stands in with, for telling when that changes. */
  farShape?: string;
  /** For a shape with objects of its own: the instance key its family stand-in is drawn under, and its still pieces. */
  farKey?: string;
  rest?: Parts | null;
  /** The part animations move, so they never fight the layout. Null for a still shape drawn as copies. */
  inner: THREE.Object3D | null;
  signature: string;
  target: THREE.Vector3;
  size: Vec3;
  glass: boolean;
  /** Glass in its own colour: the rest of an open story. */
  faint?: boolean;
  animate: (object: THREE.Object3D, t: number) => void;
  /** False for the `none` animation, so a still scene can stop drawing. */
  animated: boolean;
  speed: number;
  /** A self-moving shape's own motion; `live` when calls land on it (live/beats.ts). */
  tick?: (t: number, live?: LiveBeat | null) => void;
  /** True when a self-moving shape's still pieces are drawn as copies beside its own objects. */
  still?: boolean;
  pin: Pin;
  name: string;
  label: boolean;
}

export interface EnclosureRecord {
  key: string;
  position: THREE.Vector3;
  /** Its own objects in the scene, only when it cannot be drawn as copies. */
  root: THREE.Group | null;
  /** What the builder returned, kept so its geometry can be freed. */
  source: THREE.Object3D;
  signature: string;
  target: THREE.Vector3;
  size: Vec3;
  glass: boolean;
  pin: Pin;
}

export interface EdgeRecord {
  seen: Seen;
  /** Whether this frame asks for it faint. `faint` is what it was built with. */
  asked: boolean;
  /** The link's full shape. Built only while the link is near enough to see it as more than a line. */
  connector: Connector | null;
  /** Where the link runs, kept whether or not the shape is built. Far away, this line is all that is drawn. */
  line: PathLine;
  /** Drawn in full. False: drawn as its line. */
  near: boolean;
  /** How close the camera must come for the full shape, in scene units. */
  reach: number;
  /** How many pieces its full shape came to, once it has been built. */
  pieces?: number;
  /** The frame's description of it, kept for building the shape later. */
  edge: FrameEdge;
  signature: string;
  a: string;
  b: string;
  glass: boolean;
  /** Built quieter (a structural link while nothing is focused). */
  faint: boolean;
  /** False while its route is being worked out elsewhere. */
  visible: boolean;
  /** In the scene as its own objects, because it cannot be drawn as copies. */
  loose: boolean;
  from: THREE.Vector3;
  to: THREE.Vector3;
  /** The route the layout gave this link, or null when it is drawn straight between its ends. */
  path: Vec3[] | null;
}

/** The shared stretch of a trunk (view/trunks.ts), drawn once over the belts that ride it. */
export interface TrunkRecord {
  seen: Seen;
  connector: Connector | null;
  line: PathLine;
  near: boolean;
  reach: number;
  pieces?: number;
  edge: FrameEdge;
  riders: number;
  glass: boolean;
  faint: boolean;
  visible: boolean;
  loose: boolean;
  signature: string;
  points: Vec3[];
}

/** The marker at a starting point: chevrons on the floor pointing in, and a "Start" pin. */
export interface StartRecord {
  root: THREE.Group;
  chevrons: THREE.Mesh[];
  pin: Pin;
  glass: boolean;
  primary: boolean;
}

/** A look as a string, worked out once per look object: frames mostly hand the same looks back. */
const lookKeys = new WeakMap<object, string>();

export function lookKey(look: { shape: string; params: Params }): string {
  let key = lookKeys.get(look);
  if (key === undefined) lookKeys.set(look, (key = `${look.shape}${JSON.stringify(look.params)}`));
  return key;
}

export const v3 = (v: Vec3) => new THREE.Vector3(v[0], v[1], v[2]);

export const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

/** Where a drawn thing will stand and how big it will be, to notice when that changes. */
export const shapeKey = (record: { target: THREE.Vector3; size: ArrayLike<number> }) =>
  [record.target.x, record.target.y, record.target.z, record.size[0], record.size[1], record.size[2]].map((v) => (v ?? 0).toFixed(2)).join(",");

/** Dispose everything under an object, shared or not: for templates nothing uses any more. */
export function disposeShared(root: THREE.Object3D): void {
  root.traverse((child) => {
    const mesh = child as THREE.Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
    for (const m of Array.isArray(material) ? material : material ? [material] : []) m.dispose();
  });
}

/** Swap an object's materials for glass, or put the originals back. */
export function setGlass(root: THREE.Object3D, on: boolean, glass: Finish): void {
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
