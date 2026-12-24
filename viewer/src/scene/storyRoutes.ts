// The routes a story draws over the map: ribbons along its links, which can draw themselves in and follow the links when those are routed again.
import * as THREE from "three";
import type { Stage, StoryRoute } from "./stage";
import { tag } from "./dataref";

export class StoryRoutes {
  /** What the open story asked to have drawn: each route is a list of links, with a colour and how strong. */
  private wish: StoryRoute[] = [];
  /** Clock seconds until which some story route is still drawing itself in. */
  revealUntil = 0;
  private readonly group = new THREE.Group();

  constructor(private readonly stage: Stage) {}

  /**
   * Draw a story's routes on the map and keep them until told otherwise: the
   * chapter being read, bright, and the one before it, faint. They follow the
   * links if those are routed again. An empty list takes them away.
   */
  set(routes: StoryRoute[]): void {
    const now = this.stage.clock.getElapsedTime();
    // A route that draws itself in is timed from now, once: building it again (links routed again) keeps its time.
    const before = new Map(this.wish.filter((r) => r.id && r.revealAt != null).map((r) => [r.id!, r.revealAt!]));
    this.wish = routes.map((r) => (r.reveal && r.revealAt == null ? { ...r, revealAt: (r.id ? before.get(r.id) : undefined) ?? now + (r.reveal.after ?? 0) } : r));
    this.revealUntil = Math.max(0, ...this.wish.map((r) => (r.reveal && r.revealAt != null ? r.revealAt + r.reveal.seconds : 0)));
    this.build();
  }

  /** Links may have been routed again: the story's routes follow them. */
  reroute(): void {
    if (this.wish.length) this.build();
  }

  /** Whether some route is still drawing itself in. */
  revealing(t: number): boolean {
    return t < this.revealUntil + 0.1;
  }

  /** Story routes that draw themselves in: each link is shown as far as the route has come. */
  reveal(t: number): void {
    for (const child of this.group.children) {
      const mesh = child as THREE.Mesh;
      const reveal = mesh.userData.reveal as { at: number; seconds: number; from: number; to: number; count: number } | undefined;
      if (!reveal) continue;
      const k = Math.min(1, Math.max(0, (t - reveal.at) / reveal.seconds));
      const eased = k * k * (3 - 2 * k);
      const shown = Math.min(1, Math.max(0, (eased - reveal.from) / Math.max(1e-6, reveal.to - reveal.from)));
      mesh.geometry.setDrawRange(0, Math.floor(shown * reveal.count) * 6);
      mesh.visible = shown > 0;
    }
  }

  private build(): void {
    if (!this.group.parent) {
      this.group.renderOrder = 7;
      this.stage.scene.add(this.group);
    }
    for (const child of [...this.group.children]) {
      const mesh = child as THREE.Mesh;
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
      this.group.remove(mesh);
    }
    // As wide as a link reads from the distance the whole scene is seen at, so it is a line and not a road.
    const box = new THREE.Box3();
    for (const record of this.stage.parts.nodes.values()) box.expandByPoint(record.target);
    const width = box.isEmpty() ? 0.2 : Math.max(0.12, Math.min(0.5, box.getSize(new THREE.Vector3()).length() * 0.0018));
    for (const route of this.wish) {
      const material = new THREE.MeshBasicMaterial({ color: route.color, transparent: true, opacity: route.opacity, depthTest: false, side: THREE.DoubleSide, forceSinglePass: true });
      const lines: { key: string; points: THREE.Vector3[]; length: number }[] = [];
      for (const link of route.links) {
        const edge = this.stage.links.edges.get(link.key);
        if (!edge) continue;
        const points: THREE.Vector3[] = [];
        let length = 0;
        for (let i = 0; i <= 32; i++) {
          points.push(this.stage.links.pointOn(edge, link.reversed ? 1 - i / 32 : i / 32, new THREE.Vector3()));
          if (i) length += points[i]!.distanceTo(points[i - 1]!);
        }
        lines.push({ key: link.key, points, length });
      }
      const total = lines.reduce((sum, l) => sum + l.length, 0) || 1;
      let walked = 0;
      for (const line of lines) {
        const mesh = new THREE.Mesh(this.ribbon(line.points, width * (route.opacity < 0.5 ? 0.7 : 1), 0.1, route.dashed ? Math.max(2, Math.round(line.length / (width * 6))) : 0), material);
        mesh.renderOrder = 7;
        mesh.frustumCulled = false;
        if (route.reveal && route.revealAt != null) {
          // In travel order: this link draws while the route's reveal passes from where it starts to where it ends.
          mesh.userData.reveal = { at: route.revealAt, seconds: route.reveal.seconds, from: walked / total, to: (walked + line.length) / total, count: line.points.length - 1 };
          walked += line.length;
        }
        // Drawn over a link, it stands for that link: clicking it is clicking the link.
        tag(mesh, { type: "edge", id: line.key });
        this.group.add(mesh);
      }
    }
    this.reveal(this.stage.clock.getElapsedTime());
    this.stage.invalidate();
  }

  /** A ribbon a little above a route, as triangles, in travel order. */
  private ribbon(points: THREE.Vector3[], width: number, lift = 0.14, dashes = 0): THREE.BufferGeometry {
    const half = Math.max(0.05, width) / 2;
    const position = new Float32Array(points.length * 6);
    const index: number[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    const side = new THREE.Vector3(1, 0, 0);
    const along = new THREE.Vector3();
    for (let i = 0; i < points.length; i++) {
      along.subVectors(points[Math.min(points.length - 1, i + 1)]!, points[Math.max(0, i - 1)]!);
      const flat = new THREE.Vector3().crossVectors(along, up);
      if (flat.lengthSq() > 1e-8) side.copy(flat.normalize());
      const p = points[i]!;
      position.set([p.x - side.x * half, p.y + lift, p.z - side.z * half, p.x + side.x * half, p.y + lift, p.z + side.z * half], i * 6);
      // Dashed: every other stretch of the line is left out (a route still to come).
      const gap = dashes > 0 && Math.floor(((i - 0.5) / (points.length - 1)) * dashes * 2) % 2 === 1;
      if (i) index.push(...(gap ? [i * 2 - 2, i * 2 - 2, i * 2 - 2, i * 2 - 2, i * 2 - 2, i * 2 - 2] : [i * 2 - 2, i * 2 - 1, i * 2, i * 2 - 1, i * 2 + 1, i * 2]));
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
    geometry.setIndex(index);
    return geometry;
  }
}
