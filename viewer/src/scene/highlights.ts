// What the scene draws to answer the pointer and the selection: outlines that
// stay a few pixels wide at any distance, and a light along a link's route.
//
// WebGL draws plain lines one pixel wide, so a box around a part far away all
// but vanishes on a busy board. These use three's wide lines, whose width is
// in screen pixels: a hover outline reads the same up close and across the map.
import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { exempt, type ExemptReason } from "./dataref";

const BOX = new LineSegmentsGeometry().fromEdgesGeometry(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)));
BOX.userData.shared = true;

function wide(width: number, opacity: number): LineMaterial {
  return new LineMaterial({ color: 0xffffff, linewidth: width, transparent: opacity < 1, opacity, depthWrite: false });
}

/**
 * A unit box outline, scaled over what it marks. With `glow`, a wider faint
 * copy sits under the line, so it reads as lit rather than drawn.
 */
export class Outline extends THREE.Group {
  private readonly materials: LineMaterial[] = [];

  constructor(reason: ExemptReason, width: number, glow = 0) {
    super();
    exempt(this, reason);
    if (glow) this.add(this.line(width + glow, 0.22));
    this.add(this.line(width, 1));
    this.visible = false;
    this.renderOrder = 7;
  }

  private line(width: number, opacity: number): LineSegments2 {
    const material = wide(width, opacity);
    this.materials.push(material);
    const line = new LineSegments2(BOX, material);
    line.renderOrder = 7;
    line.frustumCulled = false;
    return line;
  }

  set color(color: THREE.ColorRepresentation) {
    for (const m of this.materials) m.color.set(color);
  }

  /** Put the box over a part: its centre and size, grown a little so it stands clear. */
  over(position: THREE.Vector3, size: readonly number[], grow: number): void {
    this.position.copy(position);
    this.scale.set(size[0]! * grow, size[1]! * grow, size[2]! * grow);
    this.visible = true;
  }

  override dispose(): void {
    for (const m of this.materials) m.dispose();
  }
}

/** A bright, wide line along a link's whole route, for the link the pointer is over. */
export class RouteLight extends THREE.Group {
  // Drawn over everything: a link runs along floors and inside belts, which would hide most of it.
  private readonly material = Object.assign(wide(4, 0.95), { depthTest: false });
  private readonly glowMaterial = Object.assign(wide(11, 0.25), { depthTest: false });
  private geometry = new LineGeometry();
  private readonly line: Line2;
  private readonly glow: Line2;
  /** The link it is drawn along, so the route is laid out once per link. */
  shows: string | null = null;

  constructor() {
    super();
    exempt(this, "hover");
    this.glow = new Line2(this.geometry, this.glowMaterial);
    this.line = new Line2(this.geometry, this.material);
    for (const l of [this.glow, this.line]) {
      l.frustumCulled = false;
      l.renderOrder = 8;
      this.add(l);
    }
    this.visible = false;
  }

  set color(color: THREE.ColorRepresentation) {
    this.material.color.set(color);
    this.glowMaterial.color.set(color);
  }

  along(key: string, points: readonly THREE.Vector3[]): void {
    this.visible = points.length > 1;
    if (this.shows === key || points.length < 2) return;
    this.shows = key;
    const positions = new Float32Array(points.length * 3);
    points.forEach((p, i) => positions.set([p.x, p.y, p.z], i * 3));
    this.geometry.dispose();
    this.geometry = new LineGeometry();
    this.geometry.setPositions(positions);
    this.line.geometry = this.glow.geometry = this.geometry;
    this.line.computeLineDistances();
  }

  hide(): void {
    this.visible = false;
    this.shows = null;
  }

  override dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.glowMaterial.dispose();
  }
}

/**
 * Outlines for the parts a selection is linked to, in the colour of how they
 * are linked. Made as needed and kept for the next selection.
 */
export class RelatedOutlines extends THREE.Group {
  private readonly boxes: Outline[] = [];
  /** A hub can have hundreds of neighbours; past this many only the links carry the colour. */
  static readonly MAX = 80;

  constructor() {
    super();
    exempt(this, "related");
  }

  show(items: { position: THREE.Vector3; size: readonly number[]; color: THREE.ColorRepresentation }[]): void {
    const shown = items.slice(0, RelatedOutlines.MAX);
    while (this.boxes.length < shown.length) {
      const box = new Outline("related", 2);
      this.boxes.push(box);
      this.add(box);
    }
    this.boxes.forEach((box, i) => {
      const item = shown[i];
      if (!item) {
        box.visible = false;
        return;
      }
      box.color = item.color;
      box.over(item.position, item.size, 1.08);
    });
  }

  override dispose(): void {
    for (const box of this.boxes) box.dispose();
  }
}
