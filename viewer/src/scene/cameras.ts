// Camera controls. A scheme decides what the mouse and keys do, and the scene
// only talks to it through the small `CameraRig` interface below. Schemes are
// registry entries, so the choice is a setting and a plugin can add its own.
//
// The built-in schemes are one rig with different `MoveStyle`s:
//
//   map    the default (camera study, round 13). The camera moves like a map
//          or a city builder's: drag grabs the board, right-drag swings around
//          the spot in the middle of the screen, scroll eases towards that
//          spot, a flick glides on for a moment, W A S D travel over the board
//          and the camera never goes under it.
//   free   the old default: right-drag turns where the camera stands, drag
//          slides in the plane of the screen, scroll jumps towards the
//          pointer, W A S D fly where the camera points. Nothing glides.
//   orbit  as free, but right-drag swings around the thing under the pointer.
import * as THREE from "three";
import { Registry } from "../registry";

export interface CameraRig {
  /** The point the camera is looking at. Used to frame and to fly to things. */
  readonly target: THREE.Vector3;
  /** False while something else owns the pointer, such as dragging a shape. */
  enabled: boolean;
  /** How the scene should travel when it moves the camera for you: a straight line, or up, across and down. */
  readonly travel?: "straight" | "arc";
  /** Put the camera somewhere, looking at a point. */
  setView(position: THREE.Vector3, target: THREE.Vector3): void;
  /** Called once a frame. Returns true when the camera moved. */
  update(dt: number): boolean;
  dispose(): void;
}

/** How far back the camera may pull. The Linux kernel, fully opened, is tens of thousands of units across. */
const MAX_REACH = 400000;

export interface RigEnvironment {
  /** The point in the scene under a screen position, or null over empty space. */
  pointUnder(clientX: number, clientY: number): THREE.Vector3 | null;
  /** Called when the person starts moving the camera by hand. */
  onGrab(): void;
  /** The height of the board the map stands on, or null when the map floats (no floor to stay above). */
  floor?(): number | null;
  /** The middle of the part of the screen no bar or panel covers, in client pixels. */
  middle?(): [number, number];
}

export interface CameraScheme {
  label: string;
  description: string;
  /** One line per control, shown in Settings. */
  help: string[];
  /** What each control does, for the Keys and mouse list: [control, what it does]. */
  keys?: [string, string][];
  create(camera: THREE.PerspectiveCamera, dom: HTMLElement, env: RigEnvironment): CameraRig;
}

export const cameras = new Registry<CameraScheme>("camera scheme");

/**
 * What the hands do. Each field is one row of the camera study (round 13);
 * the tuner page that let a reviewer feel each value is in the project files
 * (camera-study/), with the same names.
 */
export interface MoveStyle {
  /** Right-drag: turn where the camera stands, around what is under the pointer, or around the spot in the middle. */
  turn: "look" | "pointer" | "middle";
  /** Drag: slide in the plane of the screen, or grab the board (the grabbed spot stays under the pointer, the height stays). */
  pan: "screen" | "ground";
  /** Scroll: towards the pointer at once, or towards the middle spread over a few frames. */
  zoom: "pointer" | "middle-eased";
  /** Hold Space and scroll (a two-finger swipe on a touchpad) to slide instead of zoom. */
  spaceSlides: boolean;
  /** Seconds a flick keeps going after the hand lets go (a time constant); 0 stops dead. Keys ease in and out by the same. */
  glide: number;
  /** Never under the board and never looking more than 5 degrees above the horizon. */
  stayAbove: boolean;
  /** W A S D: fly where the camera points (Q E down and up), or travel over the board at the same height (Q E turn). */
  keys: "fly" | "ground";
  /** How the scene moves the camera when you go to a thing. */
  travel: "straight" | "arc";
  /** Radians turned per pixel dragged. */
  turnRate: number;
  /** Share of the distance one wheel notch (100 pixels of scroll) moves. */
  notch: number;
  /** W A S D speed, in distances per second. */
  keySpeed: number;
}

const DEG = Math.PI / 180;

/**
 * What fingers do on a touch screen. `oneFinger`: "move" slides the map; "page" leaves it to the browser,
 * which scrolls the page (the style sheet gives the canvas `touch-action: pan-x pan-y` then). `twoFingers`:
 * "page" leaves a pinch to the browser, which zooms the whole page; "map" pinches to zoom the map, slides
 * it with the pair and turns it with a twist. An embed gives one finger to the page and two to the map (ui/embedFrame.ts); the
 * full viewer keeps the defaults.
 */
export const touchGestures = { oneFinger: "move" as "move" | "page", twoFingers: "page" as "page" | "map" };

/** Sent on `window` when one finger tried to move a map that wants two: whoever shows the hint listens. */
export const TWO_FINGERS_EVENT = "codeatlas:two-fingers";

/** The review picks, camera study round 13: 1C 2B 3C 4C 5B 6B 7B 8B (9C, 11B live in the scene and the app; 10A is no pivot mark). */
export const MAP_STYLE: MoveStyle = {
  turn: "middle",
  pan: "ground",
  zoom: "middle-eased",
  spaceSlides: true,
  glide: 0.11,
  stayAbove: true,
  keys: "ground",
  travel: "arc",
  turnRate: (24 * DEG) / 100,
  notch: 0.13,
  keySpeed: 0.9,
};

/** The camera before round 13. */
export const FREE_STYLE: MoveStyle = {
  turn: "look",
  pan: "screen",
  zoom: "pointer",
  spaceSlides: false,
  glide: 0,
  stayAbove: false,
  keys: "fly",
  travel: "straight",
  turnRate: 0.0042,
  notch: 0.13,
  keySpeed: 0.9,
};

const UP = new THREE.Vector3(0, 1, 0);
/** How steeply the camera may look up or down, just short of straight. */
const STEEP = Math.PI / 2 - 0.02;
/** With `stayAbove`: how far above the board the camera keeps, and how far above the horizon it may look. */
const CLEARANCE = 0.3;
const HORIZON = 5 * DEG;
/** Seconds over which an eased zoom closes most of the way (a time constant). */
const ZOOM_EASE = 0.07;
/** How fast Q and E turn in ground mode, radians per second. */
const KEY_TURN = 70 * DEG;
/** What travels, by key. Each of these moves the camera and does nothing else (keys.ts). */
export const TRAVEL_KEYS: Record<string, [x: number, y: number, z: number]> = {
  w: [0, 0, 1],
  s: [0, 0, -1],
  a: [-1, 0, 0],
  d: [1, 0, 0],
  e: [0, 1, 0],
  q: [0, -1, 0],
};

export class Rig implements CameraRig {
  readonly target = new THREE.Vector3();
  enabled = true;
  private yaw = 0;
  private pitch = 0;
  /** Distance from the camera to `target`. Sets how fast panning and flying feel. */
  private reach = 10;
  private moved = true;
  private drag: {
    kind: "pan" | "turn";
    x: number;
    y: number;
    pivot: THREE.Vector3 | null;
    depth: number;
    grab: THREE.Vector3;
    t: number;
    velocity: THREE.Vector3;
    spin: [number, number];
  } | null = null;
  private readonly held = new Set<string>();
  /** Fingers down on the map, by pointer id, and the pinch they make when there are two. */
  private readonly fingers = new Map<number, { x: number; y: number }>();
  private pinch: { x: number; y: number; distance: number; angle: number } | null = null;
  /** A single finger left to the page: where it went down, to tell a drag (say "two fingers") from a tap. */
  private lone: { id: number; x: number; y: number; told: boolean } | null = null;
  private fast = false;
  private space = false;
  /** The pointer is over the scene: Space then belongs to sliding, not to a focused button. */
  private over = false;
  /** Key travel, world units per second. Eases towards what the keys ask for when the style glides. */
  private readonly keyVelocity = new THREE.Vector3();
  /** Carrying on after a flick. */
  private slideOn: THREE.Vector3 | null = null;
  private spinOn: { yaw: number; pitch: number; pivot: THREE.Vector3 | null } | null = null;
  /** An eased zoom still to do: what it closes in on, and the log of the distance factor left. */
  private zoomAt: THREE.Vector3 | null = null;
  private zoomLeft = 0;
  private readonly stop = new AbortController();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly dom: HTMLElement,
    private readonly env: RigEnvironment,
    readonly style: MoveStyle,
  ) {
    const signal = this.stop.signal;
    dom.addEventListener("pointerdown", (e) => (e.pointerType === "touch" ? this.fingerDown(e) : this.down(e)), { signal });
    dom.addEventListener("pointermove", (e) => (e.pointerType === "touch" ? this.fingerMove(e) : this.move(e)), { signal });
    dom.addEventListener("pointerup", (e) => (e.pointerType === "touch" ? this.fingerUp(e) : this.up(e)), { signal });
    dom.addEventListener("pointercancel", (e) => (e.pointerType === "touch" ? this.fingerUp(e) : this.up(e)), { signal });
    // A pinch the map takes must not also zoom the page (Safari pinches the page whatever touch-action says).
    const holdPage = (e: TouchEvent) => {
      if (this.enabled && e.touches.length >= 2 && touchGestures.twoFingers === "map") e.preventDefault();
    };
    dom.addEventListener("touchstart", holdPage, { signal, passive: false });
    dom.addEventListener("touchmove", holdPage, { signal, passive: false });
    dom.addEventListener("wheel", (e) => this.wheel(e), { signal, passive: false });
    dom.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
    dom.addEventListener("pointerenter", () => (this.over = true), { signal });
    dom.addEventListener("pointerleave", () => (this.over = false), { signal });
    window.addEventListener("keydown", (e) => this.key(e, true), { signal });
    window.addEventListener("keyup", (e) => this.key(e, false), { signal });
    window.addEventListener("blur", () => {
      this.held.clear();
      this.space = false;
    }, { signal });
  }

  get travel(): "straight" | "arc" {
    return this.style.travel;
  }

  setView(position: THREE.Vector3, target: THREE.Vector3): void {
    this.camera.position.copy(position);
    const look = target.clone().sub(position);
    this.reach = Math.max(0.5, look.length());
    look.normalize();
    this.pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(look.y, -1, 1)), -STEEP, STEEP);
    this.yaw = Math.atan2(-look.x, -look.z);
    this.apply();
  }

  /** Write the yaw and pitch to the camera and put the target back in front of it. */
  private apply(): void {
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, "YXZ"));
    this.target.copy(this.camera.position).addScaledVector(this.forward(), this.reach);
    this.moved = true;
  }

  private forward(): THREE.Vector3 {
    return new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
  }

  private rightward(): THREE.Vector3 {
    return new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
  }

  private floor(): number | null {
    return this.style.stayAbove ? (this.env.floor?.() ?? null) : null;
  }

  /** The highest the camera may look: just short of straight up, or a little above the horizon over a board. */
  private highest(): number {
    return this.floor() == null ? STEEP : HORIZON;
  }

  /** Keep the camera above the board. Returns true when it had to be lifted. */
  private keepAbove(): boolean {
    const floor = this.floor();
    if (floor == null) return false;
    this.pitch = Math.min(this.pitch, HORIZON);
    if (this.camera.position.y >= floor + CLEARANCE) return false;
    this.camera.position.y = floor + CLEARANCE;
    return true;
  }

  /** World units covered by one pixel, at a distance in front of the camera. */
  private perPixel(depth: number): number {
    return (2 * depth * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.dom.clientHeight);
  }

  private ray(clientX: number, clientY: number): THREE.Ray {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector3(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1, 0.5);
    const direction = ndc.unproject(this.camera).sub(this.camera.position).normalize();
    return new THREE.Ray(this.camera.position.clone(), direction);
  }

  /** Where the pointer's ray meets a level plane, unless it runs off towards the horizon. */
  private onPlane(clientX: number, clientY: number, y: number): THREE.Vector3 | null {
    const ray = this.ray(clientX, clientY);
    if (Math.abs(ray.direction.y) < 1e-4) return null;
    const t = (y - ray.origin.y) / ray.direction.y;
    if (t <= 0 || t > Math.max(40, Math.abs(ray.origin.y - y) * 30)) return null;
    return ray.at(t, new THREE.Vector3());
  }

  /** The point on the pointer's ray at the current reach, for empty space. */
  private rayPoint(clientX: number, clientY: number): THREE.Vector3 {
    const ray = this.ray(clientX, clientY);
    return ray.at(this.reach, new THREE.Vector3());
  }

  private under(clientX: number, clientY: number): THREE.Vector3 {
    return this.env.pointUnder(clientX, clientY) ?? this.rayPoint(clientX, clientY);
  }

  /** The spot in the middle of the free part of the screen. */
  private middle(): THREE.Vector3 {
    const rect = this.dom.getBoundingClientRect();
    const [x, y] = this.env.middle?.() ?? [rect.left + rect.width / 2, rect.top + rect.height / 2];
    return this.under(x, y);
  }

  private down(event: PointerEvent): void {
    // Shift with the left button moves a shape, which the scene handles.
    if (!this.enabled || this.drag || (event.button === 0 && event.shiftKey)) return;
    const turn = event.button === 2 || (event.button === 0 && event.altKey);
    if (!turn && event.button !== 0 && event.button !== 1) return;
    if (event.button === 1) event.preventDefault(); // No auto-scroll cursor.
    this.slideOn = this.spinOn = null;
    this.zoomLeft = 0;
    const under = this.under(event.clientX, event.clientY);
    const depth = Math.max(0.5, under.clone().sub(this.camera.position).dot(this.forward()));
    let pivot: THREE.Vector3 | null = null;
    if (turn && this.style.turn === "pointer") pivot = under;
    if (turn && this.style.turn === "middle") pivot = this.middle();
    this.drag = { kind: turn ? "turn" : "pan", x: event.clientX, y: event.clientY, pivot, depth, grab: under, t: performance.now(), velocity: new THREE.Vector3(), spin: [0, 0] };
    this.dom.setPointerCapture(event.pointerId);
    this.env.onGrab();
  }

  /** A finger down. One finger slides the map as the mouse does, unless the page has it; two pinch. */
  private fingerDown(event: PointerEvent): void {
    if (!this.enabled) return;
    this.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.fingers.size === 1) {
      if (touchGestures.oneFinger === "move") this.down(event);
      else this.lone = { id: event.pointerId, x: event.clientX, y: event.clientY, told: false };
      return;
    }
    if (this.fingers.size === 2 && touchGestures.twoFingers === "map") {
      // The second finger turns a slide into a pinch: the first finger's slide ends where it is.
      this.drag = null;
      this.lone = null;
      this.slideOn = this.spinOn = null;
      this.zoomLeft = 0;
      for (const id of this.fingers.keys()) if (!this.dom.hasPointerCapture(id)) this.dom.setPointerCapture(id);
      this.pinch = this.pinchOf();
      this.env.onGrab();
    }
  }

  private fingerMove(event: PointerEvent): void {
    const finger = this.fingers.get(event.pointerId);
    if (!finger) return;
    finger.x = event.clientX;
    finger.y = event.clientY;
    if (this.lone && this.lone.id === event.pointerId) {
      // One finger dragged on a map that wants two: the page scrolls, and the map says how to move it, once.
      if (!this.lone.told && Math.hypot(event.clientX - this.lone.x, event.clientY - this.lone.y) > 12) {
        this.lone.told = true;
        window.dispatchEvent(new CustomEvent(TWO_FINGERS_EVENT));
      }
      return;
    }
    if (!this.pinch) return this.move(event);
    const now = this.pinchOf();
    const before = this.pinch;
    this.pinch = now;
    // Slide with the pair's middle, zoom by how far apart they went, turn by how much they twisted.
    const grab = this.under(before.x, before.y);
    const depth = Math.max(0.5, grab.clone().sub(this.camera.position).dot(this.forward()));
    this.slide({ grab, depth }, now.x - before.x, now.y - before.y, now.x, now.y);
    if (now.distance > 1 && before.distance > 1) this.zoomBy(this.under(now.x, now.y), Math.log(before.distance / now.distance));
    let twist = now.angle - before.angle;
    if (twist > Math.PI) twist -= 2 * Math.PI;
    if (twist < -Math.PI) twist += 2 * Math.PI;
    if (Math.abs(twist) > 1e-4) this.turnBy(-twist, 0, this.under(now.x, now.y));
  }

  private fingerUp(event: PointerEvent): void {
    this.fingers.delete(event.pointerId);
    if (this.lone?.id === event.pointerId) this.lone = null;
    if (this.pinch) {
      // Lifting one of two ends the pinch; the finger left does nothing until it lifts too (no jump).
      if (this.fingers.size < 2) this.pinch = null;
      if (this.dom.hasPointerCapture(event.pointerId)) this.dom.releasePointerCapture(event.pointerId);
      return;
    }
    this.up(event);
  }

  /** The middle of the first two fingers, how far apart they are and the angle between them. */
  private pinchOf(): { x: number; y: number; distance: number; angle: number } {
    const [a, b] = [...this.fingers.values()];
    return { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2, distance: Math.hypot(b!.x - a!.x, b!.y - a!.y), angle: Math.atan2(b!.y - a!.y, b!.x - a!.x) };
  }

  private move(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || !this.enabled) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    // How fast the hand is going, so a flick can carry on after it lets go.
    const now = performance.now();
    const seconds = Math.max(1, now - drag.t) / 1000;
    const fresh = now - drag.t > 80;
    drag.t = now;
    if (drag.kind === "pan") {
      const before = this.camera.position.clone();
      this.slide(drag, dx, dy, event.clientX, event.clientY);
      const step = this.camera.position.clone().sub(before).divideScalar(seconds);
      if (fresh) drag.velocity.copy(step);
      else drag.velocity.lerp(step, 0.5);
      return;
    }
    const [yaw, pitch] = this.turnBy(-dx * this.style.turnRate, -dy * this.style.turnRate, drag.pivot);
    const rate: [number, number] = [yaw / seconds, pitch / seconds];
    drag.spin = fresh ? rate : [(drag.spin[0] + rate[0]) / 2, (drag.spin[1] + rate[1]) / 2];
  }

  private up(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    this.drag = null;
    if (this.dom.hasPointerCapture(event.pointerId)) this.dom.releasePointerCapture(event.pointerId);
    // Still moving when let go: carry on for a moment.
    if (!this.style.glide || performance.now() - drag.t > 60) return;
    if (drag.kind === "pan" && drag.velocity.length() > 0.01) this.slideOn = drag.velocity.clone();
    if (drag.kind === "turn" && Math.hypot(...drag.spin) > 0.05) this.spinOn = { yaw: drag.spin[0], pitch: drag.spin[1], pivot: drag.pivot };
  }

  /** Slide the view by a pointer step. */
  private slide(drag: { grab: THREE.Vector3; depth: number }, dx: number, dy: number, clientX: number, clientY: number): void {
    if (this.style.pan === "ground") {
      // The board spot that was grabbed stays under the pointer; the camera keeps its height.
      const at = this.onPlane(clientX, clientY, drag.grab.y);
      if (at) {
        this.camera.position.x += drag.grab.x - at.x;
        this.camera.position.z += drag.grab.z - at.z;
      } else {
        // Near the horizon the plane runs away: slide across the board at the grabbed depth.
        const k = this.perPixel(drag.depth);
        const right = this.rightward().setY(0).normalize();
        const ahead = this.forward().setY(0).normalize();
        this.camera.position.addScaledVector(right, -dx * k).addScaledVector(ahead, dy * k);
      }
    } else {
      // The scene follows the hand in the plane of the screen.
      const k = this.perPixel(drag.depth);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
      this.camera.position.addScaledVector(this.rightward(), -dx * k).addScaledVector(up, dy * k);
    }
    this.keepAbove();
    this.apply();
  }

  /** Turn by angles, swinging around a pivot or in place. Returns the angles turned once limits are kept. */
  private turnBy(yaw: number, pitch: number, pivot: THREE.Vector3 | null): [number, number] {
    pitch = THREE.MathUtils.clamp(this.pitch + pitch, -STEEP, this.highest()) - this.pitch;
    if (pivot) {
      const before = this.camera.position.clone();
      const right = this.rightward();
      const turn = new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(right, pitch));
      this.camera.position.sub(pivot).applyQuaternion(turn).add(pivot);
      const floor = this.floor();
      if (floor != null && this.camera.position.y < floor + CLEARANCE) {
        // Swinging under the board: keep the turn, drop the tilt.
        this.camera.position.copy(before).sub(pivot).applyQuaternion(new THREE.Quaternion().setFromAxisAngle(UP, yaw)).add(pivot);
        pitch = 0;
      }
    }
    this.yaw += yaw;
    this.pitch += pitch;
    this.keepAbove();
    this.apply();
    return [yaw, pitch];
  }

  private wheel(event: WheelEvent): void {
    if (!this.enabled) return;
    event.preventDefault();
    this.env.onGrab();
    this.slideOn = null;
    if (this.style.spaceSlides && this.space && !event.ctrlKey) {
      // Space held: a swipe (or the wheel) slides the board instead.
      const grab = this.under(event.clientX, event.clientY);
      const depth = Math.max(0.5, grab.clone().sub(this.camera.position).dot(this.forward()));
      this.slide({ grab, depth }, -event.deltaX, -event.deltaY, event.clientX - event.deltaX, event.clientY - event.deltaY);
      return;
    }
    const lines = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaMode === 2 ? event.deltaY * 800 : event.deltaY;
    // One notch (100 pixels) multiplies the distance by 1 - notch going in.
    const log = THREE.MathUtils.clamp(lines, -600, 600) * (-Math.log(1 - this.style.notch) / 100);
    if (this.style.zoom === "pointer") {
      this.zoomBy(this.under(event.clientX, event.clientY), log);
      return;
    }
    this.zoomAt = this.middle();
    this.zoomLeft += log;
  }

  /** Scale the distance to a spot by e^log. The spot keeps its place on the screen. */
  private zoomBy(spot: THREE.Vector3, log: number): void {
    const offset = this.camera.position.clone().sub(spot);
    const distance = offset.length();
    if (distance < 1e-6) return;
    // Never pass through the thing itself.
    const next = THREE.MathUtils.clamp(distance * Math.exp(log), Math.min(distance, 0.6), MAX_REACH);
    this.camera.position.copy(spot).addScaledVector(offset, next / distance);
    this.reach = THREE.MathUtils.clamp(this.reach * (next / distance), 1, MAX_REACH);
    // The board stopped the zoom: forget the rest of it.
    if (this.keepAbove()) this.zoomLeft = 0;
    this.apply();
  }

  private key(event: KeyboardEvent, down: boolean): void {
    const target = event.target as HTMLElement | null;
    this.fast = event.shiftKey;
    const key = event.key.toLowerCase();
    if (key === " ") {
      this.space = down;
      // Without this a button clicked earlier (Fit, the compass) keeps focus and Space presses it.
      if (down && this.style.spaceSlides && this.over && !(target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))) event.preventDefault();
    }
    if (!down) {
      this.held.delete(key);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
    if (TRAVEL_KEYS[key]) {
      this.held.add(key);
      this.env.onGrab();
    }
  }

  update(dt: number): boolean {
    if (this.enabled) {
      this.ease(dt);
      this.keys(dt);
    }
    const moved = this.moved;
    this.moved = false;
    return moved;
  }

  /** What is left of an eased zoom, and of a flick after the hand let go. */
  private ease(dt: number): void {
    if (this.zoomLeft && this.zoomAt) {
      const step = Math.abs(this.zoomLeft) < 1e-3 ? this.zoomLeft : this.zoomLeft * (1 - Math.exp(-dt / ZOOM_EASE));
      this.zoomLeft -= step;
      this.zoomBy(this.zoomAt, step);
    }
    const fade = this.style.glide ? Math.exp(-dt / this.style.glide) : 0;
    if (this.slideOn) {
      this.camera.position.addScaledVector(this.slideOn, dt);
      this.slideOn.multiplyScalar(fade);
      this.keepAbove();
      this.apply();
      const height = Math.abs(this.camera.position.y - (this.floor() ?? 0));
      if (this.slideOn.length() < 0.02 * Math.max(1, height * 0.1)) this.slideOn = null;
    }
    if (this.spinOn) {
      const spin = this.spinOn;
      this.turnBy(spin.yaw * dt, spin.pitch * dt, spin.pivot);
      spin.yaw *= fade;
      spin.pitch *= fade;
      if (Math.hypot(spin.yaw, spin.pitch) < 0.03) this.spinOn = null;
    }
  }

  private keys(dt: number): void {
    const ground = this.style.keys === "ground";
    const push = new THREE.Vector3();
    let spin = 0;
    for (const key of this.held) {
      if (ground && (key === "q" || key === "e")) spin += key === "q" ? 1 : -1;
      else push.add(new THREE.Vector3(...TRAVEL_KEYS[key]!));
    }
    const want = new THREE.Vector3();
    if (push.lengthSq() > 0) {
      if (ground) {
        // Across the board at the same height, faster the higher the camera is.
        const height = Math.abs(this.camera.position.y - (this.env.floor?.() ?? 0));
        const speed = Math.max(1, height) * this.style.keySpeed * 1.3 * (this.fast ? 3 : 1);
        const right = this.rightward().setY(0).normalize();
        const ahead = this.forward().setY(0).normalize();
        want.addScaledVector(right, push.x).addScaledVector(ahead, push.z);
        if (want.lengthSq() > 0) want.normalize().multiplyScalar(speed);
      } else {
        const speed = Math.max(2, this.reach) * this.style.keySpeed * (this.fast ? 2.4 / 0.9 : 1);
        want.addScaledVector(this.rightward(), push.x).addScaledVector(UP, push.y).addScaledVector(this.forward(), push.z).multiplyScalar(speed);
      }
    }
    // Without a glide the keys start and stop at once; with one they ease in and out.
    if (!this.style.glide) this.keyVelocity.copy(want);
    else this.keyVelocity.lerp(want, 1 - Math.exp(-dt / (this.style.glide * 0.8)));
    if (this.keyVelocity.lengthSq() > 1e-8) {
      this.camera.position.addScaledVector(this.keyVelocity, dt);
      if (want.lengthSq() === 0 && this.keyVelocity.length() < 0.01) this.keyVelocity.set(0, 0, 0);
      this.keepAbove();
      this.apply();
    }
    if (spin) this.turnBy(spin * KEY_TURN * dt * (this.fast ? 2 : 1), 0, this.middle());
  }

  dispose(): void {
    this.stop.abort();
  }
}

const SHARED_KEYS: [string, string][] = [
  ["Shift-drag", "Move a shape"],
];

cameras.register("map", {
  label: "Map",
  description: "Drag grabs the board, right-drag turns around the middle, and the camera stays above the board.",
  help: [
    "Drag: slide the board",
    "Right-drag: turn around the middle",
    "Scroll: zoom towards the middle; Space and scroll (a two-finger swipe) slides",
    "W A S D: travel over the board, Q and E: turn, Shift: faster",
    "Home or the compass: turn back to straight on",
    "Shift-drag a shape: move it",
  ],
  keys: [
    ["Drag", "Slide the board: the spot you grab stays under the pointer"],
    ["Right-drag", "Turn around the middle of the view"],
    ["Scroll", "Zoom towards the middle. Hold Space to slide instead (a two-finger swipe)"],
    ["W A S D, Q E", "Travel over the board; Q and E turn. Shift goes faster"],
    ["Home", "Turn back to straight on, where you are (or click the compass)"],
    ...SHARED_KEYS,
  ],
  create: (camera, dom, env) => new Rig(camera, dom, env, MAP_STYLE),
});

const OLD_HELP = [
  "Drag: slide the view",
  "Scroll: zoom towards the pointer",
  "W A S D: fly, Q and E: down and up, Shift: faster",
  "Shift-drag a shape: move it",
];
const OLD_KEYS: [string, string][] = [
  ["Drag", "Slide the view"],
  ["Scroll", "Zoom towards the pointer"],
  ["W A S D, Q E", "Fly where the camera points; Q and E go down and up. Shift goes faster"],
  ["Home", "Turn back to straight on, where you are (or click the compass)"],
  ...SHARED_KEYS,
];

cameras.register("free", {
  label: "Free",
  description: "Right-drag turns the camera where it stands, like a free camera in a game.",
  help: ["Right-drag: look around", ...OLD_HELP],
  keys: [["Right-drag", "Look around where the camera stands"], ...OLD_KEYS],
  create: (camera, dom, env) => new Rig(camera, dom, env, FREE_STYLE),
});

cameras.register("orbit", {
  label: "Orbit",
  description: "Right-drag swings the camera around whatever is under the pointer.",
  help: ["Right-drag: turn around what you point at", ...OLD_HELP],
  keys: [["Right-drag", "Turn around what you point at"], ...OLD_KEYS],
  create: (camera, dom, env) => new Rig(camera, dom, env, { ...FREE_STYLE, turn: "pointer" }),
});
