// The scene stage: the only part of the viewer that draws. It is handed frames
// (see view/compose.ts) and keeps three.js objects in step with them, building
// only what changed and easing everything else into place.
import { beatOf, type LiveBeat } from "../live/beats";
import { loopsAlone } from "./still";
import * as THREE from "three";
import { CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { pace } from "../story/pace";
import { MOTION, type StoryCue } from "../story/motion";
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
import { Outline, RelatedOutlines, RouteLight } from "./highlights";
import { ExtrasLayer } from "./extrasLayer";
import { MarksLayer, type MarkAnchors } from "./marksLayer";
import { fitParts, InstanceStore, joinParts, partsOf, stillParts, type Parts } from "./instances";
import { FAMILY, partPx, showsPattern, showsVariant } from "../view/families";
import { FloorGrid } from "./floorGrid";
import { isPhone, readGraphics, type Graphics } from "./graphics";
import { ProgramKeeper } from "./programs";
import { Finishing } from "./finishing";
import { LOOK } from "./look";
import { PathLine } from "./pathline";
import { PIN_LIFT, PinLayer, type Pin } from "./pins";
import { seat, type Taken } from "./pinSlots";
import { crossings } from "./crossings";
import { IdPicker } from "./picker";
import { rayBox } from "./rayBox";
import { DEFAULT_FIT, FIT, NO_COVERS, arcFlight, fitDirection, frameBox, fullest, straightFlight, type Covers, type FitStyle, type Flight, type View } from "./framing";
import { boxOnPage, freeRect, inSight, isClear, sameCovers, slideClear, type ClearRequest } from "./keepClear";
import { NEARER, judgePrint, linkRule, linkWidth, nearNames, printPx, regionsOf, wholeNames, type NearThing, type Project } from "./legible";
import { hullHitsRect, withCorner } from "./framing";
import { FIRST } from "../view/firstView";
import { CUE, CueTracker } from "../view/cues";
import type { Print } from "./prints";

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

/**
 * What a record was last checked against. A thing whose look is the same
 * object and whose few numbers are the same has not changed, which is told
 * without building its signature (a long string) at all.
 */
interface Seen {
  look: object | null;
  x: number;
  y: number;
  s: string;
}
const unseen = (): Seen => ({ look: null, x: NaN, y: NaN, s: "" });
function sameAs(seen: Seen, look: object, x: number, y: number, s: string): boolean {
  if (seen.look === look && seen.x === x && seen.y === y && seen.s === s) return true;
  seen.look = look;
  seen.x = x;
  seen.y = y;
  seen.s = s;
  return false;
}

/** One thing whose level of detail follows the camera. `pass` keeps it from being looked at twice in one go. */
type DetailItem =
  | { kind: 0; key: string; edge: EdgeRecord; pass: number }
  | { kind: 1; key: string; trunk: TrunkRecord; pass: number }
  | { kind: 2; key: string; node: NodeRecord; pass: number };

interface NodeRecord {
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

interface EnclosureRecord {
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

/** The flow marker's trip: the link it travels, when it set off, how long it takes and how far it has come. */
interface MarkerState {
  edge: string | null;
  reversed: boolean;
  at: string;
  started: number;
  seconds?: number;
  u?: number;
}

interface EdgeRecord {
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
  /** It carries a kind pattern (reads, writes, notifies...) that shows only once the camera is closer than Fit (view/families.ts). */
  kinded?: boolean;
  /** Built without its kind pattern, because the camera is at Fit or further. */
  plain?: boolean;
}

/** The shared stretch of a trunk (view/trunks.ts), drawn once over the belts that ride it. */
interface TrunkRecord {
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

/** Seconds the landing ring takes to open and fade. */
const RING_SECONDS = 0.7;
/** The wire often ends at a part's edge, away from where the marker rests: it eases the rest of the way, never snaps. */
const ARRIVE_SECONDS = 0.6;
/** Seconds a framing move of the camera takes. */
const CAMERA_SECONDS = 0.8;
/** Seconds the camera takes to come down from the wide shot into riding with the marker. */
const RIDE_BLEND_SECONDS = 0.7;

/** A viewing direction (from the subject toward the camera) lifted by some degrees, never past nearly overhead. */
function raised(direction: THREE.Vector3, degrees: number): THREE.Vector3 {
  const flat = new THREE.Vector3(direction.x, 0, direction.z);
  if (flat.lengthSq() < 1e-8) return direction.clone();
  const elevation = Math.min((80 * Math.PI) / 180, Math.asin(Math.max(-1, Math.min(1, direction.y))) + (degrees * Math.PI) / 180);
  return flat.normalize().multiplyScalar(Math.cos(elevation)).setY(Math.sin(elevation));
}

/** A look as a string, worked out once per look object: frames mostly hand the same looks back. */
const lookKeys = new WeakMap<object, string>();
function lookKey(look: { shape: string; params: Params }): string {
  let key = lookKeys.get(look);
  if (key === undefined) lookKeys.set(look, (key = `${look.shape}${JSON.stringify(look.params)}`));
  return key;
}

// -- level of detail ----------------------------------------------------------------
//
// A big map is mostly far away. A belt 60 units off is a pixel or two wide, and a
// module 300 units off is a few pixels square, so drawing their rails, dashes,
// floors and outlines is work nobody can see. Past a size, the scene draws each
// link as its bare line and each shape as one plain box until the camera comes
// near, and only then builds the full thing. Small maps are never touched by
// this: everything in them is always drawn in full.

/** The haze never gets thicker than this at the point the camera looks at (density times distance). */
const HAZE_AT_TARGET = 0.45;
/** Scenes with more links than this draw far links as lines. */
const LOD_LINKS = 1200;
/** Scenes with more shapes than this draw far shapes as plain boxes. */
const LOD_NODES = 2500;
/** How near the camera must be for a link's full shape, by connector, at width 1 and one link in the bundle. */
const LINK_REACH: Record<string, number> = { line: 45, arc: 60, pipe: 110 };
/** A shape is drawn in full within this many times its own size. */
const NODE_REACH = 220;
/** Once near, a thing stays near until this much further away, so it does not flicker at the edge. */
const HOLD = 1.25;
/** A link longer than this is never built in full on a big map: it stays its line. */
const FULL_LINK_MAX = 150;
/**
 * The most pieces all the links drawn in full may add up to. A link's full shape is many small
 * pieces along its length, and its reach grows with the links bundled in it, so zoomed in on the
 * kernel map a few hundred links came to half a million pieces: 11 frames a second on a desktop
 * card, and every hover walked them all. Past this, the distance within which links are drawn
 * in full shrinks until they fit, nearest first.
 */
const FULL_LINK_PIECES = 60_000;
/** What a link that has not been built yet is taken to cost, for each unit of its length. */
const PIECES_PER_UNIT = 8;
/** Most full link shapes built in one frame. The rest wait a frame, as lines, so a fast zoom never stalls. */
const BUILDS_PER_FRAME = 250;
/**
 * And the most time spent building them in one frame. A count alone let a small map build every
 * link in the frame after a level opened (20 to 30 ms, three or four frames of a fast screen).
 */
const BUILD_MS = 4;
/** After the scene changes, how long before asking again what is under a pointer that has not moved. */
const HOVER_SETTLE_MS = 120;
/** The camera must move this share of its distance to what it looks at before detail is looked at again. */
const DETAIL_STEP = 0.04;

/** How solid a link nobody cited a source for is drawn: a ghost of its own shape. */
const INFERRED_OPACITY = 0.4;
const v3 = (v: Vec3) => new THREE.Vector3(v[0], v[1], v[2]);
/** How long a double-click fly-in keeps following the shape of what opened. */
const DIVE_FOLLOW_SECONDS = 3;
/** Where the opening reveal's camera starts (flyIn): nearly straight down, this many times further out than the fit, turned this far (radians). */
const FLY_IN = { pitch: (86 * Math.PI) / 180, reach: 2.4, turn: (30 * Math.PI) / 180 };
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
/** Where a drawn thing will stand and how big it will be, to notice when that changes. */
const shapeKey = (record: { target: THREE.Vector3; size: ArrayLike<number> }) =>
  [record.target.x, record.target.y, record.target.z, record.size[0], record.size[1], record.size[2]].map((v) => (v ?? 0).toFixed(2)).join(",");
/** A frame costing more than this is not cheap: looping animations then run at a reduced rate. */
const CHEAP_FRAME_MS = 4;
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

/** A far stand-in by its shape and design: a new design on the same shape is a new stand-in. */
function farName(far: { shape: string; params: Record<string, unknown> } | undefined): string {
  return far ? `${far.shape}${far.params.famStyle ? `:${String(far.params.famStyle)}` : ""}` : "";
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
  /**
   * Everything that can be drawn as copies: nodes, links, trunks. See scene/instances.ts.
   * The layers above only hold the few things that cannot.
   */
  private readonly store = new InstanceStore();
  /** Goes up whenever a link's record is made or dropped, so what was looked up from the records is looked up again. */
  private edgeEpoch = 0;
  /** A link runs somewhere new, so the marks on links must be placed again. */
  private anchorsMoved = false;
  /** Links, trunks and shapes by where they are, for deciding what is near the camera (`updateDetail`). */
  private readonly detailGrid = new FloorGrid<DetailItem>();
  /** What is drawn in full now. */
  private detailNear: DetailItem[] = [];
  private detailPass = 0;
  /** The last full pass over the trunks, so the next one over the same trunks is a walk down a list. */
  private trunkPass: { of: Frame["trunks"]; epoch: number; routing: string; items: { trunk: Frame["trunks"][number]; record: TrunkRecord; list: EdgeRecord[] }[] } | null = null;
  /** Enclosures drawn as copies. Their own store, because picking draws enclosures behind everything else. */
  private readonly floorStore = new InstanceStore();
  private readonly backLayer = new THREE.Group();
  /** Node bodies by look, flattened once and drawn for every node that has that look. See `template`. */
  private nodeTemplates = new Map<string, { source: THREE.Object3D; parts: Parts | null; far: Parts | null }>();
  /** Links whose drawing changed since the last frame: moved, routed, shown or hidden. */
  private readonly staleEdges = new Set<string>();
  private readonly staleTrunks = new Set<string>();
  /** Nodes and enclosures not yet where the layout put them, and nodes with a motion of their own. */
  private readonly unsettled = new Set<NodeRecord | EnclosureRecord>();
  private readonly lively = new Set<NodeRecord>();
  private selected: string | null = null;
  private pins!: PinLayer;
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
  // Outlines a few pixels wide at any distance: the selection's, the hovered part's (with a glow), and
  // for a hovered link the light along its route and rings on the two parts it joins (UI study, round 13).
  private readonly selectionBox = new Outline("selection", 3);
  private readonly hoverBox = new Outline("hover", 2.5, 7);
  private readonly routeLight = new RouteLight();
  private readonly routeEnds = [new Outline("hover", 2), new Outline("hover", 2)] as const;
  private readonly relatedBoxes = new RelatedOutlines();
  /** With a part selected: its neighbours and how each is linked to it. */
  private related: { id: string; role: "uses" | "usedBy" }[] = [];
  private readonly litBox = exempt(new THREE.LineSegments(UNIT_BOX, new THREE.LineBasicMaterial({ transparent: true })), "flow-highlight");
  private readonly marker = new THREE.Group();
  private readonly marks = new MarksLayer();
  private readonly extras = new ExtrasLayer((ref) => this.callbacks.onSelect(ref));
  private readonly picker = new IdPicker();
  /** Shader programs are compiled once and kept: see programs.ts. */
  private readonly programs: ProgramKeeper;
  private readonly overlays: SceneOverlay[] = [];
  private stars: THREE.Points | null = null;
  private info = false;

  private theme: Theme;
  private mode: "space" | "ground" = "space";
  private glass!: Finish;
  private frame: Frame | null = null;
  /** How thick the haze is up close. From far back it thins: see `reachFar`. */
  private haze = 0.004;
  /** The direction the scene is framed from. A layout strategy sets it. */
  viewFrom: Vec3 = [0.55, 0.35, 1];
  private motion = true;
  /** `started` may lie a moment ahead, while the camera gets to where the trip begins. `seconds` is how long the trip takes, known once the belt is. */
  private markerState: MarkerState | null = null;
  /** A flow is being read: only its own step moves. Trains, pulses and the parts' own animations hold still. */
  private quiet = false;
  /** The marker's caption: which step, and where it really happens. */
  private markerLabel: string | null = null;
  private markerPin!: Pin;
  /** While set, the camera rides along with the flow marker at this distance, from this side. */
  private chase: {
    distance: number;
    direction: THREE.Vector3;
    /** Where the camera was when the ride began, so it eases out of the wide shot. */
    blend: { position: THREE.Vector3; target: THREE.Vector3; started: number } | null;
    /** Where the step lands and how close the camera ends up. */
    dest: THREE.Vector3;
    settle: number;
  } | null = null;
  /** The route about to be travelled, drawn in during the wide shot that opens a step. */
  private readonly routeLine = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.95, depthTest: false, side: THREE.DoubleSide, forceSinglePass: true }));
  private readonly routeHead = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.3, 14), this.routeLine.material);
  private route: { points: THREE.Vector3[]; started: number; until: number } | null = null;
  /** The direction the reader looks from while a story is followed. The wide shot looks from higher; this is what it returns to. */
  private followDirection: THREE.Vector3 | null = null;
  private establishing = false;
  /** What the Stories dock said about the stop it shows next (story/motion.ts). Read once, by the next framing of a step. */
  private cue: StoryCue | null = null;
  /** How far back the camera rides in a chapter, when it glides (MOTION.camera "glide"). */
  private glideDistance: number | null = null;
  /** A ring that opens once on the roof where the marker lands (MOTION.land "ring"). */
  private readonly landRing = exempt(new THREE.Mesh(new THREE.RingGeometry(0.78, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, side: THREE.DoubleSide, forceSinglePass: true })), "flow-highlight");
  /** Pixels at the bottom of the view that a panel covers. Framing keeps its subject clear of them. */
  private insetBottom = 0;
  /** How Fit frames the scene (scene/framing.ts). Its tilt is the `fit` knob's (FIT.tilt). */
  fitStyle: FitStyle = { ...DEFAULT_FIT };
  /** The view the last Fit chose, and a camera standing there: titles and trace floors are sized "at the Fit distance". */
  private fitGoal: { position: Vec3; target: Vec3 } | null = null;
  private fitCamera: THREE.PerspectiveCamera | null = null;
  /** The covers the last Fit kept clear of, to tell when the page has changed under it (`refit`). */
  private fitCovers: Covers = NO_COVERS;
  /** The trip the last Fit started, to tell it from any other. */
  private fitMove: SceneView["cameraMove"] = null;
  /** The view `keepClear` slid the map to, the one before it, and what the page covered then. */
  private slid: { back: View; at: View; move: SceneView["cameraMove"]; covers: Covers } | null = null;
  /** What was kept clear of the panels last, and what they covered. */
  private kept: { key: string; covers: Covers } = { key: "", covers: NO_COVERS };
  /** Things whose own print reads at the current view: their name pins stand down while it does (FIRST, scene/legible.ts). */
  private printed = new Set<string>();
  /** What the print layer draws now: each print's key and the height it is drawn at. */
  private drawn = new Map<string, number>();
  /** The print that names something, as it is drawn now: name pins keep clear of it. */
  private namePrints: Print[] = [];
  /** What is named for being near the camera (scene/legible.ts `nearNames`), with its place in the order. */
  private near = new Map<string, number>();
  /** Name pins of what stands inside closed containers, made when they come near and dropped when they are not. */
  private readonly within = new Map<string, Pin>();
  /** Each link's width multiplier and dimming at this view (scene/legible.ts `linkRule`), by drawn key (`l:` or `t:`). Absent: as built. */
  private linkRules = new Map<string, { scale: number; dim: number }>();
  /** Where the camera was when print and links were last decided, so the decision is taken again only once it rests somewhere new. */
  private legibleAt = "";
  /** What bars and panels cover at the screen's edges, in pixels. The app reads them from the page. */
  covers: () => Covers = () => NO_COVERS;
  private cameraMove: { flight: Flight; started: number } | null = null;
  /** The view `frameFacing` turned to, and the one before it. */
  private facing: { back: { position: Vec3; target: Vec3 }; at: THREE.Vector3; move: SceneView["cameraMove"]; of: [center: Vec3, size: Vec3] } | null = null;
  /** Where the opening reveal's camera lands (flyIn), kept up to date while the map opens under it. */
  private flyInGoal: { position: Vec3; target: Vec3 } | null = null;
  /** The board top's height, or null until worked out again for a new frame (see floorHeight). */
  private floorAt: number | null = null;
  /** The box around every part's and zone's resting place. See `straightOn`. */
  private spanBox: THREE.Box3 | null = null;
  /** A double-click fly-in, followed for a moment in case what opened changes shape (see update). */
  private diving: { id: string; until: number; shape: string } | null = null;
  private pointer = { x: 0, y: 0, moved: false, down: false, downX: 0, downY: 0 };
  private drag: { id: string; plane: THREE.Plane; offset: THREE.Vector3; start: THREE.Vector3 } | null = null;
  private hovered: string | null = null;
  private hoverRef: Pick | null = null;
  /** Whether a click on what is hovered does something new: the hand, the outline and the pin follow it. */
  private hoverActs = false;
  private hoverPinned: string | null = null;
  private cues = new CueTracker();
  private cueLifted = new Set<string>();
  private waveForReveal = -1;
  private hoverEvent: PointerEvent | null = null;
  /** The last pointer move over the scene, so what is under a still pointer is asked again when the frame changes. */
  private lastHover: PointerEvent | null = null;
  /** When to ask again what is under a still pointer after the scene changed (0: not owed). */
  private hoverStaleAt = 0;
  /** The last answer to "what is under this pixel", good until anything is drawn or changed. */
  private picked: { x: number; y: number; epoch: number; found: Pick | null } | null = null;
  private pickEpoch = 0;
  /** Something that can be pointed at may have changed since the last draw (not just the hover outline). */
  private pickStale = true;
  private running = true;
  private scheme = "";
  /** Set when something changed that the next frame must draw. */
  private dirty = true;
  /**
   * A new kind of material (a layout's first visit, say) needs a program the
   * card compiles the first time it is drawn, and that draw waits for it: on
   * a first switch to a since-removed sky layout, nine programs were most of a
   * 448 ms stand-still. Where the browser can compile in the background
   * (KHR_parallel_shader_compile), new programs are compiled that way while
   * the last frame stays on screen, and the frame is drawn when they are ready.
   */
  private looksMayBeNew = false;
  private compiling: Promise<void> | null = null;
  private readonly compilesAside: boolean;
  private routesStale = true;
  private lastAnimated = 0;
  private quality: Quality = "auto";
  private pixelRatio = 1;
  private slowFrames = 0;
  private lastFrameAt = 0;
  private counters = { renders: 0, window: 0, windowMs: 0, drawMs: 0, since: 0, fps: 0, frameMs: 0, scriptMs: 0 };

  constructor(
    private readonly host: HTMLElement,
    theme: Theme,
    private readonly callbacks: SceneCallbacks,
    options: { camera?: string; quality?: Quality } = {},
  ) {
    this.theme = theme;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    this.programs = new ProgramKeeper(this.renderer);
    this.compilesAside = Boolean(this.renderer.getContext().getExtension("KHR_parallel_shader_compile"));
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
    this.markerPin = this.pins.make(this.marker.position, "pin-marker", () => {}, () => {});
    this.backLayer.add(this.enclosureLayer, this.floorStore.object);

    this.setCamera(options.camera ?? "map");

    this.finishing = new Finishing(this.renderer, this.scene, this.camera);
    this.scene.add(this.backLayer, this.edgeLayer, this.store.object, this.nodeLayer, this.startLayer, this.marks.object, this.extras.object, this.selectionBox, this.hoverBox, this.routeLight, ...this.routeEnds, this.relatedBoxes, this.litBox, this.routeLine, this.routeHead, this.marker, this.landRing);
    this.selectionBox.visible = this.hoverBox.visible = this.litBox.visible = this.marker.visible = this.routeLine.visible = this.routeHead.visible = this.landRing.visible = false;
    this.landRing.renderOrder = 8;
    this.routeLine.renderOrder = this.routeHead.renderOrder = 8;
    this.routeLine.frustumCulled = false;
    this.marker.add(
      new THREE.Mesh(new THREE.SphereGeometry(0.13, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff })),
      new THREE.Mesh(
        new THREE.SphereGeometry(0.3, 16, 12),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending }),
      ),
    );

    this.extras.printFilter = (prints) => this.legiblePrints(prints);
    this.applyTheme();
    this.bindPointer();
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

  private readonly afterDraw = new Set<() => void>();

  /** Run something after every drawn frame (a page element that keeps beside a spot in the scene). Returns a way to stop. */
  onDrawn(fn: () => void): () => void {
    this.afterDraw.add(fn);
    return () => this.afterDraw.delete(fn);
  }

  /** The point in the scene under a page position (on a shape, else on the floor), or null. */
  pointAt(clientX: number, clientY: number, atTarget = false): Vec3 | null {
    // Things lifted off the map (an opened part's card) are not shapes the ray meets: there the point is
    // taken as far off as what the camera looks at, which is what it was framed on.
    let p = atTarget ? null : this.pointUnder(clientX, clientY);
    if (!p) {
      this.setRay(clientX, clientY);
      p = this.raycaster.ray.at(this.camera.position.distanceTo(this.controls.target), new THREE.Vector3());
    }
    return [p.x, p.y, p.z];
  }

  /** Where a point in the scene is on the page, or null when it is behind the camera. */
  toPage(point: Vec3): { x: number; y: number } | null {
    const v = new THREE.Vector3(point[0], point[1], point[2]).project(this.camera);
    if (v.z < -1 || v.z > 1) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
  }

  /** The box a part stands in on the page, or null when it is not drawn or behind the camera. */
  partOnPage(id: string): { left: number; top: number; right: number; bottom: number } | null {
    const box = this.boxAround([id]);
    if (!box) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const on = boxOnPage({ lo: box.min.toArray() as Vec3, hi: box.max.toArray() as Vec3, view: this.pose(), fov: this.camera.fov, width: rect.width, height: rect.height });
    return on && { left: on.left + rect.left, top: on.top + rect.top, right: on.right + rect.left, bottom: on.bottom + rect.top };
  }

  /** The point on the floor in the middle of what the panels leave free: what the reader is looking at. */
  lookingAt(): Vec3 {
    const [width, height] = [Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight)];
    const free = freeRect({ width, height, covers: this.kept.covers });
    const { position: eye, target } = this.pose();
    const through = new THREE.Vector3(((free.left + free.right) / width) - 1, 1 - (free.top + free.bottom) / height, 0.5).unproject(this.camera);
    const [dx, dy, dz] = sub3(through.toArray() as Vec3, eye);
    const t = (target[1] - eye[1]) / dy;
    return dy < 0 && t > 0 && Number.isFinite(t) ? [eye[0] + dx * t, target[1], eye[2] + dz * t] : target;
  }

  invalidate(): void {
    this.dirty = true;
    this.pickStale = true;
  }

  /** Switch what the mouse and keys do, keeping the current view. */
  setCamera(name: string): void {
    const scheme = cameras.getOr(name, "map");
    if (this.scheme === name && this.controls) return;
    const target = this.controls?.target.clone() ?? new THREE.Vector3();
    this.controls?.dispose();
    this.scheme = name;
    this.controls = scheme.create(this.camera, this.renderer.domElement, {
      pointUnder: (x, y) => this.pointUnder(x, y),
      floor: () => (this.mode === "ground" ? this.floorHeight() : null),
      middle: () => this.freeMiddle(),
      onGrab: () => {
        // The reader took the camera: stop moving it for them.
        this.cameraMove = null;
        this.flyInGoal = null;
        this.chase = null;
        this.followDirection = null;
        this.establishing = false;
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

  readonly finishing: Finishing;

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
    return {
      fps: this.counters.fps,
      frameMs: this.counters.frameMs,
      scriptMs: this.counters.scriptMs,
      drawCalls: info.calls,
      triangles: info.triangles,
      pixelRatio: Math.round(this.pixelRatio * 100) / 100,
      renders: this.counters.renders,
      objects: this.countObjects(),
      copies: this.store.copies + this.floorStore.copies,
      loose: this.nodeLayer.children.length + this.edgeLayer.children.length + this.enclosureLayer.children.length,
    };
  }

  private countObjects(): number {
    let n = 0;
    this.scene.traverseVisible(() => n++);
    return n;
  }

  private applyTheme(): void {
    const { theme } = this;
    this.finishing.apply(theme, this.mode);
    this.shapeKey = ""; // Shadows and the mat find the map again on the next frame.
    document.body.dataset.lookUi = LOOK.ui;
    this.haze = this.mode === "space" ? 0.009 : 0.004;
    this.scene.fog = new THREE.FogExp2(theme.background, this.haze);
    this.glass = buildContext(theme, this.mode).finish("glass", theme.glass, 1);
    this.store.setGlass(this.glass);
    this.floorStore.setGlass(this.glass);
    const accent = theme.tokens["accent-1"] ?? theme.tokens.ink ?? "#ffffff";
    this.selectionBox.color = accent;
    this.hoverBox.color = accent;
    this.routeLight.color = theme.tokens.ink ?? "#ffffff";
    for (const end of this.routeEnds) end.color = theme.tokens.ink ?? "#ffffff";
    (this.litBox.material as THREE.LineBasicMaterial).color.set(theme.tokens.warn ?? "#ffc857");
    (this.routeLine.material as THREE.MeshBasicMaterial).color.set(theme.tokens.warn ?? "#ffc857");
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
    // Nothing may pass as unchanged on the strength of what it was last checked against.
    for (const record of this.nodes.values()) record.seen.look = null;
    for (const record of this.edges.values()) record.seen.look = null;
    for (const record of this.trunks.values()) record.seen.look = null;
    this.trunkPass = null;
    for (const id of [...this.starts.keys()]) this.removeStart(id);
    if (this.frame) this.update(this.frame);
    // Every node was built again from new templates, so nothing draws with the old ones any more.
    for (const template of templates.values()) disposeShared(template.source);
  }

  // -- frames -----------------------------------------------------------------------

  update(frame: Frame): void {
    this.looksMayBeNew = true;
    const first = this.frame === null;
    // What a click does may have changed (a part opened under a still pointer): ask again, once the
    // change has been drawn and things stand still. Reading what is under the pointer makes the page
    // wait for the graphics card to finish everything it was just handed, so asking in the same frame
    // as the change put that wait into every click (measured: 13 to 40 ms).
    if (this.lastHover && this.hovered !== null) {
      this.hoverStaleAt = performance.now() + HOVER_SETTLE_MS;
      this.hovered = "\u0000stale";
    }
    if (frame.mode !== this.mode) {
      this.mode = frame.mode;
      this.applyTheme();
      for (const record of this.enclosures.values()) record.signature = "";
    }
    this.frame = frame;
    this.pickEpoch++;
    this.quiet = frame.focus === "flow" || frame.marker != null;
    this.info = frame.info;
    this.marks.update(frame.marks);
    const ctx = buildContext(this.theme, this.mode);
    this.extras.update(frame.extras, this.motion, ctx);
    this.invalidate();
    this.routesStale = true;
    const snap = first || !this.motion;
    this.near = this.nearNow(frame);
    this.nameWithin();
    this.lodLinks = frame.edges.length > LOD_LINKS;
    this.lodNodes = frame.nodes.length > LOD_NODES;
    this.detailStale = true;

    // Nodes.
    const seen = new Set<string>();
    const prevSelected = this.selected;
    this.selected = null;
    this.related = [];
    for (const node of frame.nodes) {
      seen.add(node.id);
      if (node.selected) this.selected = node.id;
      if (node.role) this.related.push({ id: node.id, role: node.role });
      let record = this.nodes.get(node.id);
      const signature =
        record && (record.farShape ?? "") === farName(node.far) && sameAs(record.seen, node.look, node.more ? node.size[1] : -1, node.tint ? node.tint.strength : -1, node.tint ? node.tint.color : "")
          ? record.signature
          : `${lookKey(node.look)}|${node.tint ? `${node.tint.color}${node.tint.strength}` : ""}|${node.more ? node.size[1] : ""}|${farName(node.far)}`;
      if (!record || record.signature !== signature) {
        const previous = record;
        // A node that just appeared starts where its container was, so it grows out of it.
        const origin = snap ? v3(node.center) : (previous?.position.clone() ?? this.originFor(node.id, frame) ?? v3(node.center));
        if (previous) this.removeNode(node.id);
        record = this.buildNode(node, ctx, signature, origin);
        sameAs(record.seen, node.look, node.more ? node.size[1] : -1, node.tint ? node.tint.strength : -1, node.tint ? node.tint.color : "");
        this.nodes.set(node.id, record);
        if (record.family) this.hasFamilies = true;
      }
      record.target.set(node.center[0], node.center[1], node.center[2]);
      record.size = node.size;
      record.pin.dy = node.size[1] / 2 + 0.25;
      if (snap) record.position.copy(record.target);
      this.placeNode(record);
      if (record.position.distanceToSquared(record.target) > 0) this.unsettled.add(record);
      if (record.glass !== node.glass || Boolean(record.faint) !== Boolean(node.faint)) {
        if (record.root && record.glass !== node.glass) setGlass(record.inner!, node.glass, this.glass);
        if (!record.root || record.still) this.store.glass(record.key, node.glass, node.faint);
        if (record.farKey) this.store.glass(record.farKey, node.glass, node.faint);
        record.glass = node.glass;
        record.faint = node.faint;
      }
      record.name = node.name;
      record.label = node.label;
      record.pin.badge = node.more && node.inside ? `▸ ${node.inside}` : "";
      record.pin.order = node.order ?? this.nearOrder(node);
      this.pins.set(record.pin, node.name, this.named(node.id, node.label, node.selected) || node.id === this.hoverPinned, node.glass, node.selected);
    }
    if (this.nodes.size > seen.size) for (const id of [...this.nodes.keys()]) if (!seen.has(id)) this.removeNode(id);
    if (this.selected && this.selected !== prevSelected && !first && this.motion && CUE.enabled && CUE.selectMs > 0) {
      this.cues.trigger(this.selected, "select", this.clock.getElapsedTime(), CUE.selectMs / 1000);
      this.dirty = true;
    }

    // Enclosures.
    const seenEnclosures = new Set<string>();
    for (const enclosure of frame.enclosures) {
      seenEnclosures.add(enclosure.key);
      if (enclosure.selected && enclosure.type === "entity") this.selected ??= enclosure.id;
      const rounded = enclosure.size.map((s) => Math.round(s * 50) / 50);
      const signature = `${lookKey(enclosure.look)}|${rounded.join()}|${enclosure.depth}|${enclosure.terrace}`;
      let record = this.enclosures.get(enclosure.key);
      if (!record || record.signature !== signature) {
        const position = record && !snap ? record.position.clone() : v3(enclosure.center);
        if (record) this.removeEnclosure(enclosure.key);
        record = this.buildEnclosure(enclosure, ctx, signature, position);
        this.enclosures.set(enclosure.key, record);
      }
      record.target.set(enclosure.center[0], enclosure.center[1], enclosure.center[2]);
      record.size = enclosure.size;
      if (snap) record.position.copy(record.target);
      this.placeEnclosure(record);
      if (record.position.distanceToSquared(record.target) > 0) this.unsettled.add(record);
      if (record.glass !== enclosure.glass) {
        if (record.root) setGlass(record.root, enclosure.glass, this.glass);
        else this.floorStore.glass(record.key, enclosure.glass);
        record.glass = enclosure.glass;
      }
      record.pin.dy = enclosure.size[1] / 2;
      // On a floor an open container is named at its far left corner, where nothing inside it stands.
      const corner = this.mode === "ground" && enclosure.type === "entity";
      record.pin.dx = corner ? -enclosure.size[0] / 2 + Math.min(1.2, enclosure.size[0] * 0.25) : 0;
      record.pin.dz = corner ? -enclosure.size[2] / 2 : 0;
      if (corner) record.pin.dy = -enclosure.size[1] / 2;
      // A picked open container says on its name how to reach its details (part card pick 13B).
      record.pin.tab = enclosure.selected && enclosure.type === "entity" ? "Details" : "";
      record.pin.order = enclosure.order;
      this.pins.set(record.pin, enclosure.name, enclosure.type === "entity" ? this.named(enclosure.id, enclosure.label, enclosure.selected) : enclosure.label, enclosure.glass, enclosure.selected);
    }
    if (this.enclosures.size > seenEnclosures.size) for (const key of [...this.enclosures.keys()]) if (!seenEnclosures.has(key)) this.removeEnclosure(key);
    // The opening reveal's camera lands on the map as it now stands (flyIn).
    if (this.flyInGoal) {
      const box = this.sceneBox();
      if (!box.isEmpty()) this.flyInGoal = this.fitView(box);
    }

    // Edges.
    const seenEdges = new Set<string>();
    for (const edge of frame.edges) {
      seenEdges.add(edge.key);
      let record = this.edges.get(edge.key);
      // "Faint" only shows on a link that is not glass. A glass link keeps what it was built with,
      // so putting a focus on the scene does not rebuild every link in it.
      const faint = edge.glass && record ? record.faint : edge.faint;
      const flags = (edge.directed ? 1 : 0) | (faint ? 2 : 0) | (edge.selected ? 4 : 0) | (edge.inferred ? 8 : 0) | (edge.role === "uses" ? 16 : edge.role === "usedBy" ? 32 : 0);
      const signature =
        record && sameAs(record.seen, edge.look, edge.bundle, flags, frame.routing)
          ? record.signature
          : `${lookKey(edge.look)}|${edge.bundle}|${edge.directed ? 1 : 0}${faint ? 1 : 0}${edge.selected ? 1 : 0}${edge.inferred ? 1 : 0}${edge.role ?? ""}|${frame.routing}`;
      if (!record || record.signature !== signature) {
        const previous = record;
        record = this.buildEdge(faint === edge.faint ? edge : { ...edge, faint }, signature);
        sameAs(record.seen, edge.look, edge.bundle, flags, frame.routing);
        if (previous) {
          // The same link with a new look: keep where it runs, build its shape again when needed.
          this.dropConnector(previous);
          record.line = previous.line;
          record.path = previous.path;
          record.from.copy(previous.from);
          record.to.copy(previous.to);
          record.glass = previous.glass;
          record.visible = previous.visible;
          // It stays the same record, so what points at it (a trunk's riders) still does.
          record = Object.assign(previous, record);
        } else {
          this.edges.set(edge.key, record);
          this.edgeEpoch++;
        }
        this.staleEdges.add(edge.key);
      }
      record.asked = edge.faint;
      record.kinded = FAMILY.patternsNear && Boolean(edge.look.params.relKind);
      if (record.kinded) this.hasFamilies = true;
      else record.plain = false;
      if (record.glass !== edge.glass) {
        record.glass = edge.glass;
        // Copies only change draws. A link drawn as its own objects swaps its materials.
        if (record.loose) setGlass(record.connector!.object, edge.glass, this.glass);
        else this.store.glass(`l:${edge.key}`, edge.glass);
      }
      if (edge.path !== record.path) {
        record.path = edge.path;
        if (edge.path) record.line.set(edge.path.map(v3));
        this.anchorsMoved = true;
        // Back to a straight link: forget the old ends so the next frame places it.
        record.from.set(Infinity, 0, 0);
        if (record.connector) this.layConnector(record);
        this.staleEdges.add(edge.key);
      }
      // While its route is being worked out elsewhere a link is not drawn, rather than drawn straight through things.
      const visible = !(frame.routesPending && !edge.path);
      if (visible !== record.visible) {
        record.visible = visible;
        this.staleEdges.add(edge.key);
      }
    }
    if (this.edges.size > seenEdges.size) for (const key of [...this.edges.keys()]) if (!seenEdges.has(key)) this.removeEdge(key);
    this.syncTrunks(frame);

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
      record.pin.title = start.flows.length ? `Starts: ${start.flows.join(", ")}` : "Nothing feeds this, so reading starts here";
      this.pins.set(record.pin, "Start", start.primary && !start.glass, false, false);
    }
    for (const id of [...this.starts.keys()]) if (!seenStarts.has(id)) this.removeStart(id);

    // Flow marker.
    const marker = frame.marker;
    this.markerLabel = !marker || MOTION.names === "card" ? null : MOTION.names === "pin" ? (marker.label ?? this.nameOf(marker.at)) : (marker.label ?? null);
    if (!marker) {
      this.markerState = null;
      this.chase = null;
      this.clearRoute();
    } else if (!this.markerState || this.markerState.at !== marker.at || this.markerState.edge !== marker.edge) {
      this.markerState = { ...marker, started: this.clock.getElapsedTime() };
    }
    if (marker) for (const part of [this.marker, this.routeLine, this.routeHead]) tag(part, { type: "step", id: marker.flow, part: "marker", index: marker.step, flow: marker.flow });

    // Links may have been routed again: the story's routes follow them.
    if (this.storyRouteWish.length) this.buildStoryRoutes();

    this.viewFrom = frame.viewFrom;
    this.floorAt = null;
    this.spanBox = null;
    this.store.prune();
    this.floorStore.prune();
    if (first) this.fit(false);
    // An opened container can take its shape a moment after the double-click (routes come back,
    // a big board is planned again): the camera follows the shape it ends up with.
    if (this.diving) {
      const record = this.enclosures.get(`entity:${this.diving.id}`) ?? this.nodes.get(this.diving.id);
      if (!record || this.clock.getElapsedTime() > this.diving.until) this.diving = null;
      else if (shapeKey(record) !== this.diving.shape) this.diveTo(this.diving.id, this.diving.until);
    }
  }

  private originFor(id: string, frame: Frame): THREE.Vector3 | null {
    const parent = frame.visible.get(id)?.parent;
    const record = parent ? (this.nodes.get(parent) ?? this.enclosures.get(`entity:${parent}`)) : null;
    return record ? record.position.clone() : null;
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
   * A node's body by look, built once and flattened into parts that every node
   * with that look is drawn from. A scene of hundreds of modules has far fewer
   * distinct looks, so a node costs a few copies and no objects of its own.
   * `parts` is null when the shape cannot be drawn as copies; then each node
   * gets a clone of the source. Shapes that move themselves (`userData.tick`)
   * are not kept here at all: each is built fresh, because a copy would not move.
   */
  private template(shape: string, params: Params, ctx: BuildContext, bounds: Vec3, build: (ctx: BuildContext) => THREE.Object3D): { source: THREE.Object3D; parts: Parts | null; far: Parts | null; fresh: boolean } {
    const key = `${this.mode}|${shape}|${JSON.stringify(params)}`;
    const template = this.nodeTemplates.get(key);
    if (template) return { ...template, fresh: false };
    // Materials come from the shared finishes, so shapes of one colour are one draw whatever their sizes.
    let built = build({ ...ctx, finish: this.edgeFinish });
    if (built.userData.tick) {
      // A shape that moves itself may also change its materials, so it gets its own.
      dispose(built);
      built = build(ctx);
      return { source: built, parts: null, far: null, fresh: true };
    }
    built.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.userData.shared = true;
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      for (const m of Array.isArray(material) ? material : material ? [material] : []) m.userData.shared = true;
    });
    const parts = partsOf(built);
    // From far away: one plain box the size of the shape, in its colour.
    const fill = this.edgeFinish(String(params.surface ?? "solid"), String(params.color ?? "#888888"), Number(params.opacity ?? 1), Number(params.emphasis ?? 0)).fill;
    const far = parts ? partsOf(new THREE.Mesh(new THREE.BoxGeometry(bounds[0], bounds[1], bounds[2]), fill)) : null;
    const made = { source: built, parts, far };
    this.nodeTemplates.set(key, made);
    return { ...made, fresh: false };
  }

  /** The ring on a closed container, as one part that answers for the badge. */
  private badgeParts(id: string, height: number): Parts {
    const local = new THREE.Matrix4().compose(new THREE.Vector3(0, height / 2 + 0.16, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1));
    return { count: 1, geometry: [BADGE], material: [this.badgeMaterial()], lines: [false], decoration: [true], ref: [{ type: "entity", id, part: "badge" }], local: new Float32Array(local.elements) };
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

  private makePin(pick: Pick, className: string, at: THREE.Vector3): Pin {
    return this.pins.make(at, className, () => this.callbacks.onSelect(pick), () => this.callbacks.onOpen(pick));
  }

  /** A part's family stand-in, as copies, scaled into the part's own footprint. Null when it cannot be drawn as copies. */
  private familyParts(node: FrameNode, ctx: ReturnType<typeof buildContext>): Parts | null {
    const far = node.far!;
    const shape = shapes.getOr(far.shape, "block") as NodeShape;
    let params = far.params;
    if (node.tint) params = { ...params, color: mixHex(String(params.color), node.tint.color, node.tint.strength) };
    const bounds = shape.bounds(params);
    const template = this.template(far.shape, params, ctx, bounds, (context) =>
      this.safely(
        far.shape,
        () => shape.build(params, context),
        () => (shapes.getOr("block", "block") as NodeShape).build(params, context),
      ),
    );
    return template.parts ? fitParts(template.parts, bounds, node.size) : null;
  }

  /** Whether a link draws its kind pattern at this view: closer than Fit, or picked, or in focus. */
  private patternShows(record: EdgeRecord, eye: THREE.Vector3, focus: boolean): boolean {
    if (record.edge.selected || record.edge.role || (focus && !record.glass)) return true;
    if (FAMILY.levelBy === "view") {
      const fit = this.fitGoal ? Math.hypot(...sub3(this.fitGoal.position, this.fitGoal.target)) : null;
      return showsPattern(eye.distanceTo(this.controls.target), fit);
    }
    return showsPattern(record.line.distanceTo(eye), this.fitCamera ? record.line.distanceTo(this.fitCamera.position) : null);
  }

  /** Whether a part with a family stand-in draws as itself at this view: near enough, big enough, or being looked at. */
  private variantShows(record: NodeRecord, id: string, eye: THREE.Vector3, focus: boolean): boolean {
    if (id === this.selected || (focus && !record.glass)) return true;
    let distance: number;
    let fit: number | null;
    if (FAMILY.levelBy === "view") {
      // One level for the whole view, from how far the camera is from what it looks at: turning or tilting the camera
      // keeps that distance, so no part flips; only zooming does.
      distance = eye.distanceTo(this.controls.target);
      fit = this.fitGoal ? Math.hypot(...sub3(this.fitGoal.position, this.fitGoal.target)) : null;
    } else {
      distance = eye.distanceTo(record.position);
      fit = this.fitCamera ? this.fitCamera.position.distanceTo(record.position) : null;
    }
    const px = partPx(record.size, distance, this.camera.fov, this.host.clientHeight || 1);
    return showsVariant(distance, fit, px, FAMILY, Boolean(record.near));
  }

  private buildNode(node: FrameNode, ctx: ReturnType<typeof buildContext>, signature: string, position: THREE.Vector3): NodeRecord {
    const shape = shapes.getOr(node.look.shape, "block") as NodeShape;
    let params = node.look.params;
    if (node.tint) {
      params = { ...params, color: mixHex(String(params.color), node.tint.color, node.tint.strength) };
    }
    const template = this.template(node.look.shape, params, ctx, shape.bounds(params), (context) =>
      this.safely(
        node.look.shape,
        () => shape.build(params, context),
        () => (shapes.getOr("block", "block") as NodeShape).build(params, context),
      ),
    );
    const key = `n:${node.id}`;
    const ref: Pick = { type: "entity", id: node.id, part: "body" };
    const animation = String(params.animation ?? "none");
    const tick = template.fresh ? (template.source.userData.tick as ((t: number, live?: LiveBeat | null) => void) | undefined) : undefined;
    const animated = (animation !== "none" && animations.has(animation)) || Boolean(tick);
    let root: THREE.Group | null = null;
    let inner: THREE.Object3D | null = null;
    let parts: Parts | null = null;
    let far: Parts | null = null;
    let still = false;
    let restParts: Parts | null = null;
    // A big scene starts with plain boxes; `updateDetail` draws what is near in full.
    const near = !this.lodNodes || animated;
    // From afar a part draws as its family (view/families.ts) on a map small enough to be drawn in full.
    const familyFar = node.far && !this.lodNodes ? this.familyParts(node, ctx) : null;
    if (template.parts) {
      // Drawn as copies: nothing of its own in the scene.
      const badge = node.more ? this.badgeParts(node.id, node.size[1]) : null;
      parts = badge ? joinParts(template.parts, badge) : template.parts;
      const farParts = familyFar ?? template.far;
      far = farParts && badge ? joinParts(farParts, badge) : farParts;
      this.store.put(key, near || !far ? parts : far, ref, false, position.x, position.y, position.z);
      if (animated) inner = new THREE.Object3D();
    } else {
      inner = new THREE.Group();
      inner.add(template.fresh ? template.source : template.source.clone());
      root = new THREE.Group();
      root.add(inner);
      tag(root, ref);
      if (node.more) {
        // A ring on top is the badge for what is inside. Hovering it says how many, and a click opens the container.
        const ring = new THREE.Mesh(BADGE, this.badgeMaterial());
        ring.rotation.x = Math.PI / 2;
        ring.position.y = node.size[1] / 2 + 0.16;
        ring.userData.decoration = true;
        tag(ring, { type: "entity", id: node.id, part: "badge" });
        root.add(ring);
      }
      root.position.copy(position);
      this.nodeLayer.add(root);
      // Most of a self-moving shape stands still: only what its tick touches keeps objects of its own.
      const rest = tick ? stillParts(template.source, tick) : null;
      restParts = rest;
      if (rest) {
        this.store.put(key, rest, ref, false, position.x, position.y, position.z);
        still = true;
      }
    }
    const record: NodeRecord = {
      seen: unseen(),
      key,
      position,
      root,
      parts,
      far,
      near: near || !far,
      ...(familyFar ? { family: true, farShape: farName(node.far) } : {}),
      ...(familyFar && !template.parts ? { far: familyFar, farKey: `${key}|far`, rest: restParts } : {}),
      inner,
      signature,
      target: new THREE.Vector3(),
      size: node.size,
      glass: false,
      animate: animations.getOr(animation, "none"),
      animated,
      speed: Number(params.animation_speed ?? 1),
      tick,
      still,
      pin: this.makePin({ type: "entity", id: node.id }, "pin-node", position),
      name: node.name,
      label: node.label,
    };
    if (animated) this.lively.add(record);
    return record;
  }

  /** Draw a node where its record says it is. */
  private placeNode(record: NodeRecord, cueLift = 0): void {
    const p = record.position;
    const y = p.y + cueLift;
    if (record.farKey && !record.near) this.store.place(record.farKey, p.x, y, p.z);
    if (record.root) {
      record.root.position.set(p.x, y, p.z);
      if (record.still) {
        record.inner!.updateMatrix();
        this.store.transform(record.key, this.scratchM.makeTranslation(p.x, y, p.z).multiply(record.inner!.matrix));
      }
    } else if (record.inner) {
      record.inner.updateMatrix();
      this.store.transform(record.key, this.scratchM.makeTranslation(p.x, y, p.z).multiply(record.inner.matrix));
    } else this.store.place(record.key, p.x, y, p.z);
  }

  private placeEnclosure(record: EnclosureRecord): void {
    const p = record.position;
    if (record.root) record.root.position.copy(p);
    else this.floorStore.place(record.key, p.x, p.y, p.z);
  }

  private readonly scratchM = new THREE.Matrix4();

  private buildEnclosure(enclosure: FrameEnclosure, ctx: ReturnType<typeof buildContext>, signature: string, position: THREE.Vector3): EnclosureRecord {
    const shape = shapes.getOr(enclosure.look.shape, "plate") as EnclosureShape;
    const context = { ...ctx, size: enclosure.size, depth: enclosure.depth, terrace: enclosure.terrace };
    const source = this.safely(
      enclosure.look.shape,
      () => shape.build(enclosure.look.params, context),
      () => (shapes.getOr("plate", "plate") as EnclosureShape).build(enclosure.look.params, context),
    );
    // The whole enclosure answers for its owner: the floor, the walls and the corner marks.
    const ref: Pick = { type: enclosure.type, id: enclosure.id, part: "floor" };
    const key = `e:${enclosure.key}`;
    const parts = partsOf(source);
    let root: THREE.Group | null = null;
    if (parts) this.floorStore.put(key, parts, ref, false, position.x, position.y, position.z);
    else {
      root = new THREE.Group();
      root.add(source);
      tag(root, ref);
      root.position.copy(position);
      this.enclosureLayer.add(root);
    }
    const pin = this.makePin({ type: enclosure.type, id: enclosure.id }, `pin-enclosure pin-${enclosure.type}`, position);
    if (enclosure.type === "entity") pin.onTab = () => this.callbacks.onDetails?.({ type: "entity", id: enclosure.id });
    return { key, position, root, source, signature, target: new THREE.Vector3(), size: enclosure.size, glass: false, pin };
  }

  /**
   * A link's params as drawn. A link nobody cited a source for keeps its shape
   * but is drawn see-through, a ghost of itself: how solid it looks is how sure
   * the atlas is of it. There is no confidence figure yet, so every guess gets
   * the same ghost.
   */
  private edgeParams(edge: FrameEdge, selected = edge.selected, key = `l:${edge.key}`): Record<string, string | number | boolean> {
    let params = edge.look.params;
    // At Fit a trunk between regions is drawn at least FIRST.trace pixels wide, and a single link there under it dimmed (scene/legible.ts).
    const rule = this.linkRules.get(key);
    if (rule && (rule.scale !== 1 || rule.dim !== 1)) params = { ...params, width: +(Number(params.width ?? 1) * rule.scale).toFixed(3), opacity: +(Number(params.opacity ?? 1) * rule.dim).toFixed(3) };
    const ghost = edge.inferred && !(shapes.get(edge.look.shape) as ConnectorShape | undefined)?.drawsInferred;
    const opacity = Number(params.opacity ?? 1) * (ghost ? INFERRED_OPACITY : 1) * (edge.faint ? 0.45 : 1);
    if (opacity !== Number(params.opacity ?? 1)) params = { ...params, opacity: +opacity.toFixed(3) };
    if (selected) params = { ...params, color: this.theme.tokens.ink ?? "#ffffff" };
    // A selected part's links: what it uses in amber, what uses it in teal.
    else if (edge.role) params = { ...params, color: this.roleColor(edge.role), ...(params.rail ? { rail: this.roleColor(edge.role) } : {}) };
    return params;
  }

  private roleColor(role: "uses" | "usedBy"): string {
    return (role === "uses" ? this.theme.tokens["accent-4"] : this.theme.tokens["accent-3"]) ?? "#ffffff";
  }

  private buildConnector(edge: FrameEdge, params: Record<string, string | number | boolean>, context: ConnectorContext): Connector {
    const shape = shapes.getOr(edge.look.shape, "line") as ConnectorShape;
    return this.safely(
      edge.look.shape,
      () => shape.build(params, context),
      () => (shapes.getOr("line", "line") as ConnectorShape).build(params, context),
    );
  }

  private buildEdge(edge: FrameEdge, signature: string): EdgeRecord {
    return {
      seen: unseen(),
      asked: edge.faint,
      connector: null,
      line: new PathLine(),
      near: false,
      reach: (LINK_REACH[edge.look.shape] ?? 60) * edge.bundle * Math.max(0.5, Number(edge.look.params.width ?? 1)),
      edge,
      signature,
      a: edge.a,
      b: edge.b,
      glass: false,
      faint: edge.faint,
      visible: true,
      loose: false,
      // Infinity, so the first frame always counts as a move and places the link.
      from: new THREE.Vector3(Infinity, 0, 0),
      to: new THREE.Vector3(Infinity, 0, 0),
      path: null,
    };
  }

  /** Build a link's (or a trunk's) full shape and lay it along its path. */
  private raiseConnector(record: EdgeRecord | TrunkRecord, key: string): Connector {
    const ctx = buildContext(this.theme, this.mode);
    const edge = record.edge;
    const routing = this.frame?.routing ?? "direct";
    const trunk = "riders" in record;
    const context = trunk
      ? { ...ctx, finish: this.edgeFinish, directed: false, bundle: edge.bundle, routing, trunk: record.riders }
      : { ...ctx, finish: this.edgeFinish, directed: edge.directed, bundle: edge.bundle, routing, inferred: edge.inferred };
    let params = this.edgeParams(edge, trunk ? false : edge.selected, trunk ? `t:${key}` : `l:${key}`);
    // At Fit a link draws as plain copper: what kind of link it is shows once you come closer.
    if (!trunk && record.plain) params = Object.fromEntries(Object.entries(params).filter(([name]) => name !== "relKind"));
    const connector = this.buildConnector(edge, params, context);
    tag(connector.object, trunk ? { type: "edge", id: key, part: "trunk" } : { type: "edge", id: key });
    record.connector = connector;
    this.layConnector(record);
    return connector;
  }

  /** Put a built shape where its link runs now. */
  private layConnector(record: EdgeRecord | TrunkRecord): void {
    const connector = record.connector;
    if (!connector) return;
    const points = record.line.points;
    const routed = "riders" in record || record.path !== null;
    if (routed && connector.setPath) connector.setPath(points);
    else if (Number.isFinite(points[0]!.x)) connector.setEnds(points[0]!, points[points.length - 1]!);
    // A routed link that marks where it crosses a boundary (an arc's portals).
    if (connector.setCrossings && !("riders" in record) && this.frame) {
      const path = record.path;
      const walls = path && this.frame.routing === "conveyor" ? this.wallsOf(this.frame) : [];
      connector.setCrossings(path ? crossings(path, walls).map((c) => ({ at: v3(c.at), color: c.color })) : []);
    }
  }

  private dropConnector(record: EdgeRecord | TrunkRecord): void {
    if (!record.connector) return;
    if (record.loose) this.edgeLayer.remove(record.connector.object);
    dispose(record.connector.object);
    record.connector = null;
    record.loose = false;
  }

  /** A place along a link, from its full shape when that is built (an arc bows), else from its line. */
  private pointOn(record: EdgeRecord, t: number, target: THREE.Vector3): THREE.Vector3 {
    return record.connector ? record.connector.pointAt(t, target) : record.line.pointAt(t, target);
  }

  /** The material a far link's line is drawn with: the link's own colour, as solid as the link. */
  private farLine(edge: FrameEdge): THREE.Material {
    const params = this.edgeParams(edge);
    const color = String(params.rail || params.color || "#888888");
    const opacity = Number(params.opacity ?? 1);
    const key = `${color}|${opacity}`;
    let material = this.farLines.get(key);
    if (!material) {
      material = new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity });
      material.userData.shared = true;
      this.farLines.set(key, material);
    }
    return material;
  }
  private farLines = new Map<string, THREE.Material>();

  /**
   * Draw a link (or a trunk) as it is now: in full when near, as its line when
   * far. Its objects are never in the scene: they are flattened into copies
   * each time the link changes. One that cannot be copies goes into the scene
   * as it is. Returns true when a full shape had to be built.
   */
  private drawLink(key: string, id: string, record: EdgeRecord | TrunkRecord, ref: Pick): boolean {
    if (!record.visible || !Number.isFinite(record.line.points[0]!.x) || this.linkRules.get(key)?.scale === 0) {
      this.store.drop(key);
      if (record.loose) record.connector!.object.visible = false;
      return false;
    }
    if (!record.near) {
      // Its marks sit on the full shape while there is one, so they are put on the line again.
      if (record.connector && !("riders" in record)) this.marks.refresh(id);
      this.dropConnector(record);
      // A trunk only gathers belts that are drawn in full. Far away the belts' own lines are enough.
      if ("riders" in record) this.store.drop(key);
      else this.store.put(key, record.line.parts(this.farLine(record.edge), 0.01), ref, record.glass);
      return false;
    }
    if (record.loose) {
      record.connector!.object.visible = true;
      return false;
    }
    const built = !record.connector;
    const connector = record.connector ?? this.raiseConnector(record, id);
    if (built && !("riders" in record)) this.marks.refresh(id);
    const parts = partsOf(connector.object);
    if (parts) {
      record.pieces = parts.count;
      this.store.put(key, parts, ref, record.glass);
      return built;
    }
    this.store.drop(key);
    record.loose = true;
    if (record.glass) setGlass(connector.object, true, this.glass);
    this.edgeLayer.add(connector.object);
    return built;
  }

  /**
   * Bring the drawn links up to date with what changed since the last frame.
   * Building full shapes is the one costly step, so only so many are built per
   * frame. The rest stay as they are and are done on the next frames.
   */
  private syncLinks(): void {
    if (!this.staleEdges.size && !this.staleTrunks.size) return;
    let builds = 0;
    const began = performance.now();
    const spent = (): boolean => builds >= BUILDS_PER_FRAME || (builds > 0 && performance.now() - began > BUILD_MS);
    for (const key of this.staleEdges) {
      const record = this.edges.get(key);
      this.staleEdges.delete(key);
      if (record && this.drawLink(`l:${key}`, key, record, { type: "edge", id: key })) builds++;
      if (spent()) break;
    }
    for (const key of this.staleTrunks) {
      if (spent()) break;
      const record = this.trunks.get(key);
      this.staleTrunks.delete(key);
      if (record && this.drawLink(`t:${key}`, key, record, { type: "edge", id: key, part: "trunk" })) builds++;
    }
    if (this.staleEdges.size || this.staleTrunks.size) this.invalidate();
    // What was built is now counted, not guessed: look once more at whether the full links still fit.
    else if (builds && this.lodLinks) this.detailRecount = true;
  }

  // -- level of detail --------------------------------------------------------------

  private lodLinks = false;
  private lodNodes = false;
  /** Some part draws as its family from afar (view/families.ts), so the camera's moves are looked at on any map. */
  private hasFamilies = false;
  /** The share of each link's reach in use: under 1 while the full links would not fit `FULL_LINK_PIECES`. */
  private linkReach = 1;
  /** Pieces the links in full came to at the last look. */
  private linkPieces = 0;
  /** Links were built since the last look, so their cost is now known. */
  private detailRecount = false;
  private detailStale = true;
  private readonly detailAt = new THREE.Vector3(Infinity, 0, 0);

  /**
   * Decide, for every link and shape, whether the camera is near enough for the
   * full thing. Only arithmetic, and only when the camera has moved a little or
   * the frame changed. What flips is redrawn by `syncLinks` and here.
   */
  private updateDetail(): void {
    const eye = this.camera.position;
    // A small scene is drawn in full wherever the camera is, so only a new frame can change anything.
    const families = this.hasFamilies;
    if (!this.detailStale && !this.lodLinks && !this.lodNodes && !families) return;
    const step = eye.distanceTo(this.controls.target) * DETAIL_STEP;
    const recount = this.detailRecount;
    this.detailRecount = false;
    if (!this.detailStale && !recount && eye.distanceToSquared(this.detailAt) < step * step) return;
    this.detailAt.copy(eye);
    const focus = Boolean(this.frame?.focus);
    const grid = this.detailGrid;
    if (this.detailStale) {
      // A new frame: look at everything once, and sort it by where it is for the camera moves that follow.
      this.detailStale = false;
      grid.clear();
      this.detailNear = [];
      // A few links can still be too much to draw in full, when each is long: a huge map with most of it shut.
      if (!this.lodLinks) {
        let pieces = 0;
        for (const record of this.edges.values()) pieces += this.piecesOf(record);
        for (const record of this.trunks.values()) pieces += this.piecesOf(record);
        this.lodLinks = pieces > FULL_LINK_PIECES;
      }
      const sorted = this.lodLinks || this.lodNodes;
      const consider = (item: DetailItem, x: number, z: number, reach: number): void => {
        this.detail(item, eye, focus);
        if (!sorted) return;
        if (this.isNear(item)) this.detailNear.push(item);
        grid.add(item, x, z, reach);
      };
      for (const [key, record] of this.edges) consider({ kind: 0, key, edge: record, pass: 0 }, record.line.center.x, record.line.center.z, record.reach * HOLD + record.line.radius);
      for (const [key, record] of this.trunks) consider({ kind: 1, key, trunk: record, pass: 0 }, record.line.center.x, record.line.center.z, record.reach * HOLD + record.line.radius);
      for (const [id, record] of this.nodes) {
        // A shape with objects of its own has no parts to swap, unless it has a family stand-in.
        if (!record.parts && !record.family) continue;
        consider({ kind: 2, key: id, node: record, pass: 0 }, record.target.x, record.target.z, Math.max(record.size[0], record.size[1], record.size[2]) * NODE_REACH * HOLD);
      }
      this.fitLinks(eye, focus);
      return;
    }
    // The camera moved: only what is in full now (it may have to go) and what is near enough that it may have to come.
    // With room to spare, links are let back in a little further out each time the camera moves
    // (not on a recount, or a still camera would build and drop the same links for ever).
    if (!recount && this.linkReach < 1 && this.linkPieces < FULL_LINK_PIECES / 2) this.linkReach = Math.min(1, this.linkReach * 1.25);
    const pass = ++this.detailPass;
    const next: DetailItem[] = [];
    const visit = (item: DetailItem): void => {
      if (item.pass === pass) return;
      item.pass = pass;
      this.detail(item, eye, focus);
      if (this.isNear(item)) next.push(item);
    };
    for (const item of this.detailNear) visit(item);
    grid.near(eye.x, eye.z, visit);
    // Family stand-ins on a map drawn in full are few: each is looked at again wherever it is.
    if (families) {
      for (const [key, record] of this.nodes) if (record.family) visit({ kind: 2, key, node: record, pass: 0 });
      for (const [key, record] of this.edges) if (record.kinded) visit({ kind: 0, key, edge: record, pass: 0 });
    }
    this.detailNear = next;
    this.fitLinks(eye, focus);
  }

  /** What a link's full shape costs: counted once it has been built, guessed from its length before. */
  private piecesOf(record: EdgeRecord | TrunkRecord): number {
    return record.pieces ?? record.line.length * PIECES_PER_UNIT;
  }

  /** Keep the links drawn in full within `FULL_LINK_PIECES`, by pulling in the distance they are drawn in full at. */
  private fitLinks(eye: THREE.Vector3, focus: boolean): void {
    if (!this.lodLinks) return;
    for (let round = 0; ; round++) {
      let pieces = 0;
      for (const item of this.detailNear) if (item.kind !== 2) pieces += this.piecesOf(item.kind === 0 ? item.edge : item.trunk);
      this.linkPieces = pieces;
      // A link that is picked or in focus is full whatever it costs, so pulling in further may not help: stop after a few tries.
      if (pieces <= FULL_LINK_PIECES || round === 8) return;
      this.linkReach *= 0.75;
      const still: DetailItem[] = [];
      for (const item of this.detailNear) {
        if (item.kind !== 2) this.detail(item, eye, focus);
        if (this.isNear(item)) still.push(item);
      }
      this.detailNear = still;
    }
  }

  private isNear(item: DetailItem): boolean {
    return item.kind === 0 ? item.edge.near : item.kind === 1 ? item.trunk.near : item.node.near;
  }

  /** Decide whether one thing is drawn in full or as its far stand-in, and switch it if that changed. */
  private detail(item: DetailItem, eye: THREE.Vector3, focus: boolean): void {
    if (item.kind === 0) {
      const record = item.edge;
      if (record.kinded) {
        const plain = !this.patternShows(record, eye, focus);
        if (plain !== Boolean(record.plain)) {
          record.plain = plain;
          this.dropConnector(record);
          this.staleEdges.add(item.key);
        }
      }
      // What is selected or in focus is what the reader is looking at: always in full.
      // A link that crosses a huge map would be tens of thousands of pieces in full, so it stays a line whatever it is.
      const short = record.loose || record.line.length <= FULL_LINK_MAX;
      const near = !this.lodLinks || (short && (record.loose || record.edge.selected || (focus && !record.glass) || record.line.distanceTo(eye) < record.reach * this.linkReach * (record.near ? HOLD : 1)));
      if (near === record.near) return;
      record.near = near;
      this.staleEdges.add(item.key);
    } else if (item.kind === 1) {
      const record = item.trunk;
      const short = record.loose || record.line.length <= FULL_LINK_MAX;
      const near = !this.lodLinks || (short && (record.loose || (focus && !record.glass) || record.line.distanceTo(eye) < record.reach * this.linkReach * (record.near ? HOLD : 1)));
      if (near === record.near) return;
      record.near = near;
      this.staleTrunks.add(item.key);
    } else {
      const record = item.node;
      const reach = Math.max(record.size[0], record.size[1], record.size[2]) * NODE_REACH * (record.near ? HOLD : 1);
      if (record.family) {
        const near = this.variantShows(record, item.key, eye, focus);
        if (near === record.near) return;
        record.near = near;
        this.flipFamily(record, item.key);
        return;
      }
      const near = !this.lodNodes || !record.far || record.animated || item.key === this.selected || (focus && !record.glass) || eye.distanceToSquared(record.position) < reach * reach;
      if (near === record.near) return;
      record.near = near;
      this.store.put(record.key, near ? record.parts! : record.far!, { type: "entity", id: item.key, part: "body" }, record.glass);
      this.placeNode(record);
    }
  }

  /** Draw a part as itself or as its family stand-in, whichever `record.near` now says. */
  private flipFamily(record: NodeRecord, id: string): void {
    const ref: Pick = { type: "entity", id, part: "body" };
    if (record.parts) {
      this.store.put(record.key, record.near ? record.parts : record.far!, ref, record.glass);
    } else {
      // A shape with objects of its own is hidden while its stand-in, drawn as copies under a key of its own, shows.
      record.root!.visible = record.near;
      if (record.near) {
        this.store.drop(record.farKey!);
        if (record.rest) this.store.put(record.key, record.rest, ref, record.glass);
      } else {
        if (record.rest) this.store.drop(record.key);
        this.store.put(record.farKey!, record.far!, ref, record.glass);
      }
    }
    this.placeNode(record);
  }

  private removeNode(id: string): void {
    const record = this.nodes.get(id);
    if (!record) return;
    this.store.drop(record.key);
    if (record.farKey) this.store.drop(record.farKey);
    if (record.root) {
      this.nodeLayer.remove(record.root);
      dispose(record.root);
    }
    this.pins.remove(record.pin);
    this.unsettled.delete(record);
    this.lively.delete(record);
    this.cueLifted.delete(id);
    this.nodes.delete(id);
  }

  private removeEnclosure(key: string): void {
    const record = this.enclosures.get(key);
    if (!record) return;
    this.floorStore.drop(record.key);
    if (record.root) this.enclosureLayer.remove(record.root);
    dispose(record.source);
    this.pins.remove(record.pin);
    this.unsettled.delete(record);
    this.enclosures.delete(key);
  }

  private buildStart(id: string): StartRecord {
    const root = new THREE.Group();
    const color = this.theme.tokens.good ?? "#4fd18b";
    const chevrons = [0, 1, 2].map((i) => {
      // Each chevron has its own material so they can light up one after another.
      const mesh = new THREE.Mesh(
        CHEVRON,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true }),
      );
      mesh.position.x = -0.36 * (2 - i);
      root.add(mesh);
      return mesh;
    });
    tag(root, { type: "start", id });
    const pin = this.makePin({ type: "start", id }, "pin-start", root.position);
    pin.dx = -0.5;
    pin.dy = 0.12; // Low, by the chevrons, so it does not cover the name above.
    return { root, chevrons, pin, glass: false, primary: true };
  }

  private removeStart(id: string): void {
    const record = this.starts.get(id);
    if (!record) return;
    this.startLayer.remove(record.root);
    this.pins.remove(record.pin);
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
      // Still: an entry point is a fact, but no rate is known for it, so nothing waves (no endless motion without live data).
      for (const mesh of record.chevrons) (mesh.material as THREE.MeshBasicMaterial).opacity = record.glass ? 0.12 : record.primary ? 0.9 : 0.4;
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
    for (const material of this.farLines.values()) material.dispose();
    this.farLines = new Map();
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
  private syncTrunks(frame: Frame): void {
    if (!frame.trunks.length) {
      for (const key of [...this.trunks.keys()]) this.removeTrunk(key);
      this.trunkPass = null;
      return;
    }
    const shown = !frame.routesPending;
    // The same trunks over the same links as last time: only what is in focus can have
    // changed, which is read straight off the records with nothing looked up by name.
    const pass = this.trunkPass;
    if (pass && pass.of === frame.trunks && pass.epoch === this.edgeEpoch && pass.routing === frame.routing) {
      for (const item of pass.items) item.record = this.syncTrunk(item.trunk, item.list, item.record, frame.routing, shown);
      return;
    }
    const seen = new Set<string>();
    const items: { trunk: Frame["trunks"][number]; record: TrunkRecord; list: EdgeRecord[] }[] = [];
    for (const trunk of frame.trunks) {
      const list: EdgeRecord[] = [];
      for (const k of trunk.edges) {
        const e = this.edges.get(k);
        if (e) list.push(e);
      }
      if (list.length < 2) continue;
      seen.add(trunk.key);
      items.push({ trunk, list, record: this.syncTrunk(trunk, list, this.trunks.get(trunk.key), frame.routing, shown) });
    }
    this.trunkPass = { of: frame.trunks, epoch: this.edgeEpoch, routing: frame.routing, items };
    if (this.trunks.size > seen.size) for (const key of [...this.trunks.keys()]) if (!seen.has(key)) this.removeTrunk(key);
  }

  /** Bring one trunk's record up to date with the links that ride it, building it when it is new or looks different. */
  private syncTrunk(trunk: Frame["trunks"][number], list: EdgeRecord[], record: TrunkRecord | undefined, routing: string, shown: boolean): TrunkRecord {
    const riders = list.length;
    const first = list[0]!.edge;
    let bundle = 0;
    let faint = true;
    let glass = true;
    for (let i = 0; i < riders; i++) {
      const e = list[i]!;
      if (e.edge.bundle > bundle) bundle = e.edge.bundle;
      faint &&= e.asked;
      glass &&= e.glass;
    }
    if (glass && record) faint = record.faint; // As for links: faint does not show on glass.
    const signature =
      record && sameAs(record.seen, first.look, bundle, riders * 2 + (faint ? 1 : 0), routing)
        ? record.signature
        : `${lookKey(first.look)}|${faint ? 1 : 0}|${bundle}|${riders}|${routing}`;
    if (!record || record.signature !== signature) {
      if (record) this.removeTrunk(trunk.key);
      const edge = { ...first, faint, bundle };
      record = { connector: null, line: new PathLine(), near: false, reach: (LINK_REACH[first.look.shape] ?? 60) * bundle * 1.5, edge, riders, signature, points: [], glass: false, faint, visible: true, loose: false, seen: unseen() };
      sameAs(record.seen, first.look, bundle, riders * 2 + (faint ? 1 : 0), routing);
      this.trunks.set(trunk.key, record);
      this.staleTrunks.add(trunk.key);
    }
    if (record.points !== trunk.points) {
      record.points = trunk.points;
      record.line.set(trunk.points.map(v3));
      if (record.connector) this.layConnector(record);
      this.staleTrunks.add(trunk.key);
    }
    if (record.glass !== glass) {
      record.glass = glass;
      if (record.loose) setGlass(record.connector!.object, glass, this.glass);
      else this.store.glass(`t:${trunk.key}`, glass);
    }
    if (shown !== record.visible) {
      record.visible = shown;
      this.staleTrunks.add(trunk.key);
    }
    return record;
  }


  private removeTrunk(key: string): void {
    const record = this.trunks.get(key);
    if (!record) return;
    this.store.drop(`t:${key}`);
    this.dropConnector(record);
    this.trunks.delete(key);
  }

  private removeEdge(key: string): void {
    const record = this.edges.get(key);
    if (!record) return;
    this.store.drop(`l:${key}`);
    this.dropConnector(record);
    this.staleEdges.delete(key);
    this.edges.delete(key);
    this.edgeEpoch++;
  }

  // -- camera -----------------------------------------------------------------------

  private boxOf(id: string): { position: THREE.Vector3; size: Vec3 } | null {
    const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
    return record ? { position: record.position, size: record.size } : null;
  }

  /**
   * Take the camera to a view. `travel` is how: the camera scheme's own
   * (up, across and down for the map camera) unless the caller needs the
   * straight 0.8 s trip, as a story's beats do, whose timing counts on it.
   */
  private moveCamera(position: THREE.Vector3, target: THREE.Vector3, animate: boolean, travel?: "straight" | "arc"): void {
    this.invalidate();
    // Any other trip ends the opening reveal's (flyIn).
    this.flyInGoal = null;
    if (!animate || !this.motion) {
      this.controls.setView(position, target);
      this.cameraMove = null;
      return;
    }
    const from = { position: this.camera.position.toArray() as Vec3, target: this.controls.target.toArray() as Vec3 };
    const to = { position: position.toArray() as Vec3, target: target.toArray() as Vec3 };
    const flight = (travel ?? this.controls.travel ?? "straight") === "arc" ? arcFlight(from, to, this.camera.fov) : straightFlight(from, to);
    this.cameraMove = { flight, started: this.clock.getElapsedTime() };
  }

  /** The height of the board top: the lowest bottom of anything drawn. Worked out once per frame of data. */
  private floorHeight(): number | null {
    if (this.floorAt !== null) return Number.isFinite(this.floorAt) ? this.floorAt : null;
    let y = Infinity;
    for (const record of this.enclosures.values()) y = Math.min(y, record.target.y - record.size[1] / 2);
    for (const record of this.nodes.values()) y = Math.min(y, record.target.y - record.size[1] / 2);
    this.floorAt = y;
    return Number.isFinite(y) ? y : null;
  }

  /** The middle of the part of the view no bar or panel covers, in client pixels. */
  private freeMiddle(): [number, number] {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const c = this.covers();
    const bottom = Math.max(c.bottom, this.insetBottom);
    return [rect.left + (c.left + rect.width - c.right) / 2, rect.top + (c.top + rect.height - bottom) / 2];
  }

  /** The direction Fit and Home look from, for the map as it stands now. */
  private straightOn(): THREE.Vector3 | null {
    // Asked on every frame the camera moves (the compass), so the map's span is worked out once per frame of data.
    let box = this.spanBox;
    if (!box) {
      box = this.spanBox = new THREE.Box3();
      for (const record of this.nodes.values()) box.expandByPoint(record.target);
      for (const record of this.enclosures.values()) {
        const half = v3(record.size).multiplyScalar(0.5);
        box.expandByPoint(record.target.clone().sub(half)).expandByPoint(record.target.clone().add(half));
      }
    }
    if (box.isEmpty()) return null;
    const style: FitStyle = this.mode === "ground" ? { ...this.fitStyle, tilt: FIT.tilt } : { ...this.fitStyle, turn: "layout", tilt: null };
    return v3(fitDirection(style, this.viewFrom, box.min.toArray() as Vec3, box.max.toArray() as Vec3));
  }

  /**
   * Turn back to straight on (pick 11B): the direction and tilt Fit uses,
   * around the spot in the middle of the view, at the same distance. The
   * camera does not travel anywhere else.
   */
  squareUp(): void {
    const direction = this.straightOn();
    if (!direction) return;
    const [x, y] = this.freeMiddle();
    const spot = this.pointUnder(x, y) ?? this.controls.target.clone();
    const distance = Math.max(2, this.camera.position.distanceTo(spot));
    this.moveCamera(spot.clone().addScaledVector(direction, distance), spot, true, "straight");
  }

  /** Degrees the camera is turned from straight on, clockwise seen from above. */
  heading(): number {
    const direction = this.straightOn();
    const look = this.camera.position.clone().sub(this.controls.target);
    if (!direction) return 0;
    const a = Math.atan2(direction.x, direction.z);
    const b = Math.atan2(look.x, look.z);
    return ((((b - a) * 180) / Math.PI + 540) % 360) - 180;
  }

  /**
   * Fly in to one thing (double-click, pick 9C): the whole of it, as large as
   * fits in the part of the view no bar or panel covers, with a little room
   * around it. The camera keeps looking from the side it was on, but never
   * flatter than 25 degrees, so the inside of an opened container is seen.
   */
  diveTo(id: string, until = this.clock.getElapsedTime() + DIVE_FOLLOW_SECONDS): void {
    // An opened container is drawn as its enclosure; the closed box may still be fading out.
    const record = this.enclosures.get(`entity:${id}`) ?? this.nodes.get(id);
    if (!record) return;
    this.diving = { id, until, shape: shapeKey(record) };
    const half = v3(record.size).multiplyScalar(0.5);
    const lo = record.target.clone().sub(half).toArray() as Vec3;
    const hi = record.target.clone().add(half).toArray() as Vec3;
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const lowest = Math.sin((25 * Math.PI) / 180);
    if (this.mode === "ground" && direction.y < lowest) {
      const flat = Math.hypot(direction.x, direction.z) || 1;
      const k = Math.cos((25 * Math.PI) / 180) / flat;
      direction.set(direction.x * k, lowest, direction.z * k);
    }
    const covers = { ...this.covers() };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    const view = frameBox({
      lo,
      hi,
      direction: direction.toArray() as Vec3,
      fov: this.camera.fov,
      width: this.host.clientWidth,
      height: this.host.clientHeight,
      covers,
      margin: 0.1,
    });
    this.moveCamera(v3(view.position), v3(view.target), true);
  }


  /**
   * Frame the whole scene: as large as fits in the part of the screen no bar
   * or panel covers, centred there, seen from the direction the fit style
   * asks for (scene/framing.ts).
   */
  fit(animate = true, onlyIfSpills = false): void {
    const box = this.sceneBox();
    if (box.isEmpty()) return;
    if (onlyIfSpills && !this.cameraMove && this.boxOnScreen(box)) return;
    const view = this.fitView(box);
    this.moveCamera(v3(view.position), v3(view.target), animate);
    this.fitMove = this.cameraMove;
    this.fitAt(view);
  }

  /**
   * Fit again, without a trip, when the page's covers changed since the last Fit and the camera still rests
   * where that Fit put it: the title, the mini-map and the corner controls are laid out after the first frame.
   */
  refit(): void {
    if (!this.fitGoal || !this.atFit()) return;
    if (sameCovers(this.coveredNow(), this.fitCovers, 0)) return;
    this.fit(false);
  }

  /** What the page covers now, a story's dock counted. */
  private coveredNow(): Covers {
    const covers = { ...this.covers() };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    return covers;
  }

  /** The box around these things' resting places, or null when none is drawn. */
  private boxAround(ids: readonly string[]): THREE.Box3 | null {
    const box = new THREE.Box3();
    for (const id of ids) {
      const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
      if (!record) continue;
      const half = v3(record.size).multiplyScalar(0.5);
      box.expandByPoint(record.target.clone().sub(half)).expandByPoint(record.target.clone().add(half));
    }
    return box.isEmpty() ? null : box;
  }

  /**
   * Keep what is being read clear of the page's panels, called when a panel came or went or something else was picked
   * (scene/keepClear.ts). `ids` are the parts being read, none when nothing is picked.
   *
   *   the whole map in view (Fit)     it is fitted into what is left, and back when the panel goes
   *   an opened part's card in view   the same
   *   closer in                       the map slides just far enough to clear the part, and back when the panel goes
   *
   * A camera on its way somewhere else is left alone, and so is one the reader has moved since.
   */
  keepClear(ids: readonly string[]): void {
    const now = this.coveredNow();
    const covers: Covers = { ...now, corners: (now.corners ?? []).filter((c) => !c.passing) };
    const was = this.kept;
    const key = ids.join("|");
    this.kept = { key, covers };
    const moved = !sameCovers(covers, was.covers);
    if (this.fitGoal && this.atFit()) {
      this.slid = null;
      if (sameCovers(covers, { ...this.fitCovers, corners: (this.fitCovers.corners ?? []).filter((c) => !c.passing) })) return;
      const box = this.sceneBox();
      if (box.isEmpty() || this.isAt(this.fitView(box))) return;
      return this.fit(true);
    }
    if (this.facing && this.stillFacing()) {
      if (moved) this.frameFacing(...this.facing.of);
      return;
    }
    if (this.cameraMove && this.cameraMove !== this.slid?.move) return;
    if (this.slid && !(this.cameraMove ? this.cameraMove === this.slid.move : this.isAt(this.slid.at))) this.slid = null;
    if (!moved && key === was.key) return;
    const from: View = this.cameraMove ? this.slid!.at : this.pose();
    const box = this.boxAround(ids);
    const ask = (view: View, sides: Covers): ClearRequest => ({
      lo: (box ?? new THREE.Box3()).min.toArray() as Vec3,
      hi: (box ?? new THREE.Box3()).max.toArray() as Vec3,
      view,
      fov: this.camera.fov,
      width: this.host.clientWidth,
      height: this.host.clientHeight,
      covers: sides,
      ground: this.mode === "ground",
    });
    // The panel that made it slide is gone: back to where the reader was, if that still shows what is picked.
    if (this.slid && sameCovers(covers, this.slid.covers)) {
      const { back } = this.slid;
      this.slid = null;
      if (!box || isClear(ask(back, covers))) return this.moveCamera(v3(back.position), v3(back.target), true);
    }
    if (!box) return;
    // A panel does not fetch a part the reader has moved away from.
    if (key === was.key && !inSight(ask(from, was.covers))) return;
    const view = slideClear(ask(from, covers));
    if (!view) return;
    const back = this.slid ?? { back: from, covers: was.covers };
    this.moveCamera(v3(view.position), v3(view.target), true, "straight");
    this.slid = { back: back.back, covers: back.covers, at: view, move: this.cameraMove };
  }

  /** Whether the camera rests at a view. */
  private isAt(view: View): boolean {
    const reach = Math.max(1e-3, Math.hypot(...sub3(view.position, view.target)));
    const near = (a: THREE.Vector3, b: Vec3) => a.distanceTo(v3(b)) < reach * 0.01;
    return !this.cameraMove && near(this.camera.position, view.position) && near(this.controls.target, view.target);
  }

  /** Whether the camera rests at (or is on its way to) the view the last Fit chose. */
  atFit(): boolean {
    if (!this.fitGoal) return false;
    return this.cameraMove ? this.cameraMove === this.fitMove : this.isAt(this.fitGoal);
  }

  /** Remember the view a Fit chose: titles and trace floors are sized for it (scene/legible.ts). */
  private fitAt(view: { position: Vec3; target: Vec3 }): void {
    this.fitGoal = view;
    const camera = (this.fitCamera ??= new THREE.PerspectiveCamera());
    camera.fov = this.camera.fov;
    camera.aspect = this.camera.aspect;
    camera.near = this.camera.near;
    camera.far = this.camera.far;
    camera.up.copy(this.camera.up);
    camera.position.set(...view.position);
    camera.lookAt(...view.target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    this.legibleAt = "";
  }

  /** Where everything drawn will stand once it has eased into place. */
  private sceneBox(): THREE.Box3 {
    const box = new THREE.Box3();
    const grow = (target: THREE.Vector3, size: Vec3) =>
      box.expandByPoint(target.clone().sub(v3(size).multiplyScalar(0.5))).expandByPoint(target.clone().add(v3(size).multiplyScalar(0.5)));
    for (const record of this.nodes.values()) grow(record.target, record.size);
    for (const record of this.enclosures.values()) grow(record.target, record.size);
    return box;
  }

  /** The view Fit takes the camera to, for a box that is not empty. */
  private fitView(box: THREE.Box3): { position: Vec3; target: Vec3 } {
    const lo = box.min.toArray() as Vec3;
    const hi = box.max.toArray() as Vec3;
    // A floating scene has no floor to square up to: it keeps the layout's own direction.
    const style: FitStyle = this.mode === "ground" ? { ...this.fitStyle, tilt: FIT.tilt } : { ...this.fitStyle, turn: "layout", tilt: null };
    const covers = style.avoidCovers ? { ...this.covers() } : { ...NO_COVERS };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    this.fitCovers = covers.corners ? { ...covers, corners: [...covers.corners] } : { ...covers };
    const [width, height] = [this.host.clientWidth, this.host.clientHeight];
    const frame = (sides: Covers) => frameBox({ lo, hi, direction: fitDirection(style, this.viewFrom, lo, hi), fov: this.camera.fov, width, height, covers: sides, margin: style.margin });
    let view = frame(covers);
    // A corner box (the mini-map) counts only when the map would run under it: a wide strip that never reaches the corner keeps its width.
    for (const corner of covers.corners ?? []) {
      if (!hullHitsRect(this.screenPoints(view, lo, hi), corner)) continue;
      const sides = withCorner(covers, corner, width, height);
      Object.assign(covers, sides);
      view = frame(covers);
    }
    return { position: view.position, target: view.target };
  }

  /** Where a box's eight corners land on the page, in CSS pixels, seen from a view. */
  private screenPoints(view: { position: Vec3; target: Vec3 }, lo: Vec3, hi: Vec3): { x: number; y: number }[] {
    const camera = this.camera.clone();
    camera.position.set(...view.position);
    camera.lookAt(...view.target);
    camera.updateMatrixWorld(true);
    const project = this.projector(camera);
    const out: { x: number; y: number }[] = [];
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) out.push(project([x, y, z]));
    return out;
  }

  /**
   * The opening reveal's camera (view/reveal.ts): from straight above the map, further out and turned
   * a little, down into the view Fit gives, over `seconds`. Where it lands is worked out again each
   * time the scene changes on the way, so a map that grows as it opens is still framed at the end.
   * The reader's first drag or zoom stops it (`onGrab`), as it stops any other flight.
   */
  flyIn(seconds: number): void {
    const box = this.sceneBox();
    if (box.isEmpty() || !this.motion) {
      this.fit(false);
      return;
    }
    this.flyInGoal = this.fitView(box);
    const goal = () => this.flyInGoal ?? this.fitView(this.sceneBox());
    const end = goal();
    const look = sub3(end.position, end.target);
    const reach = Math.hypot(...look);
    const yaw = Math.atan2(look[0], look[2]);
    const from = { yaw: yaw + FLY_IN.turn, pitch: FLY_IN.pitch, reach: reach * FLY_IN.reach };
    const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
    const flight: Flight = {
      seconds,
      at: (k) => {
        const to = goal();
        const d = sub3(to.position, to.target);
        const r1 = Math.hypot(...d);
        const y1 = Math.atan2(d[0], d[2]);
        const p1 = Math.asin(Math.min(1, Math.max(-1, d[1] / Math.max(1e-6, r1))));
        const s = ease(Math.min(1, Math.max(0, k)));
        // The turn takes the short way round, whatever side the fit looks from.
        const turn = ((((y1 - from.yaw) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
        const a = from.yaw + turn * s;
        const p = from.pitch + (p1 - from.pitch) * s;
        const r = from.reach * Math.pow(r1 / from.reach, s);
        const target = to.target;
        const position: Vec3 = [target[0] + r * Math.cos(p) * Math.sin(a), target[1] + r * Math.sin(p), target[2] + r * Math.cos(p) * Math.cos(a)];
        if (k >= 1) this.flyInGoal = null;
        return { position, target };
      },
    };
    const first = flight.at(0);
    this.controls.setView(v3(first.position), v3(first.target));
    this.cameraMove = { flight, started: this.clock.getElapsedTime() };
    this.invalidate();
  }

  /** Stop the camera where it is: the reader took over. */
  stopFlight(): void {
    this.cameraMove = null;
    this.flyInGoal = null;
  }

  /** Whether every corner of a box is on screen, clear of bars and panels. */
  private boxOnScreen(box: THREE.Box3): boolean {
    const c = this.covers();
    const [W, H] = [this.host.clientWidth, this.host.clientHeight];
    const bottom = Math.max(c.bottom, this.insetBottom);
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const p = new THREE.Vector3(x, y, z).project(this.camera);
      if (p.z > 1) return false;
      const [sx, sy] = [((p.x + 1) / 2) * W, ((1 - p.y) / 2) * H];
      if (sx < c.left || sx > W - c.right || sy < c.top || sy > H - bottom) return false;
    }
    return true;
  }

  /** Bring one thing to the middle of the view, keeping the viewing direction. */
  flyTo(id: string): void {
    const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
    if (!record) return;
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const radius = Math.max(2.5, Math.hypot(...record.size) * 2.2);
    const current = this.camera.position.distanceTo(this.controls.target);
    const distance = Math.min(current, Math.max(radius * 2.4, 9));
    const view = this.aim(record.target, direction, distance, this.coveredNow());
    this.moveCamera(view.position, view.target, true);
  }

  /** Frame a box in space, keeping the viewing direction. Used for things that are not stations, such as an X-ray's floors. */
  frameBox(center: [number, number, number], size: [number, number, number], room = 1.6): void {
    const half = v3(size).multiplyScalar(0.5);
    const box = new THREE.Box3(v3(center).sub(half), v3(center).add(half));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    const distance = (Math.max(3, sphere.radius) / Math.sin((this.camera.fov * Math.PI) / 360)) * room;
    const view = this.aim(sphere.center, direction, this.roomFor(sphere.radius, distance), this.coveredNow());
    this.moveCamera(view.position, view.target, true);
  }

  /** Frame something flat with print on it, such as an opened part's card: as large as the free part of the window lets it be, seen square on from above. */
  frameFacing(center: [number, number, number], size: [number, number, number]): void {
    const half = v3(size).multiplyScalar(0.5);
    const tilt = (72 * Math.PI) / 180; // Steep enough to read, short of a plan so the card still stands over its part.
    const covers = { ...this.covers() };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    const view = frameBox({
      lo: v3(center).sub(half).toArray() as Vec3,
      hi: v3(center).add(half).toArray() as Vec3,
      direction: [0, Math.sin(tilt), Math.cos(tilt)],
      fov: this.camera.fov,
      width: this.host.clientWidth,
      height: this.host.clientHeight,
      covers,
      margin: 0.03,
    });
    const back = this.facing && this.stillFacing() ? this.facing.back : this.pose();
    this.moveCamera(v3(view.position), v3(view.target), true);
    this.facing = { back, at: v3(view.position), move: this.cameraMove, of: [center, size] };
  }

  /** Leave what `frameFacing` turned to for where the camera was before, unless a hand has moved it since. */
  turnBack(): void {
    if (this.facing && this.stillFacing()) this.setPose(this.facing.back);
    this.facing = null;
  }

  /** On the way to what `frameFacing` turned to, or resting there. */
  private stillFacing(): boolean {
    const { at, move } = this.facing!;
    if (this.cameraMove) return this.cameraMove === move;
    return this.camera.position.distanceTo(at) < 0.01 * at.distanceTo(this.controls.target);
  }

  /** Frame a few things together, keeping the viewing direction. Used to follow a flow. */
  frameThings(ids: string[], room = 2): void {
    const view = this.thingsView(ids, room, this.camera.position.clone().sub(this.controls.target).normalize());
    if (view) this.moveCamera(view.position, view.target, true);
  }

  /** Where the camera goes to frame these things from `direction`, where they are going: null when none is drawn. */
  private thingsView(ids: string[], room: number, direction: THREE.Vector3): { position: THREE.Vector3; target: THREE.Vector3 } | null {
    const box = this.boxAround(ids);
    if (!box) return null;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // Leave room around the subject so its surroundings stay in the picture.
    const distance = (Math.max(4, sphere.radius) / Math.sin((this.camera.fov * Math.PI) / 360)) * room;
    return this.aim(sphere.center, direction, this.roomFor(sphere.radius, distance), this.coveredNow());
  }

  /**
   * Fly from where the camera is now in to frame `things()` over `seconds`, keeping the viewing direction. The
   * things are asked again on every frame, so a map that opens under the camera (a story's uncovering, story/dock.ts)
   * is still framed where it ends up. The reader's first drag or zoom stops it, as it stops any other flight.
   */
  flyToThings(seconds: number, things: () => string[], room = 2): void {
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    if (!this.motion) {
      const view = this.thingsView(things(), room, direction);
      if (view) this.moveCamera(view.position, view.target, false);
      return;
    }
    const fromTarget = this.controls.target.clone();
    const fromReach = Math.max(1e-3, this.camera.position.distanceTo(fromTarget));
    let last = { position: this.camera.position.clone(), target: fromTarget.clone() };
    const ease = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
    const flight: Flight = {
      seconds,
      at: (k) => {
        last = this.thingsView(things(), room, direction) ?? last;
        const s = ease(Math.min(1, Math.max(0, k)));
        const target = fromTarget.clone().lerp(last.target, s);
        // Distance changes by a constant ratio per moment, so a long way in reads as an even zoom.
        const reach = fromReach * Math.pow(Math.max(1e-3, last.position.distanceTo(last.target)) / fromReach, s);
        const position = target.clone().addScaledVector(direction, reach);
        return { position: [position.x, position.y, position.z], target: [target.x, target.y, target.z] };
      },
    };
    this.chase = null;
    this.flyInGoal = null;
    this.cameraMove = { flight, started: this.clock.getElapsedTime() };
    this.invalidate();
  }

  /** Say how much of the bottom of the view a panel covers. Framing then centres things in what is left. */
  setInsets(bottom: number): void {
    this.insetBottom = Math.max(0, bottom);
  }

  /** `distance`, or further back when a ball this big would stick out at the sides of what the page leaves free (a phone, two panels). */
  private roomFor(radius: number, distance: number): number {
    const free = freeRect({ width: this.host.clientWidth, height: this.host.clientHeight, covers: this.coveredNow() });
    const half = Math.max(1, free.right - free.left) / Math.max(1, this.host.clientHeight);
    return Math.max(distance, (radius * 1.08) / Math.sin(Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * half)));
  }

  /**
   * Where the camera goes to see `center` from `direction` at `distance`. With
   * a panel over the bottom of the view the camera steps back a little and
   * looks below the subject, so the subject sits in the middle of the free part.
   * `covers` counts the panels at the sides too; without it only the dock's height is
   * (a ride asks on every frame, and reading the page that often is slow).
   */
  private aim(center: THREE.Vector3, direction: THREE.Vector3, distance: number, covers?: Covers): { position: THREE.Vector3; target: THREE.Vector3 } {
    const [W, H] = [Math.max(1, this.host.clientWidth), Math.max(1, this.host.clientHeight)];
    const free = covers ? freeRect({ width: W, height: H, covers }) : { left: 0, right: W, top: 0, bottom: H - Math.min(0.6 * H, this.insetBottom) };
    const far = distance / (1 - Math.min(0.6, (H - (free.bottom - free.top)) / H) * 0.8);
    const right = new THREE.Vector3(0, 1, 0).cross(direction);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    const up = direction.clone().cross(right.normalize());
    // One pixel, at the distance of what is looked at.
    const pixel = (2 * far * Math.tan((this.camera.fov * Math.PI) / 360)) / H;
    const target = center
      .clone()
      .addScaledVector(right, -((free.left + free.right - W) / 2) * pixel)
      .addScaledVector(up, ((free.top + free.bottom - H) / 2) * pixel);
    return { position: target.clone().addScaledVector(direction, far), target };
  }

  /**
   * Follow a flow step in three beats, so a step is read before it is watched:
   *
   *   establish  a wide shot from higher up that holds both ends, while the
   *              route about to be travelled draws itself from one to the other
   *   ride       the camera comes down and travels with the marker
   *   settle     it ends close on the place the step happens
   *
   * A step with no link to travel (the first one, or two steps in one place)
   * is framed where it happens. So is every step when motion is off.
   */
  followStep(at: string, edgeKey: string | null, ends: string[]): void {
    const cue = this.takeCue();
    const dest = this.nodes.get(at) ?? this.enclosures.get(`entity:${at}`);
    if (!dest) return;
    const state = this.markerState;
    const edge = edgeKey ? this.edges.get(edgeKey) : null;
    this.chase = null;
    this.clearRoute();
    const mode = MOTION.camera;
    const now = this.clock.getElapsedTime();
    if (state && cue?.delay) state.started = now + cue.delay;
    if (cue?.hold) return;
    if (mode !== "today" && this.motion) return this.glide(at, dest, edge ?? null, state, cue, now);
    if (!edge || !state || state.at !== at || !this.motion) {
      this.establishing = false;
      this.frameThings(edge ? [at, ...ends] : [at], edge ? 2 : 1.7);
      return;
    }
    // The reader's own viewing direction, unless the camera is still up in the last wide shot.
    if (!this.followDirection || !this.establishing) this.followDirection = this.camera.position.clone().sub(this.controls.target).normalize();
    const direction = this.followDirection.clone();
    const sin = Math.sin((this.camera.fov * Math.PI) / 360);
    const near = Math.max(4, Math.hypot(...dest.size) / 2);

    // The route as points, in the order travelled.
    const points: THREE.Vector3[] = [];
    let length = 0;
    const count = 48;
    for (let i = 0; i <= count; i++) {
      const u = i / count;
      points.push(this.pointOn(edge, state.reversed ? 1 - u : u, new THREE.Vector3()));
      if (i) length += points[i]!.distanceTo(points[i - 1]!);
    }
    state.seconds = pace.travel(length);
    const hold = Math.max(pace.establish(), CAMERA_SECONDS + 0.15, cue?.delay ?? 0);
    // The marker waits where it sets off until the wide shot has been read.
    state.started = now + hold;

    // Establish: both ends and the whole route, from higher up so it reads like a map.
    const sphere = new THREE.Box3().setFromPoints(points).getBoundingSphere(new THREE.Sphere());
    const wide = (Math.max(near, sphere.radius + near * 0.6) / sin) * 1.25;
    const view = this.aim(sphere.center, raised(direction, 16), wide);
    this.establishing = true;
    this.moveCamera(view.position, view.target, true, "straight");
    if (MOTION.route === "today") {
      this.buildRoute(points, length, wide * 0.011);
      this.route = { points, started: now + CAMERA_SECONDS * 0.45, until: now + hold };
    }

    // Ride, then settle: set up here, played by the render loop.
    this.chase = { distance: (near / sin) * 1.9, direction, blend: null, dest: dest.target.clone(), settle: (near / sin) * 1.5 };
  }

  /** The Stories dock's word about the stop it shows next (story/motion.ts StoryCue). */
  cueStory(cue: StoryCue | null): void {
    this.cue = cue;
    // A camera told to hold still does not ease on into the last move either.
    if (cue?.hold) this.chase = null;
  }
  /** Whether the next framing is to leave the camera where it is. Answering uses the word up. */
  holding(): boolean {
    if (!this.cue?.hold) return false;
    this.cue = null;
    return true;
  }
  /** Frame things to fill the free part of the view, from the direction the camera looks now. */
  frameFill(ids: string[], steepest?: number): void {
    this.chapterShot(ids, 1, steepest);
  }
  private takeCue(): StoryCue | null {
    const cue = this.cue;
    this.cue = null;
    return cue;
  }

  /** The places a chapter goes, framed together in the free part of the view: a chapter's one shot. */
  private chapterShot(ids: string[], room = 1.1, steepest = 0): number | null {
    const box = new THREE.Box3();
    const points: Vec3[] = [];
    for (const id of ids) {
      const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
      if (!record) continue;
      const half = v3(record.size).multiplyScalar(0.5);
      box.expandByPoint(record.target.clone().sub(half)).expandByPoint(record.target.clone().add(half));
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) points.push([record.target.x + half.x * x, record.target.y + half.y * y, record.target.z + half.z * z]);
    }
    if (box.isEmpty()) return null;
    const covers = { ...this.covers() };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    const direction = this.followDirection ?? this.camera.position.clone().sub(this.controls.target).normalize();
    const request = { lo: box.min.toArray() as Vec3, hi: box.max.toArray() as Vec3, direction: direction.toArray() as Vec3, fov: this.camera.fov, width: this.host.clientWidth, height: this.host.clientHeight, covers, margin: 0.08 * room, ...(steepest ? { points } : {}) };
    // Only on a map laid on the floor: a floating one is not flat, so looking down on it gains nothing.
    const view = frameBox(steepest > FIT.tilt && this.mode === "ground" ? { ...request, direction: fullest(request, FIT.tilt, steepest) } : request);
    this.moveCamera(v3(view.position), v3(view.target), true, "straight");
    return v3(view.position).distanceTo(v3(view.target));
  }

  /**
   * The cameras that do not pull out for every hop (MOTION.camera):
   *   glide   one shot of the chapter when it starts, then the camera slides along with the marker at one height
   *   still   one shot of the chapter when it starts; the camera stays there, unless a stop is off the screen
   *   follow  slides along with the marker at the height the reader left it
   */
  private glide(at: string, dest: { target: THREE.Vector3; size: Vec3 }, edge: EdgeRecord | null, state: MarkerState | null, cue: StoryCue | null, now: number): void {
    const mode = MOTION.camera;
    this.establishing = false;
    if (!this.followDirection) this.followDirection = this.camera.position.clone().sub(this.controls.target).normalize();
    const direction = this.followDirection.clone();
    const sin = Math.sin((this.camera.fov * Math.PI) / 360);
    const near = Math.max(4, Math.hypot(...dest.size) / 2);
    let wait = 0;
    if (cue?.chapter && cue.places?.length && mode !== "follow") {
      const far = this.chapterShot(cue.places);
      if (far != null) {
        // Glide rides closer than the chapter's shot, never closer than a part is easy to see from.
        this.glideDistance = Math.max((near / sin) * 1.6, far * 0.55);
        wait = Math.max(pace.establish(), CAMERA_SECONDS + 0.15);
      }
    } else if (mode === "still" && !this.inView(at)) {
      this.frameThings([at], 2);
    }
    if (state && state.at === at && edge) {
      // The trip's length, so a long one is given time to be followed.
      let length = 0;
      const a = new THREE.Vector3();
      const b = new THREE.Vector3();
      this.pointOn(edge, 0, a);
      for (let i = 1; i <= 24; i++) {
        this.pointOn(edge, i / 24, b);
        length += a.distanceTo(b);
        a.copy(b);
      }
      state.seconds = pace.travel(length);
      state.started = Math.max(state.started, now + wait);
    }
    if (mode === "still") return;
    const distance = mode === "glide" ? (this.glideDistance ?? this.camera.position.distanceTo(this.controls.target)) : this.camera.position.distanceTo(this.controls.target);
    if (!edge || !state || state.at !== at) {
      // Nothing to ride: slide to where it happens, at the same height.
      const view = this.aim(dest.target, direction, distance);
      if (!cue?.chapter) this.moveCamera(view.position, view.target, true, "straight");
      return;
    }
    this.chase = { distance, direction, blend: null, dest: dest.target.clone(), settle: distance };
  }

  /** The flow step being shown: its link, which way along it, and how far the marker has come (1 once it rests). */
  stepTravel(): { edge: string | null; reversed: boolean; at: string; u: number } | null {
    const state = this.markerState;
    return state ? { edge: state.edge, reversed: state.reversed, at: state.at, u: state.u ?? 0 } : null;
  }

  /** Seconds until the flow marker reaches the step it is travelling to. Zero when it is resting. */
  arrival(): number {
    const state = this.markerState;
    if (!state || !state.edge || !this.motion) return 0;
    return Math.max(0, state.started + (state.seconds ?? pace.travel(0)) - this.clock.getElapsedTime());
  }

  /** A flat ribbon along the route, a little above it, built in travel order so it can be revealed from its start. */
  private buildRoute(points: THREE.Vector3[], length: number, width: number): void {
    // Even spacing, so the reveal moves at a steady pace whatever the path's own points are.
    const steps = Math.min(600, Math.max(24, Math.ceil(length / 0.35)));
    const even: THREE.Vector3[] = [];
    let seg = 1;
    let walked = 0;
    for (let i = 0; i <= steps; i++) {
      const want = (i / steps) * length;
      while (seg < points.length - 1 && walked + points[seg]!.distanceTo(points[seg - 1]!) < want) walked += points[seg]!.distanceTo(points[seg - 1]!), seg++;
      const span = points[seg]!.distanceTo(points[seg - 1]!);
      even.push(new THREE.Vector3().lerpVectors(points[seg - 1]!, points[seg]!, span > 1e-9 ? Math.min(1, (want - walked) / span) : 0));
    }
    const half = Math.max(0.09, width) / 2;
    const position = new Float32Array((steps + 1) * 6);
    const index: number[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3(1, 0, 0);
    const along = new THREE.Vector3();
    for (let i = 0; i <= steps; i++) {
      along.subVectors(even[Math.min(steps, i + 1)]!, even[Math.max(0, i - 1)]!);
      const flat = new THREE.Vector3().crossVectors(along, up);
      // Going straight up or down there is no sideways: keep the last one.
      if (flat.lengthSq() > 1e-8) side.copy(flat.normalize());
      const p = even[i]!;
      position.set([p.x - side.x * half, p.y + 0.14, p.z - side.z * half, p.x + side.x * half, p.y + 0.14, p.z + side.z * half], i * 6);
      if (i) index.push(i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2);
    }
    this.routeLine.geometry.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setIndex(index);
    geometry.setDrawRange(0, 0);
    this.routeLine.geometry = geometry;
    this.routeHead.scale.setScalar(Math.max(0.5, half * 5));
    if (this.route) this.route.points = even;
    this.routePoints = even;
  }
  private routePoints: THREE.Vector3[] = [];

  /** A ribbon a little above a route, as triangles, in travel order. */
  private ribbon(points: THREE.Vector3[], width: number, lift = 0.14, dashes = 0): THREE.BufferGeometry {
    const half = Math.max(0.05, width) / 2;
    const position = new Float32Array(points.length * 6);
    const index: number[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3(1, 0, 0);
    const along = new THREE.Vector3();
    for (let i = 0; i < points.length; i++) {
      along.subVectors(points[Math.min(points.length - 1, i + 1)]!, points[Math.max(0, i - 1)]!);
      const flat = new THREE.Vector3().crossVectors(along, up);
      if (flat.lengthSq() > 1e-8) side.copy(flat.normalize());
      const p = points[i]!;
      position.set([p.x - side.x * half, p.y + lift, p.z - side.z * half, p.x + side.x * half, p.y + lift, p.z + side.z * half], i * 6);
      // Dashed: every other stretch of the line is left out (a route still to come).
      const gap = dashes > 0 && Math.floor(((i - 0.5) / (points.length - 1)) * dashes * 2) % 2 === 1;
      if (i) index.push(...(gap ? [i * 2 - 2, i * 2 - 2, i * 2 - 2, i * 2 - 2, i * 2 - 2, i * 2 - 2] : [i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2]));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setIndex(index);
    return geometry;
  }

  /** What the open story asked to have drawn: each route is a list of links, with a colour and how strong. */
  private storyRouteWish: StoryRoute[] = [];
  /** Clock seconds until which some story route is still drawing itself in. */
  private revealUntil = 0;
  private readonly storyRoutes = new THREE.Group();

  /**
   * Draw a story's routes on the map and keep them until told otherwise: the
   * chapter being read, bright, and the one before it, faint. They follow the
   * links if those are routed again. An empty list takes them away.
   */
  setStoryRoutes(routes: StoryRoute[]): void {
    const now = this.clock.getElapsedTime();
    // A route that draws itself in is timed from now, once: building it again (links routed again) keeps its time.
    const before = new Map(this.storyRouteWish.filter((r) => r.id && r.revealAt != null).map((r) => [r.id!, r.revealAt!]));
    this.storyRouteWish = routes.map((r) => (r.reveal && r.revealAt == null ? { ...r, revealAt: (r.id ? before.get(r.id) : undefined) ?? now + (r.reveal.after ?? 0) } : r));
    this.revealUntil = Math.max(0, ...this.storyRouteWish.map((r) => (r.reveal && r.revealAt != null ? r.revealAt + r.reveal.seconds : 0)));
    this.buildStoryRoutes();
  }

  /** Story routes that draw themselves in: each link is shown as far as the route has come. */
  private revealStoryRoutes(t: number): void {
    for (const child of this.storyRoutes.children) {
      const mesh = child as THREE.Mesh;
      const reveal = mesh.userData.reveal as { at: number; seconds: number; from: number; to: number; count: number } | undefined;
      if (!reveal) continue;
      const k = Math.min(1, Math.max(0, (t - reveal.at) / reveal.seconds));
      const eased = k * k * (3 - 2 * k);
      const shown = Math.min(1, Math.max(0, (eased - reveal.from) / Math.max(1e-6, reveal.to - reveal.from)));
      mesh.geometry.setDrawRange(0, Math.floor(shown * reveal.count) * 6);
      mesh.visible = shown > 0;
    }
  }

  private buildStoryRoutes(): void {
    if (!this.storyRoutes.parent) {
      this.storyRoutes.renderOrder = 7;
      this.scene.add(this.storyRoutes);
    }
    for (const child of [...this.storyRoutes.children]) {
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.storyRoutes.remove(mesh);
    }
    // As wide as a link reads from the distance the whole scene is seen at, so it is a line and not a road.
    const box = new THREE.Box3();
    for (const record of this.nodes.values()) box.expandByPoint(record.target);
    const width = box.isEmpty() ? 0.2 : Math.max(0.12, Math.min(0.5, box.getSize(new THREE.Vector3()).length() * 0.0018));
    for (const route of this.storyRouteWish) {
      const material = new THREE.MeshBasicMaterial({ color: route.color, transparent: true, opacity: route.opacity, depthTest: false, side: THREE.DoubleSide, forceSinglePass: true });
      const lines: { key: string; points: THREE.Vector3[]; length: number }[] = [];
      for (const link of route.links) {
        const edge = this.edges.get(link.key);
        if (!edge) continue;
        const points: THREE.Vector3[] = [];
        let length = 0;
        for (let i = 0; i <= 32; i++) {
          points.push(this.pointOn(edge, link.reversed ? 1 - i / 32 : i / 32, new THREE.Vector3()));
          if (i) length += points[i]!.distanceTo(points[i - 1]!);
        }
        lines.push({ key: link.key, points, length });
      }
      const total = lines.reduce((sum, l) => sum + l.length, 0) || 1;
      let walked = 0;
      for (const line of lines) {
        const mesh = new THREE.Mesh(this.ribbon(line.points, width * (route.opacity < 0.5 ? 0.7 : 1), 0.1, route.dashed ? Math.max(2, Math.round(line.length / (width * 6))) : 0), material);
        mesh.renderOrder = 7;
        mesh.frustumCulled = false;
        if (route.reveal && route.revealAt != null) {
          // In travel order: this link draws while the route's reveal passes from where it starts to where it ends.
          mesh.userData.reveal = { at: route.revealAt, seconds: route.reveal.seconds, from: walked / total, to: (walked + line.length) / total, count: line.points.length - 1 };
          walked += line.length;
        }
        // Drawn over a link, it stands for that link: clicking it is clicking the link.
        tag(mesh, { type: "edge", id: line.key });
        this.storyRoutes.add(mesh);
      }
    }
    this.revealStoryRoutes(this.clock.getElapsedTime());
    this.invalidate();
  }

  /**
   * Where a thing is on screen, in page pixels: the middle of its top, and about
   * how wide it looks. Null when it is not drawn or is behind the camera.
   */
  /** Where the flow marker is on screen, in page pixels, while it is shown. */
  markerScreen(): { x: number; y: number } | null {
    if (!this.marker.visible || !this.markerState) return null;
    const p = this.marker.position.clone().project(this.camera);
    if (p.z > 1) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height };
  }

  private nameOf(id: string): string {
    return this.nodes.get(id)?.name ?? this.frame?.enclosures.find((e) => e.id === id)?.name ?? id;
  }

  /**
   * The link drawn between two drawn things, as points in page pixels from `a` to `b`, along the shape it is drawn
   * with. Null when no link is drawn between them, its route is still being worked out, or it runs behind the camera.
   */
  linkOnScreen(a: string, b: string): { x: number; y: number }[] | null {
    let found: EdgeRecord | null = null;
    for (const record of this.edges.values()) {
      if (!record.visible || !((record.a === a && record.b === b) || (record.a === b && record.b === a))) continue;
      // A link that runs this way over one that runs back.
      if (!found || record.a === a) found = record;
      if (record.a === a) break;
    }
    if (!found) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    // A routed link turns only at its own points; an arc is sampled along its bow.
    const at = found.path ? found.line.points : Array.from({ length: 17 }, (_, i) => this.pointOn(found!, i / 16, new THREE.Vector3()));
    const out: { x: number; y: number }[] = [];
    for (const point of at) {
      const p = point.clone().project(this.camera);
      if (p.z > 1 || !Number.isFinite(p.x)) return null;
      out.push({ x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height });
    }
    return found.a === a ? out : out.reverse();
  }

  screenOf(id: string): { x: number; y: number; r: number } | null {
    const box = this.boxOf(id);
    if (!box) return null;
    const top = box.position.clone();
    top.y += box.size[1] / 2;
    const p = top.clone().project(this.camera);
    if (p.z > 1) return null;
    const side = top.clone();
    side.x += Math.max(box.size[0], box.size[2]) / 2;
    const q = side.project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height, r: Math.max(6, (Math.abs(q.x - p.x) / 2) * rect.width) };
  }

  private clearRoute(): void {
    if (this.route || this.routeLine.visible) this.invalidate();
    this.route = null;
    this.routeLine.visible = this.routeHead.visible = false;
  }

  /** Draw the route in over the wide shot, keep it while the marker rides it, drop it on arrival. */
  private placeRoute(t: number): void {
    const route = this.route;
    const state = this.markerState;
    if (!route || !state) return;
    if (t >= state.started + (state.seconds ?? 0)) return this.clearRoute();
    const points = this.routePoints;
    const k = Math.min(1, Math.max(0, (t - route.started) / Math.max(0.05, route.until - route.started - 0.25)));
    const eased = k * k * (3 - 2 * k);
    const at = Math.min(points.length - 1, Math.floor(eased * (points.length - 1)));
    this.routeLine.geometry.setDrawRange(0, at * 6);
    this.routeLine.visible = at > 0;
    // The arrowhead leads the line, and is gone once the marker sets off along it.
    const head = at > 0 && t < state.started;
    this.routeHead.visible = head;
    if (head) {
      const tip = points[at]!;
      const from = points[Math.max(0, at - 1)]!;
      this.routeHead.position.set(tip.x, tip.y + 0.14, tip.z);
      const way = this.scratchA.subVectors(tip, from);
      if (way.lengthSq() > 1e-10) this.routeHead.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), way.normalize());
    }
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
    this.finishing.setSize(w, h, this.pixelRatio);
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

  /**
   * The first shape the ray set by `setRay` hits, with where it hit. Worked
   * out from the shapes' boxes, since most shapes have no objects of their own.
   */
  /** The nearest part the ray meets, by its box. Asked on every frame of a wheel or key move: see scene/rayBox.ts. */
  private hitNode(): { id: string; point: THREE.Vector3 } | null {
    const { origin, direction } = this.raycaster.ray;
    let best: string | null = null;
    let nearest = Infinity;
    for (const [id, record] of this.nodes) {
      const at = record.position;
      const size = record.size;
      const t = rayBox(origin.x, origin.y, origin.z, direction.x, direction.y, direction.z, at.x, at.y, at.z, size[0], size[1], size[2]);
      if (t < 0 || t >= nearest) continue;
      nearest = t;
      best = id;
    }
    return best == null ? null : { id: best, point: origin.clone().addScaledVector(direction, nearest) };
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
    const y = this.floorHeight();
    if (y == null) return null;
    const point = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    // A grazing ray meets the floor far away, which would make one scroll step a leap.
    return point && point.distanceTo(this.camera.position) < 600 ? point : null;
  }

  /** What is drawn under the pointer, to the pixel. See picker.ts. */
  private pick(event: PointerEvent | MouseEvent): Pick | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const x = Math.round(event.clientX - rect.left);
    const y = Math.round(event.clientY - rect.top);
    // Nothing was drawn or changed since this very spot was last asked about (a hover, then the click
    // on it; the two halves of a double-click): the answer is the same, and asking costs a draw.
    const last = this.picked;
    if (last && last.x === x && last.y === y && last.epoch === this.pickEpoch && !this.staleEdges.size && !this.staleTrunks.size) return last.found;
    this.syncDraws();
    const found = this.picker.pick(this.renderer, this.scene, this.camera, x, y, this.backLayer);
    this.programs.keep();
    this.picked = { x, y, epoch: this.pickEpoch, found };
    return found;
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
    this.hoverStaleAt = 0;
    this.lastHover = event;
    const pick = this.pick(event);
    const key = refKey(pick);
    this.hoverRef = pick;
    if (key !== this.hovered) this.hoverActs = Boolean(pick) && (this.callbacks.acts?.(pick!) ?? true);
    this.renderer.domElement.style.cursor = pick && this.hoverActs ? "pointer" : "";
    if (key !== this.hovered || pick) this.callbacks.onHover(pick, event.clientX, event.clientY);
    if (key === this.hovered) return;
    this.hovered = key;
    this.dirty = true; // The box around what is hovered has to be redrawn. Nothing that can be pointed at changed.
    // A part whose click does nothing new (the opened part's own die) does not pop its name pin over itself.
    const entity = pick?.type === "entity" && this.hoverActs ? pick.id : null;
    if (entity && entity !== this.hoverPinned && this.motion && CUE.enabled && CUE.hoverMs > 0) {
      this.cues.trigger(entity, "hover", this.clock.getElapsedTime(), CUE.hoverMs / 1000);
    }
    if (entity === this.hoverPinned) return;
    for (const id of [this.hoverPinned, entity]) {
      const record = id ? this.nodes.get(id) : null;
      if (record) this.pins.set(record.pin, record.name, this.named(id!, record.label, record.pin.selected) || id === entity, record.glass, record.pin.selected);
    }
    this.hoverPinned = entity;
    this.dirty = true;
  }

  private bindPointer(): void {
    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", (event) => {
      this.pointer.down = true;
      this.pointer.moved = false;
      this.pointer.downX = event.clientX;
      this.pointer.downY = event.clientY;
      if (event.button !== 0 || !event.shiftKey) return;
      // Shift-drag moves a shape. The new position is saved to the sidecar.
      const id = this.pickNode(event);
      const record = id ? this.nodes.get(id) : null;
      if (!id || !record) return;
      const normal =
        this.mode === "ground" ? new THREE.Vector3(0, 1, 0) : this.camera.getWorldDirection(new THREE.Vector3()).negate();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, record.position);
      const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
      if (!hit) return;
      this.drag = { id, plane, offset: record.position.clone().sub(hit), start: record.position.clone() };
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
          record.position.copy(record.target);
          this.placeNode(record);
          this.routesStale = true;
          this.invalidate();
        }
        return;
      }
      // While a button is down the camera is being moved, so there is nothing to hover.
      if (!this.pointer.down) this.hoverEvent = event;
      else if (Math.hypot(event.clientX - this.pointer.downX, event.clientY - this.pointer.downY) > 4) this.pointer.moved = true;
    });
    dom.addEventListener("pointerup", (event) => {
      this.pointer.down = false;
      if (this.drag) {
        const record = this.nodes.get(this.drag.id);
        const delta = record ? record.position.clone().sub(this.drag.start) : new THREE.Vector3();
        const id = this.drag.id;
        this.drag = null;
        this.controls.enabled = true;
        if (delta.length() > 0.01) this.callbacks.onDragEnd(id, [delta.x, delta.y, delta.z]);
        return;
      }
      // Only a press that stayed put is a click. Anything else moved the camera, also when it was let go where it began.
      if (this.pointer.moved || Math.hypot(event.clientX - this.pointer.downX, event.clientY - this.pointer.downY) > 4) return;
      if (event.button === 2) this.callbacks.onMenu(this.pick(event), event.clientX, event.clientY);
      if (event.button !== 0) return;
      this.callbacks.onSelect(this.pick(event));
    });
    dom.addEventListener("pointercancel", () => (this.pointer.down = false));
    dom.addEventListener("pointerleave", () => {
      this.hoverEvent = this.lastHover = null;
      if (this.hovered === null) return;
      this.hovered = null;
      this.hoverRef = null;
      const record = this.hoverPinned ? this.nodes.get(this.hoverPinned) : null;
      if (record) this.pins.set(record.pin, record.name, this.named(this.hoverPinned!, record.label, record.pin.selected), record.glass, record.pin.selected);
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
    for (const [key, record] of this.edges) {
      if (record.path) continue;
      const a = this.boxOf(record.a);
      const b = this.boxOf(record.b);
      if (!a || !b) continue;
      const from = exitPoint(a.position, a.size, b.position, this.scratchA);
      const to = exitPoint(b.position, b.size, a.position, this.scratchB);
      if (from.distanceToSquared(record.from) < 1e-8 && to.distanceToSquared(record.to) < 1e-8) continue;
      record.from.copy(from);
      record.to.copy(to);
      record.line.set([from.clone(), to.clone()]);
      this.anchorsMoved = true;
      if (record.connector) this.layConnector(record);
      this.staleEdges.add(key);
    }
  }

  /** Everything drawn as copies, brought up to date and handed to the graphics card. */
  private syncDraws(): void {
    this.updateDetail();
    this.syncLinks();
    this.store.sync();
    this.floorStore.sync();
  }

  // -- the loop ---------------------------------------------------------------------

  private scratchA = new THREE.Vector3();
  private scratchB = new THREE.Vector3();
  private pinsDue = false;
  private shapeKey = "";

  /**
   * One turn of the loop. It runs every display frame but only draws when
   * something changed: a tween, the camera, a new frame of data, or an
   * animation. A still scene costs nothing, and a scene whose only motion is a
   * looping animation is drawn at half rate.
   */
  /** New programs are compiling in the background and the canvas still shows the last frame. */
  get compilingLooks(): boolean {
    return this.compiling !== null;
  }

  /** True while new programs are being compiled in the background (see `looksMayBeNew`). Never longer than a second. */
  private compileAside(): boolean {
    if (this.compiling) return true;
    if (!this.looksMayBeNew || !this.compilesAside) return false;
    this.looksMayBeNew = false;
    // Only what is drawn with a material the renderer has never seen. A material made anew for a look the
    // card already has a program for is one of these too, so it is prepared here (the program is found in
    // the cache, cheaply), and the frame is held only if a program is really still compiling.
    const properties = this.renderer.properties;
    const fresh: THREE.Object3D[] = [];
    this.scene.traverseVisible((object) => {
      const material = (object as THREE.Mesh).material;
      if (!material) return;
      if ((Array.isArray(material) ? material : [material]).some((one) => !properties.has(one))) fresh.push(object);
    });
    if (!fresh.length) return false;
    // Each call gathers the scene's lights, so a great many fresh objects (a first visit) are done in one go.
    const prepared = new Set<THREE.Material>();
    const prepare = (root: THREE.Object3D) => {
      for (const material of this.renderer.compile(root, this.camera, this.scene)) prepared.add(material);
    };
    if (fresh.length > 32) prepare(this.scene);
    else for (const object of fresh) prepare(object);
    const waiting = () => [...prepared].some((material) => {
      const program = (properties.get(material) as { currentProgram?: { isReady(): boolean } }).currentProgram;
      return program !== undefined && !program.isReady();
    });
    if (!waiting()) return false;
    const began = performance.now();
    this.compiling = new Promise<void>((resolve) => {
      const check = () => {
        if (waiting() && performance.now() - began < 1000) return void setTimeout(check, 8);
        this.compiling = null;
        this.invalidate();
        resolve();
      };
      setTimeout(check, 8);
    });
    return true;
  }

  private render(): void {
    if (!this.running) return;
    const started = performance.now();
    const dt = Math.min(0.1, this.clock.getDelta());
    const t = this.clock.getElapsedTime();
    const ease = this.motion ? 1 - Math.exp(-dt * 7) : 1;
    // While new programs compile aside, a hover would draw the scene for the picker and compile there and then.
    if (this.compiling) {
      /* The queued hover runs on the frame after. */
    } else if (this.hoverEvent) this.hover();
    else if (this.hoverStaleAt && started >= this.hoverStaleAt && !this.unsettled.size && !this.cameraMove && !this.pointer.down) {
      this.hoverStaleAt = 0;
      if (this.lastHover) {
        this.hoverEvent = this.lastHover;
        this.hover();
      }
    }

    // Ease things towards where the layout put them.
    let moving = Boolean(this.drag);
    const calm = this.motion && !this.quiet;
    if (this.revealUntil > 0 && t >= this.revealUntil && this.waveForReveal !== this.revealUntil) {
      this.waveForReveal = this.revealUntil;
      if (this.motion && CUE.enabled && CUE.bootWave) {
        const waveIds = this.starts.size
          ? [...this.starts.keys()]
          : [...this.nodes.entries()].sort((a, b) => a[1].position.x - b[1].position.x).slice(0, 8).map(([id]) => id);
        this.cues.triggerWave(waveIds, t, 0.045, 0.28);
      }
    }
    const cueActive = calm && CUE.enabled && this.cues.active(t);
    let animated = this.motion && (Boolean(this.markerState) || this.clock.getElapsedTime() < this.revealUntil + 0.1 || this.overlays.some((o) => o.active) || (calm && this.marks.moving) || cueActive);
    // Only what is still on its way is visited, however much the scene holds.
    if (!this.drag) {
      for (const record of this.unsettled) {
        const far = record.position.distanceToSquared(record.target);
        if (far < 1e-7) {
          record.position.copy(record.target);
          this.unsettled.delete(record);
        } else record.position.lerp(record.target, ease);
        if ("name" in record) this.placeNode(record);
        else this.placeEnclosure(record);
        moving = true;
      }
    }
    // A part that moves only with live traffic keeps the scene drawing only while calls land on it.
    if (calm && !animated) for (const record of this.lively) {
      const tick = record.tick as { liveOnly?: boolean; busy?: () => boolean } | undefined;
      if (!record.glass && (!tick || loopsAlone(tick) || tick.busy?.() || beatOf(record.key.slice(2), performance.now() / 1000))) { animated = true; break; }
    }

    let cameraMoved = false;
    if (this.cameraMove) {
      const k = Math.min(1, (t - this.cameraMove.started) / this.cameraMove.flight.seconds);
      const view = this.cameraMove.flight.at(k);
      this.controls.setView(v3(view.position), v3(view.target));
      if (k >= 1) this.cameraMove = null;
      cameraMoved = true;
    }
    // Riding along with the flow marker, once the camera has reached where the trip begins.
    if (this.chase && !this.cameraMove) {
      const state = this.markerState;
      const chase = this.chase;
      if (!state) this.chase = null;
      else if (t >= state.started) {
        this.establishing = false;
        // Ease out of the wide shot into the ride, so the camera never jumps.
        chase.blend ??= { position: this.camera.position.clone(), target: this.controls.target.clone(), started: t };
        const k = Math.min(1, (t - chase.blend.started) / RIDE_BLEND_SECONDS);
        const s = k * k * (3 - 2 * k);
        const view = this.aim(this.marker.position, chase.direction, chase.distance);
        this.controls.setView(view.position.lerpVectors(chase.blend.position, view.position.clone(), s), view.target.lerpVectors(chase.blend.target, view.target.clone(), s));
        cameraMoved = true;
        if (t - state.started >= (state.seconds ?? 0) + ARRIVE_SECONDS + 0.1) {
          // Settle: end close on the place the step happens.
          this.chase = null;
          const rest = this.aim(chase.dest, chase.direction, chase.settle);
          this.moveCamera(rest.position, rest.target, true, "straight");
        }
      }
    }
    cameraMoved = this.controls.update(dt) || cameraMoved;
    if (cameraMoved && this.callbacks.onHeading) this.callbacks.onHeading(this.heading());

    const changed = this.dirty || moving || cameraMoved;
    let draw = changed;
    // At rest, decide again what print reads and which links show at this view (scene/legible.ts). Never while the
    // camera moves, and only when it came to rest somewhere new: a still map draws nothing.
    if (!cameraMoved && !this.cameraMove && !this.drag && this.legibleDue() && this.legible()) draw = true;
    // Looping animations run at the screen's own rate while a frame is cheap, so they are as smooth as
    // turning the camera. On a map heavy enough that a frame costs real time they drop to about 30 a second.
    if (!draw && animated && started - this.lastAnimated >= (this.counters.frameMs > CHEAP_FRAME_MS ? 32 : 0)) draw = true;
    if (!draw && (this.pinsDue || this.cueLifted.size > 0)) draw = true; // One last pass so name pins and expired cue nudges settle after motion stops.
    if (!draw) {
      this.lastFrameAt = 0;
      this.rollStats(started, 0, false);
      return;
    }
    this.dirty = false;
    this.lastAnimated = started;

    if (animated && calm) {
      const now = performance.now() / 1000;
      for (const record of this.lively) {
        if (record.glass) continue;
        record.animate(record.inner!, t * record.speed);
        // A part that moves with live traffic (two-argument tick) is told how the calls landing on it stand.
        if (record.tick) record.tick(t, record.tick.length > 1 ? beatOf(record.key.slice(2), now) : undefined);
        if (!record.root || record.still) this.placeNode(record);
      }
    }
    if (cueActive || this.cueLifted.size) {
      this.cues.prune(t);
      const nextLifted = new Set<string>();
      if (cueActive) {
        for (const id of this.nodes.keys()) {
          const phase = this.cues.phase(id, t);
          if (!phase) continue;
          const rec = this.nodes.get(id);
          if (!rec || rec.glass) continue;
          const amp = phase.kind === "hover" ? 0.08 : 0.14;
          this.placeNode(rec, Math.sin(phase.t * Math.PI) * amp);
          nextLifted.add(id);
        }
      }
      for (const id of this.cueLifted) {
        if (nextLifted.has(id)) continue;
        const rec = this.nodes.get(id);
        if (rec) this.placeNode(rec, 0);
      }
      this.cueLifted = nextLifted;
    }
    if (moving || this.routesStale) {
      this.routesStale = false;
      this.updateLinks();
    }
    // Marks sit on stations and belts, so they are placed again when either moved.
    if (moving || this.anchorsMoved) this.marks.invalidate();
    this.anchorsMoved = false;
    this.marks.place(t, this.camera.position, this.anchors, { motion: calm, all: this.info });
    for (const overlay of this.overlays) overlay.place(t, this.anchors, this.camera.position, this.motion);

    this.placeOutline(this.selectionBox, this.selected, 1.12);
    const ref = this.hoverActs ? this.hoverRef : null;
    const whole = (ref?.type === "entity" && (ref.part ?? "body") === "body") || ref?.type === "start";
    const hovered = whole ? ref!.id : null;
    // A spot inside an opened part (a pad, a note, a file plate) is outlined itself, not the part it is in.
    const spot = ref && !whole ? this.extras.boxOf(ref) : null;
    if (spot) this.hoverBox.over(spot.position, spot.size, 1.0);
    else this.placeOutline(this.hoverBox, hovered !== this.selected ? hovered : null, 1.06);
    this.placeRouteLight();
    const accent = this.theme.tokens["accent-1"] ?? "#ffffff";
    this.relatedBoxes.show(
      [...(this.pointed.length ? this.pointed : this.related)].flatMap(({ id, role }) => {
        const box = id === this.selected && !this.pointed.length ? null : this.boxOf(id);
        return box ? [{ position: box.position, size: box.size, color: role ? this.roleColor(role) : accent }] : [];
      }),
    );
    this.placeHighlight(this.litBox, this.frame?.marker?.at ?? null, 1.2, t);
    this.placeMarker(t);
    this.placeRoute(t);
    if (t < this.revealUntil + 0.1) this.revealStoryRoutes(t);
    this.placeStarts(t);

    this.reachFar();
    // Shadows follow the map, not the camera: they are worked out again only when parts moved, came or went.
    const shape = `${this.nodes.size}|${this.enclosures.size}|${this.store.copies}|${this.floorStore.copies}`;
    if (moving || shape !== this.shapeKey) {
      this.shapeKey = shape;
      if (this.renderer.shadowMap.enabled || this.finishing.wantsBounds) this.finishing.changed(this.sceneBox());
      if (this.finishing.wantsFootprints) {
        // Parts drawn solid stand on something: a soft shadow under each (glass and faint parts cast none).
        const feet: { x: number; z: number; w: number; d: number; y: number }[] = [];
        for (const record of this.nodes.values()) {
          if (record.glass || record.faint) continue;
          const [w, h, d] = record.size;
          feet.push({ x: record.position.x, z: record.position.z, w, d, y: record.position.y - h / 2 });
        }
        this.finishing.contacts(feet);
      } else this.finishing.contacts([]);
    }
    this.store.face(this.camera.position);
    this.extras.place(this.camera.position);
    this.syncDraws();
    const drawing = performance.now();
    if (this.pickStale || moving || cameraMoved || animated) this.pickEpoch++;
    this.pickStale = false;
    if (this.compileAside()) {
      // Still compiling: the canvas keeps the last frame, and this one is drawn once the programs are ready.
      this.dirty = true;
      this.lastFrameAt = 0;
      return;
    }
    this.finishing.draw();
    this.programs.keep();
    this.counters.drawMs += performance.now() - drawing;
    // Only the labels layers add are walked for (extras). Name pins place themselves.
    this.labels.render(this.extras.object as unknown as THREE.Scene, this.camera);
    this.pins.render(this.camera, this.host.clientWidth, this.host.clientHeight);
    for (const drawn of this.afterDraw) drawn();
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
    c.scriptMs = c.window ? Math.round(((c.windowMs - c.drawMs) / c.window) * 10) / 10 : 0;
    c.window = 0;
    c.windowMs = 0;
    c.drawMs = 0;
    c.since = now;
  }

  private tickCount = 0;

  private readonly anchors = {
    node: (id: string) => this.nodes.get(id)?.position ?? null,
    along: (edge: string, t: number, target: THREE.Vector3) => {
      const record = this.edges.get(edge);
      return record ? this.pointOn(record, t, target) : null;
    },
    bounds: (edge: string, target: THREE.Vector3) => {
      const record = this.edges.get(edge);
      if (!record) return -1;
      target.copy(record.line.center);
      return record.line.radius;
    },
  };

  /**
   * Give every name a place of its own (see pinSlots): one that overlaps a
   * more important name moves aside, and is hidden only when it has nowhere
   * to go. Selected pins win, then shape names, then enclosure names. Runs a
   * few times a second.
   */
  private declutterPins(): void {
    // The first view's names (landmarks and regions) take turns in their own order, after what the reader asked for.
    const rank = (pin: Pin, el: HTMLElement) =>
      el.classList.contains("is-selected") || el.classList.contains("pin-start") ? 0 : pin.order !== undefined && pin.selected === false ? 1 + pin.order / 1000 : el.classList.contains("pin-enclosure") ? 2 : 1;
    const all = this.pins.visible().filter((pin) => pin.element?.isConnected && pin.element.style.display !== "none");
    // A small screen keeps only the first few of them (FIRST.room): eight names fill an embedded frame.
    // Close in, the names of what is near come on top of those, so there is room for twice as many.
    const [width, height] = [this.host.clientWidth, this.host.clientHeight];
    const room = FIRST.room > 0 ? Math.max(6, Math.floor((width * height) / FIRST.room)) * (this.near.size ? 2 : 1) : Infinity;
    const hovered = this.hoverPinned ? this.nodes.get(this.hoverPinned)?.pin : undefined;
    const ranked = all.filter((pin) => pin.order !== undefined && pin !== hovered && !pin.selected && pin.x > 0 && pin.x < width && pin.y > 0 && pin.y < height).sort((a, b) => a.order! - b.order!);
    const spare = new Set(ranked.slice(room));
    for (const pin of spare) pin.element!.classList.add("is-crowded");
    const pins = all.filter((pin) => !spare.has(pin));
    const names = pins.map((pin) => {
      const el = pin.element!;
      const rect = el.getBoundingClientRect();
      return { x: pin.x, y: pin.y - PIN_LIFT, width: rect.width, height: rect.height, rank: rank(pin, el), was: el.classList.contains("is-crowded") ? -1 : pin.slot };
    });
    seat(names, undefined, this.taken()).forEach((slot, i) => {
      const pin = pins[i]!;
      pin.element!.classList.toggle("is-crowded", slot < 0);
      if (slot >= 0) this.pins.seat(pin, slot);
    });
  }

  /** What name pins keep clear of besides each other: the page's panels, the window's edges and names printed on the board. */
  private taken(): Taken {
    const [width, height] = [this.host.clientWidth, this.host.clientHeight];
    const project = this.projector(this.camera);
    const written: { quad: { x: number; y: number }[]; left: number; right: number; top: number; bottom: number }[] = [];
    for (const print of this.namePrints) {
      const quad = this.extras.printCorners(print, print.height).map((c) => project(c));
      if (quad.some((q) => !q.ok)) continue;
      const [xs, ys] = [quad.map((q) => q.x), quad.map((q) => q.y)];
      const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
      if (box.right > 0 && box.left < width && box.bottom > 0 && box.top < height) written.push({ quad, ...box });
    }
    return {
      within: freeRect({ width, height, covers: this.coveredNow() }),
      over: (r) => written.some((w) => r.left < w.right && r.right > w.left && r.top < w.bottom && r.bottom > w.top && hullHitsRect(w.quad, r)),
    };
  }

  // -- what reads at this view (round 22, scene/legible.ts) ------------------------------

  /** Whether a thing's name pin shows: asked for by the frame, and not standing down for a print that reads (a picked one always shows). */
  private named(id: string, label: boolean, selected: boolean): boolean {
    return (label || this.near.has(id)) && (selected || !this.printed.has(id));
  }

  /** Where a thing named only for being near stands in the queue: after every name the first view gives. */
  private nearOrder(thing: { id: string; label: boolean; selected: boolean }): number | undefined {
    const at = this.near.get(thing.id);
    return at === undefined || thing.label || thing.selected ? undefined : 500 + at;
  }

  /** Name what is near and stands inside a closed container. A click on such a name opens up to it. True when any name came or went. */
  private nameWithin(): boolean {
    const due = new Map<string, NonNullable<FrameNode["within"]>[number]>();
    if (this.near.size) for (const n of this.frame?.nodes ?? []) for (const part of n.within ?? []) if (this.near.has(part.id)) due.set(part.id, part);
    let changed = false;
    for (const [id, pin] of this.within) {
      if (due.has(id)) continue;
      this.pins.remove(pin);
      this.within.delete(id);
      changed = true;
    }
    for (const [id, part] of due) {
      let pin = this.within.get(id);
      if (!pin) {
        const reveal = () => this.callbacks.onReveal?.(id);
        pin = this.pins.make(new THREE.Vector3(), "pin-node pin-within", reveal, reveal);
        pin.title = "Show it in its place";
        this.within.set(id, pin);
        changed = true;
      }
      pin.at.set(...part.center);
      if (part.size[1] === 0) pin.dz = -part.size[2] / 2; // An area is named at its far edge, clear of what stands in it.
      pin.order = 500 + this.near.get(id)!;
      this.pins.set(pin, part.name, true, false, false);
    }
    return changed;
  }

  /** What is near enough to the camera to have its name, in order (scene/legible.ts `nearNames`). */
  private nearNow(frame: Frame): Map<string, number> {
    const fit = this.fitGoal ? Math.hypot(...sub3(this.fitGoal.position, this.fitGoal.target)) : 0;
    const closer = fit / Math.max(1e-3, this.camera.position.distanceTo(this.controls.target));
    if (!(FIRST.near > 0) || !fit || closer < NEARER) return new Map();
    this.camera.updateMatrixWorld();
    const [w, h] = [this.host.clientWidth || 1, this.host.clientHeight || 1];
    const project = this.projector(this.camera);
    const e = this.camera.matrixWorld.elements;
    const perUnit = h / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
    const at = new THREE.Vector3();
    const things: NearThing[] = [];
    const see = (thing: { id: string; center: Vec3; size: Vec3 }, holds: boolean) => {
      const p = project(thing.center);
      if (!p.ok) return;
      const depth = -at.set(...thing.center).applyMatrix4(this.camera.matrixWorldInverse).z;
      // How wide it stands across the screen: its sides along the camera's right.
      things.push({ id: thing.id, px: ((Math.abs(e[0]!) * thing.size[0] + Math.abs(e[2]!) * thing.size[2]) * perUnit) / Math.max(1e-3, depth), x: p.x, y: p.y, holds });
    };
    for (const n of frame.nodes) if (n.near) see(n, false);
    for (const n of frame.nodes) for (const part of n.within ?? []) see(part, part.size[1] === 0);
    for (const c of frame.enclosures) if (c.near) see(c, true);
    const free = freeRect({ width: w, height: h, covers: this.coveredNow() });
    return new Map(nearNames(things, FIRST.near, closer, free).map((id, i) => [id, i]));
  }

  /** A page projection for a camera, in CSS pixels of the view. */
  private projector(camera: THREE.Camera): Project {
    const w = this.host.clientWidth || 1;
    const h = this.host.clientHeight || 1;
    const v = new THREE.Vector3();
    return (p) => {
      v.set(p[0], p[1], p[2]).project(camera);
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, ok: v.z > -1 && v.z < 1 };
    };
  }

  /** Whether the camera rests somewhere new since print and links were last decided. Cheap: run on every tick. */
  private legibleDue(): boolean {
    const p = this.camera.position;
    const t = this.controls.target;
    const key = `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)},${t.x.toFixed(3)},${t.y.toFixed(3)},${t.z.toFixed(3)},${this.host.clientWidth}x${this.host.clientHeight}`;
    if (key === this.legibleAt) return false;
    this.legibleAt = key;
    return true;
  }

  /**
   * Decide again, for where the camera rests: which prints are drawn and at what height, which name pins
   * stand down for a print that reads, and how wide each link is drawn. True when anything on screen changed.
   */
  private legible(): boolean {
    const before = { printed: this.printed, drawn: this.drawn, near: this.near };
    this.extras.reprint();
    this.near = this.frame ? this.nearNow(this.frame) : new Map();
    let changed = this.drawn.size !== before.drawn.size || [...this.drawn].some(([k, h]) => before.drawn.get(k) !== h);
    // Pins whose print started or stopped reading.
    const flipped = new Set<string>();
    for (const id of this.printed) if (!before.printed.has(id)) flipped.add(id);
    for (const id of before.printed) if (!this.printed.has(id)) flipped.add(id);
    for (const id of this.near.keys()) if (!before.near.has(id)) flipped.add(id);
    for (const id of before.near.keys()) if (!this.near.has(id)) flipped.add(id);
    for (const n of this.frame && (this.near.size || before.near.size) ? this.frame.nodes : []) if (n.near) this.nodes.get(n.id)!.pin.order = n.order ?? this.nearOrder(n);
    for (const id of flipped) {
      const node = this.nodes.get(id);
      if (node) this.pins.set(node.pin, node.name, this.named(id, node.label, node.pin.selected) || id === this.hoverPinned, node.glass, node.pin.selected);
      const enclosure = this.enclosures.get(`entity:${id}`);
      const drawn = this.frame?.enclosures.find((e) => e.key === `entity:${id}`);
      if (enclosure && drawn) this.pins.set(enclosure.pin, drawn.name, this.named(id, drawn.label, drawn.selected), drawn.glass, drawn.selected);
      changed = true;
    }
    if (this.nameWithin()) changed = true;
    if (this.relink()) changed = true;
    if (changed) this.pinsDue = true;
    return changed;
  }

  /**
   * The frame's prints as this view can show them: map print smaller than FIRST.floor left out (it comes back
   * as you zoom in), region titles grown to FIRST.titles at the Fit distance where they have room. Only the
   * map's own print (names on parts, areas and floors) is judged; an X-ray card's labels are drawn as given.
   * Notes which things are named by a print that reads, for their pins.
   */
  private legiblePrints(prints: Print[]): Print[] {
    const floor = FIRST.floor;
    const reads = Math.max(12, floor);
    const judging = floor > 0 || FIRST.titles > 0 || FIRST.landmarks > 0;
    this.printed = new Set();
    this.drawn = new Map();
    this.namePrints = [];
    if (!judging || !prints.length) {
      for (const p of prints) this.drawn.set(p.key, p.height);
      return prints;
    }
    this.camera.updateMatrixWorld();
    const now = this.projector(this.camera);
    const atFit = this.fitCamera ? this.projector(this.fitCamera) : null;
    const grown = new Set<string>();
    const out: Print[] = [];
    for (const print of prints) {
      const judged = judgePrint(print, now, atFit, FIRST);
      if (!judged) continue;
      let shown = judged.print;
      // A name cut short at a readable size ("EXPLORATI…") is noise, not a name: a grown title steps back down until the
      // whole name fits, and one that never does is left to its pin and to zooming in, as print too small to read is.
      if (floor > 0 && shown.names && !this.extras.namesFully(shown, shown.height)) {
        let fits: Print | null = null;
        if (judged.grown) {
          for (let k = 1; k <= 8 && !fits; k++) {
            const height = shown.height - ((shown.height - print.height) * k) / 8;
            const tried = { ...print, at: [print.at[0], print.at[1], print.at[2] + (height - print.height) / 2] as Vec3, height: +height.toFixed(3) };
            if (this.extras.namesFully(tried, tried.height)) fits = tried;
          }
        }
        if (!fits || printPx(now, fits.at, fits.height) < floor) continue;
        shown = fits;
      }
      if (shown.height > print.height + 1e-4) grown.add(shown.key);
      out.push(shown);
      this.drawn.set(shown.key, shown.height);
      if (shown.names && judged.px >= reads && shown.ref.type === "entity" && this.extras.namesFully(shown, shown.height)) this.printed.add(shown.ref.id);
    }
    // A grown title takes the room its region's second line stood in.
    const whole = wholeNames(prints, out);
    if (whole.length < out.length) for (const p of out) if (!whole.includes(p)) this.drawn.delete(p.key);
    this.namePrints = whole.filter((p) => p.names);
    if (!grown.size) return whole;
    return whole.filter((p) => {
      const crowded = p.key.endsWith(":d") && grown.has(p.key.slice(0, -2));
      if (crowded) this.drawn.delete(p.key);
      return !crowded;
    });
  }

  /**
   * How each link is drawn at this view (scene/legible.ts `linkRule`): trunks between regions widened to
   * FIRST.trace at Fit, single links there dimmed, sub-pixel links inside one area left out until you zoom
   * in. Links whose rule changed are built again, a few a frame like any other change. True if any changed.
   */
  private relink(): boolean {
    const frame = this.frame;
    const next = new Map<string, { scale: number; dim: number }>();
    if (frame && (FIRST.trace > 0 || FIRST.hairlines === "hidden") && !frame.focus) {
      this.camera.updateMatrixWorld();
      const regions = regionsOf(frame.visible);
      const scaleAt = (camera: THREE.PerspectiveCamera, at: THREE.Vector3): number => {
        const depth = at.clone().applyMatrix4(camera.matrixWorldInverse).z;
        return (this.host.clientHeight || 1) / (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1e-3, -depth);
      };
      const judge = (key: string, edge: FrameEdge, center: THREE.Vector3, ends: string[], shared = false) => {
        const width = linkWidth(edge.look.shape, Number(edge.look.params.width ?? 1), edge.bundle);
        if (width == null) return;
        const homes = new Set(ends.map((id) => regions.get(id) ?? id));
        const rule = linkRule({
          width,
          between: homes.size > 1,
          bundled: edge.bundle > 1.001 || shared,
          fitPxPerUnit: this.fitCamera ? scaleAt(this.fitCamera, center) : 0,
          nowPxPerUnit: scaleAt(this.camera, center),
          trace: FIRST.trace,
          hairlines: FIRST.hairlines,
        });
        // A link that is picked, or a selection's own, is always drawn as built.
        if ((rule.scale !== 1 || rule.dim !== 1) && !edge.selected && !edge.role) next.set(key, rule);
      };
      for (const [key, record] of this.edges) if (record.visible && Number.isFinite(record.line.points[0]!.x)) judge(`l:${key}`, record.edge, record.line.center, [record.edge.a, record.edge.b]);
      for (const [key, record] of this.trunks) {
        if (!Number.isFinite(record.line.points[0]!.x)) continue;
        judge(`t:${key}`, record.edge, record.line.center, [record.edge.a, record.edge.b], record.riders > 1);
      }
    }
    const same = (a?: { scale: number; dim: number }, b?: { scale: number; dim: number }) => (a?.scale ?? 1) === (b?.scale ?? 1) && (a?.dim ?? 1) === (b?.dim ?? 1);
    let changed = false;
    for (const key of new Set([...this.linkRules.keys(), ...next.keys()])) {
      if (same(this.linkRules.get(key), next.get(key))) continue;
      changed = true;
      const id = key.slice(2);
      const record = key.startsWith("l:") ? this.edges.get(id) : this.trunks.get(id);
      if (!record) continue;
      this.dropConnector(record);
      if (key.startsWith("l:")) this.staleEdges.add(id);
      else this.staleTrunks.add(id);
    }
    this.linkRules = next;
    if (changed) this.invalidate();
    return changed;
  }

  /** For measuring (the first-view audit): the prints drawn now, by key, with the height each is drawn at. */
  drawnPrints(): Map<string, number> {
    return new Map(this.drawn);
  }

  /** For measuring: how much wider than built a link is drawn now, 0 when it is left out. */
  linkScale(key: string): number {
    const rule = this.linkRules.get(`l:${key}`);
    return rule?.scale ?? 1;
  }

  /** Parts outlined for a panel beside the map (the matrix): its own colour, or the selection's two. */
  private pointed: { id: string; role?: "uses" | "usedBy" }[] = [];

  highlight(items: { id: string; role?: "uses" | "usedBy" }[] | null): void {
    this.pointed = items ?? [];
    this.invalidate();
  }

  private placeOutline(box: Outline, id: string | null, grow: number): void {
    const target = id ? this.boxOf(id) : null;
    if (target) box.over(target.position, target.size, grow);
    else box.visible = false;
  }

  /** The link under the pointer (or the link a hovered port belongs to) lights along its route, and its two ends get rings. */
  private placeRouteLight(): void {
    const ref = this.hoverRef;
    const record = ref?.type === "edge" ? this.edges.get(ref.id) : undefined;
    if (!record || record.glass) {
      if (this.routeLight.visible) this.routeLight.hide();
      for (const end of this.routeEnds) end.visible = false;
      return;
    }
    this.routeLight.along(ref!.id, record.line.points);
    [record.edge.a, record.edge.b].forEach((id, i) => this.placeOutline(this.routeEnds[i]!, id, 1.1));
  }

  private placeHighlight(box: THREE.LineSegments, id: string | null, grow: number, t: number): void {
    const target = id ? this.boxOf(id) : null;
    box.visible = Boolean(target);
    if (!target) return;
    box.position.copy(target.position);
    box.scale.set(target.size[0] * grow, target.size[1] * grow, target.size[2] * grow);
    const pulse = box !== this.litBox || MOTION.land === "today";
    if (t) (box.material as THREE.LineBasicMaterial).opacity = this.motion && pulse ? 0.55 + 0.45 * Math.sin(t * 4) : pulse ? 1 : 0.85;
  }

  /** The flow marker travels along the step's edge, then rests above where the step happens. */
  private placeMarker(t: number): void {
    const state = this.markerState;
    const at = state ? this.boxOf(state.at) : null;
    this.marker.visible = Boolean(state && at);
    // The comet alone carries the story (MOTION.mover "comet"): the ball stays, unseen, for the camera to ride with.
    for (const child of this.marker.children) child.visible = MOTION.mover !== "comet";
    this.landRing.visible = false;
    if (!state || !at || !this.markerLabel) this.pins.set(this.markerPin, "", false, false, false);
    if (!state || !at) return;
    const rest = this.scratchA.copy(at.position);
    rest.y += at.size[1] / 2 + 0.45;
    const edge = state.edge ? this.edges.get(state.edge) : null;
    if (state.seconds === undefined) {
      // How long the trip is, so a long one is given the time to be followed.
      let length = 0;
      if (edge) {
        const from = this.pointOn(edge, 0, this.scratchA.clone());
        const to = new THREE.Vector3();
        for (let i = 1; i <= 16; i++) {
          length += from.distanceTo(this.pointOn(edge, i / 16, to));
          from.copy(to);
        }
      }
      state.seconds = pace.travel(length);
    }
    const progress = this.motion ? Math.min(1, Math.max(0, (t - state.started) / state.seconds)) : 1;
    if (edge && progress < 1) {
      const eased = progress * progress * (3 - 2 * progress);
      state.u = eased;
      this.pointOn(edge, state.reversed ? 1 - eased : eased, this.marker.position);
    } else {
      state.u = 1;
      const after = edge && this.motion ? t - state.started - state.seconds : ARRIVE_SECONDS;
      if (after < ARRIVE_SECONDS) {
        const k = Math.max(0, after) / ARRIVE_SECONDS;
        const end = this.pointOn(edge!, state.reversed ? 0 : 1, this.scratchB);
        this.marker.position.lerpVectors(end, rest, k * k * (3 - 2 * k));
      } else this.marker.position.copy(rest);
      // Arriving (MOTION.land "ring"): a ring opens once on the roof, never wider than a small part.
      const since = t - state.started - (edge && this.motion ? state.seconds : 0);
      if (MOTION.land === "ring" && this.motion && since >= 0 && since < RING_SECONDS) {
        const k = since / RING_SECONDS;
        const radius = Math.min(Math.max(at.size[0], at.size[2]) * 0.6, 2.2) * (0.35 + 0.65 * (1 - (1 - k) * (1 - k)));
        this.landRing.visible = true;
        this.landRing.position.set(at.position.x, at.position.y + at.size[1] / 2 + 0.06, at.position.z);
        this.landRing.scale.setScalar(Math.max(0.3, radius));
        const material = this.landRing.material as THREE.MeshBasicMaterial;
        material.color.set(this.theme.tokens.warn ?? "#ffc857");
        material.opacity = 1 - k * k;
      }
    }
    // Never smaller than a readable dot, however far the camera is.
    const size = Math.max(1, this.camera.position.distanceTo(this.marker.position) * 0.045);
    this.marker.scale.setScalar(size * (this.motion ? 1 + 0.15 * Math.sin(t * 5) : 1));
    if (this.markerLabel) {
      this.markerPin.dy = 0.34 * size;
      this.pins.set(this.markerPin, this.markerLabel, true, false, false);
    }
  }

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
    this.picker.dispose();
    for (const overlay of this.overlays) overlay.dispose?.();
    this.overlays.length = 0;
    for (const key of [...this.edges.keys()]) this.removeEdge(key);
    this.store.clear();
    this.floorStore.clear();
    for (const key of [...this.trunks.keys()]) this.removeTrunk(key);
    this.forgetEdgeFinishes();
    for (const template of this.nodeTemplates.values()) disposeShared(template.source);
    this.badge?.dispose();
    for (const o of [this.selectionBox, this.hoverBox, this.routeLight, ...this.routeEnds, this.relatedBoxes]) o.dispose();
    this.marks.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labels.domElement.remove();
  }
}
