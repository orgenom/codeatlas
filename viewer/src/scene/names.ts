// What reads at this view (scene/legible.ts has the rules): which prints are drawn and how large, which name pins show
// or stand down for a print, the names of what the camera is near, and a place of its own for every pin.
import * as THREE from "three";
import { type Stage, sub3 } from "./stage";
import type { Vec3 } from "../layout/types";
import type { Frame, FrameNode } from "../view/compose";
import { FIRST } from "../view/firstView";
import { PIN_LIFT, type Pin } from "./pins";
import { seat, type Taken } from "./pinSlots";
import { hullHitsRect } from "./framing";
import { freeRect } from "./keepClear";
import { NEARER, judgePrint, nearNames, printPx, wholeNames, type NearThing } from "./legible";
import type { Print } from "./prints";

export class Names {
  /** Things whose own print reads at the current view: their name pins stand down while it does (FIRST, scene/legible.ts). */
  private printed = new Set<string>();
  /** What the print layer draws now: each print's key and the height it is drawn at. */
  private drawn = new Map<string, number>();
  /** The print that names something, as it is drawn now: name pins keep clear of it. */
  private namePrints: Print[] = [];
  /** What is named for being near the camera (scene/legible.ts `nearNames`), with its place in the order. */
  private near = new Map<string, number>();
  /** Name pins of what stands inside closed containers, made when they come near and dropped when they are not. */
  private readonly within = new Map<string, Pin>();
  /** Where the camera was when print and links were last decided, so the decision is taken again only once it rests somewhere new. */
  settledAt = "";
  pinsDue = false;
  private tickCount = 0;

  constructor(private readonly stage: Stage) {}

  /** A new frame: what the camera is near is named afresh. */
  nameNear(frame: Frame): void {
    this.near = this.nearNow(frame);
    this.nameWithin();
  }

  /** Whether a thing's name pin shows: asked for by the frame, and not standing down for a print that reads (a picked one always shows). */
  named(id: string, label: boolean, selected: boolean): boolean {
    return (label || this.near.has(id)) && (selected || !this.printed.has(id));
  }

  /** Where a thing named only for being near stands in the queue: after every name the first view gives. */
  nearOrder(thing: { id: string; label: boolean; selected: boolean }): number | undefined {
    const at = this.near.get(thing.id);
    return at === undefined || thing.label || thing.selected ? undefined : 500 + at;
  }

  /** Name what is near and stands inside a closed container. A click on such a name opens up to it. True when any name came or went. */
  private nameWithin(): boolean {
    const due = new Map<string, NonNullable<FrameNode["within"]>[number]>();
    if (this.near.size) for (const n of this.stage.frame?.nodes ?? []) for (const part of n.within ?? []) if (this.near.has(part.id)) due.set(part.id, part);
    let changed = false;
    for (const [id, pin] of this.within) {
      if (due.has(id)) continue;
      this.stage.pins.remove(pin);
      this.within.delete(id);
      changed = true;
    }
    for (const [id, part] of due) {
      let pin = this.within.get(id);
      if (!pin) {
        const reveal = () => this.stage.callbacks.onReveal?.(id);
        pin = this.stage.pins.make(new THREE.Vector3(), "pin-node pin-within", reveal, reveal);
        pin.title = "Show it in its place";
        this.within.set(id, pin);
        changed = true;
      }
      pin.at.set(...part.center);
      if (part.size[1] === 0) pin.dz = -part.size[2] / 2; // An area is named at its far edge, clear of what stands in it.
      pin.order = 500 + this.near.get(id)!;
      this.stage.pins.set(pin, part.name, true, false, false);
    }
    return changed;
  }

  /** What is near enough to the camera to have its name, in order (scene/legible.ts `nearNames`). */
  private nearNow(frame: Frame): Map<string, number> {
    const fit = this.stage.trips.fitGoal ? Math.hypot(...sub3(this.stage.trips.fitGoal.position, this.stage.trips.fitGoal.target)) : 0;
    const closer = fit / Math.max(1e-3, this.stage.camera.position.distanceTo(this.stage.controls.target));
    if (!(FIRST.near > 0) || !fit || closer < NEARER) return new Map();
    this.stage.camera.updateMatrixWorld();
    const [w, h] = [this.stage.host.clientWidth || 1, this.stage.host.clientHeight || 1];
    const project = this.stage.page.projector(this.stage.camera);
    const e = this.stage.camera.matrixWorld.elements;
    const perUnit = h / (2 * Math.tan((this.stage.camera.fov * Math.PI) / 360));
    const at = new THREE.Vector3();
    const things: NearThing[] = [];
    const see = (thing: { id: string; center: Vec3; size: Vec3 }, holds: boolean) => {
      const p = project(thing.center);
      if (!p.ok) return;
      const depth = -at.set(...thing.center).applyMatrix4(this.stage.camera.matrixWorldInverse).z;
      // How wide it stands across the screen: its sides along the camera's right.
      things.push({ id: thing.id, px: ((Math.abs(e[0]!) * thing.size[0] + Math.abs(e[2]!) * thing.size[2]) * perUnit) / Math.max(1e-3, depth), x: p.x, y: p.y, holds });
    };
    for (const n of frame.nodes) if (n.near) see(n, false);
    for (const n of frame.nodes) for (const part of n.within ?? []) see(part, part.size[1] === 0);
    for (const c of frame.enclosures) if (c.near) see(c, true);
    const free = freeRect({ width: w, height: h, covers: this.stage.trips.coveredNow() });
    return new Map(nearNames(things, FIRST.near, closer, free).map((id, i) => [id, i]));
  }

  /** Whether the camera rests somewhere new since print and links were last decided. Cheap: run on every tick. */
  due(): boolean {
    const p = this.stage.camera.position;
    const t = this.stage.controls.target;
    const key = `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)},${t.x.toFixed(3)},${t.y.toFixed(3)},${t.z.toFixed(3)},${this.stage.host.clientWidth}x${this.stage.host.clientHeight}`;
    if (key === this.settledAt) return false;
    this.settledAt = key;
    return true;
  }

  /**
   * Decide again, for where the camera rests: which prints are drawn and at what height, which name pins
   * stand down for a print that reads, and how wide each link is drawn. True when anything on screen changed.
   */
  settle(): boolean {
    const before = { printed: this.printed, drawn: this.drawn, near: this.near };
    this.stage.extras.reprint();
    this.near = this.stage.frame ? this.nearNow(this.stage.frame) : new Map();
    let changed = this.drawn.size !== before.drawn.size || [...this.drawn].some(([k, h]) => before.drawn.get(k) !== h);
    // Pins whose print started or stopped reading.
    const flipped = new Set<string>();
    for (const id of this.printed) if (!before.printed.has(id)) flipped.add(id);
    for (const id of before.printed) if (!this.printed.has(id)) flipped.add(id);
    for (const id of this.near.keys()) if (!before.near.has(id)) flipped.add(id);
    for (const id of before.near.keys()) if (!this.near.has(id)) flipped.add(id);
    for (const n of this.stage.frame && (this.near.size || before.near.size) ? this.stage.frame.nodes : []) if (n.near) this.stage.parts.nodes.get(n.id)!.pin.order = n.order ?? this.nearOrder(n);
    for (const id of flipped) {
      const node = this.stage.parts.nodes.get(id);
      if (node) this.stage.pins.set(node.pin, node.name, this.named(id, node.label, node.pin.selected) || id === this.stage.pointing.hoverPinned, node.glass, node.pin.selected);
      const enclosure = this.stage.parts.enclosures.get(`entity:${id}`);
      const drawn = this.stage.frame?.enclosures.find((e) => e.key === `entity:${id}`);
      if (enclosure && drawn) this.stage.pins.set(enclosure.pin, drawn.name, this.named(id, drawn.label, drawn.selected), drawn.glass, drawn.selected);
      changed = true;
    }
    if (this.nameWithin()) changed = true;
    if (this.stage.links.relink()) changed = true;
    if (changed) this.pinsDue = true;
    return changed;
  }

  /**
   * The frame's prints as this view can show them: map print smaller than FIRST.floor left out (it comes back
   * as you zoom in), region titles grown to FIRST.titles at the Fit distance where they have room. Only the
   * map's own print (names on parts, areas and floors) is judged; an X-ray card's labels are drawn as given.
   * Notes which things are named by a print that reads, for their pins.
   */
  prints(prints: Print[]): Print[] {
    const floor = FIRST.floor;
    const reads = Math.max(12, floor);
    const judging = floor > 0 || FIRST.titles > 0 || FIRST.landmarks > 0;
    this.printed = new Set();
    this.drawn = new Map();
    this.namePrints = [];
    if (!judging || !prints.length) {
      for (const p of prints) this.drawn.set(p.key, p.height);
      return prints;
    }
    this.stage.camera.updateMatrixWorld();
    const now = this.stage.page.projector(this.stage.camera);
    const atFit = this.stage.trips.fitCamera ? this.stage.page.projector(this.stage.trips.fitCamera) : null;
    const grown = new Set<string>();
    const out: Print[] = [];
    for (const print of prints) {
      const judged = judgePrint(print, now, atFit, FIRST);
      if (!judged) continue;
      let shown = judged.print;
      // A name cut short at a readable size ("EXPLORATI…") is noise, not a name: a grown title steps back down until the
      // whole name fits, and one that never does is left to its pin and to zooming in, as print too small to read is.
      if (floor > 0 && shown.names && !this.stage.extras.namesFully(shown, shown.height)) {
        let fits: Print | null = null;
        if (judged.grown) {
          for (let k = 1; k <= 8 && !fits; k++) {
            const height = shown.height - ((shown.height - print.height) * k) / 8;
            const tried = { ...print, at: [print.at[0], print.at[1], print.at[2] + (height - print.height) / 2] as Vec3, height: +height.toFixed(3) };
            if (this.stage.extras.namesFully(tried, tried.height)) fits = tried;
          }
        }
        if (!fits || printPx(now, fits.at, fits.height) < floor) continue;
        shown = fits;
      }
      if (shown.height > print.height + 1e-4) grown.add(shown.key);
      out.push(shown);
      this.drawn.set(shown.key, shown.height);
      if (shown.names && judged.px >= reads && shown.ref.type === "entity" && this.stage.extras.namesFully(shown, shown.height)) this.printed.add(shown.ref.id);
    }
    // A grown title takes the room its region's second line stood in.
    const whole = wholeNames(prints, out);
    if (whole.length < out.length) for (const p of out) if (!whole.includes(p)) this.drawn.delete(p.key);
    this.namePrints = whole.filter((p) => p.names);
    if (!grown.size) return whole;
    return whole.filter((p) => {
      const crowded = p.key.endsWith(":d") && grown.has(p.key.slice(0, -2));
      if (crowded) this.drawn.delete(p.key);
      return !crowded;
    });
  }

  /** For measuring (the first-view audit): the prints drawn now, by key, with the height each is drawn at. */
  drawnPrints(): Map<string, number> {
    return new Map(this.drawn);
  }

  /** Give the pins their places. That reads layout from the page, so it runs every eighth drawn frame, and once at rest. */
  seatPins(resting: boolean): void {
    this.pinsDue = !(resting || this.tickCount++ % 8 === 0);
    if (!this.pinsDue) this.declutter();
  }

  /**
   * Give every name a place of its own (see pinSlots): one that overlaps a
   * more important name moves aside, and is hidden only when it has nowhere
   * to go. Selected pins win, then shape names, then enclosure names. Runs a
   * few times a second.
   */
  private declutter(): void {
    // The first view's names (landmarks and regions) take turns in their own order, after what the reader asked for.
    const rank = (pin: Pin, el: HTMLElement) =>
      el.classList.contains("is-selected") || el.classList.contains("pin-start") ? 0 : pin.order !== undefined && pin.selected === false ? 1 + pin.order / 1000 : el.classList.contains("pin-enclosure") ? 2 : 1;
    const all = this.stage.pins.visible().filter((pin) => pin.element?.isConnected && pin.element.style.display !== "none");
    // A small screen keeps only the first few of them (FIRST.room): eight names fill an embedded frame.
    // Close in, the names of what is near come on top of those, so there is room for twice as many.
    const [width, height] = [this.stage.host.clientWidth, this.stage.host.clientHeight];
    const room = FIRST.room > 0 ? Math.max(6, Math.floor((width * height) / FIRST.room)) * (this.near.size ? 2 : 1) : Infinity;
    const hovered = this.stage.pointing.hoverPinned ? this.stage.parts.nodes.get(this.stage.pointing.hoverPinned)?.pin : undefined;
    const ranked = all.filter((pin) => pin.order !== undefined && pin !== hovered && !pin.selected && pin.x > 0 && pin.x < width && pin.y > 0 && pin.y < height).sort((a, b) => a.order! - b.order!);
    const spare = new Set(ranked.slice(room));
    for (const pin of spare) pin.element!.classList.add("is-crowded");
    const pins = all.filter((pin) => !spare.has(pin));
    const names = pins.map((pin) => {
      const el = pin.element!;
      const rect = el.getBoundingClientRect();
      return { x: pin.x, y: pin.y - PIN_LIFT, width: rect.width, height: rect.height, rank: rank(pin, el), was: el.classList.contains("is-crowded") ? -1 : pin.slot };
    });
    seat(names, undefined, this.taken()).forEach((slot, i) => {
      const pin = pins[i]!;
      pin.element!.classList.toggle("is-crowded", slot < 0);
      if (slot >= 0) this.stage.pins.seat(pin, slot);
    });
  }

  /** What name pins keep clear of besides each other: the page's panels, the window's edges and names printed on the board. */
  private taken(): Taken {
    const [width, height] = [this.stage.host.clientWidth, this.stage.host.clientHeight];
    const project = this.stage.page.projector(this.stage.camera);
    const written: { quad: { x: number; y: number }[]; left: number; right: number; top: number; bottom: number }[] = [];
    for (const print of this.namePrints) {
      const quad = this.stage.extras.printCorners(print, print.height).map((c) => project(c));
      if (quad.some((q) => !q.ok)) continue;
      const [xs, ys] = [quad.map((q) => q.x), quad.map((q) => q.y)];
      const box = { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
      if (box.right > 0 && box.left < width && box.bottom > 0 && box.top < height) written.push({ quad, ...box });
    }
    return {
      within: freeRect({ width, height, covers: this.stage.trips.coveredNow() }),
      over: (r) => written.some((w) => r.left < w.right && r.right > w.left && r.top < w.bottom && r.bottom > w.top && hullHitsRect(w.quad, r)),
    };
  }
}
