// Camera controls. A scheme decides what the mouse and keys do, and the scene
// only talks to it through the small `CameraRig` interface below. Schemes are
// registry entries, so the choice is a setting and a plugin can add its own.
//
// Both built-in schemes share everything except what a right-drag turns around:
//
//   free   the camera turns where it stands, like the free camera in a game or
//          an editor viewport. Fly with the keys.
//   orbit  the camera swings around the thing under the pointer, which keeps
//          that thing in view while you look at it from all sides.
//
// Nothing here has inertia. The view moves while the hand moves and stops when
// it stops.
import * as THREE from "three";
import { Registry } from "../registry";

export interface CameraRig {
  /** The point the camera is looking at. Used to frame and to fly to things. */
  readonly target: THREE.Vector3;
  /** False while something else owns the pointer, such as dragging a shape. */
  enabled: boolean;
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
}

export interface CameraScheme {
  label: string;
  description: string;
  /** One line per control, shown in Settings. */
  help: string[];
  create(camera: THREE.PerspectiveCamera, dom: HTMLElement, env: RigEnvironment): CameraRig;
}

export const cameras = new Registry<CameraScheme>("camera scheme");

const UP = new THREE.Vector3(0, 1, 0);
/** Radians turned per pixel dragged. */
const TURN = 0.0042;
/** How steeply the camera may look up or down, just short of straight. */
const STEEP = Math.PI / 2 - 0.02;
const KEYS: Record<string, [x: number, y: number, z: number]> = {
  w: [0, 0, 1],
  s: [0, 0, -1],
  a: [-1, 0, 0],
  d: [1, 0, 0],
  e: [0, 1, 0],
  q: [0, -1, 0],
};

class Rig implements CameraRig {
  readonly target = new THREE.Vector3();
  enabled = true;
  private yaw = 0;
  private pitch = 0;
  /** Distance from the camera to `target`. Sets how fast panning and flying feel. */
  private reach = 10;
  private moved = true;
  private drag: { kind: "pan" | "turn"; x: number; y: number; pivot: THREE.Vector3 | null; depth: number } | null = null;
  private readonly held = new Set<string>();
  private fast = false;
  private readonly stop = new AbortController();

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly dom: HTMLElement,
    private readonly env: RigEnvironment,
    private readonly turnAround: "self" | "pointer",
  ) {
    const signal = this.stop.signal;
    dom.addEventListener("pointerdown", (e) => this.down(e), { signal });
    dom.addEventListener("pointermove", (e) => this.move(e), { signal });
    dom.addEventListener("pointerup", (e) => this.up(e), { signal });
    dom.addEventListener("pointercancel", (e) => this.up(e), { signal });
    dom.addEventListener("wheel", (e) => this.wheel(e), { signal, passive: false });
    dom.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
    window.addEventListener("keydown", (e) => this.key(e, true), { signal });
    window.addEventListener("keyup", (e) => this.key(e, false), { signal });
    window.addEventListener("blur", () => this.held.clear(), { signal });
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

  /** World units covered by one pixel, at a distance in front of the camera. */
  private perPixel(depth: number): number {
    return (2 * depth * Math.tan((this.camera.fov * Math.PI) / 360)) / Math.max(1, this.dom.clientHeight);
  }

  private down(event: PointerEvent): void {
    // Shift with the left button moves a shape, which the scene handles.
    if (!this.enabled || this.drag || (event.button === 0 && event.shiftKey)) return;
    const turn = event.button === 2 || (event.button === 0 && event.altKey);
    if (!turn && event.button !== 0 && event.button !== 1) return;
    if (event.button === 1) event.preventDefault(); // No auto-scroll cursor.
    const under = this.env.pointUnder(event.clientX, event.clientY);
    const depth = under ? Math.max(0.5, under.clone().sub(this.camera.position).dot(this.forward())) : this.reach;
    this.drag = {
      kind: turn ? "turn" : "pan",
      x: event.clientX,
      y: event.clientY,
      pivot: turn && this.turnAround === "pointer" ? (under ?? this.target.clone()) : null,
      depth,
    };
    this.dom.setPointerCapture(event.pointerId);
    this.env.onGrab();
  }

  private move(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag || !this.enabled) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    drag.x = event.clientX;
    drag.y = event.clientY;
    if (drag.kind === "pan") {
      // The scene follows the hand: what was under the pointer stays under it.
      const k = this.perPixel(drag.depth);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
      this.camera.position.addScaledVector(right, -dx * k).addScaledVector(up, dy * k);
      this.apply();
      return;
    }
    const yaw = -dx * TURN;
    const pitch = THREE.MathUtils.clamp(this.pitch - dy * TURN, -STEEP, STEEP) - this.pitch;
    if (drag.pivot) {
      // Swing the camera around the pivot by the same angles it turns by.
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
      const turn = new THREE.Quaternion().setFromAxisAngle(UP, yaw).multiply(new THREE.Quaternion().setFromAxisAngle(right, pitch));
      this.camera.position.sub(drag.pivot).applyQuaternion(turn).add(drag.pivot);
    }
    this.yaw += yaw;
    this.pitch += pitch;
    this.apply();
  }

  private up(event: PointerEvent): void {
    if (!this.drag) return;
    this.drag = null;
    if (this.dom.hasPointerCapture(event.pointerId)) this.dom.releasePointerCapture(event.pointerId);
  }

  private wheel(event: WheelEvent): void {
    if (!this.enabled) return;
    event.preventDefault();
    this.env.onGrab();
    const lines = event.deltaMode === 1 ? event.deltaY * 32 : event.deltaY;
    // Move a share of the way to whatever is under the pointer, so you zoom into what you point at.
    const under = this.env.pointUnder(event.clientX, event.clientY) ?? this.rayPoint(event.clientX, event.clientY);
    const share = 1 - Math.exp(THREE.MathUtils.clamp(lines, -600, 600) * 0.0014);
    const step = under.sub(this.camera.position);
    const distance = step.length();
    // Never pass through the thing itself.
    const travel = share > 0 ? Math.min(share * distance, Math.max(0, distance - 0.6)) : share * distance;
    if (distance > 1e-6) this.camera.position.addScaledVector(step, travel / distance);
    this.reach = THREE.MathUtils.clamp(this.reach - travel, 1, MAX_REACH);
    this.apply();
  }

  /** The point on the pointer's ray at the current reach, for zooming over empty space. */
  private rayPoint(clientX: number, clientY: number): THREE.Vector3 {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector3(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1, 0.5);
    const direction = ndc.unproject(this.camera).sub(this.camera.position).normalize();
    return this.camera.position.clone().addScaledVector(direction, this.reach);
  }

  private key(event: KeyboardEvent, down: boolean): void {
    const target = event.target as HTMLElement | null;
    this.fast = event.shiftKey;
    if (!down) {
      this.held.delete(event.key.toLowerCase());
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName)) return;
    const key = event.key.toLowerCase();
    if (KEYS[key]) {
      this.held.add(key);
      this.env.onGrab();
    }
  }

  update(dt: number): boolean {
    if (this.enabled && this.held.size) {
      const push = new THREE.Vector3();
      for (const key of this.held) push.add(new THREE.Vector3(...KEYS[key]!));
      if (push.lengthSq() > 0) {
        const speed = Math.max(2, this.reach) * (this.fast ? 2.4 : 0.9) * dt;
        const forward = this.forward();
        const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
        this.camera.position
          .addScaledVector(right, push.x * speed)
          .addScaledVector(UP, push.y * speed)
          .addScaledVector(forward, push.z * speed);
        this.apply();
      }
    }
    const moved = this.moved;
    this.moved = false;
    return moved;
  }

  dispose(): void {
    this.stop.abort();
  }
}

const SHARED_HELP = [
  "Drag: slide the view",
  "Scroll: zoom towards the pointer",
  "W A S D: fly, Q and E: down and up, Shift: faster",
  "Shift-drag a shape: move it",
];

cameras.register("free", {
  label: "Free",
  description: "Right-drag turns the camera where it stands, like a free camera in a game.",
  help: ["Right-drag: look around", ...SHARED_HELP],
  create: (camera, dom, env) => new Rig(camera, dom, env, "self"),
});

cameras.register("orbit", {
  label: "Orbit",
  description: "Right-drag swings the camera around whatever is under the pointer.",
  help: ["Right-drag: turn around what you point at", ...SHARED_HELP],
  create: (camera, dom, env) => new Rig(camera, dom, env, "pointer"),
});
