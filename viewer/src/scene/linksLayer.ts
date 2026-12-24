// The links between parts, and the trunks several of them share.
//
// A link always has the line it runs along (scene/pathline.ts). Its full shape is built only while it is drawn in
// full (scene/detail.ts decides) and is flattened into copies each time it changes, a few links a frame.
import * as THREE from "three";
import { type Stage, type Pick, type EdgeRecord, type TrunkRecord, unseen, sameAs, lookKey, v3, setGlass } from "./stage";
import { buildContext, dispose, shapes, type Connector, type ConnectorContext, type ConnectorShape } from "../shapes";
import type { Vec3 } from "../layout/types";
import type { Frame, FrameEdge } from "../view/compose";
import { FIRST } from "../view/firstView";
import { tag } from "./dataref";
import { partsOf } from "./instances";
import { PathLine } from "./pathline";
import { crossings } from "./crossings";
import { linkRule, linkWidth, regionsOf } from "./legible";

/** How near the camera must be for a link's full shape, by connector, at width 1 and one link in the bundle. */
const LINK_REACH: Record<string, number> = { line: 45, arc: 60, pipe: 110 };

/** Most full link shapes built in one frame. The rest wait a frame, as lines, so a fast zoom never stalls. */
const BUILDS_PER_FRAME = 250;

/**
 * And the most time spent building them in one frame. A count alone let a small map build every
 * link in the frame after a level opened (20 to 30 ms, three or four frames of a fast screen).
 */
const BUILD_MS = 4;

/** How solid a link nobody cited a source for is drawn: a ghost of its own shape. */
const INFERRED_OPACITY = 0.4;

/** Where the line from one box's centre towards a point leaves the box. */
function exitPoint(center: THREE.Vector3, size: Vec3, towards: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
  const d = out.copy(towards).sub(center);
  let t = 1;
  const half = [size[0] / 2, size[1] / 2, size[2] / 2];
  const parts = [d.x, d.y, d.z];
  for (let i = 0; i < 3; i++) {
    const p = Math.abs(parts[i]!);
    if (p > 1e-9) t = Math.min(t, half[i]! / p);
  }
  return out.copy(center).addScaledVector(d, Math.min(1, t));
}

export class LinksLayer {
  readonly edgeLayer = new THREE.Group();
  readonly edges = new Map<string, EdgeRecord>();
  readonly trunks = new Map<string, TrunkRecord>();
  /** Goes up whenever a link's record is made or dropped, so what was looked up from the records is looked up again. */
  private edgeEpoch = 0;
  /** A link runs somewhere new, so the marks on links must be placed again. */
  anchorsMoved = false;
  /** The last full pass over the trunks, so the next one over the same trunks is a walk down a list. */
  trunkPass: { of: Frame["trunks"]; epoch: number; routing: string; items: { trunk: Frame["trunks"][number]; record: TrunkRecord; list: EdgeRecord[] }[] } | null = null;
  /** Links whose drawing changed since the last frame: moved, routed, shown or hidden. */
  readonly staleEdges = new Set<string>();
  readonly staleTrunks = new Set<string>();
  /** Each link's width multiplier and dimming at this view (scene/legible.ts `linkRule`), by drawn key (`l:` or `t:`). Absent: as built. */
  private linkRules = new Map<string, { scale: number; dim: number }>();
  private walls: { frame: Frame; list: { center: Vec3; size: Vec3; color: string }[] } | null = null;
  scratchA = new THREE.Vector3();
  scratchB = new THREE.Vector3();

  constructor(private readonly stage: Stage) {}

  /** Bring the links in step with a frame, then the trunks they share. */
  sync(frame: Frame): void {
    const seenEdges = new Set<string>();
    for (const edge of frame.edges) {
      seenEdges.add(edge.key);
      let record = this.edges.get(edge.key);
      // "Faint" only shows on a link that is not glass. A glass link keeps what it was built with,
      // so putting a focus on the scene does not rebuild every link in it.
      const faint = edge.glass && record ? record.faint : edge.faint;
      const flags = (edge.directed ? 1 : 0) | (faint ? 2 : 0) | (edge.selected ? 4 : 0) | (edge.inferred ? 8 : 0) | (edge.role === "uses" ? 16 : edge.role === "usedBy" ? 32 : 0);
      const signature =
        record && sameAs(record.seen, edge.look, edge.bundle, flags, frame.routing)
          ? record.signature
          : `${lookKey(edge.look)}|${edge.bundle}|${edge.directed ? 1 : 0}${faint ? 1 : 0}${edge.selected ? 1 : 0}${edge.inferred ? 1 : 0}${edge.role ?? ""}|${frame.routing}`;
      if (!record || record.signature !== signature) {
        const previous = record;
        record = this.buildEdge(faint === edge.faint ? edge : { ...edge, faint }, signature);
        sameAs(record.seen, edge.look, edge.bundle, flags, frame.routing);
        if (previous) {
          // The same link with a new look: keep where it runs, build its shape again when needed.
          this.dropConnector(previous);
          record.line = previous.line;
          record.path = previous.path;
          record.from.copy(previous.from);
          record.to.copy(previous.to);
          record.glass = previous.glass;
          record.visible = previous.visible;
          // It stays the same record, so what points at it (a trunk's riders) still does.
          record = Object.assign(previous, record);
        } else {
          this.edges.set(edge.key, record);
          this.edgeEpoch++;
        }
        this.staleEdges.add(edge.key);
      }
      record.asked = edge.faint;
      if (record.glass !== edge.glass) {
        record.glass = edge.glass;
        // Copies only change draws. A link drawn as its own objects swaps its materials.
        if (record.loose) setGlass(record.connector!.object, edge.glass, this.stage.glass);
        else this.stage.store.glass(`l:${edge.key}`, edge.glass);
      }
      if (edge.path !== record.path) {
        record.path = edge.path;
        if (edge.path) record.line.set(edge.path.map(v3));
        this.anchorsMoved = true;
        // Back to a straight link: forget the old ends so the next frame places it.
        record.from.set(Infinity, 0, 0);
        if (record.connector) this.layConnector(record);
        this.staleEdges.add(edge.key);
      }
      // While its route is being worked out elsewhere a link is not drawn, rather than drawn straight through things.
      const visible = !(frame.routesPending && !edge.path);
      if (visible !== record.visible) {
        record.visible = visible;
        this.staleEdges.add(edge.key);
      }
    }
    if (this.edges.size > seenEdges.size) for (const key of [...this.edges.keys()]) if (!seenEdges.has(key)) this.removeEdge(key);
    this.syncTrunks(frame);
  }

  /** The theme or the look changed: every link is built again with the next frame. */
  forget(): void {
    for (const record of [...this.edges.values(), ...this.trunks.values()]) {
      record.signature = "";
      record.seen.look = null;
    }
    this.trunkPass = null;
  }

  dispose(): void {
    for (const key of [...this.edges.keys()]) this.removeEdge(key);
    for (const key of [...this.trunks.keys()]) this.removeTrunk(key);
  }

  /**
   * Trunks: where several belts of one look share a stretch of floor, that
   * stretch is drawn once, wider by how many ride it, over their own belts. So
   * links travel as one trunk and split where they join or leave.
   */
  private syncTrunks(frame: Frame): void {
    if (!frame.trunks.length) {
      for (const key of [...this.trunks.keys()]) this.removeTrunk(key);
      this.trunkPass = null;
      return;
    }
    const shown = !frame.routesPending;
    // The same trunks over the same links as last time: only what is in focus can have
    // changed, which is read straight off the records with nothing looked up by name.
    const pass = this.trunkPass;
    if (pass && pass.of === frame.trunks && pass.epoch === this.edgeEpoch && pass.routing === frame.routing) {
      for (const item of pass.items) item.record = this.syncTrunk(item.trunk, item.list, item.record, frame.routing, shown);
      return;
    }
    const seen = new Set<string>();
    const items: { trunk: Frame["trunks"][number]; record: TrunkRecord; list: EdgeRecord[] }[] = [];
    for (const trunk of frame.trunks) {
      const list: EdgeRecord[] = [];
      for (const k of trunk.edges) {
        const e = this.edges.get(k);
        if (e) list.push(e);
      }
      if (list.length < 2) continue;
      seen.add(trunk.key);
      items.push({ trunk, list, record: this.syncTrunk(trunk, list, this.trunks.get(trunk.key), frame.routing, shown) });
    }
    this.trunkPass = { of: frame.trunks, epoch: this.edgeEpoch, routing: frame.routing, items };
    if (this.trunks.size > seen.size) for (const key of [...this.trunks.keys()]) if (!seen.has(key)) this.removeTrunk(key);
  }

  /** Bring one trunk's record up to date with the links that ride it, building it when it is new or looks different. */
  private syncTrunk(trunk: Frame["trunks"][number], list: EdgeRecord[], record: TrunkRecord | undefined, routing: string, shown: boolean): TrunkRecord {
    const riders = list.length;
    const first = list[0]!.edge;
    let bundle = 0;
    let faint = true;
    let glass = true;
    for (let i = 0; i < riders; i++) {
      const e = list[i]!;
      if (e.edge.bundle > bundle) bundle = e.edge.bundle;
      faint &&= e.asked;
      glass &&= e.glass;
    }
    if (glass && record) faint = record.faint; // As for links: faint does not show on glass.
    const signature =
      record && sameAs(record.seen, first.look, bundle, riders * 2 + (faint ? 1 : 0), routing)
        ? record.signature
        : `${lookKey(first.look)}|${faint ? 1 : 0}|${bundle}|${riders}|${routing}`;
    if (!record || record.signature !== signature) {
      if (record) this.removeTrunk(trunk.key);
      const edge = { ...first, faint, bundle };
      record = { connector: null, line: new PathLine(), near: false, reach: (LINK_REACH[first.look.shape] ?? 60) * bundle * 1.5, edge, riders, signature, points: [], glass: false, faint, visible: true, loose: false, seen: unseen() };
      sameAs(record.seen, first.look, bundle, riders * 2 + (faint ? 1 : 0), routing);
      this.trunks.set(trunk.key, record);
      this.staleTrunks.add(trunk.key);
    }
    if (record.points !== trunk.points) {
      record.points = trunk.points;
      record.line.set(trunk.points.map(v3));
      if (record.connector) this.layConnector(record);
      this.staleTrunks.add(trunk.key);
    }
    if (record.glass !== glass) {
      record.glass = glass;
      if (record.loose) setGlass(record.connector!.object, glass, this.stage.glass);
      else this.stage.store.glass(`t:${trunk.key}`, glass);
    }
    if (shown !== record.visible) {
      record.visible = shown;
      this.staleTrunks.add(trunk.key);
    }
    return record;
  }

  removeTrunk(key: string): void {
    const record = this.trunks.get(key);
    if (!record) return;
    this.stage.store.drop(`t:${key}`);
    this.dropConnector(record);
    this.trunks.delete(key);
  }

  removeEdge(key: string): void {
    const record = this.edges.get(key);
    if (!record) return;
    this.stage.store.drop(`l:${key}`);
    this.dropConnector(record);
    this.staleEdges.delete(key);
    this.edges.delete(key);
    this.edgeEpoch++;
  }

  private buildEdge(edge: FrameEdge, signature: string): EdgeRecord {
    return {
      seen: unseen(),
      asked: edge.faint,
      connector: null,
      line: new PathLine(),
      near: false,
      reach: (LINK_REACH[edge.look.shape] ?? 60) * edge.bundle * Math.max(0.5, Number(edge.look.params.width ?? 1)),
      edge,
      signature,
      a: edge.a,
      b: edge.b,
      glass: false,
      faint: edge.faint,
      visible: true,
      loose: false,
      // Infinity, so the first frame always counts as a move and places the link.
      from: new THREE.Vector3(Infinity, 0, 0),
      to: new THREE.Vector3(Infinity, 0, 0),
      path: null,
    };
  }

  /**
   * A link's params as drawn. A link nobody cited a source for keeps its shape
   * but is drawn see-through, a ghost of itself: how solid it looks is how sure
   * the atlas is of it. There is no confidence figure yet, so every guess gets
   * the same ghost.
   */
  private edgeParams(edge: FrameEdge, selected = edge.selected, key = `l:${edge.key}`): Record<string, string | number | boolean> {
    let params = edge.look.params;
    // At Fit a trunk between regions is drawn at least FIRST.trace pixels wide, and a single link there under it dimmed (scene/legible.ts).
    const rule = this.linkRules.get(key);
    if (rule && (rule.scale !== 1 || rule.dim !== 1)) params = { ...params, width: +(Number(params.width ?? 1) * rule.scale).toFixed(3), opacity: +(Number(params.opacity ?? 1) * rule.dim).toFixed(3) };
    const ghost = edge.inferred && !(shapes.get(edge.look.shape) as ConnectorShape | undefined)?.drawsInferred;
    const opacity = Number(params.opacity ?? 1) * (ghost ? INFERRED_OPACITY : 1) * (edge.faint ? 0.45 : 1);
    if (opacity !== Number(params.opacity ?? 1)) params = { ...params, opacity: +opacity.toFixed(3) };
    if (selected) params = { ...params, color: this.stage.theme.tokens.ink ?? "#ffffff" };
    // A selected part's links: what it uses in amber, what uses it in teal.
    else if (edge.role) params = { ...params, color: this.roleColor(edge.role), ...(params.rail ? { rail: this.roleColor(edge.role) } : {}) };
    return params;
  }

  roleColor(role: "uses" | "usedBy"): string {
    return (role === "uses" ? this.stage.theme.tokens["accent-4"] : this.stage.theme.tokens["accent-3"]) ?? "#ffffff";
  }

  private buildConnector(edge: FrameEdge, params: Record<string, string | number | boolean>, context: ConnectorContext): Connector {
    const shape = shapes.getOr(edge.look.shape, "line") as ConnectorShape;
    return this.stage.parts.safely(
      edge.look.shape,
      () => shape.build(params, context),
      () => (shapes.getOr("line", "line") as ConnectorShape).build(params, context),
    );
  }

  /** Build a link's (or a trunk's) full shape and lay it along its path. */
  private raiseConnector(record: EdgeRecord | TrunkRecord, key: string): Connector {
    const ctx = buildContext(this.stage.theme, this.stage.mode);
    const edge = record.edge;
    const routing = this.stage.frame?.routing ?? "direct";
    const trunk = "riders" in record;
    const context = trunk
      ? { ...ctx, finish: this.stage.finishes.of, directed: false, bundle: edge.bundle, routing, trunk: record.riders }
      : { ...ctx, finish: this.stage.finishes.of, directed: edge.directed, bundle: edge.bundle, routing, inferred: edge.inferred };
    const params = this.edgeParams(edge, trunk ? false : edge.selected, trunk ? `t:${key}` : `l:${key}`);
    const connector = this.buildConnector(edge, params, context);
    tag(connector.object, trunk ? { type: "edge", id: key, part: "trunk" } : { type: "edge", id: key });
    record.connector = connector;
    this.layConnector(record);
    return connector;
  }

  /** Put a built shape where its link runs now. */
  private layConnector(record: EdgeRecord | TrunkRecord): void {
    const connector = record.connector;
    if (!connector) return;
    const points = record.line.points;
    const routed = "riders" in record || record.path !== null;
    if (routed && connector.setPath) connector.setPath(points);
    else if (Number.isFinite(points[0]!.x)) connector.setEnds(points[0]!, points[points.length - 1]!);
    // A routed link that marks where it crosses a boundary (an arc's portals).
    if (connector.setCrossings && !("riders" in record) && this.stage.frame) {
      const path = record.path;
      const walls = path && this.stage.frame.routing === "conveyor" ? this.wallsOf(this.stage.frame) : [];
      connector.setCrossings(path ? crossings(path, walls).map((c) => ({ at: v3(c.at), color: c.color })) : []);
    }
  }

  private dropConnector(record: EdgeRecord | TrunkRecord): void {
    if (!record.connector) return;
    if (record.loose) this.edgeLayer.remove(record.connector.object);
    dispose(record.connector.object);
    record.connector = null;
    record.loose = false;
  }

  /** A place along a link, from its full shape when that is built (an arc bows), else from its line. */
  pointOn(record: EdgeRecord, t: number, target: THREE.Vector3): THREE.Vector3 {
    return record.connector ? record.connector.pointAt(t, target) : record.line.pointAt(t, target);
  }

  /** The material a far link's line is drawn with: the link's own colour, as solid as the link. */
  private farLine(edge: FrameEdge): THREE.Material {
    const params = this.edgeParams(edge);
    return this.stage.finishes.line(String(params.rail || params.color || "#888888"), Number(params.opacity ?? 1));
  }

  /**
   * Draw a link (or a trunk) as it is now: in full when near, as its line when
   * far. Its objects are never in the scene: they are flattened into copies
   * each time the link changes. One that cannot be copies goes into the scene
   * as it is. Returns true when a full shape had to be built.
   */
  private drawLink(key: string, id: string, record: EdgeRecord | TrunkRecord, ref: Pick): boolean {
    if (!record.visible || !Number.isFinite(record.line.points[0]!.x) || this.linkRules.get(key)?.scale === 0) {
      this.stage.store.drop(key);
      if (record.loose) record.connector!.object.visible = false;
      return false;
    }
    if (!record.near) {
      // Its marks sit on the full shape while there is one, so they are put on the line again.
      if (record.connector && !("riders" in record)) this.stage.marks.refresh(id);
      this.dropConnector(record);
      // A trunk only gathers belts that are drawn in full. Far away the belts' own lines are enough.
      if ("riders" in record) this.stage.store.drop(key);
      else this.stage.store.put(key, record.line.parts(this.farLine(record.edge), 0.01), ref, record.glass);
      return false;
    }
    if (record.loose) {
      record.connector!.object.visible = true;
      return false;
    }
    const built = !record.connector;
    const connector = record.connector ?? this.raiseConnector(record, id);
    if (built && !("riders" in record)) this.stage.marks.refresh(id);
    const parts = partsOf(connector.object);
    if (parts) {
      record.pieces = parts.count;
      this.stage.store.put(key, parts, ref, record.glass);
      return built;
    }
    this.stage.store.drop(key);
    record.loose = true;
    if (record.glass) setGlass(connector.object, true, this.stage.glass);
    this.edgeLayer.add(connector.object);
    return built;
  }

  /**
   * Bring the drawn links up to date with what changed since the last frame.
   * Building full shapes is the one costly step, so only so many are built per
   * frame. The rest stay as they are and are done on the next frames.
   */
  draw(): void {
    if (!this.staleEdges.size && !this.staleTrunks.size) return;
    let builds = 0;
    const began = performance.now();
    const spent = (): boolean => builds >= BUILDS_PER_FRAME || (builds > 0 && performance.now() - began > BUILD_MS);
    for (const key of this.staleEdges) {
      const record = this.edges.get(key);
      this.staleEdges.delete(key);
      if (record && this.drawLink(`l:${key}`, key, record, { type: "edge", id: key })) builds++;
      if (spent()) break;
    }
    for (const key of this.staleTrunks) {
      if (spent()) break;
      const record = this.trunks.get(key);
      this.staleTrunks.delete(key);
      if (record && this.drawLink(`t:${key}`, key, record, { type: "edge", id: key, part: "trunk" })) builds++;
    }
    if (this.staleEdges.size || this.staleTrunks.size) this.stage.invalidate();
    // What was built is now counted, not guessed: look once more at whether the full links still fit.
    else if (builds && this.stage.detail.lodLinks) this.stage.detail.recount = true;
  }

  /**
   * Keep straight links attached to their two ends while those move. A link
   * with a route from the layout (a belt) is placed once, when its route
   * arrives, and is not touched here.
   */
  follow(): void {
    for (const [key, record] of this.edges) {
      if (record.path) continue;
      const a = this.stage.parts.boxOf(record.a);
      const b = this.stage.parts.boxOf(record.b);
      if (!a || !b) continue;
      const from = exitPoint(a.position, a.size, b.position, this.scratchA);
      const to = exitPoint(b.position, b.size, a.position, this.scratchB);
      if (from.distanceToSquared(record.from) < 1e-8 && to.distanceToSquared(record.to) < 1e-8) continue;
      record.from.copy(from);
      record.to.copy(to);
      record.line.set([from.clone(), to.clone()]);
      this.anchorsMoved = true;
      if (record.connector) this.layConnector(record);
      this.staleEdges.add(key);
    }
  }

  /** The boxes a belt can pass through on the floor: open containers and drawn groups, in their own colours. */
  private wallsOf(frame: Frame): { center: Vec3; size: Vec3; color: string }[] {
    if (this.walls?.frame === frame) return this.walls.list;
    const list = frame.enclosures
      .filter((e) => !e.glass)
      .map((e) => ({ center: e.center, size: e.size, color: String(e.look.params.color ?? this.stage.theme.tokens.muted ?? "#8892a6") }));
    this.walls = { frame, list };
    return list;
  }

  /**
   * How each link is drawn at this view (scene/legible.ts `linkRule`): trunks between regions widened to
   * FIRST.trace at Fit, single links there dimmed, sub-pixel links inside one area left out until you zoom
   * in. Links whose rule changed are built again, a few a frame like any other change. True if any changed.
   */
  relink(): boolean {
    const frame = this.stage.frame;
    const next = new Map<string, { scale: number; dim: number }>();
    if (frame && !frame.focus) {
      this.stage.camera.updateMatrixWorld();
      const regions = regionsOf(frame.visible);
      const scaleAt = (camera: THREE.PerspectiveCamera, at: THREE.Vector3): number => {
        const depth = at.clone().applyMatrix4(camera.matrixWorldInverse).z;
        return (this.stage.host.clientHeight || 1) / (2 * Math.tan((camera.fov * Math.PI) / 360)) / Math.max(1e-3, -depth);
      };
      const judge = (key: string, edge: FrameEdge, center: THREE.Vector3, ends: string[], shared = false) => {
        const width = linkWidth(edge.look.shape, Number(edge.look.params.width ?? 1), edge.bundle);
        if (width == null) return;
        const homes = new Set(ends.map((id) => regions.get(id) ?? id));
        const rule = linkRule({
          width,
          between: homes.size > 1,
          bundled: edge.bundle > 1.001 || shared,
          fitPxPerUnit: this.stage.trips.fitCamera ? scaleAt(this.stage.trips.fitCamera, center) : 0,
          nowPxPerUnit: scaleAt(this.stage.camera, center),
          trace: FIRST.trace,
        });
        // A link that is picked, or a selection's own, is always drawn as built.
        if ((rule.scale !== 1 || rule.dim !== 1) && !edge.selected && !edge.role) next.set(key, rule);
      };
      for (const [key, record] of this.edges) if (record.visible && Number.isFinite(record.line.points[0]!.x)) judge(`l:${key}`, record.edge, record.line.center, [record.edge.a, record.edge.b]);
      for (const [key, record] of this.trunks) {
        if (!Number.isFinite(record.line.points[0]!.x)) continue;
        judge(`t:${key}`, record.edge, record.line.center, [record.edge.a, record.edge.b], record.riders > 1);
      }
    }
    const same = (a?: { scale: number; dim: number }, b?: { scale: number; dim: number }) => (a?.scale ?? 1) === (b?.scale ?? 1) && (a?.dim ?? 1) === (b?.dim ?? 1);
    let changed = false;
    for (const key of new Set([...this.linkRules.keys(), ...next.keys()])) {
      if (same(this.linkRules.get(key), next.get(key))) continue;
      changed = true;
      const id = key.slice(2);
      const record = key.startsWith("l:") ? this.edges.get(id) : this.trunks.get(id);
      if (!record) continue;
      this.dropConnector(record);
      if (key.startsWith("l:")) this.staleEdges.add(id);
      else this.staleTrunks.add(id);
    }
    this.linkRules = next;
    if (changed) this.stage.invalidate();
    return changed;
  }

  /** For measuring: how much wider than built a link is drawn now, 0 when it is left out. */
  linkScale(key: string): number {
    const rule = this.linkRules.get(`l:${key}`);
    return rule?.scale ?? 1;
  }
}
