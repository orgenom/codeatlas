// From view state to a frame: a plain description of exactly what is on
// screen, with every position, look and emphasis decided. The scene stage only
// draws frames, so everything here can be tested without a browser.
import { xrayStyles } from "../xray/styles";
import type { World } from "../atlas/world";
import { routers, type RouteRequest, type RouteScene } from "../layout/routing";
import { bounds, strategies, type Placement, type Strategy, type Vec3 } from "../layout/types";
import { shapes, type EnclosureShape } from "../shapes";
import type { EntityLook, Look } from "../style/looks";
import { skins } from "../style/skins";
import { bundleEdges, bundleScale, detailEdges, withinBudget, type Bundle } from "./edges";
import { encode, type Encoding } from "./facets";
import { matchFilter, runTrace } from "./filter";
import { composeMarks, type FrameMark } from "./marks";
import { buildLayoutInput, shapeSize } from "./layoutInput";
import { composeLayers, type FrameExtra } from "./layers";
import { findStarts } from "./starts";
import { hasPeople } from "../story/people";
import { findTrunks, type FrameTrunk } from "./trunks";
import { feed } from "./feeds";
import type { ViewState } from "./state";
import { computeVisible, nearestVisible, type Visible } from "./visible";
import { FAMILY, farLook } from "./families";
import { dimBoards } from "./dimBoard";
import { FIRST } from "./firstView";
import { rankLandmarks, roleOf, type LandmarkFacts } from "./landmarks";
import { UI } from "../ui/uiLook";
import { railUsers, smallRails } from "./rails";
import { applyVisibility, hiddenEntities, type Inventory } from "./visibility";

export interface FrameNode {
  id: string;
  name: string;
  look: Look;
  center: Vec3;
  size: Vec3;
  /** Outside the current focus, so drawn as glass. */
  glass: boolean;
  /** Glass, but part of what is being read (the rest of an open story): drawn as glass in its own colour. */
  faint?: boolean;
  label: boolean;
  /** Has something inside that is not shown: closed children or an unloaded child atlas. */
  more: boolean;
  selected: boolean;
  /** The current flow step happens here. */
  lit: boolean;
  /** Recolour from a `tint` group whose lens is on. */
  tint: { color: string; strength: number } | null;
  /** How many things are inside, shown or not. The badge on a closed container stands for this. */
  inside: number;
  /** With a part selected: this part is one it uses, or one that uses it. Drawn as an outline in that colour. */
  role?: Related;
  /** Its place among the first view's names (view/landmarks.ts), lower first: a small screen shows only the first few. */
  order?: number;
  /** May have its name once the reader is close to it and its print does not read (scene/legible.ts `nearNames`). */
  near?: boolean;
  /** What stands inside, as a closed container shows it: named close in like any part. */
  within?: { id: string; name: string; center: Vec3; size: Vec3 }[];
  /** What it draws as from afar: its family's own part (view/families.ts). Absent: itself at every distance. */
  far?: Look;
}

/** How a part or link stands to the selected part: it is used by the selection, or it uses the selection. */
export type Related = "uses" | "usedBy";

export interface FrameEnclosure {
  key: string;
  /** An open container, or a group drawn by a lens. */
  type: "entity" | "group";
  id: string;
  name: string;
  look: Look;
  center: Vec3;
  size: Vec3;
  glass: boolean;
  label: boolean;
  selected: boolean;
  lit: boolean;
  /** How deep it is nested: 1 for something at the top. An open container's kerb is this high. */
  depth?: number;
  /** For a layer drawn as a terrace: how high its raised floor stands. Its members stand on top. */
  terrace?: number;
  /** Its place among the first view's names, lower first (see FrameNode.order). */
  order?: number;
  /** See FrameNode.near. */
  near?: boolean;
}

export interface FrameEdge {
  key: string;
  a: string;
  b: string;
  look: Look;
  directed: boolean;
  /** Thickness multiplier from bundling. */
  bundle: number;
  glass: boolean;
  /** Drawn quieter: a structural link while nothing is focused. */
  faint: boolean;
  selected: boolean;
  /** No link in the bundle cites a source, so it is drawn faint, or dashed where wires do not show their kind. */
  inferred: boolean;
  /** With a part selected: a link from it (what it uses) or into it (what uses it). Drawn in that colour. */
  role?: Related;
  /** The route the layout worked out, or null to draw the link straight between its ends. */
  path: Vec3[] | null;
  /** One of the picked thing's own links, drawn on top of merged ones. */
  detail?: boolean;
}

/** A starting point as drawn: where to begin reading the scene. */
export interface FrameStart {
  /** The visible entity the marker stands at. The real start may be inside it. */
  id: string;
  /** Flows that begin here. Empty when the start was inferred from the links. */
  flows: string[];
  glass: boolean;
  /**
   * Gets the "Start" pin. With many flows only the busiest few starts are
   * primary, or only the start of the flow being played. The rest keep a
   * quiet marker, because a scene where everything says "start" says nothing.
   */
  primary: boolean;
}

export interface FlowMarker {
  /** The flow and the step (from 1) the marker stands for. */
  flow: string;
  step: number;
  /** The edge the step arrives by, if it is drawn. */
  edge: string | null;
  /** True when the drawn edge runs the other way from the step's travel. */
  reversed: boolean;
  /** The visible thing the step happens in. */
  at: string;
  /** True when `at` stands in for something inside it that is not shown. */
  inside: boolean;
  /** The marker's caption in the scene: the step's number, and the real place it happens when that is inside `at` and so not on show. */
  label?: string;
}

export interface Frame {
  mode: Strategy["mode"];
  /** The router links are drawn with. A name in the router registry. */
  routing: string;
  /** Whether a floor grid is drawn under the scene. */
  floor: boolean;
  /** A good direction to frame the scene from, for this layout. */
  viewFrom: Vec3;
  nodes: FrameNode[];
  enclosures: FrameEnclosure[];
  edges: FrameEdge[];
  marker: FlowMarker | null;
  /** Where to start reading: where flows begin. Drawn as a marker and a "Start" pin. */
  starts: FrameStart[];
  /** Kept for callers that need to look things up: picking, dragging, search. */
  visible: Visible;
  /** Positions as drawn, after the exploded view is applied. */
  placement: Placement;
  /** Positions before the exploded view, which is what dragging and the sidecar work in. */
  layout: Placement;
  bundles: Bundle[];
  /** The links' routes are being worked out elsewhere and are not in this frame yet. A later frame has them. */
  routesPending: boolean;
  /**
   * Stretches where several routed links of one look run together, with the
   * points where each joins or leaves. Empty without a router. See view/trunks.ts.
   */
  trunks: FrameTrunk[];
  /** Notes, flows, conditions and belt ends, drawn as small marks. See view/marks.ts. */
  marks: FrameMark[];
  /** What the switched-on layers add: rungs, pillars, arcs. See view/layers.ts. */
  extras: FrameExtra[];
  /** Which facts drive height, base and colour right now, and the legend for them. */
  encoding: Encoding;
  /** Why most of the scene is glass, when it is: a flow, a selection, a trace or a filter. */
  focus: "flow" | "selection" | "trace" | "filter" | "xray" | null;
  /** How many entities the filter matched, or null with no filter. */
  matched: number | null;
  /** Info mode: every mark is drawn whatever the distance. */
  info: boolean;
  /** What the frame had before the reader's Show choices left things out. See view/visibility.ts. */
  inventory?: Inventory;
}

export interface ComposeOptions {
  seed: number;
  pinned: Map<string, Vec3>;
  /** Most name pins shown at once. */
  labelBudget?: number;
  /**
   * Remembers the last layout. Hovering and selecting change the frame but not
   * the layout, so the layout is only solved again when its inputs change.
   */
  cache?: LayoutCache;
  /**
   * Route somewhere else (a worker) and come back later. When given, and the
   * router can run there, and the scene is big enough to be worth it, links are
   * left without a path for this frame (`routesPending`), and `done` is called
   * once the routes are in the cache, so the caller can compose again.
   */
  later?: {
    can(routing: string): boolean;
    route(routing: string, requests: RouteRequest[], scene: RouteScene): Promise<(Map<string, Vec3[]> & { trunks?: FrameTrunk[] }) | null>;
    done(): void;
  };
  /** Stop once what `warm` is for has been worked out and kept. Set by `warm` only. */
  warmOnly?: boolean;
}

/** Fewer links than this are routed on the page: quick enough, and no belts appearing a moment late. */
export const ROUTE_LATER_FROM = 300;
/** Most of one picked thing's own links drawn on top of merged ones. */
export const DETAIL_LINKS = 400;

export interface LayoutCache {
  key?: string;
  layout?: Placement;
  /** Bump to force a new layout, for example after a shape is dragged. */
  version: number;
  routeKey?: string;
  routes?: Map<string, Vec3[]> | null;
  /**
   * The last few layouts and routes by key, newest last, so stepping the explode
   * slider back to a level already seen costs nothing. The version is part of
   * every key, so bumping it leaves the old entries unused until they age out.
   */
  recent?: Map<string, Placement | Map<string, Vec3[]> | FrameTrunk[] | Bundle[] | null>;
  /** Route keys already sent off to be routed elsewhere. */
  pending?: Set<string>;
  /** What was on screen last time, and for which open set, so a click does not walk the tree again. */
  seen?: { world: World; open: ReadonlySet<string>; cap: number | null; size: number; revision: number; visible: Visible; signature: string };
}

/**
 * How many of each kind of result (layouts, link bundles, route sets, trunks) are kept: enough for every
 * explode level of a deep atlas and back, with the zones zooming opened on the way. Counted per kind,
 * so a run of one kind (a pick's own links on each click) does not push the layouts out.
 */
const KEEP = 16;

/**
 * Most names info mode (hold I) shows at once. Every name is an element the page lays out, and
 * 13,000 of them held a huge map still for over a second; past a few hundred they hide each other anyway.
 */
export const INFO_NAMES = 600;

/** Which links may share a trunk: those that would be drawn alike. */
const NO_TRUNKS: FrameTrunk[] = [];
const groupOf = (e: FrameEdge) => `${e.look.shape}|${String(e.look.params.color ?? "")}|${e.inferred ? "dash" : ""}`;

/**
 * What a skin made of each look, kept while nothing it reads has changed. A
 * skin is a pure function of the look, the thing and the world, so the answer
 * for the same look object is the same object.
 */
interface Worn {
  stamp: string;
  theme: unknown;
  entity: Map<string, { from: EntityLook; to: EntityLook }>;
  edge: Map<string, { from: Look; rels: number; to: Look }>;
}
const wornByWorld = new WeakMap<World, Worn>();
function wornLooks(world: World, skin: string): Worn {
  const stamp = `${skin}|${world.revision}|${world.time}|${world.entities.size}|${world.relationships.length}|${world.docs.length}`;
  let worn = wornByWorld.get(world);
  if (!worn || worn.stamp !== stamp || worn.theme !== world.theme) {
    worn = { stamp, theme: world.theme, entity: new Map(), edge: new Map() };
    wornByWorld.set(world, worn);
  }
  return worn;
}

function recall<T extends Placement | Map<string, Vec3[]> | FrameTrunk[] | Bundle[] | null>(cache: LayoutCache | undefined, key: string, make: () => T): T {
  const recent = cache ? (cache.recent ??= new Map()) : null;
  if (recent?.has(key)) {
    const value = recent.get(key) as T;
    recent.delete(key);
    recent.set(key, value);
    return value;
  }
  const value = make();
  if (recent) {
    recent.set(key, value);
    // The oldest of the same kind goes: the part of the key before the first bar names the kind.
    const kind = key.slice(0, key.indexOf("|") + 1);
    let same = 0;
    for (const k of recent.keys()) if (k.startsWith(kind)) same++;
    for (const k of recent.keys()) {
      if (same <= KEEP) break;
      if (!k.startsWith(kind)) continue;
      recent.delete(k);
      same--;
    }
  }
  return value;
}

const GROUP_PAD = 0.3;
/** Most starts that get a "Start" pin when no flow is chosen. */
export const PRIMARY_STARTS = 3;

interface Focus {
  entities: Set<string>;
  edges: Set<string>;
  groups: Set<string>;
}

function focusOf(
  world: World,
  state: ViewState,
  visible: Visible,
  bundles: Bundle[],
): { focus: Focus | null; marker: FlowMarker | null; why?: Frame["focus"]; matched?: number } {
  const focus: Focus = { entities: new Set(), edges: new Set(), groups: new Set() };

  const flow = state.flow && world.flows.find((f) => f.id === state.flow!.id);
  if (flow && state.flow!.step > 0) {
    // Step 0 is the trigger: nothing has happened yet, so the first step is lit ahead of time.
    const step = flow.steps[Math.min(flow.steps.length, state.flow!.step) - 1]!;
    const at = nearestVisible(world, visible, step.at);
    if (at) {
      focus.entities.add(at);
      let edge: Bundle | undefined;
      if (step.via != null) edge = bundles.find((b) => b.rels.includes(step.via!));
      if (edge) {
        focus.edges.add(edge.key);
        focus.entities.add(edge.a).add(edge.b);
      }
      // The whole flow is the chapter being read: its places and links stay solid, the step itself is lit.
      for (const other of flow.steps) {
        const there = nearestVisible(world, visible, other.at);
        if (there) focus.entities.add(there);
        const link = other.via != null ? bundles.find((b) => b.rels.includes(other.via!)) : undefined;
        if (link) focus.edges.add(link.key);
      }
      return {
        focus,
        // No number on the marker: the dock says where in the story this is, once. Only a place hidden inside `at` is named.
        marker: { flow: flow.id, step: Math.min(flow.steps.length, state.flow!.step), edge: edge?.key ?? null, reversed: edge ? edge.a === at : false, at, inside: at !== step.at, label: at !== step.at ? (world.entities.get(step.at)?.raw.name ?? step.at) : undefined },
        why: "flow",
      };
    }
  }
  if (flow) {
    // On the trigger, show the whole route so the reader sees where it will go.
    for (const step of flow.steps) {
      const at = nearestVisible(world, visible, step.at);
      if (at) focus.entities.add(at);
      const edge = step.via != null ? bundles.find((b) => b.rels.includes(step.via!)) : undefined;
      if (edge) focus.edges.add(edge.key);
    }
    return { focus, marker: null, why: "flow" };
  }

  // An opened part: its neighbours are glass until it is put back (opening-up pick 8B). Its links stay
  // solid, so a gold pad's trace can still be followed to the part at the other end.
  if (state.xray && visible.has(state.xray)) {
    focus.entities.add(state.xray);
    for (const bundle of bundles) if (bundle.a === state.xray || bundle.b === state.xray) focus.edges.add(bundle.key);
    return { focus, marker: null, why: "xray" };
  }

  // A trace: everything a thing feeds, or everything that feeds it.
  if (state.trace && visible.has(state.trace.id)) {
    const reached = runTrace(bundles, state.trace);
    for (const id of reached.entities.keys()) focus.entities.add(id);
    for (const key of reached.edges) focus.edges.add(key);
    return { focus, marker: null, why: "trace" };
  }

  const selection = state.selection;
  if (selection?.type === "entity" && visible.has(selection.id)) {
    focus.entities.add(selection.id);
    for (const bundle of bundles) {
      if (bundle.a === selection.id || bundle.b === selection.id) {
        focus.edges.add(bundle.key);
        focus.entities.add(bundle.a).add(bundle.b);
      }
    }
    // A rail's links are not drawn, so picking it lights what taps it: the parts stay solid and the rest goes to glass.
    for (const user of railUsers(world, selection.id)) {
      const at = nearestVisible(world, visible, user);
      if (at) focus.entities.add(at);
    }
    return { focus, marker: null, why: "selection" };
  }
  if (selection?.type === "edge") {
    const bundle = bundles.find((b) => b.key === selection.key);
    if (bundle) {
      focus.edges.add(bundle.key);
      focus.entities.add(bundle.a).add(bundle.b);
      return { focus, marker: null, why: "selection" };
    }
  }
  if (selection?.type === "group") {
    const group = world.groups.get(selection.id);
    if (group) {
      focus.groups.add(group.id);
      for (const member of group.members) {
        const at = nearestVisible(world, visible, member);
        if (at) focus.entities.add(at);
      }
      for (const b of bundles) if (focus.entities.has(b.a) && focus.entities.has(b.b)) focus.edges.add(b.key);
      return { focus, marker: null, why: "selection" };
    }
  }

  // A filter: what matches stays solid. A closed container stands in for a match inside it.
  const matched = matchFilter(world, state.filter);
  if (matched) {
    for (const id of matched) {
      const at = nearestVisible(world, visible, id);
      if (at) focus.entities.add(at);
    }
    for (const b of bundles) if (focus.entities.has(b.a) && focus.entities.has(b.b)) focus.edges.add(b.key);
    return { focus, marker: null, why: "filter", matched: matched.size };
  }
  return { focus: null, marker: null };
}

function inside(point: Vec3, box: { center: Vec3; size: Vec3 }): boolean {
  return [0, 1, 2].every((i) => Math.abs(point[i]! - box.center[i]!) <= box.size[i]! / 2);
}

/**
 * Other words for a thing's name in the scene, such as the team's own word for it
 * when a role lens asks for plain labels. The first that gives one wins.
 */
export const sceneNames: ((world: World, id: string, state: ViewState) => string | null)[] = [];

/**
 * What a viewpoint stresses (team/lens.ts): which link kinds are drawn at full strength or quieter, and which
 * things are always named while nothing is in focus. A viewpoint never changes a link's pattern or route, a
 * shape, a size or a position (the channel budget, round 22 research, report 11 §2.10.a).
 */
export interface Emphasis {
  link(kind: string): "bright" | "dim" | null;
  named: ReadonlySet<string>;
}

/** The emphasis of the view on screen, from the first hook that gives one. */
export const emphasisHooks: ((world: World, state: ViewState) => Emphasis | null)[] = [];

export function emphasisOf(world: World, state: ViewState): Emphasis | null {
  for (const hook of emphasisHooks) {
    const found = hook(world, state);
    if (found) return found;
  }
  return null;
}

function sceneName(world: World, id: string, state: ViewState): string {
  for (const name of sceneNames) {
    const found = name(world, id, state);
    if (found) return found;
  }
  return world.entities.get(id)!.raw.name;
}

/** Whether no link in a bundle cites a source. Kept per bundle: a bundle is the same object from press to press. */
const uncited = new WeakMap<Bundle, boolean>();
function inferred(world: World, bundle: Bundle): boolean {
  let known = uncited.get(bundle);
  if (known === undefined) uncited.set(bundle, (known = bundle.rels.every((i) => !world.relationships[i]!.raw.evidence?.length)));
  return known;
}

/**
 * Work out, and keep in the cache, the first half of composing a state: what is on show, where it
 * stands and which links are drawn. Composing that state afterwards finds them done. For a change
 * nobody is waiting on (a zone opened by looking at it, app.ts), so that a huge map's recomposing
 * is spread over two frames and not held in one. Without a cache it does nothing useful.
 */
export function warm(world: World, state: ViewState, options: ComposeOptions): void {
  compose(world, state, { ...options, warmOnly: true });
}

export function compose(world: World, state: ViewState, options: ComposeOptions): Frame {
  const strategy = strategies.getOr(state.strategy, "circuit");
  // Which things are rails on a small map is the layout's call, and everything below reads it.
  smallRails(strategy.smallRails ?? 0);
  const cache = options.cache;
  // What is on screen changes only when something is opened or closed, so it and its signature are kept across clicks.
  const kept = cache?.seen;
  const seen =
    kept && kept.world === world && kept.open === state.open && kept.cap === state.tierCap && kept.size === world.entities.size && kept.revision === world.revision
      ? kept
      : (() => {
          const visible = computeVisible(world, state.open, state.tierCap);
          const signature = [...visible.values()].map((v) => `${v.id}${v.expanded ? "+" : ""}`).join(",");
          return { world, open: state.open, cap: state.tierCap, size: world.entities.size, revision: world.revision, visible, signature };
        })();
  if (cache) cache.seen = seen;
  const visible = seen.visible;
  const encoding = encode(world, state);
  // A layout may redraw things in its own idiom. The skin runs last, on looks
  // the atlas and the facets have already decided, once per entity per frame.
  const skin = skins.get(strategy.skin);
  const worn = wornLooks(world, strategy.skin ?? "");
  const dressed = new Map<string, EntityLook>();
  // Then look feeds (view/feeds.ts) set params from data that moves, such as live traffic.
  const lookOf = (id: string): EntityLook => {
    let look = dressed.get(id);
    if (look) return look;
    const entity = world.entities.get(id)!;
    look = (visible.get(id)?.expanded ? encoding.grounds.get(id) : undefined) ?? encoding.looks.get(id) ?? entity.look;
    if (skin?.entity) {
      // The same look in gives the same look out, as one object, so the scene can tell at a glance nothing changed.
      const kept = worn.entity.get(id);
      if (kept && kept.from === look) look = kept.to;
      else {
        const to = skin.entity(look, entity, world);
        worn.entity.set(id, { from: look, to });
        look = to;
      }
    }
    look = feed(look, entity, world, state);
    dressed.set(id, look);
    return look;
  };
  const groupLook = (id: string): Look => {
    const group = world.groups.get(id)!;
    return skin?.group ? skin.group(group.look, group, world) : group.look;
  };
  const key = [state.strategy, options.seed, cache?.version, encoding.layoutKey, world.entities.size, seen.signature].join("|");
  const laidOut = recall(cache, `layout|${key}`, () => strategy.layout(buildLayoutInput(world, visible, { ...options, lookOf })));
  if (cache) Object.assign(cache, { key, layout: laidOut });
  const placement = laidOut;
  // Which links are drawn depends only on what is open, so they are kept with the layout.
  const linksKey = `${key}|${world.revision}|${world.time}|${world.relationships.length}`;
  // Past the link budget, links are merged upward so their number stays bounded however far the map is opened.
  const base = recall(cache, `bundles|${linksKey}`, () => withinBudget(world, visible, bundleEdges(world, visible)));
  if (options.warmOnly) return undefined as unknown as Frame;
  // What the reader picked gets its own links back, one by one, on top of the merged ones.
  const picked = state.selection?.type === "entity" && visible.has(state.selection.id) ? state.selection.id : null;
  const bundles =
    picked && base.some((b) => b.merged)
      ? recall(cache, `detail|${linksKey}|${picked}`, () => {
          const own = detailEdges(world, visible, picked, new Set(base.map((b) => b.key))).slice(0, DETAIL_LINKS);
          return own.length ? [...base, ...own] : base;
        })
      : base;
  const { focus, marker, why, matched } = focusOf(world, state, visible, bundles);
  // A selected part's links and neighbours say which way they run: what it uses, and what uses it.
  const related = new Map<string, Related>();
  const linkRole = new Map<string, Related>();
  if (why === "selection" && state.selection?.type === "entity") {
    const at = state.selection.id;
    for (const b of bundles) {
      if (b.a === b.b) continue;
      if (b.a === at) {
        linkRole.set(b.key, "uses");
        if (!related.has(b.b)) related.set(b.b, "uses");
      } else if (b.b === at) {
        linkRole.set(b.key, "usedBy");
        if (!related.has(b.a)) related.set(b.a, "usedBy");
      }
    }
  }
  // Reading a flow under a filter (a story lends one): what the filter matches is faint, not glass.
  // So a story reads in three levels: the step lit, its chapter solid, the rest of the story faint.
  const faint = new Set<string>();
  if (why === "flow" && state.filter) {
    for (const id of matchFilter(world, state.filter) ?? []) {
      const at = nearestVisible(world, visible, id);
      if (at) faint.add(at);
    }
  }

  // A focused container keeps everything inside it solid.
  const solid = new Set(focus?.entities);
  // A filter asks about each thing by itself, so there a match does not carry what is inside it.
  if (focus && why !== "filter") {
    for (const id of focus.entities) {
      for (const d of world.descendants(id)) if (visible.has(d)) solid.add(d);
    }
  }

  // Lenses: one enclosure per group of a switched-on kind, around its members.
  const groupBoxes = new Map<string, { center: Vec3; size: Vec3 }>();
  const tints = new Map<string, { color: string; strength: number }>();
  const lensGroups = [...world.groups.values()].filter(
    (g) => state.lenses.has(g.raw.kind) || focus?.groups.has(g.id),
  );
  const memberBoxes = (groupId: string): { center: Vec3; size: Vec3 }[] => {
    const group = world.groups.get(groupId)!;
    const own = group.members
      .map((m) => nearestVisible(world, visible, m))
      .filter((id): id is string => id != null)
      .map((id) => placement.get(id)!);
    const nested = lensGroups.filter((g) => g.parent === groupId).flatMap((g) => memberBoxes(g.id));
    return [...own, ...nested];
  };
  const enclosures: FrameEnclosure[] = [];
  const lensMembers = new Set<string>();
  // Terraces: layers whose fence asks for it stand on raised floors, the top
  // layer highest, so the architecture reads as a stepped stack before anything
  // is pulled apart. Their members (and anything open inside them) stand on top.
  const terraces = terraceHeights(lensGroups.filter((g) => groupLook(g.id).shape === "fence" && groupLook(g.id).params.terrace === true));
  const raised = new Map<string, number>();
  for (const [groupId, height] of terraces) {
    for (const m of world.groups.get(groupId)!.members) {
      const id = nearestVisible(world, visible, m);
      if (!id) continue;
      for (const v of [id, ...world.descendants(id)]) if (visible.has(v)) raised.set(v, Math.max(raised.get(v) ?? 0, height));
    }
  }
  const lifted = (id: string, center: Vec3): Vec3 => {
    const by = raised.get(id);
    return by ? [center[0], center[1] + by, center[2]] : center;
  };
  for (const group of lensGroups) {
    const look = groupLook(group.id);
    const shape = shapes.get(look.shape) as EnclosureShape | undefined;
    const members = group.members
      .map((m) => nearestVisible(world, visible, m))
      .filter((id): id is string => id != null);
    for (const m of members) lensMembers.add(m);
    if (shape?.tints) {
      const color = String(look.params.color ?? "#888888");
      const strength = Number(look.params.strength ?? 0.5);
      for (const m of members) tints.set(m, { color, strength });
      continue;
    }
    const boxes = memberBoxes(group.id);
    if (!boxes.length) continue;
    const [min, max] = bounds(boxes);
    // Nested groups get a little more room each level, so their walls do not coincide.
    let depth = 0;
    for (let p = group.parent; p; p = world.groups.get(p)?.parent ?? null) depth++;
    const pad = GROUP_PAD + lensGroups.filter((g) => g.parent === group.id).length * 0.25 - depth * 0.05;
    const box = {
      center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2] as Vec3,
      size: [max[0] - min[0] + pad * 2, max[1] - min[1] + pad * 2, max[2] - min[2] + pad * 2] as Vec3,
    };
    groupBoxes.set(group.id, box);
    const terrace = terraces.get(group.id);
    enclosures.push({
      ...(terrace !== undefined ? { terrace } : {}),
      key: `group:${group.id}`,
      type: "group",
      id: group.id,
      name: group.raw.name,
      look,
      ...box,
      glass: Boolean(focus) && !focus!.groups.has(group.id),
      label: state.labels !== "off" && look.params.label !== "never",
      selected: state.selection?.type === "group" && state.selection.id === group.id,
      lit: false,
    });
  }
  // A lens also quiets whatever else its enclosures happen to catch.
  const caught = (id: string, center: Vec3) =>
    !focus && groupBoxes.size > 0 && !lensMembers.has(id) && [...groupBoxes.values()].some((b) => inside(center, b));

  const selectedId = state.selection?.type === "entity" ? state.selection.id : null;
  const nodes: FrameNode[] = [];
  // Every container that holds something solid, found once, not asked per container.
  const holdsSolid = new Set<string>();
  if (focus) for (const id of solid) for (let at = world.entities.get(id)?.parent; at && !holdsSolid.has(at); at = world.entities.get(at)?.parent) holdsSolid.add(at);
  for (const v of visible.values()) {
    const entity = world.entities.get(v.id)!;
    const placed = placement.get(v.id)!;
    // Shown at an earlier date, what did not exist yet is glass. An X-rayed station is glass so its floors read.
    const isGlass = (focus ? !solid.has(v.id) : caught(v.id, placed.center)) || world.unborn(v.id) || state.xray === v.id;
    if (v.expanded) {
      // A lone root wraps everything, so drawing it would only add a box around the scene.
      if (v.parent === null && world.roots.length === 1 && !strategy.frameRoot) continue;
      enclosures.push({
        key: `entity:${v.id}`,
        type: "entity",
        id: v.id,
        name: sceneName(world, entity.id, state),
        look: lookOf(v.id).expanded,
        center: lifted(v.id, placed.center),
        size: placed.size,
        depth: world.depth(v.id) + 1,
        glass: focus ? !solid.has(v.id) && !holdsSolid.has(v.id) : false,
        label: false, // Decided below, with a budget.
        selected: selectedId === v.id,
        lit: marker?.at === v.id,
      });
      continue;
    }
    // At an earlier date heights follow the numbers of that date. The layout is
    // kept, so the map holds still while it grows and shrinks in place.
    let [center, size] = [lifted(v.id, placed.center), placed.size];
    if (world.time != null) {
      const now = shapeSize(world, v.id, lookOf(v.id));
      if (Math.abs(now[1] - size[1]) > 1e-3) {
        const floor = center[1] - size[1] / 2;
        size = [size[0], now[1], size[2]];
        center = [center[0], floor + now[1] / 2, center[2]];
      }
    }
    const look = lookOf(v.id);
    const far = FAMILY.twoLevel ? farLook(world, v.id, look, strategy.skin) : null;
    nodes.push({
      id: v.id,
      name: sceneName(world, entity.id, state),
      look,
      ...(far ? { far } : {}),
      center,
      size,
      glass: isGlass,
      faint: isGlass && faint.has(v.id),
      label: false,
      more: entity.children.length > 0 || (Boolean(entity.raw.child_atlas) && !world.loadedChildren.has(v.id)),
      selected: selectedId === v.id,
      lit: marker?.at === v.id,
      tint: tints.get(v.id) ?? null,
      inside: world.inside(v.id),
      ...(related.has(v.id) ? { role: related.get(v.id) } : {}),
    });
  }

  // Name pins. The scene shows almost no text until asked, so pins are budgeted
  // and the most important things win.
  // Info mode names everything at once, for as long as the key is held: up to `INFO_NAMES`, most important first.
  const budget = state.info ? INFO_NAMES : (options.labelBudget ?? (state.labels === "more" ? 48 : 12));
  const importance = (id: string) => Number(world.entities.get(id)?.raw.layout?.importance ?? 0.5);
  const hidden = hiddenEntities(world, state);
  // With nothing in focus, a few landmarks ranked from facts are named, in place of the most important dozen (view/landmarks.ts).
  // A thing that prints its own name (`label: "print"`) may be one: the scene drops its pin while the print reads.
  const landmarks = !focus && !state.info && state.labels === "few" && FIRST.landmarks > 0 ? landmarksOf(world, nodes, enclosures, bundles, hidden) : null;
  const emphasis = emphasisOf(world, state);
  if (state.labels !== "off" || state.info) {
    const wants = (n: FrameNode): number => {
      if (hidden?.(n.id)) return -1;
      // What the viewpoint asks about is named first while nothing is in focus.
      if (!focus && !state.info && emphasis?.named.has(n.id) && n.look.params.label !== "never") return 1.75;
      // Pulled apart by a layout's own X-ray, a thing is named on what is drawn: a tag would lie over it.
      if (n.id === state.xray && xrayStyles.get(state.strategy)) return -1;
      if (n.selected || n.lit) return 3;
      if (focus?.entities.has(n.id)) return 2;
      if (n.look.params.label === "never" && !state.info) return -1;
      if (landmarks) return landmarks.has(n.id) ? 1 + 0.5 / (1 + landmarks.get(n.id)!) : -1;
      if (n.look.params.label === "print" && !state.info) return -1;
      if (n.look.params.label === "always") return 1;
      // With nothing in focus, the most important things are named so the scene is not anonymous.
      return focus && !state.info ? -1 : 0.5;
    };
    nodes
      .map((n) => ({ n, rank: wants(n) }))
      .filter((x) => x.rank > 0)
      .sort((x, y) => y.rank - x.rank || importance(y.n.id) - importance(x.n.id))
      .slice(0, budget)
      .forEach((x) => (x.n.label = true));
    // Open containers are landmarks: the shallowest ones are named so the reader can orient.
    // One that prints its own title keeps a pin for when the print is too small to read (the scene decides).
    // With the header on, a region named like the atlas is named there already (view/firstView.ts).
    const title = FIRST.header !== "title" ? String((world.root?.atlas.meta as { title?: string } | undefined)?.title ?? "").toLowerCase() : "";
    const containers = enclosures.filter((e) => e.type === "entity" && e.look.params.label !== "never" && !(title && e.name.toLowerCase() === title && !e.selected));
    const depthOf = (id: string) => visible.get(id)?.depth ?? 0;
    containers
      .sort((a, b) => depthOf(a.id) - depthOf(b.id) || importance(b.id) - importance(a.id))
      .slice(0, state.info ? INFO_NAMES : state.labels === "more" ? 24 : 8)
      .forEach((e, i) => {
        e.label = !e.glass || e.selected;
        // Regions and landmarks take turns in the first view's order, so a small screen keeps some of each.
        if (landmarks && e.label) e.order = 2 * i;
      });
    for (const e of containers) if (e.selected || e.lit) e.label = true;
    if (emphasis && !focus) for (const e of enclosures) if (e.type === "entity" && !e.glass && emphasis.named.has(e.id) && e.look.params.label !== "never") e.label = true;
    // An open datastore or outside area that is a landmark is named whatever its depth.
    if (landmarks) {
      for (const e of enclosures) {
        if (e.type !== "entity" || !landmarks.has(e.id) || e.look.params.label === "never" || e.glass) continue;
        e.label = true;
        e.order = Math.min(e.order ?? Infinity, 2 * landmarks.get(e.id)! + 1);
      }
      for (const n of nodes) if (n.label && landmarks.has(n.id) && !n.selected && !n.lit) n.order = 2 * landmarks.get(n.id)! + 1;
    }
  }

  const selectedEdge = state.selection?.type === "edge" ? state.selection.key : null;
  const edgeLook = (bundle: Bundle): Look => {
    const kept = worn.edge.get(bundle.key);
    if (kept && kept.from === bundle.look && kept.rels === bundle.rels.length) return kept.to;
    const to = skin!.edge!(bundle.look, bundle, world);
    worn.edge.set(bundle.key, { from: bundle.look, rels: bundle.rels.length, to });
    return to;
  };
  const edges: FrameEdge[] = [];
  for (const bundle of bundles) {
    const inFocus = focus?.edges.has(bundle.key) ?? false;
    if (state.edges === "focus" && !inFocus) continue;
    const stress = focus ? null : (emphasis?.link(bundle.kind) ?? null);
    // UI knob `dim` (ui/uiLook.ts). `hide` drops what a viewpoint dims, which breaks the channel budget's
    // "same link pattern"; it is on the tuner to compare, not suggested.
    if (stress === "dim" && UI.dim === "hide") continue;
    const dimGlass = stress === "dim" && UI.dim === "glass";
    // `rest`: under a viewpoint that stresses something, every link it does not stress is quieter too.
    const dimFaint = (stress === "dim" && UI.dim !== "off" && UI.dim !== "glass") || (UI.dim === "rest" && emphasis != null && !focus && stress !== "bright");
    edges.push({
      key: bundle.key,
      a: bundle.a,
      b: bundle.b,
      look: skin?.edge ? edgeLook(bundle) : bundle.look,
      directed: bundle.directed,
      bundle: bundleScale(bundle.rels.length),
      glass: (Boolean(focus) && !inFocus) || dimGlass,
      faint: !focus && stress !== "bright" && (bundle.look.shape === "line" || dimFaint),
      selected: selectedEdge === bundle.key,
      inferred: inferred(world, bundle),
      ...(linkRole.has(bundle.key) ? { role: linkRole.get(bundle.key) } : {}),
      path: null,
      detail: bundle.detail,
    });
  }

  // A lighthouse's beam points down the first belt it feeds (shape review round 8).
  for (const node of nodes) {
    if (node.look.shape !== "beacon" || node.look.params.heading != null) continue;
    const feeds = edges.find((e) => e.a === node.id && e.b !== node.id);
    const to = feeds && placement.get(feeds.b)?.center;
    if (!to) continue;
    const heading = +Math.atan2(to[2] - node.center[2], to[0] - node.center[0]).toFixed(2);
    node.look = { ...node.look, params: { ...node.look.params, heading } };
  }

  // Info mode puts the measured value beside each name, so the numbers can be read off the scene.
  if (state.info) {
    for (const node of nodes) {
      const height = encoding.channels(node.id).find((c) => c.channel === "height");
      if (height) node.name = `${node.name} · ${height.value}`;
    }
  }

  // Routes. Like the layout they depend only on where things are, so they are
  // worked out again only when something moved or a link appeared.
  // A picked thing's own links are routed apart from the rest, so a click never sends the whole map back to the router.
  const routing = strategy.routing ?? "direct";
  const later = options.later;
  let routesPending = false;
  const routeSet = (list: FrameEdge[], share: boolean): FrameTrunk[] => {
    if (!list.length) return NO_TRUNKS;
    const rules = strategy.routeRules;
    const routeKey = [key, state.lenses.size, [...terraces.values()].join(","), rules ? JSON.stringify(rules) : "", list.map((e) => e.key).join(",")].join("#");
    const job = (): [RouteRequest[], RouteScene] => {
      const box = (b: { id: string; center: Vec3; size: Vec3 }) => ({ id: b.id, center: b.center, size: b.size });
      return [
        // Links that look alike may share a trunk.
        list.map((e) => ({ key: e.key, a: e.a, b: e.b, group: groupOf(e) })),
        {
          stations: nodes.map(box),
          floors: enclosures
            .filter((e) => e.type === "entity")
            .map((e) => ({ ...box(e), plate: typeof e.look.params.thickness === "number" ? e.look.params.thickness : undefined })),
          ...(rules ? { rules } : {}),
        },
      ];
    };
    const known = cache?.recent?.has(`routes|${routeKey}`);
    let routes: Map<string, Vec3[]> | null;
    // A few links on a big map still go to the worker: building the router's grid is what costs.
    const big = list.length >= ROUTE_LATER_FROM || (!share && nodes.length >= ROUTE_LATER_FROM);
    if (!known && cache && later && routing !== "direct" && big && later.can(routing)) {
      // Big scene, router can run elsewhere: draw this frame without belts, and ask.
      routesPending = true;
      routes = null;
      const pending = (cache.pending ??= new Set());
      if (!pending.has(routeKey)) {
        pending.add(routeKey);
        void later.route(routing, ...job()).then((found) => {
          pending.delete(routeKey);
          recall(cache, `routes|${routeKey}`, () => found);
          // The worker found the shared stretches as well, so the page does not have to.
          if (found?.trunks) recall(cache, `trunks|${routeKey}`, () => found.trunks!);
          later.done();
        });
      }
    } else {
      routes = recall(cache, `routes|${routeKey}`, () => routers.getOr(routing, "direct")(...job()));
      if (cache && share) Object.assign(cache, { routeKey, routes });
    }
    if (!routes) return NO_TRUNKS;
    const found = routes;
    for (const edge of list) edge.path = found.get(edge.key) ?? null;
    // Trunks depend only on the routes, so they are kept with them.
    return share ? recall(cache, `trunks|${routeKey}`, () => findTrunks(list.map((e) => ({ key: e.key, group: groupOf(e), path: found.get(e.key) ?? null })))) : NO_TRUNKS;
  };
  // Routes. Like the layout they depend only on where things are, so they are
  // worked out again only when something moved or a link appeared.
  const own = edges.filter((e) => e.detail);
  const trunks = routeSet(own.length ? edges.filter((e) => !e.detail) : edges, true);
  routeSet(own, false);

  // Starting points, lifted to what is visible. Two flows that begin inside the same closed container share one marker.
  const starts = new Map<string, FrameStart>();
  for (const start of findStarts(world)) {
    const id = nearestVisible(world, visible, start.id);
    if (!id) continue;
    const glass = nodes.find((n) => n.id === id)?.glass ?? enclosures.find((e) => e.type === "entity" && e.id === id)?.glass ?? false;
    const existing = starts.get(id);
    if (existing) existing.flows.push(...start.flows);
    else starts.set(id, { id, flows: [...start.flows], glass, primary: false });
  }
  const playing = state.flow && world.flows.find((f) => f.id === state.flow!.id);
  if (playing) {
    const at = playing.steps[0] && nearestVisible(world, visible, playing.steps[0].at);
    for (const start of starts.values()) start.primary = start.id === at;
  } else {
    // By the flows that begin there (today), or by how important the atlas says the place is, then its flows: on a kernel-scale
    // map most starts are inferred (no flows), and flow counts picked arbitrary files.
    const byImportance = FIRST.starts === "important";
    [...starts.values()]
      .sort((a, b) => (byImportance ? importance(b.id) - importance(a.id) : 0) || b.flows.length - a.flows.length || (byImportance ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0) : 0))
      .slice(0, PRIMARY_STARTS)
      .forEach((start) => (start.primary = true));
  }
  // Where the atlas draws its users, they are the one place reading starts: no marker is scattered over the map.
  if (hasPeople(world)) starts.clear();
  // A start is a landmark, so it is always named.
  if (state.labels !== "off") for (const node of nodes) if (starts.get(node.id)?.primary && node.id !== state.xray) node.label = true;

  const marks = composeMarks({
    world,
    visible,
    stations: nodes,
    belts: edges.map((e) => ({ key: e.key, glass: e.glass, color: String(e.look.params.color ?? "#888888"), bundle: e.bundle, shape: e.look.shape, params: e.look.params, length: pathLength(e.path) })),
    bundles,
    flow: state.flow?.id ?? null,
  });

  strategy.fit?.({ nodes, enclosures, edges, routed: !routesPending });

  // Layers: the optional things drawn over the map.
  const boxes = new Map<string, { center: Vec3; size: Vec3; glass: boolean; station: boolean; params?: Look["params"] }>();
  // An enclosure hands on its params as drawn (after the skin's fit, such as a board's cut), for print that must agree with it.
  for (const e of enclosures) if (e.type === "entity") boxes.set(e.id, { center: e.center, size: e.size, glass: e.glass, station: false, params: e.look.params });
  for (const n of nodes) boxes.set(n.id, { center: n.center, size: n.size, glass: n.glass, station: true });
  const layered = composeLayers({ world, state, visible, placement, bundles, boxes, solid: focus ? solid : null, tokens: world.theme.tokens, lookOf, nameOf: (id) => sceneName(world, id, state), starts: [...starts.values()] });
  // A layer that draws a start itself (the story walker) takes it over, so the scene draws no marker there.
  for (const extra of layered.extras) if (extra.ref.type === "start" && !extra.ref.flow) starts.delete(extra.ref.id);
  // A name tag would lie over an X-ray's tray: things standing under it go unnamed while it is open.
  const tray = state.xray ? layered.extras.find((e) => e.kind === "box" && e.key === `xray:${state.xray}:tray`) : undefined;
  if (tray?.kind === "box") {
    for (const node of nodes) {
      if (node.selected || !node.label) continue;
      if (Math.abs(node.center[0] - tray.center[0]) < tray.size[0] / 2 && Math.abs(node.center[2] - tray.center[2]) < tray.size[2] / 2 && node.center[1] < tray.center[1]) node.label = false;
    }
    // Nor do the areas it is in: their tags stand at the card's height, and the path at the top of the window names them.
    for (let up = world.entities.get(state.xray!)?.parent; up; up = world.entities.get(up)?.parent) {
      const area = enclosures.find((e) => e.id === up);
      if (area) area.label = false;
    }
  }
  // Closer in than Fit, what is wide enough to wonder about has its name: the scene decides which, by where the camera is.
  if (FIRST.near > 0 && state.labels !== "off" && !state.info && !state.flow && !state.xray) {
    for (const n of nodes) {
      if (n.glass || hidden?.(n.id)) continue;
      if (n.look.params.label !== "never") n.near = true;
      const items = n.more ? skin?.inside?.(n.look, world.entities.get(n.id)!, world) : null;
      if (!items?.length) continue;
      const [x, y, z] = n.center;
      n.within = items.flatMap((i) => (i.id && world.entities.has(i.id) && !hidden?.(i.id) ? [{ id: i.id, name: sceneName(world, i.id, state), center: [x + i.x, y + n.size[1] / 2, z + i.z] as Vec3, size: [i.w, i.h, i.d] as Vec3 }] : []));
    }
    for (const e of enclosures) if (e.type === "entity" && !e.glass && e.look.params.label !== "never" && !hidden?.(e.id)) e.near = true;
  }
  // A layer that draws the real thing (live calls) asks for the stand-ins to step aside.
  if (layered.mutes.length) {
    const muted = new Set(layered.mutes);
    let kept = 0;
    for (const mark of marks) if (!muted.has(mark.kind)) marks[kept++] = mark;
    marks.length = kept;
  }
  marks.push(...layered.marks);
  // A layer's belt colour (health) goes on the rails only, where a belt has
  // them, so the belt, its loads and its crates keep the kind's colour and
  // traffic and health read together. A belt without rails takes it whole.
  for (const edge of edges) {
    const rail = layered.edges.get(edge.key);
    if (rail) edge.look = { ...edge.look, params: { ...edge.look.params, rail } };
  }

  // A part is selected: the boards under everything it has nothing to do with step back too.
  if (focus && why !== "flow" && why !== "filter") dimBoards(enclosures, solid, world.theme.dark);

  return applyVisibility(world, state, { routesPending, trunks, extras: layered.extras, marks, encoding, info: state.info, focus: focus ? (why ?? null) : null, matched: matched ?? null, mode: strategy.mode, starts: [...starts.values()], routing: strategy.routing ?? "direct", floor: Boolean(strategy.floor), viewFrom: strategy.viewFrom, nodes, enclosures, edges, marker, visible, placement, layout: laidOut, bundles });
}

/**
 * The landmarks on screen (view/landmarks.ts), each with its place in the ranking: the parts, and the
 * open containers that are themselves a datastore, an outside service, a person or an entry. Other open
 * containers are regions, named by their titles.
 */
function landmarksOf(world: World, nodes: FrameNode[], enclosures: FrameEnclosure[], bundles: Bundle[], hidden: ((id: string) => boolean) | null): Map<string, number> {
  const degree = new Map<string, number>();
  for (const b of bundles) {
    if (b.a === b.b) continue;
    degree.set(b.a, (degree.get(b.a) ?? 0) + 1);
    degree.set(b.b, (degree.get(b.b) ?? 0) + 1);
  }
  const facts: LandmarkFacts[] = [];
  const add = (id: string, size: Vec3, label: unknown, needsRole: boolean) => {
    const raw = world.entities.get(id)?.raw;
    if (!raw || label === "never" || hidden?.(id)) return;
    const fact: LandmarkFacts = { id, kind: raw.kind, tags: raw.tags ?? [], importance: Number(raw.layout?.importance ?? 0.5), area: size[0] * size[2], degree: degree.get(id) ?? 0 };
    if (needsRole && !roleOf(fact)) return;
    facts.push(fact);
  };
  for (const n of nodes) if (!n.glass) add(n.id, n.size, n.look.params.label, false);
  for (const e of enclosures) if (e.type === "entity" && !e.glass) add(e.id, e.size, e.look.params.label, true);
  return new Map(rankLandmarks(facts, FIRST.landmarks).map((id, i) => [id, i]));
}

/** How long a routed belt is, or undefined for a link drawn straight between its ends. */
function pathLength(path: Vec3[] | null): number | undefined {
  if (!path) return undefined;
  const known = lengths.get(path);
  if (known !== undefined) return known;
  let total = 0;
  for (let i = 1; i < path.length; i++) total += Math.hypot(path[i]![0] - path[i - 1]![0], path[i]![1] - path[i - 1]![1], path[i]![2] - path[i - 1]![2]);
  lengths.set(path, total);
  return total;
}
/** Routes are kept between frames, so their lengths are too. */
const lengths = new WeakMap<Vec3[], number>();

/** Raised floor per step of a terrace, and the lowest terrace's own height. */
export const TERRACE = { base: 0.1, step: 0.22 };

/**
 * How high each layer's terrace stands. Sibling layers are ranked by their
 * `order` (1 first), then name; the first stands highest, as a stack of layers
 * is drawn with the top one first.
 */
function terraceHeights(groups: { id: string; parent: string | null; raw: { order?: number | null; name: string } }[]): Map<string, number> {
  const out = new Map<string, number>();
  const byParent = new Map<string | null, typeof groups>();
  for (const g of groups) byParent.set(g.parent, [...(byParent.get(g.parent) ?? []), g]);
  for (const siblings of byParent.values()) {
    const ranked = [...siblings].sort((a, b) => (a.raw.order ?? Infinity) - (b.raw.order ?? Infinity) || a.raw.name.localeCompare(b.raw.name));
    ranked.forEach((g, i) => out.set(g.id, TERRACE.base + TERRACE.step * (ranked.length - 1 - i)));
  }
  return out;
}
