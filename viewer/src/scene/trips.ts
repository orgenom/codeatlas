// Where the camera goes: Fit and Home, flying to a part, framing a few things, turning to an opened part's card, and
// keeping what is read clear of the page's panels. The arithmetic of a view is in scene/framing.ts and
// scene/keepClear.ts; how a drag or the wheel moves the camera is the camera scheme's (scene/cameras.ts).
import * as THREE from "three";
import { type Stage, v3, sub3, shapeKey } from "./stage";
import type { Vec3 } from "../layout/types";
import { FIT, NO_COVERS, arcFlight, fitDirection, frameBox, hullHitsRect, straightFlight, withCorner, type Covers, type Flight, type View } from "./framing";
import { freeRect, inSight, isClear, sameCovers, slideClear, type ClearRequest } from "./keepClear";

/** How long a double-click fly-in keeps following the shape of what opened. */
const DIVE_FOLLOW_SECONDS = 3;

/** Where the opening reveal's camera starts (flyIn): nearly straight down, this many times further out than the fit, turned this far (radians). */
const FLY_IN = { pitch: (86 * Math.PI) / 180, reach: 2.4, turn: (30 * Math.PI) / 180 };

export class CameraTrips {
  /** Pixels at the bottom of the view that a panel covers. Framing keeps its subject clear of them. */
  insetBottom = 0;
  /** The view the last Fit chose, and a camera standing there: titles and trace floors are sized "at the Fit distance". */
  fitGoal: { position: Vec3; target: Vec3 } | null = null;
  fitCamera: THREE.PerspectiveCamera | null = null;
  /** The covers the last Fit kept clear of, to tell when the page has changed under it (`refit`). */
  private fitCovers: Covers = NO_COVERS;
  /** The trip the last Fit started, to tell it from any other. */
  private fitMove: CameraTrips["cameraMove"] = null;
  /** The view `keepClear` slid the map to, the one before it, and what the page covered then. */
  private slid: { back: View; at: View; move: CameraTrips["cameraMove"]; covers: Covers } | null = null;
  /** What was kept clear of the panels last, and what they covered. */
  kept: { key: string; covers: Covers } = { key: "", covers: NO_COVERS };
  /** The trip under way, or null while the camera rests. */
  cameraMove: { flight: Flight; started: number } | null = null;
  /** The view `frameFacing` turned to, and the one before it. */
  private facing: { back: { position: Vec3; target: Vec3 }; at: THREE.Vector3; move: CameraTrips["cameraMove"]; of: [center: Vec3, size: Vec3] } | null = null;
  /** Where the opening reveal's camera lands (flyIn), kept up to date while the map opens under it. */
  flyInGoal: { position: Vec3; target: Vec3 } | null = null;
  /** A double-click fly-in, followed for a moment in case what opened changes shape (see update). */
  private diving: { id: string; until: number; shape: string } | null = null;

  constructor(private readonly stage: Stage) {}

  /**
   * Take the camera to a view. `travel` is how: the camera scheme's own
   * (up, across and down for the map camera) unless the caller needs the
   * straight 0.8 s trip, as a story's beats do, whose timing counts on it.
   */
  moveCamera(position: THREE.Vector3, target: THREE.Vector3, animate: boolean, travel?: "straight" | "arc"): void {
    this.stage.invalidate();
    // Any other trip ends the opening reveal's (flyIn).
    this.flyInGoal = null;
    if (!animate || !this.stage.motion) {
      this.stage.controls.setView(position, target);
      this.cameraMove = null;
      return;
    }
    const from = { position: this.stage.camera.position.toArray() as Vec3, target: this.stage.controls.target.toArray() as Vec3 };
    const to = { position: position.toArray() as Vec3, target: target.toArray() as Vec3 };
    const flight = (travel ?? this.stage.controls.travel ?? "straight") === "arc" ? arcFlight(from, to, this.stage.camera.fov) : straightFlight(from, to);
    this.cameraMove = { flight, started: this.stage.clock.getElapsedTime() };
  }

  /** Take the trip on as far as it is by now. True when the camera moved. */
  travel(t: number): boolean {
    if (!this.cameraMove) return false;
    const k = Math.min(1, (t - this.cameraMove.started) / this.cameraMove.flight.seconds);
    const view = this.cameraMove.flight.at(k);
    this.stage.controls.setView(v3(view.position), v3(view.target));
    if (k >= 1) this.cameraMove = null;
    return true;
  }

  /** Where the camera is and what it looks at, so a view can be gone back to. */
  pose(): { position: Vec3; target: Vec3 } {
    return { position: this.stage.camera.position.toArray() as Vec3, target: this.stage.controls.target.toArray() as Vec3 };
  }

  setPose(pose: { position: Vec3; target: Vec3 }): void {
    this.moveCamera(v3(pose.position), v3(pose.target), true);
  }

  /** Stop the camera where it is: the reader took over. */
  stopFlight(): void {
    this.cameraMove = null;
    this.flyInGoal = null;
  }

  /** Say how much of the bottom of the view a panel covers. Framing then centres things in what is left. */
  setInsets(bottom: number): void {
    this.insetBottom = Math.max(0, bottom);
  }

  /** What the page covers now, a story's dock counted. */
  coveredNow(): Covers {
    const covers = { ...this.stage.covers() };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    return covers;
  }

  /** The middle of the part of the view no bar or panel covers, in client pixels. */
  freeMiddle(): [number, number] {
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    const c = this.stage.covers();
    const bottom = Math.max(c.bottom, this.insetBottom);
    return [rect.left + (c.left + rect.width - c.right) / 2, rect.top + (c.top + rect.height - bottom) / 2];
  }

  /** The direction Fit and Home look from, for the map as it stands now. */
  private straightOn(): THREE.Vector3 | null {
    return this.stage.parts.nodes.size || this.stage.parts.enclosures.size ? v3(fitDirection(this.stage.viewFrom, this.stage.mode === "ground" ? FIT.tilt : null)) : null;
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
    const spot = this.stage.pointing.pointUnder(x, y) ?? this.stage.controls.target.clone();
    const distance = Math.max(2, this.stage.camera.position.distanceTo(spot));
    this.moveCamera(spot.clone().addScaledVector(direction, distance), spot, true, "straight");
  }

  /** Degrees the camera is turned from straight on, clockwise seen from above. */
  heading(): number {
    const direction = this.straightOn();
    const look = this.stage.camera.position.clone().sub(this.stage.controls.target);
    if (!direction) return 0;
    const a = Math.atan2(direction.x, direction.z);
    const b = Math.atan2(look.x, look.z);
    return ((((b - a) * 180) / Math.PI + 540) % 360) - 180;
  }

  /**
   * Frame the whole scene: as large as fits in the part of the screen no bar
   * or panel covers, centred there, seen from the direction the fit style
   * asks for (scene/framing.ts).
   */
  fit(animate = true, onlyIfSpills = false): void {
    const box = this.stage.parts.sceneBox();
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

  /** The view Fit takes the camera to, for a box that is not empty. */
  private fitView(box: THREE.Box3): { position: Vec3; target: Vec3 } {
    const lo = box.min.toArray() as Vec3;
    const hi = box.max.toArray() as Vec3;
    // A floating scene has no floor to square up to: it keeps the layout's own direction.
    const direction = fitDirection(this.stage.viewFrom, this.stage.mode === "ground" ? FIT.tilt : null);
    const covers = { ...this.stage.covers() };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    this.fitCovers = covers.corners ? { ...covers, corners: [...covers.corners] } : { ...covers };
    const [width, height] = [this.stage.host.clientWidth, this.stage.host.clientHeight];
    const frame = (sides: Covers) => frameBox({ lo, hi, direction, fov: this.stage.camera.fov, width, height, covers: sides, margin: FIT.margin });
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

  /** Remember the view a Fit chose: titles and trace floors are sized for it (scene/legible.ts). */
  private fitAt(view: { position: Vec3; target: Vec3 }): void {
    this.fitGoal = view;
    const camera = (this.fitCamera ??= new THREE.PerspectiveCamera());
    camera.fov = this.stage.camera.fov;
    camera.aspect = this.stage.camera.aspect;
    camera.near = this.stage.camera.near;
    camera.far = this.stage.camera.far;
    camera.up.copy(this.stage.camera.up);
    camera.position.set(...view.position);
    camera.lookAt(...view.target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    this.stage.names.settledAt = "";
  }

  /** Whether the camera rests at a view. */
  private isAt(view: View): boolean {
    const reach = Math.max(1e-3, Math.hypot(...sub3(view.position, view.target)));
    const near = (a: THREE.Vector3, b: Vec3) => a.distanceTo(v3(b)) < reach * 0.01;
    return !this.cameraMove && near(this.stage.camera.position, view.position) && near(this.stage.controls.target, view.target);
  }

  /** Whether the camera rests at (or is on its way to) the view the last Fit chose. */
  atFit(): boolean {
    if (!this.fitGoal) return false;
    return this.cameraMove ? this.cameraMove === this.fitMove : this.isAt(this.fitGoal);
  }

  /** Where a box's eight corners land on the page, in CSS pixels, seen from a view. */
  private screenPoints(view: { position: Vec3; target: Vec3 }, lo: Vec3, hi: Vec3): { x: number; y: number }[] {
    const camera = this.stage.camera.clone();
    camera.position.set(...view.position);
    camera.lookAt(...view.target);
    camera.updateMatrixWorld(true);
    const project = this.stage.page.projector(camera);
    const out: { x: number; y: number }[] = [];
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) out.push(project([x, y, z]));
    return out;
  }

  /** Whether every corner of a box is on screen, clear of bars and panels. */
  private boxOnScreen(box: THREE.Box3): boolean {
    const c = this.stage.covers();
    const [W, H] = [this.stage.host.clientWidth, this.stage.host.clientHeight];
    const bottom = Math.max(c.bottom, this.insetBottom);
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      const p = new THREE.Vector3(x, y, z).project(this.stage.camera);
      if (p.z > 1) return false;
      const [sx, sy] = [((p.x + 1) / 2) * W, ((1 - p.y) / 2) * H];
      if (sx < c.left || sx > W - c.right || sy < c.top || sy > H - bottom) return false;
    }
    return true;
  }

  /**
   * The opening reveal's camera (view/reveal.ts): from straight above the map, further out and turned
   * a little, down into the view Fit gives, over `seconds`. Where it lands is worked out again each
   * time the scene changes on the way, so a map that grows as it opens is still framed at the end.
   * The reader's first drag or zoom stops it (`onGrab`), as it stops any other flight.
   */
  flyIn(seconds: number): void {
    const box = this.stage.parts.sceneBox();
    if (box.isEmpty() || !this.stage.motion) {
      this.fit(false);
      return;
    }
    this.flyInGoal = this.fitView(box);
    const goal = () => this.flyInGoal ?? this.fitView(this.stage.parts.sceneBox());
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
    this.stage.controls.setView(v3(first.position), v3(first.target));
    this.cameraMove = { flight, started: this.stage.clock.getElapsedTime() };
    this.stage.invalidate();
  }

  /** The opening reveal's camera lands on the map as it now stands (flyIn). */
  followMap(): void {
    if (!this.flyInGoal) return;
    const box = this.stage.parts.sceneBox();
    if (!box.isEmpty()) this.flyInGoal = this.fitView(box);
  }

  /**
   * Fly in to one thing (double-click, pick 9C): the whole of it, as large as
   * fits in the part of the view no bar or panel covers, with a little room
   * around it. The camera keeps looking from the side it was on, but never
   * flatter than 25 degrees, so the inside of an opened container is seen.
   */
  diveTo(id: string, until = this.stage.clock.getElapsedTime() + DIVE_FOLLOW_SECONDS): void {
    // An opened container is drawn as its enclosure; the closed box may still be fading out.
    const record = this.stage.parts.enclosures.get(`entity:${id}`) ?? this.stage.parts.nodes.get(id);
    if (!record) return;
    this.diving = { id, until, shape: shapeKey(record) };
    const half = v3(record.size).multiplyScalar(0.5);
    const lo = record.target.clone().sub(half).toArray() as Vec3;
    const hi = record.target.clone().add(half).toArray() as Vec3;
    const direction = this.stage.camera.position.clone().sub(this.stage.controls.target).normalize();
    const lowest = Math.sin((25 * Math.PI) / 180);
    if (this.stage.mode === "ground" && direction.y < lowest) {
      const flat = Math.hypot(direction.x, direction.z) || 1;
      const k = Math.cos((25 * Math.PI) / 180) / flat;
      direction.set(direction.x * k, lowest, direction.z * k);
    }
    const covers = { ...this.stage.covers() };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    const view = frameBox({
      lo,
      hi,
      direction: direction.toArray() as Vec3,
      fov: this.stage.camera.fov,
      width: this.stage.host.clientWidth,
      height: this.stage.host.clientHeight,
      covers,
      margin: 0.1,
    });
    this.moveCamera(v3(view.position), v3(view.target), true);
  }

  /**
   * An opened container can take its shape a moment after the double-click (routes come back,
   * a big board is planned again): the camera follows the shape it ends up with.
   */
  followDive(): void {
    if (!this.diving) return;
    const record = this.stage.parts.enclosures.get(`entity:${this.diving.id}`) ?? this.stage.parts.nodes.get(this.diving.id);
    if (!record || this.stage.clock.getElapsedTime() > this.diving.until) this.diving = null;
    else if (shapeKey(record) !== this.diving.shape) this.diveTo(this.diving.id, this.diving.until);
  }

  /** Bring one thing to the middle of the view, keeping the viewing direction. */
  flyTo(id: string): void {
    const record = this.stage.parts.nodes.get(id) ?? this.stage.parts.enclosures.get(`entity:${id}`);
    if (!record) return;
    const direction = this.stage.camera.position.clone().sub(this.stage.controls.target).normalize();
    const radius = Math.max(2.5, Math.hypot(...record.size) * 2.2);
    const current = this.stage.camera.position.distanceTo(this.stage.controls.target);
    const distance = Math.min(current, Math.max(radius * 2.4, 9));
    const view = this.aim(record.target, direction, distance, this.coveredNow());
    this.moveCamera(view.position, view.target, true);
  }

  /** Frame a box in space, keeping the viewing direction. Used for things that are not stations, such as an X-ray's floors. */
  frameBox(center: [number, number, number], size: [number, number, number], room = 1.6): void {
    const half = v3(size).multiplyScalar(0.5);
    const box = new THREE.Box3(v3(center).sub(half), v3(center).add(half));
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const direction = this.stage.camera.position.clone().sub(this.stage.controls.target).normalize();
    const distance = (Math.max(3, sphere.radius) / Math.sin((this.stage.camera.fov * Math.PI) / 360)) * room;
    const view = this.aim(sphere.center, direction, this.roomFor(sphere.radius, distance), this.coveredNow());
    this.moveCamera(view.position, view.target, true);
  }

  /** Frame something flat with print on it, such as an opened part's card: as large as the free part of the window lets it be, seen square on from above. */
  frameFacing(center: [number, number, number], size: [number, number, number]): void {
    const half = v3(size).multiplyScalar(0.5);
    const tilt = (72 * Math.PI) / 180; // Steep enough to read, short of a plan so the card still stands over its part.
    const covers = { ...this.stage.covers() };
    covers.bottom = Math.max(covers.bottom, this.insetBottom);
    const view = frameBox({
      lo: v3(center).sub(half).toArray() as Vec3,
      hi: v3(center).add(half).toArray() as Vec3,
      direction: [0, Math.sin(tilt), Math.cos(tilt)],
      fov: this.stage.camera.fov,
      width: this.stage.host.clientWidth,
      height: this.stage.host.clientHeight,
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
    return this.stage.camera.position.distanceTo(at) < 0.01 * at.distanceTo(this.stage.controls.target);
  }

  /** Frame a few things together, keeping the viewing direction. Used to follow a flow. */
  frameThings(ids: string[], room = 2): void {
    const view = this.thingsView(ids, room, this.stage.camera.position.clone().sub(this.stage.controls.target).normalize());
    if (view) this.moveCamera(view.position, view.target, true);
  }

  /** Where the camera goes to frame these things from `direction`, where they are going: null when none is drawn. */
  private thingsView(ids: string[], room: number, direction: THREE.Vector3): { position: THREE.Vector3; target: THREE.Vector3 } | null {
    const box = this.stage.parts.boxAround(ids);
    if (!box) return null;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    // Leave room around the subject so its surroundings stay in the picture.
    const distance = (Math.max(4, sphere.radius) / Math.sin((this.stage.camera.fov * Math.PI) / 360)) * room;
    return this.aim(sphere.center, direction, this.roomFor(sphere.radius, distance), this.coveredNow());
  }

  /**
   * Fly from where the camera is now in to frame `things()` over `seconds`, keeping the viewing direction. The
   * things are asked again on every frame, so a map that opens under the camera (a story's uncovering, story/dock/ride.ts)
   * is still framed where it ends up. The reader's first drag or zoom stops it, as it stops any other flight.
   */
  flyToThings(seconds: number, things: () => string[], room = 2): void {
    const direction = this.stage.camera.position.clone().sub(this.stage.controls.target).normalize();
    if (!this.stage.motion) {
      const view = this.thingsView(things(), room, direction);
      if (view) this.moveCamera(view.position, view.target, false);
      return;
    }
    const fromTarget = this.stage.controls.target.clone();
    const fromReach = Math.max(1e-3, this.stage.camera.position.distanceTo(fromTarget));
    let last = { position: this.stage.camera.position.clone(), target: fromTarget.clone() };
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
    this.stage.ride.chase = null;
    this.flyInGoal = null;
    this.cameraMove = { flight, started: this.stage.clock.getElapsedTime() };
    this.stage.invalidate();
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
      const box = this.stage.parts.sceneBox();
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
    const box = this.stage.parts.boxAround(ids);
    const ask = (view: View, sides: Covers): ClearRequest => ({
      lo: (box ?? new THREE.Box3()).min.toArray() as Vec3,
      hi: (box ?? new THREE.Box3()).max.toArray() as Vec3,
      view,
      fov: this.stage.camera.fov,
      width: this.stage.host.clientWidth,
      height: this.stage.host.clientHeight,
      covers: sides,
      ground: this.stage.mode === "ground",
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

  /** `distance`, or further back when a ball this big would stick out at the sides of what the page leaves free (a phone, two panels). */
  private roomFor(radius: number, distance: number): number {
    const free = freeRect({ width: this.stage.host.clientWidth, height: this.stage.host.clientHeight, covers: this.coveredNow() });
    const half = Math.max(1, free.right - free.left) / Math.max(1, this.stage.host.clientHeight);
    return Math.max(distance, (radius * 1.08) / Math.sin(Math.atan(Math.tan((this.stage.camera.fov * Math.PI) / 360) * half)));
  }

  /**
   * Where the camera goes to see `center` from `direction` at `distance`. With
   * a panel over the bottom of the view the camera steps back a little and
   * looks below the subject, so the subject sits in the middle of the free part.
   * `covers` counts the panels at the sides too; without it only the dock's height is
   * (a ride asks on every frame, and reading the page that often is slow).
   */
  aim(center: THREE.Vector3, direction: THREE.Vector3, distance: number, covers?: Covers): { position: THREE.Vector3; target: THREE.Vector3 } {
    const [W, H] = [Math.max(1, this.stage.host.clientWidth), Math.max(1, this.stage.host.clientHeight)];
    const free = covers ? freeRect({ width: W, height: H, covers }) : { left: 0, right: W, top: 0, bottom: H - Math.min(0.6 * H, this.insetBottom) };
    const far = distance / (1 - Math.min(0.6, (H - (free.bottom - free.top)) / H) * 0.8);
    const right = new THREE.Vector3(0, 1, 0).cross(direction);
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
    const up = direction.clone().cross(right.normalize());
    // One pixel, at the distance of what is looked at.
    const pixel = (2 * far * Math.tan((this.stage.camera.fov * Math.PI) / 360)) / H;
    const target = center
      .clone()
      .addScaledVector(right, -((free.left + free.right - W) / 2) * pixel)
      .addScaledVector(up, ((free.top + free.bottom - H) / 2) * pixel);
    return { position: target.clone().addScaledVector(direction, far), target };
  }
}
