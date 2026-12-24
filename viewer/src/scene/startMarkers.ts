// The markers at starting points: chevrons on the floor pointing in, and a "Start" pin.
import * as THREE from "three";
import type { Stage, StartRecord } from "./stage";
import { dispose } from "../shapes";
import type { Frame } from "../view/compose";
import { tag } from "./dataref";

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

export class StartMarkers {
  readonly startLayer = new THREE.Group();
  readonly starts = new Map<string, StartRecord>();

  constructor(private readonly stage: Stage) {}

  sync(frame: Frame): void {
    const seenStarts = new Set<string>();
    for (const start of frame.starts) {
      seenStarts.add(start.id);
      let record = this.starts.get(start.id);
      if (!record) {
        record = this.build(start.id);
        this.starts.set(start.id, record);
        this.startLayer.add(record.root);
      }
      record.glass = start.glass;
      record.primary = start.primary;
      record.root.scale.setScalar(start.primary ? 1 : 0.6);
      record.pin.title = start.flows.length ? `Starts: ${start.flows.join(", ")}` : "Nothing feeds this, so reading starts here";
      this.stage.pins.set(record.pin, "Start", start.primary && !start.glass, false, false);
    }
    for (const id of [...this.starts.keys()]) if (!seenStarts.has(id)) this.remove(id);
  }

  clear(): void {
    for (const id of [...this.starts.keys()]) this.remove(id);
  }

  private build(id: string): StartRecord {
    const root = new THREE.Group();
    const color = this.stage.theme.tokens.good ?? "#4fd18b";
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
    const pin = this.stage.parts.makePin({ type: "start", id }, "pin-start", root.position);
    pin.dx = -0.5;
    pin.dy = 0.12; // Low, by the chevrons, so it does not cover the name above.
    return { root, chevrons, pin, glass: false, primary: true };
  }

  remove(id: string): void {
    const record = this.starts.get(id);
    if (!record) return;
    this.startLayer.remove(record.root);
    this.stage.pins.remove(record.pin);
    dispose(record.root);
    this.starts.delete(id);
  }

  /**
   * Keep each start marker at the upstream side of its station: on the floor
   * in front of the face work enters by, pointing in.
   */
  place(t: number): void {
    for (const [id, record] of this.starts) {
      const box = this.stage.parts.boxOf(id);
      record.root.visible = Boolean(box);
      if (!box) continue;
      const y = this.stage.mode === "ground" ? box.position.y - box.size[1] / 2 + 0.04 : box.position.y;
      record.root.position.set(box.position.x - box.size[0] / 2 - 0.3, y, box.position.z);
      // Still: an entry point is a fact, but no rate is known for it, so nothing waves (no endless motion without live data).
      for (const mesh of record.chevrons) (mesh.material as THREE.MeshBasicMaterial).opacity = record.glass ? 0.12 : record.primary ? 0.9 : 0.4;
    }
  }
}
