// Requests in flight and log sparks: the part of live data that moves.
//
//   bead   one call along a belt (or along a drift arc), from caller to
//          callee, red when it failed. A request arriving from outside drops
//          onto the station it entered at.
//   spark  one log line rising off the station it was placed on, yellow for a
//          warning and red for an error. Info lines rise faint, at most one a
//          station a tick, so a chatty service does not fog the map.
//
// All of them are copies of one small box in a single draw call, like marks.
// Each copy carries the ref of the belt or station it belongs to, so hovering
// a bead describes the link it is on.
import * as THREE from "three";
import type { World } from "../atlas/world";
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import type { MarkAnchors } from "../scene/marksLayer";
import type { SceneOverlay } from "../scene/SceneView";
import type { Frame } from "../view/compose";
import { nearestVisible } from "../view/visible";
import type { Delta } from "./model";

const BOX = new THREE.BoxGeometry(1, 1, 1);
BOX.userData.shared = true;
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);
const CAPACITY = 800;
/** Seconds a bead takes to cross a belt. Real calls are faster; this is slow enough to follow. */
const TRAVEL = 1.3;
const SPARK = 1.6;
/** Beads one link may add per tick, however many calls it carried: the glow says the rest. */
const PER_LINK = 4;

type Path = { edge: string; reversed: boolean } | { from: string; to: string; arc: boolean } | { drop: string } | { rise: string };

interface Flyer {
  ref: DataRef;
  path: Path;
  start: number;
  life: number;
  size: number;
  color: THREE.Color;
}

export interface BeadColors {
  bead: string;
  failed: string;
  info: string;
  warn: string;
  error: string;
}

export class Beads implements SceneOverlay {
  readonly object = new THREE.Group();
  private readonly mesh: THREE.InstancedMesh;
  private flyers: Flyer[] = [];
  private sizes = new Map<string, Vec3>();
  private frame: Frame | null = null;
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly other = new THREE.Vector3();
  private readonly scale = new THREE.Vector3();
  private readonly identity = new THREE.Quaternion();
  private readonly colors: Record<keyof BeadColors, THREE.Color>;

  constructor(colors: BeadColors) {
    this.mesh = new THREE.InstancedMesh(BOX, new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, transparent: true, opacity: 0.95 }), CAPACITY);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.userData.refs = [];
    this.object.add(this.mesh);
    this.colors = Object.fromEntries(Object.entries(colors).map(([k, v]) => [k, new THREE.Color(v)])) as Record<keyof BeadColors, THREE.Color>;
  }

  get active(): boolean {
    return this.flyers.length > 0;
  }

  setColors(colors: BeadColors): void {
    for (const [k, v] of Object.entries(colors)) this.colors[k as keyof BeadColors].set(v);
  }

  /** Remember where stations are drawn and how big, for drops and sparks. */
  setFrame(frame: Frame | null): void {
    if (frame === this.frame) return;
    this.frame = frame;
    this.sizes = new Map((frame?.nodes ?? []).map((n) => [n.id, n.size]));
  }

  clear(): void {
    this.flyers = [];
  }

  /** Turn what moved since the last tick into beads and sparks. */
  add(world: World, delta: Delta): void {
    const frame = this.frame;
    if (!frame) return;
    const now = performance.now() / 1000;
    const byEnds = new Map<string, { key: string; reversed: boolean }>();
    for (const b of frame.bundles) {
      byEnds.set(`${b.a}|${b.b}`, { key: b.key, reversed: false });
      if (!byEnds.has(`${b.b}|${b.a}`)) byEnds.set(`${b.b}|${b.a}`, { key: b.key, reversed: true });
    }
    const seat = (id: string) => nearestVisible(world, frame.visible, id);
    const room = () => this.flyers.length < CAPACITY;
    const arrived = new Set<string>();
    for (const [a, b, n, failed] of delta.edges) {
      const [sa, sb] = [seat(a), seat(b)];
      if (!sa || !sb || sa === sb) continue;
      arrived.add(b);
      const belt = byEnds.get(`${sa}|${sb}`);
      const count = Math.min(PER_LINK, n);
      for (let i = 0; i < count && room(); i++) {
        const bad = i < failed;
        this.flyers.push({
          ref: belt ? { type: "edge", id: belt.key, part: "bead" } : { type: "live", id: `${sa}|${sb}`, part: "drift" },
          path: belt ? { edge: belt.key, reversed: belt.reversed } : { from: sa, to: sb, arc: true },
          start: now + (i / count) * 0.5,
          life: TRAVEL,
          size: bad ? 0.16 : 0.11,
          color: bad ? this.colors.failed : this.colors.bead,
        });
      }
    }
    // Requests that arrived from outside: drop onto the station.
    for (const [id, [n, failed]] of Object.entries(delta.entities)) {
      if (arrived.has(id)) continue;
      const at = seat(id);
      if (!at || !this.sizes.has(at)) continue;
      const count = Math.min(PER_LINK, n);
      for (let i = 0; i < count && room(); i++) {
        const bad = i < failed;
        this.flyers.push({
          ref: { type: "entity", id: at, part: "bead" },
          path: { drop: at },
          start: now + (i / count) * 0.5,
          life: 0.9,
          size: bad ? 0.16 : 0.11,
          color: bad ? this.colors.failed : this.colors.bead,
        });
      }
    }
    const infoDone = new Set<string>();
    for (const line of delta.logs.slice(-120)) {
      const at = line.entity ? seat(line.entity) : null;
      if (!at || !this.sizes.has(at) || !room()) continue;
      const level = line.level === "error" || line.level === "fatal" ? "error" : line.level === "warn" ? "warn" : "info";
      if (level === "info") {
        if (infoDone.has(at)) continue;
        infoDone.add(at);
      }
      this.flyers.push({
        ref: { type: "entity", id: at, part: "spark" },
        path: { rise: at },
        start: now + Math.random() * 0.4,
        life: SPARK,
        size: level === "info" ? 0.06 : 0.1,
        color: this.colors[level],
      });
    }
  }

  place(_t: number, anchors: MarkAnchors): void {
    const now = performance.now() / 1000;
    this.flyers = this.flyers.filter((f) => now < f.start + f.life);
    const mesh = this.mesh;
    const refs: DataRef[] = [];
    let i = 0;
    for (const f of this.flyers) {
      const k = (now - f.start) / f.life;
      if (k < 0) continue;
      const at = this.where(f, k, anchors);
      if (!at) continue;
      let size = f.size;
      if ("rise" in f.path) size *= 1 - k * 0.6;
      this.scale.set(size, size, size);
      mesh.setMatrixAt(i, this.matrix.compose(this.position, this.identity, this.scale));
      mesh.setColorAt(i, f.color);
      refs.push(f.ref);
      i++;
    }
    for (let j = i; j < mesh.count; j++) mesh.setMatrixAt(j, HIDDEN);
    mesh.count = i;
    mesh.userData.refs = refs;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  private where(f: Flyer, k: number, anchors: MarkAnchors): THREE.Vector3 | null {
    const p = f.path;
    if ("edge" in p) {
      const at = anchors.along(p.edge, p.reversed ? 1 - k : k, this.position);
      if (at) this.position.y += 0.12;
      return at;
    }
    if ("from" in p) {
      const a = anchors.node(p.from);
      const b = anchors.node(p.to);
      if (!a || !b) return null;
      const ha = (this.sizes.get(p.from)?.[1] ?? 0) / 2;
      const hb = (this.sizes.get(p.to)?.[1] ?? 0) / 2;
      this.position.lerpVectors(this.other.copy(a).setY(a.y + ha), b, k);
      this.position.y = (a.y + ha) * (1 - k) + (b.y + hb) * k + Math.sin(k * Math.PI) * (0.6 + 0.15 * a.distanceTo(b));
      return this.position;
    }
    const id = "drop" in p ? p.drop : p.rise;
    const node = anchors.node(id);
    if (!node) return null;
    const h = (this.sizes.get(id)?.[1] ?? 0.5) / 2;
    this.position.copy(node);
    this.position.y += "drop" in p ? h + 1.4 * (1 - k * k) : h + 0.1 + 1.1 * k;
    return this.position;
  }

  dispose(): void {
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}
