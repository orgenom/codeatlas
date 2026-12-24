// The pointer over the map: what it is on, clicks, double clicks, the menu, and Shift-drag to move a part.
//
// `pick` answers to the pixel from what is drawn (scene/picker.ts). `pointUnder` answers from the parts' boxes,
// cheaply enough to be asked on every frame of a wheel or key move.
import * as THREE from "three";
import type { Stage, Pick } from "./stage";
import type { Vec3 } from "../layout/types";
import { CUE } from "../view/cues";
import { refKey } from "./dataref";
import { IdPicker } from "./picker";
import { rayBox } from "./rayBox";

/** After the scene changes, how long before asking again what is under a pointer that has not moved. */
const HOVER_SETTLE_MS = 120;

export class Pointing {
  private readonly raycaster = new THREE.Raycaster();
  readonly picker = new IdPicker();
  private pointer = { x: 0, y: 0, moved: false, down: false, downX: 0, downY: 0 };
  drag: { id: string; plane: THREE.Plane; offset: THREE.Vector3; start: THREE.Vector3 } | null = null;
  private hovered: string | null = null;
  hoverRef: Pick | null = null;
  /** Whether a click on what is hovered does something new: the hand, the outline and the pin follow it. */
  hoverActs = false;
  hoverPinned: string | null = null;
  private hoverEvent: PointerEvent | null = null;
  /** The last pointer move over the scene, so what is under a still pointer is asked again when the frame changes. */
  private lastHover: PointerEvent | null = null;
  /** When to ask again what is under a still pointer after the scene changed (0: not owed). */
  private hoverStaleAt = 0;
  /** The last answer to "what is under this pixel", good until anything is drawn or changed. */
  private picked: { x: number; y: number; epoch: number; found: Pick | null } | null = null;
  private pickEpoch = 0;
  /** Something that can be pointed at may have changed since the last draw (not just the hover outline). */
  pickStale = true;

  constructor(private readonly stage: Stage) {}

  /** The scene is about to be drawn. If anything in it changed, what was under the pointer may not be there any more. */
  drew(changed: boolean): void {
    if (this.pickStale || changed) this.pickEpoch++;
    this.pickStale = false;
  }

  /** Aim the ray through a place on the page. */
  private setRay(clientX: number, clientY: number): void {
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(
      new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1),
      this.stage.camera,
    );
  }

  /** The nearest part the ray meets, by its box. Asked on every frame of a wheel or key move: see scene/rayBox.ts. */
  private hitNode(): { id: string; point: THREE.Vector3 } | null {
    const { origin, direction } = this.raycaster.ray;
    let best: string | null = null;
    let nearest = Infinity;
    for (const [id, record] of this.stage.parts.nodes) {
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
  pointUnder(clientX: number, clientY: number): THREE.Vector3 | null {
    this.setRay(clientX, clientY);
    const hit = this.hitNode();
    if (hit) return hit.point;
    if (this.stage.mode !== "ground" || !this.stage.frame) return null;
    const y = this.stage.parts.floorHeight();
    if (y == null) return null;
    const point = this.raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
    // A grazing ray meets the floor far away, which would make one scroll step a leap.
    return point && point.distanceTo(this.stage.camera.position) < 600 ? point : null;
  }

  /** The point in the scene under a page position (on a shape, else on the floor), or null. */
  pointAt(clientX: number, clientY: number, atTarget = false): Vec3 | null {
    // Things lifted off the map (an opened part's card) are not shapes the ray meets: there the point is
    // taken as far off as what the camera looks at, which is what it was framed on.
    let p = atTarget ? null : this.pointUnder(clientX, clientY);
    if (!p) {
      this.setRay(clientX, clientY);
      p = this.raycaster.ray.at(this.stage.camera.position.distanceTo(this.stage.controls.target), new THREE.Vector3());
    }
    return [p.x, p.y, p.z];
  }

  /** What is drawn under the pointer, to the pixel. See picker.ts. */
  private pick(event: PointerEvent | MouseEvent): Pick | null {
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    const x = Math.round(event.clientX - rect.left);
    const y = Math.round(event.clientY - rect.top);
    // Nothing was drawn or changed since this very spot was last asked about (a hover, then the click
    // on it; the two halves of a double-click): the answer is the same, and asking costs a draw.
    const last = this.picked;
    if (last && last.x === x && last.y === y && last.epoch === this.pickEpoch && !this.stage.links.staleEdges.size && !this.stage.links.staleTrunks.size) return last.found;
    this.stage.syncDraws();
    const found = this.picker.pick(this.stage.renderer, this.stage.scene, this.stage.camera, x, y, this.stage.backLayer);
    this.stage.programs.keep();
    this.picked = { x, y, epoch: this.pickEpoch, found };
    return found;
  }

  /** What a click does may have changed: ask again, once the change has been drawn and things stand still. */
  stale(): void {
    this.pickEpoch++;
    // Reading what is under the pointer makes the page wait for the graphics card to finish everything it was just
    // handed, so asking in the same frame as the change put that wait into every click (measured: 13 to 40 ms).
    if (!this.lastHover || this.hovered === null) return;
    this.hoverStaleAt = performance.now() + HOVER_SETTLE_MS;
    this.hovered = "\u0000stale";
  }

  /** Answer the pointer: a move since the last frame, or a still pointer over a scene that has changed and settled. */
  answer(now: number): void {
    if (this.hoverEvent) return this.hover();
    if (!this.hoverStaleAt || now < this.hoverStaleAt || this.stage.parts.unsettled.size || this.stage.trips.cameraMove || this.pointer.down) return;
    this.hoverStaleAt = 0;
    if (!this.lastHover) return;
    this.hoverEvent = this.lastHover;
    this.hover();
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
    if (key !== this.hovered) this.hoverActs = Boolean(pick) && (this.stage.callbacks.acts?.(pick!) ?? true);
    this.stage.renderer.domElement.style.cursor = pick && this.hoverActs ? "pointer" : "";
    if (key !== this.hovered || pick) this.stage.callbacks.onHover(pick, event.clientX, event.clientY);
    if (key === this.hovered) return;
    this.hovered = key;
    this.stage.repaint(); // The box around what is hovered has to be redrawn. Nothing that can be pointed at changed.
    // A part whose click does nothing new (the opened part's own die) does not pop its name pin over itself.
    const entity = pick?.type === "entity" && this.hoverActs ? pick.id : null;
    if (entity && entity !== this.hoverPinned && this.stage.motion && CUE.hoverMs > 0) {
      this.stage.nudges.cues.trigger(entity, "hover", this.stage.clock.getElapsedTime(), CUE.hoverMs / 1000);
    }
    if (entity === this.hoverPinned) return;
    for (const id of [this.hoverPinned, entity]) {
      const record = id ? this.stage.parts.nodes.get(id) : null;
      if (record) this.stage.pins.set(record.pin, record.name, this.stage.names.named(id!, record.label, record.pin.selected) || id === entity, record.glass, record.pin.selected);
    }
    this.hoverPinned = entity;
    this.stage.repaint();
  }

  bind(): void {
    const dom = this.stage.renderer.domElement;
    dom.addEventListener("pointerdown", (event) => {
      this.pointer.down = true;
      this.pointer.moved = false;
      this.pointer.downX = event.clientX;
      this.pointer.downY = event.clientY;
      if (event.button !== 0 || !event.shiftKey) return;
      // Shift-drag moves a shape. The new position is saved to the sidecar.
      const id = this.pickNode(event);
      const record = id ? this.stage.parts.nodes.get(id) : null;
      if (!id || !record) return;
      const normal =
        this.stage.mode === "ground" ? new THREE.Vector3(0, 1, 0) : this.stage.camera.getWorldDirection(new THREE.Vector3()).negate();
      const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, record.position);
      const hit = this.raycaster.ray.intersectPlane(plane, new THREE.Vector3());
      if (!hit) return;
      this.drag = { id, plane, offset: record.position.clone().sub(hit), start: record.position.clone() };
      this.stage.controls.enabled = false;
      dom.setPointerCapture(event.pointerId);
    });
    dom.addEventListener("pointermove", (event) => {
      if (this.drag) {
        this.setRay(event.clientX, event.clientY);
        const hit = this.raycaster.ray.intersectPlane(this.drag.plane, new THREE.Vector3());
        const record = this.stage.parts.nodes.get(this.drag.id);
        if (hit && record) {
          record.target.copy(hit.add(this.drag.offset));
          record.position.copy(record.target);
          this.stage.parts.placeNode(record);
          this.stage.reattach();
          this.stage.invalidate();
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
        const record = this.stage.parts.nodes.get(this.drag.id);
        const delta = record ? record.position.clone().sub(this.drag.start) : new THREE.Vector3();
        const id = this.drag.id;
        this.drag = null;
        this.stage.controls.enabled = true;
        if (delta.length() > 0.01) this.stage.callbacks.onDragEnd(id, [delta.x, delta.y, delta.z]);
        return;
      }
      // Only a press that stayed put is a click. Anything else moved the camera, also when it was let go where it began.
      if (this.pointer.moved || Math.hypot(event.clientX - this.pointer.downX, event.clientY - this.pointer.downY) > 4) return;
      if (event.button === 2) this.stage.callbacks.onMenu(this.pick(event), event.clientX, event.clientY);
      if (event.button !== 0) return;
      this.stage.callbacks.onSelect(this.pick(event));
    });
    dom.addEventListener("pointercancel", () => (this.pointer.down = false));
    dom.addEventListener("pointerleave", () => {
      this.hoverEvent = this.lastHover = null;
      if (this.hovered === null) return;
      this.hovered = null;
      this.hoverRef = null;
      const record = this.hoverPinned ? this.stage.parts.nodes.get(this.hoverPinned) : null;
      if (record) this.stage.pins.set(record.pin, record.name, this.stage.names.named(this.hoverPinned!, record.label, record.pin.selected), record.glass, record.pin.selected);
      this.hoverPinned = null;
      this.stage.callbacks.onHover(null, 0, 0);
      this.stage.invalidate();
    });
    dom.addEventListener("dblclick", (event) => {
      const pick = this.pick(event);
      if (pick) this.stage.callbacks.onOpen(pick);
    });
  }

  dispose(): void {
    this.picker.dispose();
  }
}
