// Where things in the scene are on the page, for the panels and cards that point at them.
import * as THREE from "three";
import { type Stage, type EdgeRecord, sub3 } from "./stage";
import type { Vec3 } from "../layout/types";
import { boxOnPage, freeRect } from "./keepClear";
import type { Project } from "./legible";

export class OnPage {

  constructor(private readonly stage: Stage) {}

  /** A page projection for a camera, in CSS pixels of the view. */
  projector(camera: THREE.Camera): Project {
    const w = this.stage.host.clientWidth || 1;
    const h = this.stage.host.clientHeight || 1;
    const v = new THREE.Vector3();
    return (p) => {
      v.set(p[0], p[1], p[2]).project(camera);
      return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, ok: v.z > -1 && v.z < 1 };
    };
  }

  /** Where a point in the scene is on the page, or null when it is behind the camera. */
  toPage(point: Vec3): { x: number; y: number } | null {
    const v = new THREE.Vector3(point[0], point[1], point[2]).project(this.stage.camera);
    if (v.z < -1 || v.z > 1) return null;
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
  }

  /** The box a part stands in on the page, or null when it is not drawn or behind the camera. */
  partOnPage(id: string): { left: number; top: number; right: number; bottom: number } | null {
    const box = this.stage.parts.boxAround([id]);
    if (!box) return null;
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    const on = boxOnPage({ lo: box.min.toArray() as Vec3, hi: box.max.toArray() as Vec3, view: this.stage.trips.pose(), fov: this.stage.camera.fov, width: rect.width, height: rect.height });
    return on && { left: on.left + rect.left, top: on.top + rect.top, right: on.right + rect.left, bottom: on.bottom + rect.top };
  }

  /** The point on the floor in the middle of what the panels leave free: what the reader is looking at. */
  lookingAt(): Vec3 {
    const [width, height] = [Math.max(1, this.stage.host.clientWidth), Math.max(1, this.stage.host.clientHeight)];
    const free = freeRect({ width, height, covers: this.stage.trips.kept.covers });
    const { position: eye, target } = this.stage.trips.pose();
    const through = new THREE.Vector3(((free.left + free.right) / width) - 1, 1 - (free.top + free.bottom) / height, 0.5).unproject(this.stage.camera);
    const [dx, dy, dz] = sub3(through.toArray() as Vec3, eye);
    const t = (target[1] - eye[1]) / dy;
    return dy < 0 && t > 0 && Number.isFinite(t) ? [eye[0] + dx * t, target[1], eye[2] + dz * t] : target;
  }

  /**
   * Where a thing is on screen, in page pixels: the middle of its top, and about
   * how wide it looks. Null when it is not drawn or is behind the camera.
   */
  screenOf(id: string): { x: number; y: number; r: number } | null {
    const box = this.stage.parts.boxOf(id);
    if (!box) return null;
    const top = box.position.clone();
    top.y += box.size[1] / 2;
    const p = top.clone().project(this.stage.camera);
    if (p.z > 1) return null;
    const side = top.clone();
    side.x += Math.max(box.size[0], box.size[2]) / 2;
    const q = side.project(this.stage.camera);
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    return { x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height, r: Math.max(6, (Math.abs(q.x - p.x) / 2) * rect.width) };
  }

  /**
   * The link drawn between two drawn things, as points in page pixels from `a` to `b`, along the shape it is drawn
   * with. Null when no link is drawn between them, its route is still being worked out, or it runs behind the camera.
   */
  linkOnScreen(a: string, b: string): { x: number; y: number }[] | null {
    let found: EdgeRecord | null = null;
    for (const record of this.stage.links.edges.values()) {
      if (!record.visible || !((record.a === a && record.b === b) || (record.a === b && record.b === a))) continue;
      // A link that runs this way over one that runs back.
      if (!found || record.a === a) found = record;
      if (record.a === a) break;
    }
    if (!found) return null;
    const rect = this.stage.renderer.domElement.getBoundingClientRect();
    // A routed link turns only at its own points; an arc is sampled along its bow.
    const at = found.path ? found.line.points : Array.from({ length: 17 }, (_, i) => this.stage.links.pointOn(found!, i / 16, new THREE.Vector3()));
    const out: { x: number; y: number }[] = [];
    for (const point of at) {
      const p = point.clone().project(this.stage.camera);
      if (p.z > 1 || !Number.isFinite(p.x)) return null;
      out.push({ x: rect.left + ((p.x + 1) / 2) * rect.width, y: rect.top + ((1 - p.y) / 2) * rect.height });
    }
    return found.a === a ? out : out.reverse();
  }
}
