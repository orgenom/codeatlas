// Calls in flight and log sparks: the part of live data that moves.
//
//   comet  one call, drawn at its own moment. It leaves the caller as a bright
//          head with a narrowing tail, in the link's own colour, on one lane of the
//          link. It lands on the callee's pin, which flashes. The callee then
//          works for as long as the call really took (a light on its roof per
//          call it is working on), and the reply rides back. A call that failed
//          goes out like any other and comes back red, and so does every reply
//          above it in the same request. A comet is fatter when the call says
//          it carried more bytes.
//   drop   a request arriving from outside the map falls onto the station it
//          entered at; the calls it sets off start when it lands.
//   spark  one log line rising off the station it was placed on, yellow for a
//          warning and red for an error. Info lines rise faint, at most one a
//          station a tick, so a chatty service does not fog the map.
//
// Nothing here is made up: when a call starts, how long the callee holds it,
// whether the reply is red and how big it is all come from the call's span.
// Calls take milliseconds, so time is stretched for the eye (`dwell`): a hop
// starts when the hop before it lands, and a slow call waits visibly longer.
// A source that sends only sums (no single calls) is drawn as one-way comets,
// a few per link each tick, since nothing says when they returned.
//
// Comets, pin flashes and work lights are copies of one box in a single draw
// call; sparks are a second. Each copy carries the ref of the link or station
// it belongs to, so hovering a comet describes the link it is on.
import * as THREE from "three";
import type { World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import type { MarkAnchors } from "../scene/marksLayer";
import type { SceneOverlay } from "../scene/SceneView";
import { mixHex } from "../style/themes";
import type { Frame } from "../view/compose";
import { nearestVisible } from "../view/visible";
import type { CallRow, Delta } from "./model";
import { MOTION } from "../story/motion";
import { land } from "./beats";

const BOX = new THREE.BoxGeometry(1, 1, 1);
BOX.userData.shared = true;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const AHEAD = new THREE.Vector3(0, 0, 1);

/** Most calls drawn at once. Past it new requests are left out until some finish. */
export const MOST_CALLS = 500;
/** Pieces behind a comet's head. */
const TAIL = 5;
/** Lights on a roof: past this many calls in the works they turn to the warning colour. */
export const WORK_LIGHTS = 8;
const MOST_FLASHES = 160;
const MOST_SPARKS = 400;
const COPIES = MOST_CALLS * (TAIL + 1) + MOST_FLASHES + 600;
/** Scene units a second a comet covers, and the shortest and longest a leg may take. */
const SPEED = 7;
const LEG: [number, number] = [0.4, 1.3];
const DROP = 0.6;
const FLASH = 0.35;
const SPARK = 1.6;
/** A source with no single calls: comets one link may add per tick. */
const PER_LINK = 4;
/** A reply stops waiting for calls below it after this long: their spans may never arrive. */
const PATIENCE = 8;
/** Lanes a link's calls spread over, and how far apart they ride (a trace's lane pitch). */
const LANES = 3;
const LANE_PITCH = 0.073;

/**
 * Seconds on screen for a real time in milliseconds. Short calls stay brisk and
 * long ones wait visibly longer, without a ten second call holding the map still.
 */
export function dwell(ms: number | null | undefined): number {
  if (ms == null || !(ms > 0)) return 0.06;
  return Math.min(3, 0.014 * ms ** 0.85) + 0.06;
}

/** How much fatter than usual a comet is for the bytes its call carried. 1 when the span does not say. */
export function girth(bytes: number | null | undefined): number {
  if (bytes == null || !(bytes >= 0)) return 1;
  return Math.max(0.65, Math.min(2, 0.65 + 0.32 * Math.log10(Math.max(bytes, 300) / 300)));
}

type Path = { edge: string; reversed: boolean; lanes: number } | { from: string; to: string } | { drop: string } | null;

interface Call {
  id: number;
  parent: number | null;
  /** Where it was called from and where it landed, as drawn. */
  seat: string | null;
  path: Path;
  ref: DataRef;
  color: THREE.Color;
  /** Real start, in seconds, to place the calls below it. */
  start: number;
  /** Screen times: leaves (not yet known while the call above it is still on its way), lands, earliest reply, reply leaves and lands. */
  t0: number;
  land: number;
  replyAt: number;
  back0: number;
  back1: number;
  /** Seconds after the call above it lands that this one leaves, and how long the callee holds it. */
  delay: number;
  hold: number;
  /** Its leg has been timed from the length of its link. */
  timed: boolean;
  /** Calls below it that wait for it to land. */
  below: Call[];
  landed: boolean;
  replying: boolean;
  /** Calls below it that have not replied yet. */
  kids: number;
  failed: boolean;
  /** Its reply is red: it failed, or a call below it did. */
  red: boolean;
  /** Nothing says when it returned: no reply is drawn. */
  oneWay: boolean;
  size: number;
  lane: number;
}

/** The step of a story being read: its link, which way along it, and how far it has come (1 once it has landed). */
export interface StoryStep {
  edge: string | null;
  reversed: boolean;
  at: string;
  u: number;
}

/** A story's comet is this many times a live call's, so the one thing moving is easy to follow. */
const STORY_SIZE = 2.6;

interface Flash {
  call: Call;
  at: number;
  red: boolean;
}

interface Spark {
  ref: DataRef;
  at: string;
  start: number;
  size: number;
  color: THREE.Color;
}

export interface BeadColors {
  /** A call on a link whose colour is not known (a drift arc, a request from outside). */
  bead: string;
  failed: string;
  info: string;
  warn: string;
  error: string;
  /** A light on a roof and an arrival on a pin. */
  work: string;
}

export class Beads implements SceneOverlay {
  readonly object = new THREE.Group();
  /** One trace in this many is drawn, as the source said on its last tick. */
  perDot = 1;
  private readonly glow: THREE.InstancedMesh;
  private readonly solid: THREE.InstancedMesh;
  private calls = new Map<number, Call>();
  private skipped = new Set<number>();
  private flashes: Flash[] = [];
  private sparks: Spark[] = [];
  private busy = new Map<string, number>();
  private sizes = new Map<string, Vec3>();
  private linkColors = new Map<string, string>();
  private lengths = new Map<string, number>();
  private frame: Frame | null = null;
  private next = -1;
  private story: (() => StoryStep | null) | null = null;
  private storyCall: Call | null = null;
  private storyLanded = -1;
  private colors: BeadColors;
  private readonly tint: Record<"bead" | "failed" | "info" | "warn" | "error" | "work", THREE.Color>;
  private readonly matrix = new THREE.Matrix4();
  private readonly head = new THREE.Vector3();
  private readonly behind = new THREE.Vector3();
  private readonly point = new THREE.Vector3();
  private readonly other = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly side = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly turn = new THREE.Quaternion();
  private readonly identity = new THREE.Quaternion();
  private readonly shade = new THREE.Color();

  constructor(colors: BeadColors) {
    this.colors = colors;
    this.glow = new THREE.InstancedMesh(BOX, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), COPIES);
    this.solid = new THREE.InstancedMesh(BOX, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.95 }), MOST_SPARKS);
    for (const mesh of [this.glow, this.solid]) {
      mesh.frustumCulled = false;
      mesh.count = 0;
      mesh.userData.refs = [];
      this.object.add(mesh);
    }
    this.tint = { bead: new THREE.Color(), failed: new THREE.Color(), info: new THREE.Color(), warn: new THREE.Color(), error: new THREE.Color(), work: new THREE.Color() };
    this.setColors(colors);
  }

  /** Where to ask for the story step being read. It is drawn the way a live call is: a comet out, a flash, a light while it is read. */
  setStory(story: (() => StoryStep | null) | null): void {
    this.story = story;
  }

  get active(): boolean {
    return this.calls.size > 0 || this.sparks.length > 0 || this.flashes.length > 0;
  }

  /** Calls being drawn or waited on, for tests and the bar. */
  get inFlight(): number {
    return this.calls.size;
  }

  /** Calls a station is working on right now. */
  working(id: string): number {
    return this.busy.get(id) ?? 0;
  }

  setColors(colors: BeadColors): void {
    this.colors = colors;
    for (const key of Object.keys(this.tint) as (keyof typeof this.tint)[]) this.tint[key].set(colors[key]);
    for (const call of this.calls.values()) if (call.path && "edge" in call.path) call.color.set(this.colorOf(call.path.edge));
  }

  /** Remember where stations are drawn and how big, and each link's colour, for the frame being shown. */
  setFrame(frame: Frame | null): void {
    if (frame === this.frame) return;
    this.frame = frame;
    this.sizes = new Map((frame?.nodes ?? []).map((n) => [n.id, n.size]));
    this.linkColors = new Map((frame?.edges ?? []).map((e) => [e.key, String(e.look.params.color ?? this.colors.bead)]));
    this.lengths.clear();
  }

  clear(): void {
    this.calls.clear();
    this.skipped.clear();
    this.flashes = [];
    this.sparks = [];
    this.busy.clear();
  }

  private colorOf(edge: string): string {
    // The link's own colour, a little lifted so it stands off the copper it rides on.
    return mixHex(this.linkColors.get(edge) ?? this.colors.bead, "#ffffff", 0.2);
  }

  /** Turn what moved since the last tick into comets, drops and sparks. `now` is in seconds. */
  add(world: World, delta: Delta, now = performance.now() / 1000): void {
    const frame = this.frame;
    if (!frame) return;
    const byEnds = new Map<string, { key: string; reversed: boolean; lanes: number }>();
    for (const b of frame.bundles) {
      const lanes = Math.max(1, Math.min(LANES, b.rels.length));
      byEnds.set(`${b.a}|${b.b}`, { key: b.key, reversed: false, lanes });
      if (!byEnds.has(`${b.b}|${b.a}`)) byEnds.set(`${b.b}|${b.a}`, { key: b.key, reversed: true, lanes });
    }
    const seat = (id: string | null) => (id ? nearestVisible(world, frame.visible, id) : null);
    this.perDot = Math.max(1, delta.per_dot ?? 1);

    let rows: (CallRow & { oneWay?: boolean })[] = delta.calls ?? [];
    if (!delta.calls) {
      // Sums only: a few one-way comets a link, and a drop for what came from outside.
      rows = [];
      const arrived = new Set<string>();
      for (const [a, b, n, failed] of delta.edges) {
        arrived.add(b);
        const count = Math.min(PER_LINK, n);
        for (let i = 0; i < count; i++) rows.push(Object.assign([this.next--, null, a, b, Math.random() * 0.5, null, i < failed ? 1 : 0, null] as CallRow, { oneWay: true }));
      }
      for (const [id, [n, failed]] of Object.entries(delta.entities)) {
        if (arrived.has(id)) continue;
        const count = Math.min(PER_LINK, n);
        for (let i = 0; i < count; i++) rows.push(Object.assign([this.next--, null, null, id, Math.random() * 0.5, null, i < failed ? 1 : 0, null] as CallRow, { oneWay: true }));
      }
    }
    const first = rows.reduce((least, row) => Math.min(least, row[4]), Infinity);
    for (const row of [...rows].sort((x, y) => x[4] - y[4])) {
      const [id, parentId, a, b, start, ms, failed, bytes] = row;
      const parent = parentId == null ? undefined : this.calls.get(parentId);
      // A request that was left out for room is left out whole.
      if ((parentId != null && this.skipped.has(parentId)) || (!parent && this.calls.size >= MOST_CALLS)) {
        this.skipped.add(id);
        continue;
      }
      const [sa, sb] = [seat(a), seat(b)];
      let path: Path = null;
      let ref: DataRef = { type: "entity", id: sb ?? b, part: "bead" };
      if (sb && !sa && this.sizes.has(sb)) path = { drop: sb };
      else if (sa && sb && sa !== sb) {
        const belt = byEnds.get(`${sa}|${sb}`);
        path = belt ? { edge: belt.key, reversed: belt.reversed, lanes: belt.lanes } : { from: sa, to: sb };
        ref = belt ? { type: "edge", id: belt.key, part: "bead" } : { type: "live", id: `${sa}|${sb}`, part: "drift" };
      }
      // It leaves when the call above it has landed, as long after as it really did; a request from outside at its own moment in the tick.
      const waiting = parent && !parent.replying;
      const delay = waiting ? dwell((start - parent.start) * 1000) - 0.06 : 0;
      const t0 = !waiting ? now + Math.max(0, Math.min(0.5, start - first)) : parent.landed ? Math.max(now, parent.land + delay) : Infinity;
      const call: Call = {
        id,
        parent: waiting ? parent.id : null,
        seat: path ? sb : null,
        path,
        ref,
        color: new THREE.Color(path && "edge" in path ? this.colorOf(path.edge) : this.colors.bead),
        start,
        t0,
        land: Infinity,
        replyAt: Infinity,
        back0: 0,
        back1: 0,
        delay,
        hold: row.oneWay ? 0 : dwell(ms),
        timed: false,
        below: [],
        landed: false,
        replying: false,
        kids: 0,
        failed: failed > 0,
        red: failed > 0,
        oneWay: Boolean(row.oneWay) || (path != null && "drop" in path),
        size: girth(bytes),
        lane: path && "edge" in path && path.lanes > 1 ? Math.floor(Math.random() * path.lanes) - (path.lanes - 1) / 2 : 0,
      };
      if (waiting) {
        parent.kids++;
        if (!parent.landed) parent.below.push(call);
      }
      this.calls.set(id, call);
    }
    if (this.skipped.size > 4000) this.skipped.clear();

    const infoDone = new Set<string>();
    for (const line of delta.logs.slice(-120)) {
      const at = line.entity ? seat(line.entity) : null;
      if (!at || !this.sizes.has(at) || this.sparks.length >= MOST_SPARKS) continue;
      const level = line.level === "error" || line.level === "fatal" ? "error" : line.level === "warn" ? "warn" : "info";
      if (level === "info") {
        if (infoDone.has(at)) continue;
        infoDone.add(at);
      }
      this.sparks.push({ ref: { type: "entity", id: at, part: "spark" }, at, start: now + Math.random() * 0.4, size: level === "info" ? 0.06 : 0.1, color: this.tint[level] });
    }
  }

  /** Move every call on by the clock: land, work, reply, finish. Split from `place` so it can be tested without a scene. */
  advance(now: number, legOf: (call: Call) => number = (call) => (call.path && "drop" in call.path ? DROP : LEG[1])): void {
    for (const call of this.calls.values()) {
      if (!call.landed) {
        if (now < call.t0) continue;
        if (!call.timed) {
          // How long the leg takes depends on how long the link is drawn, known once it is on screen.
          call.timed = true;
          call.land = call.t0 + (call.path ? legOf(call) : 0);
          call.replyAt = call.land + call.hold;
        }
        if (now < call.land) continue;
        call.landed = true;
        // The calls below it leave from here, as long after as they really did.
        for (const next of call.below) next.t0 = Math.max(now, call.land + next.delay);
        call.below = [];
        if (call.seat) this.busy.set(call.seat, (this.busy.get(call.seat) ?? 0) + 1);
        // The part it landed on beats with it (live/beats.ts).
        if (call.seat && call.path) land(call.seat, now, call.failed);
        if (call.path && !("drop" in call.path) && this.flashes.length < MOST_FLASHES) this.flashes.push({ call, at: call.land, red: call.failed });
      }
      if (!call.replying) {
        if (now < call.replyAt || (call.kids > 0 && now < call.replyAt + PATIENCE)) continue;
        call.replying = true;
        if (call.seat) this.busy.set(call.seat, Math.max(0, (this.busy.get(call.seat) ?? 0) - 1));
        call.back0 = now;
        call.back1 = call.oneWay || !call.path ? now : now + legOf(call);
      }
      if (now < call.back1) continue;
      const parent = call.parent == null ? undefined : this.calls.get(call.parent);
      if (parent && !parent.replying) {
        parent.kids = Math.max(0, parent.kids - 1);
        if (call.red) parent.red = true;
        parent.replyAt = Math.max(parent.replyAt, now + 0.05);
      }
      this.calls.delete(call.id);
    }
    this.flashes = this.flashes.filter((f) => now < f.at + FLASH);
    this.sparks = this.sparks.filter((s) => now < s.start + SPARK);
  }

  place(_t: number, anchors: MarkAnchors, camera?: THREE.Vector3): void {
    const now = performance.now() / 1000;
    this.advance(now, (call) => this.legOf(call, anchors));
    const glow = this.glow;
    const refs: DataRef[] = [];
    let i = 0;
    const put = (color: THREE.Color, ref: DataRef) => {
      if (i >= COPIES) return;
      glow.setMatrixAt(i, this.matrix);
      glow.setColorAt(i, color);
      refs.push(ref);
      i++;
    };

    for (const call of this.calls.values()) {
      const path = call.path;
      if (!path || now < call.t0 || (call.landed && !call.replying)) continue;
      const out = !call.replying;
      const k = out ? (now - call.t0) / Math.max(0.001, call.land - call.t0) : (now - call.back0) / Math.max(0.001, call.back1 - call.back0);
      if (k < 0 || k > 1) continue;
      const base = out || !call.red ? call.color : this.tint.failed;
      const width = 0.075 * call.size;
      if ("drop" in path) {
        const node = anchors.node(path.drop);
        if (!node) continue;
        const h = (this.sizes.get(path.drop)?.[1] ?? 0.5) / 2;
        for (let j = 0; j <= TAIL; j++) {
          const fade = 1 - j / (TAIL + 1);
          this.point.copy(node).setY(node.y + h + 1.4 * (1 - k * k) + j * 0.085);
          this.matrix.compose(this.point, this.identity, this.scale.set(width * 0.7 * fade, 0.1, width * 0.7 * fade));
          put(this.lit(base, fade), call.ref);
        }
        continue;
      }
      // u runs from the caller to the callee; a reply comes back down it.
      const u = out ? k : 1 - k;
      const length = this.lengthOf(call, anchors);
      const step = ((0.075 * call.size) / Math.max(0.2, length)) * (out ? -1 : 1);
      if (!this.at(call, u, anchors, this.head)) continue;
      this.behind.copy(this.head);
      for (let j = 0; j <= TAIL; j++) {
        const fade = 1 - j / (TAIL + 1);
        const back = Math.max(0, Math.min(1, u + step * (j + 1)));
        if (!this.at(call, back, anchors, this.point)) break;
        this.dir.subVectors(this.behind, this.point);
        const gap = this.dir.length();
        if (gap < 1e-5) break; // The tail has not left the pin yet.
        this.turn.setFromUnitVectors(AHEAD, this.dir.divideScalar(gap));
        this.other.addVectors(this.behind, this.point).multiplyScalar(0.5);
        this.matrix.compose(this.other, this.turn, this.scale.set(width * (j ? fade : 1.15), j ? 0.02 : 0.035, gap * 1.5));
        put(this.lit(base, fade), call.ref);
        this.behind.copy(this.point);
      }
    }

    this.placeStory(now, anchors, camera, put);

    // A pin lights where a call lands, red when that call failed.
    for (const flash of this.flashes) {
      const k = 1 - (now - flash.at) / FLASH;
      if (k <= 0 || !this.at(flash.call, 1, anchors, this.point)) continue;
      // Bright and wide as the call lands, then closing to nothing.
      const size = 0.2 * k;
      this.matrix.compose(this.point, this.identity, this.scale.set(size, 0.03, size));
      put(this.lit(flash.red ? this.tint.failed : this.tint.work, k), flash.call.ref);
    }

    // A light on the roof for each call a station is working on.
    for (const [id, count] of this.busy) {
      if (count <= 0) continue;
      const node = anchors.node(id);
      const size = this.sizes.get(id);
      if (!node || !size) continue;
      const lights = Math.min(WORK_LIGHTS, count);
      const pitch = Math.min(0.1, (size[0] - 0.08) / WORK_LIGHTS);
      const color = count > WORK_LIGHTS ? this.tint.warn : this.tint.work;
      for (let n = 0; n < lights; n++) {
        // A row along the front of the roof, filling from the middle outwards as the count grows.
        this.point.set(node.x + pitch * (n - (lights - 1) / 2), node.y + size[1] / 2 + 0.015, node.z + size[2] / 2 - 0.07);
        this.matrix.compose(this.point, this.identity, this.scale.set(pitch * 0.7, 0.025, 0.07));
        put(color, { type: "entity", id, part: "work" });
      }
    }
    for (let j = i; j < glow.count; j++) glow.setMatrixAt(j, HIDDEN);
    glow.count = i;
    glow.userData.refs = refs;
    glow.instanceMatrix.needsUpdate = true;
    if (glow.instanceColor) glow.instanceColor.needsUpdate = true;

    const solid = this.solid;
    const sparkRefs: DataRef[] = [];
    let s = 0;
    for (const spark of this.sparks) {
      const k = (now - spark.start) / SPARK;
      const node = k < 0 ? null : anchors.node(spark.at);
      if (!node) continue;
      const size = spark.size * (1 - k * 0.6);
      this.point.copy(node).setY(node.y + (this.sizes.get(spark.at)?.[1] ?? 0.5) / 2 + 0.1 + 1.1 * k);
      solid.setMatrixAt(s, this.matrix.compose(this.point, this.identity, this.scale.set(size, size, size)));
      solid.setColorAt(s, spark.color);
      sparkRefs.push(spark.ref);
      s++;
    }
    for (let j = s; j < solid.count; j++) solid.setMatrixAt(j, HIDDEN);
    solid.count = s;
    solid.userData.refs = sparkRefs;
    solid.instanceMatrix.needsUpdate = true;
    if (solid.instanceColor) solid.instanceColor.needsUpdate = true;
  }

  /** The story step: a comet along its link while it travels, a flash as it lands, one light on the roof while it is read. */
  private placeStory(now: number, anchors: MarkAnchors, camera: THREE.Vector3 | undefined, put: (color: THREE.Color, ref: DataRef) => void): void {
    // The ball alone carries the story (MOTION.mover "ball"): no comet.
    const step = MOTION.mover === "ball" ? null : (this.story?.() ?? null);
    if (!step) {
      this.storyCall = null;
      this.storyLanded = -1;
      return;
    }
    const ref: DataRef = { type: "entity", id: step.at, part: "work" };
    let call = this.storyCall;
    const path = call?.path;
    if (!call || call.seat !== step.at || !path || !("edge" in path) || path.edge !== (step.edge ?? "") || path.reversed !== step.reversed) {
      call = this.storyCall = { seat: step.at, path: { edge: step.edge ?? "", reversed: step.reversed }, lane: 0, color: new THREE.Color(step.edge ? this.colorOf(step.edge) : this.colors.work) } as Call;
      this.storyLanded = -1;
    }
    const node = anchors.node(step.at);
    // Never thinner than can be followed from where the camera is.
    const far = camera && node ? camera.distanceTo(node) : 0;
    const size = Math.max(STORY_SIZE, far * 0.11);
    const width = 0.075 * size;
    if (step.edge && step.u < 1) {
      const length = this.lengthOf(call, anchors);
      const gapU = -width / Math.max(0.2, length);
      if (!this.at(call, step.u, anchors, this.head)) return;
      this.behind.copy(this.head);
      for (let j = 0; j <= TAIL; j++) {
        const fade = 1 - j / (TAIL + 1);
        const back = Math.max(0, step.u + gapU * (j + 1));
        if (!this.at(call, back, anchors, this.point)) break;
        this.dir.subVectors(this.behind, this.point);
        const gap = this.dir.length();
        if (gap < 1e-5) break;
        this.turn.setFromUnitVectors(AHEAD, this.dir.divideScalar(gap));
        this.other.addVectors(this.behind, this.point).multiplyScalar(0.5);
        this.matrix.compose(this.other, this.turn, this.scale.set(width * (j ? fade : 1.15), j ? 0.02 * size : 0.035 * size, gap * 1.5));
        put(this.lit(call.color, fade), ref);
        this.behind.copy(this.point);
      }
      return;
    }
    if (this.storyLanded < 0) this.storyLanded = now;
    const box = this.sizes.get(step.at);
    if (!node || !box) return;
    const top = node.y + box[1] / 2 + 0.02;
    const k = 1 - (now - this.storyLanded) / (FLASH * 2);
    if (MOTION.land === "glow") {
      // The roof takes the comet's colour while the part is read.
      this.matrix.compose(this.point.set(node.x, top, node.z), this.identity, this.scale.set(box[0] * 0.92, 0.03, box[2] * 0.92));
      put(this.lit(call.color, 0.35 + 0.35 * Math.max(0, k)), ref);
      return;
    }
    if (k > 0 && step.edge && MOTION.land === "today") {
      // The landing: a wide plate on the roof, closing to nothing.
      const plate = Math.max(box[0], box[2]) * (1 + 0.5 * k);
      this.matrix.compose(this.point.set(node.x, top, node.z), this.identity, this.scale.set(plate * k, 0.03, plate * k));
      put(this.lit(call.color, k), ref);
    }
    // Being read: one light along the front of the roof.
    const bar = Math.max(0.12, box[0] * 0.6);
    this.matrix.compose(this.point.set(node.x, top, node.z + box[2] / 2 - 0.07), this.identity, this.scale.set(bar, 0.03, Math.min(0.09, box[2] * 0.3)));
    put(this.tint.work, ref);
  }

  /** A piece's colour: nearly white at the head, the call's own colour down the tail, which also narrows. */
  private lit(base: THREE.Color, fade: number): THREE.Color {
    return this.shade.copy(base).lerp(WHITE, 0.55 * fade * fade);
  }

  private legOf(call: Call, anchors: MarkAnchors): number {
    if (!call.path || "drop" in call.path) return DROP;
    return Math.max(LEG[0], Math.min(LEG[1], this.lengthOf(call, anchors) / SPEED));
  }

  /** How long a call's way is, measured once per frame shown. */
  private lengthOf(call: Call, anchors: MarkAnchors): number {
    const path = call.path;
    if (!path || "drop" in path) return 1;
    const key = "edge" in path ? path.edge : `${path.from}|${path.to}`;
    const known = this.lengths.get(key);
    if (known != null) return known;
    let total = 0;
    const lane = call.lane;
    call.lane = 0;
    if (this.at(call, 0, anchors, this.other)) {
      for (let n = 1; n <= 24; n++) {
        if (!this.at(call, n / 24, anchors, this.point)) break;
        total += this.point.distanceTo(this.other);
        this.other.copy(this.point);
      }
    }
    call.lane = lane;
    if (total > 0) this.lengths.set(key, total);
    return total || 1;
  }

  /** Where a call is, `u` of the way from its caller to its callee. */
  private at(call: Call, u: number, anchors: MarkAnchors, target: THREE.Vector3): THREE.Vector3 | null {
    const p = call.path;
    if (!p || "drop" in p) return null;
    if ("edge" in p) {
      const t = p.reversed ? 1 - u : u;
      if (!anchors.along(p.edge, t, target)) return null;
      if (call.lane) {
        // Its lane: to one side of the link's line, the same side whichever way it is going.
        const near = t > 0.5 ? t - 0.02 : t + 0.02;
        if (anchors.along(p.edge, near, this.side)) {
          this.side.sub(target).multiplyScalar(t > 0.5 ? -1 : 1);
          const flat = Math.hypot(this.side.x, this.side.z);
          if (flat > 1e-5) {
            target.x += (-this.side.z / flat) * call.lane * LANE_PITCH;
            target.z += (this.side.x / flat) * call.lane * LANE_PITCH;
          }
        }
      }
      target.y += 0.045;
      return target;
    }
    const a = anchors.node(p.from);
    const b = anchors.node(p.to);
    if (!a || !b) return null;
    const ha = (this.sizes.get(p.from)?.[1] ?? 0) / 2;
    const hb = (this.sizes.get(p.to)?.[1] ?? 0) / 2;
    const [ay, by] = [a.y + ha, b.y + hb];
    const rise = Math.sin(u * Math.PI) * (0.6 + 0.15 * a.distanceTo(b));
    target.set(a.x + (b.x - a.x) * u, ay + (by - ay) * u + rise, a.z + (b.z - a.z) * u);
    return target;
  }

  dispose(): void {
    for (const mesh of [this.glow, this.solid]) {
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    }
  }
}

const WHITE = new THREE.Color(0xffffff);
