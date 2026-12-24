// A story on the map: the marker that travels each step's link and rests where the step happens, and the camera that
// goes with it. A chapter opens with one shot of its places, then the camera slides along at one height.
import * as THREE from "three";
import { type Stage, type EdgeRecord, v3 } from "./stage";
import type { Vec3 } from "../layout/types";
import type { Frame } from "../view/compose";
import { pace } from "../story/pace";
import type { StoryCue } from "../story/motion";
import { exempt } from "./dataref";
import { FIT, frameBox, fullest } from "./framing";

/** The flow marker's trip: the link it travels, when it set off, how long it takes and how far it has come. */
interface MarkerState {
  edge: string | null;
  reversed: boolean;
  at: string;
  started: number;
  seconds?: number;
  u?: number;
}

/** Seconds the landing ring takes to open and fade. */
const RING_SECONDS = 0.7;

/** The wire often ends at a part's edge, away from where the marker rests: it eases the rest of the way, never snaps. */
const ARRIVE_SECONDS = 0.6;

/** Seconds a framing move of the camera takes. */
const CAMERA_SECONDS = 0.8;

/** Seconds the camera takes to come down from the wide shot into riding with the marker. */
const RIDE_BLEND_SECONDS = 0.7;

export class StoryRide {
  /** Where the story is on the map: the comet that is seen is the beads layer's, and the camera rides with this. */
  private readonly marker = new THREE.Vector3();
  /** `started` may lie a moment ahead, while the camera gets to where the trip begins. `seconds` is how long the trip takes, known once the belt is. */
  private state: MarkerState | null = null;
  /** While set, the camera rides along with the flow marker at this distance, from this side. */
  chase: {
    distance: number;
    direction: THREE.Vector3;
    /** Where the camera was when the ride began, so it eases out of the wide shot. */
    blend: { position: THREE.Vector3; target: THREE.Vector3; started: number } | null;
    /** Where the step lands and how close the camera ends up. */
    dest: THREE.Vector3;
    settle: number;
  } | null = null;
  /** The direction the reader looks from while a story is followed. */
  followDirection: THREE.Vector3 | null = null;
  /** What the Stories dock said about the stop it shows next (story/motion.ts). Read once, by the next framing of a step. */
  private cue: StoryCue | null = null;
  /** How far back the camera rides in a chapter. */
  private glideDistance: number | null = null;
  /** A ring that opens once on the roof where the marker lands. */
  readonly landRing = exempt(new THREE.Mesh(new THREE.RingGeometry(0.78, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, side: THREE.DoubleSide, forceSinglePass: true })), "flow-highlight");

  constructor(private readonly stage: Stage) {
    this.landRing.visible = false;
    this.landRing.renderOrder = 8;
  }

  /** A story's step is being shown. */
  get telling(): boolean {
    return this.state !== null;
  }

  /** The step a frame shows: a new one sets the marker off. */
  sync(frame: Frame): void {
    const marker = frame.marker;
    if (!marker) {
      this.state = null;
      this.chase = null;
    } else if (!this.state || this.state.at !== marker.at || this.state.edge !== marker.edge) {
      this.state = { ...marker, started: this.stage.clock.getElapsedTime() };
    }
  }

  /** Ride along with the marker, once the camera has reached where the trip begins. True when the camera moved. */
  along(t: number): boolean {
    const [state, chase] = [this.state, this.chase];
    if (!chase || this.stage.trips.cameraMove) return false;
    if (!state) this.chase = null;
    if (!state || t < state.started) return false;
    // Ease out of the wide shot into the ride, so the camera never jumps.
    chase.blend ??= { position: this.stage.camera.position.clone(), target: this.stage.controls.target.clone(), started: t };
    const k = Math.min(1, (t - chase.blend.started) / RIDE_BLEND_SECONDS);
    const s = k * k * (3 - 2 * k);
    const view = this.stage.trips.aim(this.marker, chase.direction, chase.distance);
    this.stage.controls.setView(view.position.lerpVectors(chase.blend.position, view.position.clone(), s), view.target.lerpVectors(chase.blend.target, view.target.clone(), s));
    if (t - state.started >= (state.seconds ?? 0) + ARRIVE_SECONDS + 0.1) {
      // Settle: end close on the place the step happens.
      this.chase = null;
      const rest = this.stage.trips.aim(chase.dest, chase.direction, chase.settle);
      this.stage.trips.moveCamera(rest.position, rest.target, true, "straight");
    }
    return true;
  }

  /** The reader took the camera: stop moving it for them. */
  letGo(): void {
    this.chase = null;
    this.followDirection = null;
  }

  /**
   * Follow a flow step. A chapter opens with one shot of all its places; inside it the camera slides along with
   * the marker at one height, and never pulls out for a hop. A step with no link to travel (the first one, or two
   * steps in one place) is slid to. With motion off, a step is framed where it happens.
   */
  followStep(at: string, edgeKey: string | null, ends: string[]): void {
    const cue = this.takeCue();
    const dest = this.stage.parts.nodes.get(at) ?? this.stage.parts.enclosures.get(`entity:${at}`);
    if (!dest) return;
    const state = this.state;
    const edge = (edgeKey ? this.stage.links.edges.get(edgeKey) : null) ?? null;
    this.chase = null;
    const now = this.stage.clock.getElapsedTime();
    if (state && cue?.delay) state.started = now + cue.delay;
    if (cue?.hold) return;
    if (this.stage.motion) this.glide(at, dest, edge, state, cue, now);
    else this.stage.trips.frameThings(edge ? [at, ...ends] : [at], edge ? 2 : 1.7);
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
      const record = this.stage.parts.nodes.get(id) ?? this.stage.parts.enclosures.get(`entity:${id}`);
      if (!record) continue;
      const half = v3(record.size).multiplyScalar(0.5);
      box.expandByPoint(record.target.clone().sub(half)).expandByPoint(record.target.clone().add(half));
      for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) points.push([record.target.x + half.x * x, record.target.y + half.y * y, record.target.z + half.z * z]);
    }
    if (box.isEmpty()) return null;
    const covers = { ...this.stage.covers() };
    covers.bottom = Math.max(covers.bottom, this.stage.trips.insetBottom);
    const direction = this.followDirection ?? this.stage.camera.position.clone().sub(this.stage.controls.target).normalize();
    const request = { lo: box.min.toArray() as Vec3, hi: box.max.toArray() as Vec3, direction: direction.toArray() as Vec3, fov: this.stage.camera.fov, width: this.stage.host.clientWidth, height: this.stage.host.clientHeight, covers, margin: 0.08 * room, ...(steepest ? { points } : {}) };
    // Only on a map laid on the floor: a floating one is not flat, so looking down on it gains nothing.
    const view = frameBox(steepest > FIT.tilt && this.stage.mode === "ground" ? { ...request, direction: fullest(request, FIT.tilt, steepest) } : request);
    this.stage.trips.moveCamera(v3(view.position), v3(view.target), true, "straight");
    return v3(view.position).distanceTo(v3(view.target));
  }

  /** One shot of the chapter when it starts, then the camera slides along with the marker at one height. */
  private glide(at: string, dest: { target: THREE.Vector3; size: Vec3 }, edge: EdgeRecord | null, state: MarkerState | null, cue: StoryCue | null, now: number): void {
    if (!this.followDirection) this.followDirection = this.stage.camera.position.clone().sub(this.stage.controls.target).normalize();
    const direction = this.followDirection.clone();
    let wait = 0;
    if (cue?.chapter && cue.places?.length) {
      const far = this.chapterShot(cue.places);
      if (far != null) {
        // The ride is closer than the chapter's shot, never closer than a part is easy to see from.
        const near = Math.max(4, Math.hypot(...dest.size) / 2);
        this.glideDistance = Math.max((near / Math.sin((this.stage.camera.fov * Math.PI) / 360)) * 1.6, far * 0.55);
        wait = Math.max(pace.establish(), CAMERA_SECONDS + 0.15);
      }
    }
    const distance = this.glideDistance ?? this.stage.camera.position.distanceTo(this.stage.controls.target);
    if (!edge || !state || state.at !== at) {
      // Nothing to ride: slide to where it happens, at the same height.
      const view = this.stage.trips.aim(dest.target, direction, distance);
      if (!cue?.chapter) this.stage.trips.moveCamera(view.position, view.target, true, "straight");
      return;
    }
    state.seconds = pace.travel();
    state.started = Math.max(state.started, now + wait);
    this.chase = { distance, direction, blend: null, dest: dest.target.clone(), settle: distance };
  }

  /** The flow step being shown: its link, which way along it, and how far the marker has come (1 once it rests). */
  stepTravel(): { edge: string | null; reversed: boolean; at: string; u: number } | null {
    const state = this.state;
    return state ? { edge: state.edge, reversed: state.reversed, at: state.at, u: state.u ?? 0 } : null;
  }

  /** Seconds until the flow marker reaches the step it is travelling to. Zero when it is resting. */
  arrival(): number {
    const state = this.state;
    if (!state || !state.edge || !this.stage.motion) return 0;
    return Math.max(0, state.started + (state.seconds ?? pace.travel()) - this.stage.clock.getElapsedTime());
  }

  /** The flow marker travels along the step's edge, then rests above where the step happens. */
  place(t: number): void {
    const state = this.state;
    const at = state ? this.stage.parts.boxOf(state.at) : null;
    this.landRing.visible = false;
    if (!state || !at) return;
    const rest = this.stage.links.scratchA.copy(at.position);
    rest.y += at.size[1] / 2 + 0.45;
    const edge = state.edge ? this.stage.links.edges.get(state.edge) : null;
    state.seconds ??= pace.travel();
    const progress = this.stage.motion ? Math.min(1, Math.max(0, (t - state.started) / state.seconds)) : 1;
    if (edge && progress < 1) {
      const eased = progress * progress * (3 - 2 * progress);
      state.u = eased;
      this.stage.links.pointOn(edge, state.reversed ? 1 - eased : eased, this.marker);
    } else {
      state.u = 1;
      const after = edge && this.stage.motion ? t - state.started - state.seconds : ARRIVE_SECONDS;
      if (after < ARRIVE_SECONDS) {
        const k = Math.max(0, after) / ARRIVE_SECONDS;
        const end = this.stage.links.pointOn(edge!, state.reversed ? 0 : 1, this.stage.links.scratchB);
        this.marker.lerpVectors(end, rest, k * k * (3 - 2 * k));
      } else this.marker.copy(rest);
      // Arriving: a ring opens once on the roof, never wider than a small part.
      const since = t - state.started - (edge && this.stage.motion ? state.seconds : 0);
      if (this.stage.motion && since >= 0 && since < RING_SECONDS) {
        const k = since / RING_SECONDS;
        const radius = Math.min(Math.max(at.size[0], at.size[2]) * 0.6, 2.2) * (0.35 + 0.65 * (1 - (1 - k) * (1 - k)));
        this.landRing.visible = true;
        this.landRing.position.set(at.position.x, at.position.y + at.size[1] / 2 + 0.06, at.position.z);
        this.landRing.scale.setScalar(Math.max(0.3, radius));
        const material = this.landRing.material as THREE.MeshBasicMaterial;
        material.color.set(this.stage.theme.tokens.warn ?? "#ffc857");
        material.opacity = 1 - k * k;
      }
    }
  }
}
