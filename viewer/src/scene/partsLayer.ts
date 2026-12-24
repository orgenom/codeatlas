// What stands on the map: closed parts (`nodes`) and opened containers and groups (`enclosures`).
//
// Most are drawn as copies through the shared stores (scene/instances.ts); a shape that moves itself or cannot
// be copied keeps objects of its own in the layers here. Everything eases from where it is to where the layout
// put it (`unsettled`).
import * as THREE from "three";
import { type Stage, type Pick, type NodeRecord, type EnclosureRecord, unseen, sameAs, lookKey, v3, setGlass, disposeShared } from "./stage";
import { animations, buildContext, dispose, shapes, type BuildContext, type EnclosureShape, type NodeShape, type Params } from "../shapes";
import { mixHex } from "../style/themes";
import type { Vec3 } from "../layout/types";
import type { Frame, FrameEnclosure, FrameNode } from "../view/compose";
import { beatOf, type LiveBeat } from "../live/beats";
import { loopsAlone } from "./still";
import { CUE } from "../view/cues";
import { tag } from "./dataref";
import { fitParts, joinParts, partsOf, stillParts, type Parts } from "./instances";
import type { Pin } from "./pins";

/** The ring on a closed container. One geometry for all of them. */
const BADGE = new THREE.TorusGeometry(0.14, 0.028, 8, 24);
BADGE.userData.shared = true;

export class PartsLayer {
  readonly nodeLayer = new THREE.Group();
  readonly enclosureLayer = new THREE.Group();
  readonly nodes = new Map<string, NodeRecord>();
  readonly enclosures = new Map<string, EnclosureRecord>();
  /** Node bodies by look, flattened once and drawn for every node that has that look. See `template`. */
  nodeTemplates = new Map<string, { source: THREE.Object3D; parts: Parts | null; far: Parts | null }>();
  /** Nodes and enclosures not yet where the layout put them, and nodes with a motion of their own. */
  readonly unsettled = new Set<NodeRecord | EnclosureRecord>();
  private readonly lively = new Set<NodeRecord>();
  selected: string | null = null;
  /** With a part selected: its neighbours and how each is linked to it. */
  related: { id: string; role: "uses" | "usedBy" }[] = [];
  badge: THREE.MeshBasicMaterial | null = null;
  /** The board top's height, or null until worked out again for a new frame (see floorHeight). */
  private floorAt: number | null = null;
  private readonly scratchM = new THREE.Matrix4();
  private readonly reported = new Set<string>();

  constructor(private readonly stage: Stage) {}

  /** Bring the parts in step with a frame: build what is new or looks different, move the rest. */
  sync(frame: Frame, ctx: BuildContext, first: boolean, snap: boolean): void {
    const seen = new Set<string>();
    const prevSelected = this.selected;
    this.selected = null;
    this.related = [];
    for (const node of frame.nodes) {
      seen.add(node.id);
      if (node.selected) this.selected = node.id;
      if (node.role) this.related.push({ id: node.id, role: node.role });
      let record = this.nodes.get(node.id);
      const signature =
        record && record.farShape === node.far?.shape && sameAs(record.seen, node.look, node.more ? node.size[1] : -1, node.tint ? node.tint.strength : -1, node.tint ? node.tint.color : "")
          ? record.signature
          : `${lookKey(node.look)}|${node.tint ? `${node.tint.color}${node.tint.strength}` : ""}|${node.more ? node.size[1] : ""}|${node.far?.shape ?? ""}`;
      if (!record || record.signature !== signature) {
        const previous = record;
        // A node that just appeared starts where its container was, so it grows out of it.
        const origin = snap ? v3(node.center) : (previous?.position.clone() ?? this.originFor(node.id, frame) ?? v3(node.center));
        if (previous) this.removeNode(node.id);
        record = this.buildNode(node, ctx, signature, origin);
        sameAs(record.seen, node.look, node.more ? node.size[1] : -1, node.tint ? node.tint.strength : -1, node.tint ? node.tint.color : "");
        this.nodes.set(node.id, record);
        if (record.family) this.stage.detail.hasFamilies = true;
      }
      record.target.set(node.center[0], node.center[1], node.center[2]);
      record.size = node.size;
      record.pin.dy = node.size[1] / 2 + 0.25;
      if (snap) record.position.copy(record.target);
      this.placeNode(record);
      if (record.position.distanceToSquared(record.target) > 0) this.unsettled.add(record);
      if (record.glass !== node.glass || Boolean(record.faint) !== Boolean(node.faint)) {
        if (record.root && record.glass !== node.glass) setGlass(record.inner!, node.glass, this.stage.glass);
        if (!record.root || record.still) this.stage.store.glass(record.key, node.glass, node.faint);
        if (record.farKey) this.stage.store.glass(record.farKey, node.glass, node.faint);
        record.glass = node.glass;
        record.faint = node.faint;
      }
      record.name = node.name;
      record.label = node.label;
      record.pin.badge = node.more && node.inside ? `▸ ${node.inside}` : "";
      record.pin.order = node.order ?? this.stage.names.nearOrder(node);
      this.stage.pins.set(record.pin, node.name, this.stage.names.named(node.id, node.label, node.selected) || node.id === this.stage.pointing.hoverPinned, node.glass, node.selected);
    }
    if (this.nodes.size > seen.size) for (const id of [...this.nodes.keys()]) if (!seen.has(id)) this.removeNode(id);
    if (this.selected && this.selected !== prevSelected && !first && this.stage.motion && CUE.selectMs > 0) {
      this.stage.nudges.cues.trigger(this.selected, "select", this.stage.clock.getElapsedTime(), CUE.selectMs / 1000);
      this.stage.repaint();
    }
  }

  /** The same for opened containers and drawn groups. */
  syncEnclosures(frame: Frame, ctx: BuildContext, snap: boolean): void {
    const seenEnclosures = new Set<string>();
    for (const enclosure of frame.enclosures) {
      seenEnclosures.add(enclosure.key);
      if (enclosure.selected && enclosure.type === "entity") this.selected ??= enclosure.id;
      const rounded = enclosure.size.map((s) => Math.round(s * 50) / 50);
      const signature = `${lookKey(enclosure.look)}|${rounded.join()}|${enclosure.depth}|${enclosure.terrace}`;
      let record = this.enclosures.get(enclosure.key);
      if (!record || record.signature !== signature) {
        const position = record && !snap ? record.position.clone() : v3(enclosure.center);
        if (record) this.removeEnclosure(enclosure.key);
        record = this.buildEnclosure(enclosure, ctx, signature, position);
        this.enclosures.set(enclosure.key, record);
      }
      record.target.set(enclosure.center[0], enclosure.center[1], enclosure.center[2]);
      record.size = enclosure.size;
      if (snap) record.position.copy(record.target);
      this.placeEnclosure(record);
      if (record.position.distanceToSquared(record.target) > 0) this.unsettled.add(record);
      if (record.glass !== enclosure.glass) {
        if (record.root) setGlass(record.root, enclosure.glass, this.stage.glass);
        else this.stage.floorStore.glass(record.key, enclosure.glass);
        record.glass = enclosure.glass;
      }
      record.pin.dy = enclosure.size[1] / 2;
      // On a floor an open container is named at its far left corner, where nothing inside it stands.
      const corner = this.stage.mode === "ground" && enclosure.type === "entity";
      record.pin.dx = corner ? -enclosure.size[0] / 2 + Math.min(1.2, enclosure.size[0] * 0.25) : 0;
      record.pin.dz = corner ? -enclosure.size[2] / 2 : 0;
      if (corner) record.pin.dy = -enclosure.size[1] / 2;
      // A picked open container says on its name how to reach its details (part card pick 13B).
      record.pin.tab = enclosure.selected && enclosure.type === "entity" ? "Details" : "";
      record.pin.order = enclosure.order;
      this.stage.pins.set(record.pin, enclosure.name, enclosure.type === "entity" ? this.stage.names.named(enclosure.id, enclosure.label, enclosure.selected) : enclosure.label, enclosure.glass, enclosure.selected);
    }
    if (this.enclosures.size > seenEnclosures.size) for (const key of [...this.enclosures.keys()]) if (!seenEnclosures.has(key)) this.removeEnclosure(key);
    this.floorAt = null;
  }

  /** Ease what is not yet where the layout put it a share of the way there. Only that is visited, however much the scene holds. True while anything moves. */
  ease(share: number): boolean {
    if (!this.unsettled.size) return false;
    for (const record of this.unsettled) {
      const far = record.position.distanceToSquared(record.target);
      if (far < 1e-7) {
        record.position.copy(record.target);
        this.unsettled.delete(record);
      } else record.position.lerp(record.target, share);
      if ("name" in record) this.placeNode(record);
      else this.placeEnclosure(record);
    }
    return true;
  }

  /** Whether any part moves by itself now. One that moves only with live traffic counts only while calls land on it. */
  stirring(): boolean {
    for (const record of this.lively) {
      const tick = record.tick as { liveOnly?: boolean; busy?: () => boolean } | undefined;
      if (!record.glass && (!tick || loopsAlone(tick) || tick.busy?.() || beatOf(record.key.slice(2), performance.now() / 1000))) return true;
    }
    return false;
  }

  /** Move the parts that move by themselves. */
  animate(t: number): void {
    const now = performance.now() / 1000;
    for (const record of this.lively) {
      if (record.glass) continue;
      record.animate(record.inner!, t * record.speed);
      // A part that moves with live traffic (two-argument tick) is told how the calls landing on it stand.
      if (record.tick) record.tick(t, record.tick.length > 1 ? beatOf(record.key.slice(2), now) : undefined);
      if (!record.root || record.still) this.placeNode(record);
    }
  }

  /** Where parts drawn solid stand, for the soft shadow under each (glass and faint parts cast none). */
  footprints(): { x: number; z: number; w: number; d: number; y: number }[] {
    const feet: { x: number; z: number; w: number; d: number; y: number }[] = [];
    for (const record of this.nodes.values()) {
      if (record.glass || record.faint) continue;
      const [w, h, d] = record.size;
      feet.push({ x: record.position.x, z: record.position.z, w, d, y: record.position.y - h / 2 });
    }
    return feet;
  }

  /** The theme or the look changed: every part is built again with the next frame. Returns what frees the bodies they were drawn from, for afterwards. */
  forget(): () => void {
    const templates = this.nodeTemplates;
    this.nodeTemplates = new Map();
    for (const record of this.nodes.values()) {
      record.signature = "";
      record.seen.look = null; // Nothing may pass as unchanged on the strength of what it was last checked against.
    }
    this.forgetEnclosures();
    return () => {
      for (const template of templates.values()) disposeShared(template.source);
    };
  }

  forgetEnclosures(): void {
    for (const record of this.enclosures.values()) record.signature = "";
  }

  dispose(): void {
    for (const template of this.nodeTemplates.values()) disposeShared(template.source);
    this.badge?.dispose();
  }

  private originFor(id: string, frame: Frame): THREE.Vector3 | null {
    const parent = frame.visible.get(id)?.parent;
    const record = parent ? (this.nodes.get(parent) ?? this.enclosures.get(`entity:${parent}`)) : null;
    return record ? record.position.clone() : null;
  }

  /**
   * Run a builder, falling back to the neutral shape if it throws. A plugin's
   * bug should cost one shape its look, not the whole scene.
   */
  safely<T>(shape: string, build: () => T, fallback: () => T): T {
    try {
      return build();
    } catch (error) {
      if (!this.reported.has(shape)) {
        this.reported.add(shape);
        this.stage.callbacks.onBuildError(shape, error);
      }
      return fallback();
    }
  }

  /**
   * A node's body by look, built once and flattened into parts that every node
   * with that look is drawn from. A scene of hundreds of modules has far fewer
   * distinct looks, so a node costs a few copies and no objects of its own.
   * `parts` is null when the shape cannot be drawn as copies; then each node
   * gets a clone of the source. Shapes that move themselves (`userData.tick`)
   * are not kept here at all: each is built fresh, because a copy would not move.
   */
  private template(shape: string, params: Params, ctx: BuildContext, bounds: Vec3, build: (ctx: BuildContext) => THREE.Object3D): { source: THREE.Object3D; parts: Parts | null; far: Parts | null; fresh: boolean } {
    const key = `${this.stage.mode}|${shape}|${JSON.stringify(params)}`;
    const template = this.nodeTemplates.get(key);
    if (template) return { ...template, fresh: false };
    // Materials come from the shared finishes, so shapes of one colour are one draw whatever their sizes.
    let built = build({ ...ctx, finish: this.stage.finishes.of });
    if (built.userData.tick) {
      // A shape that moves itself may also change its materials, so it gets its own.
      dispose(built);
      built = build(ctx);
      return { source: built, parts: null, far: null, fresh: true };
    }
    built.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.userData.shared = true;
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      for (const m of Array.isArray(material) ? material : material ? [material] : []) m.userData.shared = true;
    });
    const parts = partsOf(built);
    // From far away: one plain box the size of the shape, in its colour.
    const fill = this.stage.finishes.of(String(params.surface ?? "solid"), String(params.color ?? "#888888"), Number(params.opacity ?? 1), Number(params.emphasis ?? 0)).fill;
    const far = parts ? partsOf(new THREE.Mesh(new THREE.BoxGeometry(bounds[0], bounds[1], bounds[2]), fill)) : null;
    const made = { source: built, parts, far };
    this.nodeTemplates.set(key, made);
    return { ...made, fresh: false };
  }

  /** The ring on a closed container, as one part that answers for the badge. */
  private badgeParts(id: string, height: number): Parts {
    const local = new THREE.Matrix4().compose(new THREE.Vector3(0, height / 2 + 0.16, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1));
    return { count: 1, geometry: [BADGE], material: [this.badgeMaterial()], lines: [false], decoration: [true], ref: [{ type: "entity", id, part: "badge" }], local: new Float32Array(local.elements) };
  }

  private badgeMaterial(): THREE.Material {
    const color = this.stage.theme.tokens.ink ?? "#ffffff";
    if (this.badge?.color.getHexString() !== new THREE.Color(color).getHexString()) {
      this.badge?.dispose();
      this.badge = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 });
      this.badge.userData.shared = true;
    }
    return this.badge;
  }

  makePin(pick: Pick, className: string, at: THREE.Vector3): Pin {
    return this.stage.pins.make(at, className, () => this.stage.callbacks.onSelect(pick), () => this.stage.callbacks.onOpen(pick));
  }

  /** A part's family stand-in, as copies, scaled into the part's own footprint. Null when it cannot be drawn as copies. */
  private familyParts(node: FrameNode, ctx: ReturnType<typeof buildContext>): Parts | null {
    const far = node.far!;
    const shape = shapes.getOr(far.shape, "block") as NodeShape;
    let params = far.params;
    if (node.tint) params = { ...params, color: mixHex(String(params.color), node.tint.color, node.tint.strength) };
    const bounds = shape.bounds(params);
    const template = this.template(far.shape, params, ctx, bounds, (context) =>
      this.safely(
        far.shape,
        () => shape.build(params, context),
        () => (shapes.getOr("block", "block") as NodeShape).build(params, context),
      ),
    );
    return template.parts ? fitParts(template.parts, bounds, node.size) : null;
  }

  private buildNode(node: FrameNode, ctx: ReturnType<typeof buildContext>, signature: string, position: THREE.Vector3): NodeRecord {
    const shape = shapes.getOr(node.look.shape, "block") as NodeShape;
    let params = node.look.params;
    if (node.tint) {
      params = { ...params, color: mixHex(String(params.color), node.tint.color, node.tint.strength) };
    }
    const template = this.template(node.look.shape, params, ctx, shape.bounds(params), (context) =>
      this.safely(
        node.look.shape,
        () => shape.build(params, context),
        () => (shapes.getOr("block", "block") as NodeShape).build(params, context),
      ),
    );
    const key = `n:${node.id}`;
    const ref: Pick = { type: "entity", id: node.id, part: "body" };
    const animation = String(params.animation ?? "none");
    const tick = template.fresh ? (template.source.userData.tick as ((t: number, live?: LiveBeat | null) => void) | undefined) : undefined;
    const animated = (animation !== "none" && animations.has(animation)) || Boolean(tick);
    let root: THREE.Group | null = null;
    let inner: THREE.Object3D | null = null;
    let parts: Parts | null = null;
    let far: Parts | null = null;
    let still = false;
    let restParts: Parts | null = null;
    // A big scene starts with plain boxes; `detail.update` draws what is near in full.
    const near = !this.stage.detail.lodNodes || animated;
    // From afar a part draws as its family (view/families.ts) on a map small enough to be drawn in full.
    const familyFar = node.far && !this.stage.detail.lodNodes ? this.familyParts(node, ctx) : null;
    if (template.parts) {
      // Drawn as copies: nothing of its own in the scene.
      const badge = node.more ? this.badgeParts(node.id, node.size[1]) : null;
      parts = badge ? joinParts(template.parts, badge) : template.parts;
      const farParts = familyFar ?? template.far;
      far = farParts && badge ? joinParts(farParts, badge) : farParts;
      this.stage.store.put(key, near || !far ? parts : far, ref, false, position.x, position.y, position.z);
      if (animated) inner = new THREE.Object3D();
    } else {
      inner = new THREE.Group();
      inner.add(template.fresh ? template.source : template.source.clone());
      root = new THREE.Group();
      root.add(inner);
      tag(root, ref);
      if (node.more) {
        // A ring on top is the badge for what is inside. Hovering it says how many, and a click opens the container.
        const ring = new THREE.Mesh(BADGE, this.badgeMaterial());
        ring.rotation.x = Math.PI / 2;
        ring.position.y = node.size[1] / 2 + 0.16;
        ring.userData.decoration = true;
        tag(ring, { type: "entity", id: node.id, part: "badge" });
        root.add(ring);
      }
      root.position.copy(position);
      this.nodeLayer.add(root);
      // Most of a self-moving shape stands still: only what its tick touches keeps objects of its own.
      const rest = tick ? stillParts(template.source, tick) : null;
      restParts = rest;
      if (rest) {
        this.stage.store.put(key, rest, ref, false, position.x, position.y, position.z);
        still = true;
      }
    }
    const record: NodeRecord = {
      seen: unseen(),
      key,
      position,
      root,
      parts,
      far,
      near: near || !far,
      ...(familyFar ? { family: true, farShape: node.far!.shape } : {}),
      ...(familyFar && !template.parts ? { far: familyFar, farKey: `${key}|far`, rest: restParts } : {}),
      inner,
      signature,
      target: new THREE.Vector3(),
      size: node.size,
      glass: false,
      animate: animations.getOr(animation, "none"),
      animated,
      speed: Number(params.animation_speed ?? 1),
      tick,
      still,
      pin: this.makePin({ type: "entity", id: node.id }, "pin-node", position),
      name: node.name,
      label: node.label,
    };
    if (animated) this.lively.add(record);
    return record;
  }

  /** Draw a node where its record says it is. */
  placeNode(record: NodeRecord, cueLift = 0): void {
    const p = record.position;
    const y = p.y + cueLift;
    if (record.farKey && !record.near) this.stage.store.place(record.farKey, p.x, y, p.z);
    if (record.root) {
      record.root.position.set(p.x, y, p.z);
      if (record.still) {
        record.inner!.updateMatrix();
        this.stage.store.transform(record.key, this.scratchM.makeTranslation(p.x, y, p.z).multiply(record.inner!.matrix));
      }
    } else if (record.inner) {
      record.inner.updateMatrix();
      this.stage.store.transform(record.key, this.scratchM.makeTranslation(p.x, y, p.z).multiply(record.inner.matrix));
    } else this.stage.store.place(record.key, p.x, y, p.z);
  }

  private placeEnclosure(record: EnclosureRecord): void {
    const p = record.position;
    if (record.root) record.root.position.copy(p);
    else this.stage.floorStore.place(record.key, p.x, p.y, p.z);
  }

  private buildEnclosure(enclosure: FrameEnclosure, ctx: ReturnType<typeof buildContext>, signature: string, position: THREE.Vector3): EnclosureRecord {
    const shape = shapes.getOr(enclosure.look.shape, "plate") as EnclosureShape;
    const context = { ...ctx, size: enclosure.size, depth: enclosure.depth, terrace: enclosure.terrace };
    const source = this.safely(
      enclosure.look.shape,
      () => shape.build(enclosure.look.params, context),
      () => (shapes.getOr("plate", "plate") as EnclosureShape).build(enclosure.look.params, context),
    );
    // The whole enclosure answers for its owner: the floor, the walls and the corner marks.
    const ref: Pick = { type: enclosure.type, id: enclosure.id, part: "floor" };
    const key = `e:${enclosure.key}`;
    const parts = partsOf(source);
    let root: THREE.Group | null = null;
    if (parts) this.stage.floorStore.put(key, parts, ref, false, position.x, position.y, position.z);
    else {
      root = new THREE.Group();
      root.add(source);
      tag(root, ref);
      root.position.copy(position);
      this.enclosureLayer.add(root);
    }
    const pin = this.makePin({ type: enclosure.type, id: enclosure.id }, `pin-enclosure pin-${enclosure.type}`, position);
    if (enclosure.type === "entity") pin.onTab = () => this.stage.callbacks.onDetails?.({ type: "entity", id: enclosure.id });
    return { key, position, root, source, signature, target: new THREE.Vector3(), size: enclosure.size, glass: false, pin };
  }

  private removeNode(id: string): void {
    const record = this.nodes.get(id);
    if (!record) return;
    this.stage.store.drop(record.key);
    if (record.farKey) this.stage.store.drop(record.farKey);
    if (record.root) {
      this.nodeLayer.remove(record.root);
      dispose(record.root);
    }
    this.stage.pins.remove(record.pin);
    this.unsettled.delete(record);
    this.lively.delete(record);
    this.stage.nudges.lifted.delete(id);
    this.nodes.delete(id);
  }

  private removeEnclosure(key: string): void {
    const record = this.enclosures.get(key);
    if (!record) return;
    this.stage.floorStore.drop(record.key);
    if (record.root) this.enclosureLayer.remove(record.root);
    dispose(record.source);
    this.stage.pins.remove(record.pin);
    this.unsettled.delete(record);
    this.enclosures.delete(key);
  }

  boxOf(id: string): { position: THREE.Vector3; size: Vec3 } | null {
    const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
    return record ? { position: record.position, size: record.size } : null;
  }

  /** The box around these things' resting places, or null when none is drawn. */
  boxAround(ids: readonly string[]): THREE.Box3 | null {
    const box = new THREE.Box3();
    for (const id of ids) {
      const record = this.nodes.get(id) ?? this.enclosures.get(`entity:${id}`);
      if (!record) continue;
      const half = v3(record.size).multiplyScalar(0.5);
      box.expandByPoint(record.target.clone().sub(half)).expandByPoint(record.target.clone().add(half));
    }
    return box.isEmpty() ? null : box;
  }

  /** Where everything drawn will stand once it has eased into place. */
  sceneBox(): THREE.Box3 {
    const box = new THREE.Box3();
    const grow = (target: THREE.Vector3, size: Vec3) =>
      box.expandByPoint(target.clone().sub(v3(size).multiplyScalar(0.5))).expandByPoint(target.clone().add(v3(size).multiplyScalar(0.5)));
    for (const record of this.nodes.values()) grow(record.target, record.size);
    for (const record of this.enclosures.values()) grow(record.target, record.size);
    return box;
  }

  /** The height of the board top: the lowest bottom of anything drawn. Worked out once per frame of data. */
  floorHeight(): number | null {
    if (this.floorAt !== null) return Number.isFinite(this.floorAt) ? this.floorAt : null;
    let y = Infinity;
    for (const record of this.enclosures.values()) y = Math.min(y, record.target.y - record.size[1] / 2);
    for (const record of this.nodes.values()) y = Math.min(y, record.target.y - record.size[1] / 2);
    this.floorAt = y;
    return Number.isFinite(y) ? y : null;
  }
}
