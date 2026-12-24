// Level of detail: what is drawn in full and what as its far stand-in.
//
// A big map is mostly far away. A belt 60 units off is a pixel or two wide, and a module 300 units off is a few
// pixels square, so drawing their rails, dashes, floors and outlines is work nobody can see. Past a size, the
// scene draws each link as its bare line and each shape as one plain box until the camera comes near, and only
// then builds the full thing. Small maps are never touched by this: everything in them is always drawn in full.
import * as THREE from "three";
import { type Stage, type Pick, type NodeRecord, type EdgeRecord, type TrunkRecord, sub3 } from "./stage";
import type { Frame } from "../view/compose";
import { FAMILY, partPx, showsVariant } from "../view/families";
import { FloorGrid } from "./floorGrid";

/** Scenes with more links than this draw far links as lines. */
const LOD_LINKS = 1200;

/** Scenes with more shapes than this draw far shapes as plain boxes. */
const LOD_NODES = 2500;

/** A shape is drawn in full within this many times its own size. */
const NODE_REACH = 220;

/** Once near, a thing stays near until this much further away, so it does not flicker at the edge. */
const HOLD = 1.25;

/** A link longer than this is never built in full on a big map: it stays its line. */
const FULL_LINK_MAX = 150;

/**
 * The most pieces all the links drawn in full may add up to. A link's full shape is many small
 * pieces along its length, and its reach grows with the links bundled in it, so zoomed in on the
 * kernel map a few hundred links came to half a million pieces: 11 frames a second on a desktop
 * card, and every hover walked them all. Past this, the distance within which links are drawn
 * in full shrinks until they fit, nearest first.
 */
const FULL_LINK_PIECES = 60_000;

/** What a link that has not been built yet is taken to cost, for each unit of its length. */
const PIECES_PER_UNIT = 8;

/** The camera must move this share of its distance to what it looks at before detail is looked at again. */
const DETAIL_STEP = 0.04;

/** One thing whose level of detail follows the camera. `pass` keeps it from being looked at twice in one go. */
type DetailItem =
  | { kind: 0; key: string; edge: EdgeRecord; pass: number }
  | { kind: 1; key: string; trunk: TrunkRecord; pass: number }
  | { kind: 2; key: string; node: NodeRecord; pass: number };

export class Detail {
  /** Links, trunks and shapes by where they are, for deciding what is near the camera (`update`). */
  private readonly grid = new FloorGrid<DetailItem>();
  /** What is drawn in full now. */
  private near: DetailItem[] = [];
  private pass = 0;
  lodLinks = false;
  lodNodes = false;
  /** Some part draws as its family from afar (view/families.ts), so the camera's moves are looked at on any map. */
  hasFamilies = false;
  /** The share of each link's reach in use: under 1 while the full links would not fit `FULL_LINK_PIECES`. */
  private linkReach = 1;
  /** Pieces the links in full came to at the last look. */
  private linkPieces = 0;
  /** Links were built since the last look, so their cost is now known. */
  recount = false;
  private stale = true;
  private readonly at = new THREE.Vector3(Infinity, 0, 0);

  constructor(private readonly stage: Stage) {}

  /** A new frame: whether it is big enough to be drawn by distance, and everything in it to be looked at again. */
  rescale(frame: Frame): void {
    this.lodLinks = frame.edges.length > LOD_LINKS;
    this.lodNodes = frame.nodes.length > LOD_NODES;
    this.stale = true;
  }

  /**
   * Decide, for every link and shape, whether the camera is near enough for the
   * full thing. Only arithmetic, and only when the camera has moved a little or
   * the frame changed. What flips is redrawn by the links layer and here.
   */
  update(): void {
    const eye = this.stage.camera.position;
    // A small scene is drawn in full wherever the camera is, so only a new frame can change anything.
    const families = this.hasFamilies;
    if (!this.stale && !this.lodLinks && !this.lodNodes && !families) return;
    const step = eye.distanceTo(this.stage.controls.target) * DETAIL_STEP;
    const recount = this.recount;
    this.recount = false;
    if (!this.stale && !recount && eye.distanceToSquared(this.at) < step * step) return;
    this.at.copy(eye);
    const focus = Boolean(this.stage.frame?.focus);
    const grid = this.grid;
    if (this.stale) {
      // A new frame: look at everything once, and sort it by where it is for the camera moves that follow.
      this.stale = false;
      grid.clear();
      this.near = [];
      // A few links can still be too much to draw in full, when each is long: a huge map with most of it shut.
      if (!this.lodLinks) {
        let pieces = 0;
        for (const record of this.stage.links.edges.values()) pieces += this.piecesOf(record);
        for (const record of this.stage.links.trunks.values()) pieces += this.piecesOf(record);
        this.lodLinks = pieces > FULL_LINK_PIECES;
      }
      const sorted = this.lodLinks || this.lodNodes;
      const consider = (item: DetailItem, x: number, z: number, reach: number): void => {
        this.decide(item, eye, focus);
        if (!sorted) return;
        if (this.isNear(item)) this.near.push(item);
        grid.add(item, x, z, reach);
      };
      for (const [key, record] of this.stage.links.edges) consider({ kind: 0, key, edge: record, pass: 0 }, record.line.center.x, record.line.center.z, record.reach * HOLD + record.line.radius);
      for (const [key, record] of this.stage.links.trunks) consider({ kind: 1, key, trunk: record, pass: 0 }, record.line.center.x, record.line.center.z, record.reach * HOLD + record.line.radius);
      for (const [id, record] of this.stage.parts.nodes) {
        // A shape with objects of its own has no parts to swap, unless it has a family stand-in.
        if (!record.parts && !record.family) continue;
        consider({ kind: 2, key: id, node: record, pass: 0 }, record.target.x, record.target.z, Math.max(record.size[0], record.size[1], record.size[2]) * NODE_REACH * HOLD);
      }
      this.fitLinks(eye, focus);
      return;
    }
    // The camera moved: only what is in full now (it may have to go) and what is near enough that it may have to come.
    // With room to spare, links are let back in a little further out each time the camera moves
    // (not on a recount, or a still camera would build and drop the same links for ever).
    if (!recount && this.linkReach < 1 && this.linkPieces < FULL_LINK_PIECES / 2) this.linkReach = Math.min(1, this.linkReach * 1.25);
    const pass = ++this.pass;
    const next: DetailItem[] = [];
    const visit = (item: DetailItem): void => {
      if (item.pass === pass) return;
      item.pass = pass;
      this.decide(item, eye, focus);
      if (this.isNear(item)) next.push(item);
    };
    for (const item of this.near) visit(item);
    grid.near(eye.x, eye.z, visit);
    // Family stand-ins on a map drawn in full are few: each is looked at again wherever it is.
    if (families) {
      for (const [key, record] of this.stage.parts.nodes) if (record.family) visit({ kind: 2, key, node: record, pass: 0 });
    }
    this.near = next;
    this.fitLinks(eye, focus);
  }

  /** What a link's full shape costs: counted once it has been built, guessed from its length before. */
  private piecesOf(record: EdgeRecord | TrunkRecord): number {
    return record.pieces ?? record.line.length * PIECES_PER_UNIT;
  }

  /** Keep the links drawn in full within `FULL_LINK_PIECES`, by pulling in the distance they are drawn in full at. */
  private fitLinks(eye: THREE.Vector3, focus: boolean): void {
    if (!this.lodLinks) return;
    for (let round = 0; ; round++) {
      let pieces = 0;
      for (const item of this.near) if (item.kind !== 2) pieces += this.piecesOf(item.kind === 0 ? item.edge : item.trunk);
      this.linkPieces = pieces;
      // A link that is picked or in focus is full whatever it costs, so pulling in further may not help: stop after a few tries.
      if (pieces <= FULL_LINK_PIECES || round === 8) return;
      this.linkReach *= 0.75;
      const still: DetailItem[] = [];
      for (const item of this.near) {
        if (item.kind !== 2) this.decide(item, eye, focus);
        if (this.isNear(item)) still.push(item);
      }
      this.near = still;
    }
  }

  private isNear(item: DetailItem): boolean {
    return item.kind === 0 ? item.edge.near : item.kind === 1 ? item.trunk.near : item.node.near;
  }

  /** Decide whether one thing is drawn in full or as its far stand-in, and switch it if that changed. */
  private decide(item: DetailItem, eye: THREE.Vector3, focus: boolean): void {
    if (item.kind === 0) {
      const record = item.edge;
      // What is selected or in focus is what the reader is looking at: always in full.
      // A link that crosses a huge map would be tens of thousands of pieces in full, so it stays a line whatever it is.
      const short = record.loose || record.line.length <= FULL_LINK_MAX;
      const near = !this.lodLinks || (short && (record.loose || record.edge.selected || (focus && !record.glass) || record.line.distanceTo(eye) < record.reach * this.linkReach * (record.near ? HOLD : 1)));
      if (near === record.near) return;
      record.near = near;
      this.stage.links.staleEdges.add(item.key);
    } else if (item.kind === 1) {
      const record = item.trunk;
      const short = record.loose || record.line.length <= FULL_LINK_MAX;
      const near = !this.lodLinks || (short && (record.loose || (focus && !record.glass) || record.line.distanceTo(eye) < record.reach * this.linkReach * (record.near ? HOLD : 1)));
      if (near === record.near) return;
      record.near = near;
      this.stage.links.staleTrunks.add(item.key);
    } else {
      const record = item.node;
      const reach = Math.max(record.size[0], record.size[1], record.size[2]) * NODE_REACH * (record.near ? HOLD : 1);
      if (record.family) {
        const near = this.variantShows(record, item.key, eye, focus);
        if (near === record.near) return;
        record.near = near;
        this.flipFamily(record, item.key);
        return;
      }
      const near = !this.lodNodes || !record.far || record.animated || item.key === this.stage.parts.selected || (focus && !record.glass) || eye.distanceToSquared(record.position) < reach * reach;
      if (near === record.near) return;
      record.near = near;
      this.stage.store.put(record.key, near ? record.parts! : record.far!, { type: "entity", id: item.key, part: "body" }, record.glass);
      this.stage.parts.placeNode(record);
    }
  }

  /** Draw a part as itself or as its family stand-in, whichever `record.near` now says. */
  private flipFamily(record: NodeRecord, id: string): void {
    const ref: Pick = { type: "entity", id, part: "body" };
    if (record.parts) {
      this.stage.store.put(record.key, record.near ? record.parts : record.far!, ref, record.glass);
    } else {
      // A shape with objects of its own is hidden while its stand-in, drawn as copies under a key of its own, shows.
      record.root!.visible = record.near;
      if (record.near) {
        this.stage.store.drop(record.farKey!);
        if (record.rest) this.stage.store.put(record.key, record.rest, ref, record.glass);
      } else {
        if (record.rest) this.stage.store.drop(record.key);
        this.stage.store.put(record.farKey!, record.far!, ref, record.glass);
      }
    }
    this.stage.parts.placeNode(record);
  }

  /** Whether a part with a family stand-in draws as itself at this view: near enough, big enough, or being looked at. */
  private variantShows(record: NodeRecord, id: string, eye: THREE.Vector3, focus: boolean): boolean {
    if (id === this.stage.parts.selected || (focus && !record.glass)) return true;
    // One level for the whole view, from how far the camera is from what it looks at: turning or tilting the camera
    // keeps that distance, so no part flips; only zooming does.
    const distance = eye.distanceTo(this.stage.controls.target);
    const fit = this.stage.trips.fitGoal ? Math.hypot(...sub3(this.stage.trips.fitGoal.position, this.stage.trips.fitGoal.target)) : null;
    const px = partPx(record.size, distance, this.stage.camera.fov, this.stage.host.clientHeight || 1);
    return showsVariant(distance, fit, px, FAMILY, Boolean(record.near));
  }
}
