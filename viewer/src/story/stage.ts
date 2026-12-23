// The stage: a story's scenes, played over the map.
//
// scenes.ts cuts a story into scenes and compiles each into a timeline; this file
// plays one. The camera takes one still shot of everywhere the scene goes and does
// not move again. Movement is drawn on a canvas laid over the map, at the places
// the map draws its parts (`api.screenOf`), so it stays in step with whatever
// layout and level the map is on. Words are DOM, so they take the UI's own type
// and colours: a card at each part that is asked for something, which flips to
// the answer, then a small chip that stays on the part.
//
// The dock (story/dock.ts) owns the panel and its buttons and asks the stage for
// the two things it shows there: the bar of scenes and the card of the scene on.
import type { Api } from "../ui/api";
import { add, clear, h } from "../ui/dom";
import { nearestVisible } from "../view/visible";
import { settle, tether, type Blocked, type Label, type Spot } from "./labels";
import { componentOf, type Route, type Story } from "./model";
import { pace } from "./pace";
import { along, chainAt, leadAt, passAt, sceneSeconds, scenesOf, SCENES, type Leg, type Mark, type Need, type Scene } from "./scenes";

/** Seconds an answer stays on its card before it becomes a chip on the part. The flip itself is the style sheet's. */
const ANSWER_SECONDS = 1.4;

export interface StageReading {
  scenes: { title: string; needs: number }[];
  /** The scene on, or -1 before Start. */
  scene: number;
  sentence: string;
  playing: boolean;
  /** The scene has played to its end and waits for Next. */
  ended: boolean;
  seconds: number;
}

export interface Stage {
  /** Take a story on. Nothing plays until `play`. */
  open(story: Story, route: Route, actor: string | null): void;
  close(): void;
  destroy(): void;
  isOpen(): boolean;
  play(): void;
  pause(): void;
  toggle(): void;
  /** The next or the previous scene, played from its start. */
  next(): void;
  prev(): void;
  /** Play one scene from its start; -1 goes back to before Start. */
  go(index: number): void;
  /** The route changed (a branch picked): compile again and replay the scene on. */
  reroute(): void;
  /** Take the scene's still shot again: the map changed under it. */
  reframe(): void;
  /** The dock's height changed: a shot just taken is taken again for the space now free. Later on the camera is left alone. */
  resized(): void;
  reading(): StageReading | null;
  /** The bar of scenes, one filling segment each. */
  drawBar(into: HTMLElement): void;
  /** The scene on: its sentence, the parts it passes through by name, and the list of its steps. */
  drawCard(into: HTMLElement): void;
  /** For tests, screenshots and tuners: the timeline and where it is, and a way to stand at a time. */
  debug(): { scenes: Scene[]; index: number; t: number; started: boolean; ended: boolean; playing: boolean; places: { x: number; y: number }[]; wired: number; legs: number };
  seek(index: number, t: number): void;
}

interface Point {
  x: number;
  y: number;
  r: number;
  /** The thing drawn there: a part hidden inside a closed one is shown at the closed one. */
  seen: string;
}

export interface StageHooks {
  /** Something a panel shows changed: the scene, play or pause, an ending. */
  changed(): void;
  /** Play is about to start for the first time: the dock opens the map to where the story happens. */
  starting?(): void;
}

export function mountStage(root: HTMLElement, api: Api, hooks: StageHooks): Stage {
  const { world } = api;
  const canvas = h("canvas", { class: "story-stage-canvas" }) as HTMLCanvasElement;
  const words = h("div", { class: "story-stage-words" });
  const layer = h("div", { class: "story-stage-layer", "aria-hidden": "true" }, canvas, words);
  layer.hidden = true;
  root.prepend(layer);
  const g = canvas.getContext("2d");

  let story: Story | null = null;
  let route: Route | null = null;
  let actor: string | null = null;
  let scenes: Scene[] = [];
  let index = 0;
  let t = 0;
  let started = false;
  let playing = false;
  let ended = false;
  let raf = 0;
  let last = 0;
  /** When the scene on was set up: for a moment after it the shot follows the dock's height (`resized`). */
  let shotFor = 0;
  /** Elements the frame loop keeps up to date between redraws of the panel. */
  let fills: HTMLElement[] = [];
  let chainEls: HTMLElement[] = [];
  let stepEls: { el: HTMLElement; t0: number; t1: number }[] = [];
  /** One card and one chip per need of the scene on, and one element per mark that is said in words. */
  let cards: { need: Need; card: HTMLElement; pin: HTMLElement }[] = [];
  let said: { mark: Mark; el: HTMLElement }[] = [];

  const scene = (): Scene | null => scenes[index] ?? null;
  const nameOf = (id: string): string => world.entities.get(id)?.raw.name ?? id;
  const partName = (id: string): string => nameOf(componentOf(world, id));

  // -- where things are ------------------------------------------------------------------

  let origin = { left: 0, top: 0 };
  const points = new Map<string, Point | null>();
  function pointOf(id: string): Point | null {
    if (points.has(id)) return points.get(id)!;
    const frame = api.frame();
    const seen = frame ? nearestVisible(world, frame.visible, id) : id;
    const at = seen ? api.screenOf?.(seen) : null;
    const point = seen && at ? { x: at.x - origin.left, y: at.y - origin.top, r: at.r, seen } : null;
    points.set(id, point);
    return point;
  }

  /** The scene's one shot: everywhere it goes, framed together, and then the camera is left alone. */
  function shoot(): void {
    const sc = scene();
    const frame = api.frame();
    if (!sc || !frame) return;
    const ids = [...new Set(sc.places.map((id) => nearestVisible(world, frame.visible, id)).filter((id): id is string => Boolean(id)))];
    if (!ids.length) return;
    api.cueStory?.(null);
    if (api.frameFill) api.frameFill(ids, SCENES.steepest);
    else api.frameThings?.(ids);
  }

  // -- words over the map ----------------------------------------------------------------

  function buildWords(): void {
    clear(words);
    spots.clear();
    sizes.clear();
    cards = [];
    said = [];
    const sc = scene();
    if (!sc) return;
    for (const need of sc.needs) {
      const asker = need.from && componentOf(world, need.from) !== componentOf(world, need.at) ? partName(need.from) : null;
      const card = h(
        "div",
        { class: `story-qa${need.written ? "" : " is-said"}` },
        h("div", { class: "story-qa-face story-qa-q" }, asker && h("span", { class: "story-qa-who" }, `${asker} asks`), h("strong", {}, need.written ? `${need.asks}?` : need.asks)),
        h("div", { class: "story-qa-face story-qa-a" }, h("span", { class: "story-qa-who" }, `${partName(need.at)} answers`), h("strong", {}, `✓ ${need.gives ?? "done"}`)),
      );
      const pin = h("div", { class: "story-qa-pin" }, `✓ ${need.gives ?? "done"}`);
      words.append(card, pin);
      cards.push({ need, card, pin });
    }
    for (const mark of sc.marks) {
      if (mark.type === "moment") said.push({ mark, el: h("div", { class: "story-said" }, mark.text) });
      else if (mark.type === "loop") said.push({ mark, el: h("div", { class: "story-loop" }) });
      else if (mark.type === "way") {
        const el = h("button", { class: "story-way", title: "Take this way instead", onclick: () => take(mark.path, mark.index) }, `if ${mark.text}`);
        said.push({ mark, el });
      }
    }
    for (const s of said) words.append(s.el);
  }

  /** Where each word on show stands (story/labels.ts), and how big each is, measured once. */
  const spots = new Map<string, Spot>();
  const sizes = new Map<HTMLElement, { w: number; h: number }>();
  const sizeOf = (el: HTMLElement): { w: number; h: number } => {
    let size = sizes.get(el);
    if (!size) {
      // A card's two faces differ in width: it is given room for the wider, so the flip covers nothing new.
      const faces = [el, ...(el.children as unknown as HTMLElement[])].filter((e) => e === el || e.classList.contains("story-qa-face"));
      size = { w: Math.max(...faces.map((e) => e.offsetWidth)), h: Math.max(...faces.map((e) => e.offsetHeight)) };
      if (size.w) sizes.set(el, size);
    }
    return size;
  };
  /** The map's own name pins, read a few times a second: the browser has to lay the page out to answer. */
  let pins: Blocked[] = [];
  let pinsRead = 0;
  function readPins(now: number): void {
    if (now - pinsRead < 200) return;
    pinsRead = now;
    pins = [];
    for (const el of document.querySelectorAll<HTMLElement>(".pin")) {
      if (el.style.display === "none") continue;
      const r = el.getBoundingClientRect();
      if (r.width) pins.push({ left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top, weight: 1 });
    }
  }

  /** What each word on show belongs to, and where its element's own origin is: its bottom middle, or its top middle. */
  function paintWords(): void {
    const asked: { label: Label; el: HTMLElement; from: "top" | "bottom" }[] = [];
    const ask = (id: string, el: HTMLElement, p: { x: number; y: number; r: number }, side: "above" | "below"): void => {
      asked.push({ label: { id, x: p.x, y: p.y, gap: Math.min(40, p.r * 0.5) + 12, ...sizeOf(el), side }, el, from: side === "above" ? "bottom" : "top" });
    };
    const chips: (() => void)[] = [];
    cards.forEach(({ need, card, pin }, i) => {
      const p = pointOf(need.at);
      const asks = t < need.tFill;
      const age = t - need.tFill;
      const live = Boolean(p) && started && t >= need.tShow && (asks || age < ANSWER_SECONDS);
      card.classList.toggle("is-on", live);
      card.classList.toggle("is-answered", !asks);
      const pinned = Boolean(p) && started && !asks && age >= ANSWER_SECONDS;
      pin.classList.toggle("is-on", pinned);
      if (p && live) ask(`card ${i}`, card, p, "above");
      if (p && pinned) chips.push(() => ask(`chip ${i}`, pin, p, "below"));
    });
    said.forEach(({ mark, el }, i) => {
      const p = mark.at ? pointOf(mark.at) : null;
      if (mark.type === "moment") {
        const on = started && t >= mark.t && t < mark.t + mark.seconds;
        el.classList.toggle("is-on", on);
        // Said by the person where the map draws them, else over the top of the map.
        if (on) ask(`said ${i}`, el, p ?? { x: layer.clientWidth / 2, y: 70, r: 0 }, "above");
      } else if (mark.type === "loop") {
        const on = Boolean(p) && started && t >= mark.t && t < mark.end + 1.2;
        el.classList.toggle("is-on", on);
        if (!on || !p) return;
        el.textContent = `↻ ${passAt(mark, t)} of ${mark.of} · ${mark.label}`;
        el.classList.toggle("is-bump", mark.ticks.some((tick) => t >= tick && t < tick + 0.22));
        ask(`loop ${i}`, el, p, "below");
      } else if (mark.type === "way") {
        const on = Boolean(p) && started && t >= mark.t;
        el.classList.toggle("is-on", on);
        if (on && p) ask(`way ${i}`, el, p, "above");
      }
    });
    for (const chip of chips) chip();
    const panel = root.querySelector(".stories")?.getBoundingClientRect();
    const floor = panel?.height ? panel.top - origin.top : layer.clientHeight;
    settle(asked.map((a) => a.label), pins, { left: 8, top: 8, right: layer.clientWidth - 8, bottom: floor - 8 }, spots);
    for (const { label, el, from } of asked) {
      const spot = spots.get(label.id);
      if (spot) el.style.transform = `translate(${Math.round((spot.left + spot.right) / 2)}px, ${Math.round(from === "bottom" ? spot.bottom : spot.top)}px)`;
    }
  }

  // -- movement over the map -------------------------------------------------------------

  let colours = { main: "#ffb84d", good: "#4ed38f", road: "#ff7a6b", ink: "#ffffff", edge: "#0b0f14", trip: "#ffe7a3" };
  function readColours(): void {
    const style = getComputedStyle(layer);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    colours = { main: read("--warn", "#ffb84d"), good: read("--good", "#4ed38f"), road: read("--bad", "#ff7a6b"), ink: read("--ui-ink", "#ffffff"), edge: "#0b0f14", trip: "#ffe7a3" };
  }

  /**
   * A leg's path on screen, by share of its length. It runs along the wire the map draws between the two, when it
   * draws one: from the part down to where its wire starts, along it, and up to the other part. Two parts with no
   * wire between them get a shallow curve, so there and back do not draw over each other.
   */
  interface Track {
    points: { x: number; y: number }[];
    along: number[];
    length: number;
  }
  const tracks = new Map<string, Track>();
  function wireOf(leg: Leg, a: Point, b: Point): { x: number; y: number }[] | null {
    const direct = api.linkOnScreen?.(a.seen, b.seen);
    if (direct) return direct;
    // The step names a finer place than its link does: the wire runs between the link's own ends.
    const link = leg.via != null ? world.relationships[leg.via] : undefined;
    const from = link && pointOf(leg.reversed ? link.to : link.from);
    const to = link && pointOf(leg.reversed ? link.from : link.to);
    return (from && to && api.linkOnScreen?.(from.seen, to.seen)) || null;
  }
  function trackOf(leg: Leg, a: Point, b: Point): Track {
    const key = `${leg.from}>${leg.to}>${leg.via}`;
    const kept = tracks.get(key);
    if (kept) return kept;
    const wire = wireOf(leg, a, b);
    let points: { x: number; y: number }[];
    if (wire) {
      points = [a, ...wire.map((p) => ({ x: p.x - origin.left, y: p.y - origin.top })), b].map(({ x, y }) => ({ x, y }));
    } else {
      const k = 0.16;
      const cx = (a.x + b.x) / 2 - (b.y - a.y) * k;
      const cy = (a.y + b.y) / 2 + (b.x - a.x) * k;
      points = Array.from({ length: 23 }, (_, i) => {
        const u = i / 22;
        const v = 1 - u;
        return { x: v * v * a.x + 2 * v * u * cx + u * u * b.x, y: v * v * a.y + 2 * v * u * cy + u * u * b.y };
      });
    }
    const along = [0];
    for (let i = 1; i < points.length; i++) along.push(along[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
    const track = { points, along, length: along[along.length - 1]! };
    tracks.set(key, track);
    return track;
  }
  function pointOn(track: Track, u: number): { x: number; y: number } {
    const want = u * track.length;
    let i = 1;
    while (i < track.points.length - 1 && track.along[i]! < want) i++;
    const a = track.points[i - 1]!;
    const b = track.points[i]!;
    const k = Math.min(1, Math.max(0, (want - track.along[i - 1]!) / Math.max(1e-6, track.along[i]! - track.along[i - 1]!)));
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  }
  function stroke(track: Track, u0: number, u1: number, width: number, colour: string, alpha: number, dash: number[] | null): void {
    if (!g || u1 <= u0) return;
    g.strokeStyle = colour;
    g.globalAlpha = alpha;
    g.lineWidth = width;
    g.lineCap = g.lineJoin = "round";
    g.setLineDash(dash ?? []);
    g.beginPath();
    const start = pointOn(track, u0);
    const end = pointOn(track, u1);
    g.moveTo(start.x, start.y);
    track.points.forEach((p, i) => {
      if (track.along[i]! > u0 * track.length && track.along[i]! < u1 * track.length) g.lineTo(p.x, p.y);
    });
    g.lineTo(end.x, end.y);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  }
  function ring(p: Point, radius: number, colour: string, alpha: number, width = 2, dash: number[] | null = null): void {
    if (!g || alpha <= 0) return;
    g.strokeStyle = colour;
    g.globalAlpha = Math.min(1, alpha);
    g.lineWidth = width;
    g.setLineDash(dash ?? []);
    g.beginPath();
    g.ellipse(p.x, p.y, Math.max(2, radius), Math.max(2, radius * 0.6), 0, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    g.globalAlpha = 1;
  }
  function dot(x: number, y: number, radius: number, colour: string, alpha: number): void {
    if (!g) return;
    g.globalAlpha = alpha;
    g.fillStyle = colour;
    g.shadowColor = colour;
    g.shadowBlur = radius * 2.2;
    g.beginPath();
    g.arc(x, y, radius, 0, Math.PI * 2);
    g.fill();
    g.shadowBlur = 0;
    g.globalAlpha = 1;
  }

  /** Two places drawn as the same thing (a hop inside a closed part): a spark there, not a line. */
  const same = (a: Point, b: Point): boolean => a.seen === b.seen || Math.hypot(a.x - b.x, a.y - b.y) < 8;

  function paintLeg(leg: Leg): void {
    const a = pointOf(leg.from);
    const b = pointOf(leg.to);
    if (!a || !b || t < leg.t0) return;
    const u = along(leg, t);
    const done = t >= leg.t1;
    const dash = leg.dashed ? [6, 6] : null;
    if (same(a, b)) {
      // A quick spark where it happens.
      if (!done && !leg.road) ring(b, Math.min(26, b.r * 0.5) * (0.5 + u), colours.main, (leg.ghost ? 0.4 : 0.9) * (1 - u), 2);
      return;
    }
    const track = trackOf(leg, a, b);
    if (leg.road) return stroke(track, 0, u, 1.6, colours.road, 0.6, [5, 6]);
    if (leg.ghost) return stroke(track, 0, done ? 1 : u, done ? 1 : 1.3, colours.main, done ? 0.12 : 0.45, dash);
    // Home again along the wire it went out on, whose line is still there.
    if (leg.back && done) return;
    const width = leg.thin ? 1.8 : 3.5;
    // A dark edge under a light line: the wires it runs along are as wide as it is, and calls are close to it in colour.
    stroke(track, 0, done ? 1 : u, width + (leg.thin ? 2.5 : 5), colours.edge, done && leg.thin ? 0.4 : 0.8, null);
    stroke(track, 0, done ? 1 : u, width, colours.trip, done ? (leg.thin ? 0.45 : 0.9) : 1, dash);
  }

  function paintHead(leg: Leg): void {
    if (leg.road || t < leg.t0 || t >= leg.t1) return;
    const a = pointOf(leg.from);
    const b = pointOf(leg.to);
    if (!a || !b || same(a, b)) return;
    const u = along(leg, t);
    const track = trackOf(leg, a, b);
    const p = pointOn(track, u);
    const radius = leg.ghost ? 3 : leg.thin ? 3.5 : 6;
    stroke(track, Math.max(0, u - 0.3), u, radius * 0.9, colours.main, leg.ghost ? 0.25 : 0.5, null);
    if (leg.ghost) return dot(p.x, p.y, radius, colours.main, 0.55);
    dot(p.x, p.y, radius, "#ffffff", 1);
    dot(p.x, p.y, radius * 0.6, leg.back ? colours.good : colours.main, 1);
  }

  function paint(): void {
    const sc = scene();
    if (!g || !sc) return;
    const rect = layer.getBoundingClientRect();
    origin = { left: rect.left, top: rect.top };
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      readColours();
    }
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, width, height);
    points.clear();
    tracks.clear();
    readPins(performance.now());
    // Placed first: the lines from parts to their words are drawn under the movement.
    paintWords();
    if (started) {
      for (const leg of sc.legs) paintLeg(leg);
      // A part the story has just reached rings once.
      for (const leg of sc.legs) {
        if (leg.ghost || leg.road) continue;
        const age = t - leg.t1;
        const p = age >= 0 && age < 0.45 ? pointOf(leg.to) : null;
        if (p) ring(p, Math.min(34, p.r * 0.6) + age * 26, leg.back ? colours.good : colours.main, 1 - age / 0.45);
      }
      for (const mark of sc.marks) {
        const p = mark.at ? pointOf(mark.at) : null;
        if (!p) continue;
        const r = Math.min(34, p.r * 0.6);
        if (mark.type === "pop" && t >= mark.t && t < mark.t + 0.45) ring(p, r + (t - mark.t) * 26, colours.main, (mark.ghost ? 0.4 : 1) * (1 - (t - mark.t) / 0.45));
        // A write closes over the store; a read opens it.
        if (mark.type === "close" && t >= mark.t && t < mark.t + 0.5) ring(p, r * (1.9 - (t - mark.t) / 0.5), colours.good, 1 - ((t - mark.t) / 0.5) * 0.3, 3);
        if (mark.type === "open" && t >= mark.t - 0.3 && t < mark.t + 0.3) ring(p, r * (0.7 + (t - mark.t + 0.3) / 0.6), colours.main, 1 - (t - mark.t + 0.3) / 0.6, 2, [3, 4]);
        if (mark.type === "moment" && t >= mark.t && t < mark.t + mark.seconds) {
          const u = ((t - mark.t) % 0.8) / 0.8;
          ring(p, r * (0.8 + u), colours.ink, 1 - u);
        }
      }
      // The line from a part to the card that asks it, and to any chip that had to stand away from its part.
      for (const [id, spot] of spots) {
        const card = id.startsWith("card") ? cards[Number(id.slice(5))] : null;
        const end = tether(spot, card ? 6 : 34);
        if (!end) continue;
        g.strokeStyle = card && t < card.need.tFill ? colours.ink : id.startsWith("way") ? colours.road : id.startsWith("loop") ? colours.main : colours.good;
        g.globalAlpha = card ? 0.8 : 0.45;
        g.lineWidth = card ? 1.5 : 1;
        g.beginPath();
        g.moveTo(spot.x, spot.y - 2);
        g.lineTo(end.x, end.y);
        g.stroke();
        g.globalAlpha = 1;
      }
      for (const leg of sc.legs) paintHead(leg);
    }
    paintPanel(sc);
  }

  /** The parts of the panel that move with time: the bar's fill, the names reached, the step being played. */
  function paintPanel(sc: Scene): void {
    fills.forEach((fill, i) => {
      const share = !started ? 0 : i < index ? 1 : i > index ? 0 : Math.min(1, t / (sc.seconds || 1));
      fill.style.width = `${(share * 100).toFixed(1)}%`;
    });
    const reached = started ? chainAt(sc, t) : -1;
    chainEls.forEach((el, i) => {
      el.classList.toggle("is-on", i <= reached);
      el.classList.toggle("is-now", i === reached && !ended);
    });
    for (const step of stepEls) step.el.classList.toggle("is-now", started && t >= step.t0 && t < Math.max(step.t1, step.t0 + 0.05));
    void leadAt;
  }

  function tick(now: number): void {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.1, (now - (last || now)) / 1000);
    last = now;
    const sc = scene();
    if (!sc) return;
    if (playing) {
      t += dt * pace.speed;
      if (t >= sc.seconds) {
        t = sc.seconds;
        if (SCENES.advance === "auto" && index < scenes.length - 1) {
          setScene(index + 1);
        } else {
          playing = false;
          ended = true;
        }
        hooks.changed();
      }
    }
    paint();
  }

  // -- moving through the story ----------------------------------------------------------

  function compile(): void {
    scenes = story && route ? scenesOf(world, story, route, actor) : [];
  }
  function setScene(next: number): void {
    index = Math.max(0, Math.min(scenes.length - 1, next));
    t = 0;
    ended = false;
    buildWords();
    shotFor = performance.now();
    shoot();
  }
  function take(path: string, branch: number): void {
    if (!route) return;
    route.choices.set(path, branch);
    stage.reroute();
  }
  function begin(): void {
    if (started) return;
    started = true;
    // The card before Start and the one after differ in height, so the first scene's shot may be taken again.
    shotFor = performance.now();
    hooks.starting?.();
  }

  /** How many of the scene's trips between two places run along a wire of the map. */
  function wires(): { wired: number; legs: number } {
    let [wired, legs] = [0, 0];
    for (const leg of scene()?.legs ?? []) {
      const [a, b] = [pointOf(leg.from), pointOf(leg.to)];
      if (!a || !b || same(a, b)) continue;
      legs++;
      if (wireOf(leg, a, b)) wired++;
    }
    return { wired, legs };
  }

  const stage: Stage = {
    open(next, nextRoute, who) {
      story = next;
      route = nextRoute;
      actor = who;
      compile();
      started = false;
      playing = false;
      layer.hidden = false;
      readColours();
      setScene(0);
      last = 0;
      if (!raf && typeof requestAnimationFrame !== "undefined") raf = requestAnimationFrame(tick);
    },
    close() {
      story = null;
      route = null;
      scenes = [];
      playing = false;
      started = false;
      layer.hidden = true;
      clear(words);
      cards = [];
      said = [];
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    },
    destroy() {
      stage.close();
      layer.remove();
    },
    isOpen: () => Boolean(story),
    play() {
      if (!scene()) return;
      begin();
      // Played to its end: Play shows the scene again.
      if (ended) {
        t = 0;
        ended = false;
      }
      playing = true;
      hooks.changed();
    },
    pause() {
      playing = false;
      hooks.changed();
    },
    toggle() {
      if (playing) stage.pause();
      else stage.play();
    },
    next() {
      if (!scene()) return;
      if (!started) return stage.play();
      if (index >= scenes.length - 1) return;
      setScene(index + 1);
      playing = true;
      hooks.changed();
    },
    prev() {
      if (!scene() || !started) return;
      // Back from the middle of a scene starts it again; from its start, the scene before.
      if (index === 0 && t < 0.5) return stage.go(-1);
      setScene(t < 0.5 ? index - 1 : index);
      playing = true;
      hooks.changed();
    },
    go(next) {
      if (!scenes.length) return;
      if (next < 0) {
        started = false;
        playing = false;
        setScene(0);
        return hooks.changed();
      }
      begin();
      setScene(next);
      playing = true;
      hooks.changed();
    },
    reroute() {
      const at = index;
      compile();
      setScene(at);
      playing = started;
      hooks.changed();
    },
    reframe: () => shoot(),
    resized() {
      if (story && performance.now() - shotFor < 1000) shoot();
    },
    reading() {
      const sc = scene();
      if (!story || !sc) return null;
      return {
        scenes: scenes.map((s) => ({ title: s.title, needs: s.needs.length })),
        scene: started ? index : -1,
        sentence: sc.sentence,
        playing,
        ended,
        seconds: sceneSeconds(scenes) / pace.speed,
      };
    },
    drawBar(into) {
      fills = [];
      const bar = h("div", { class: "story-scenes-bar", role: "list" });
      scenes.forEach((s, i) => {
        const fill = h("span", { class: "story-scene-fill" });
        fills.push(fill);
        add(
          bar,
          h(
            "button",
            { class: `story-scene${started && i === index ? " is-current" : ""}`, role: "listitem", style: `flex-grow:${Math.max(2, s.seconds).toFixed(1)}`, title: `${i + 1}. ${s.title}\n${s.sentence}\nClick to play it.`, onclick: () => stage.go(i) },
            h("span", { class: "story-scene-track" }, fill),
            h("span", { class: "story-scene-name" }, `${i + 1}. ${s.title}`),
          ),
        );
      });
      add(into, bar);
    },
    drawCard(into) {
      const sc = scene();
      chainEls = [];
      stepEls = [];
      if (!story || !sc) return;
      const lines = sc.steps.filter((s) => !s.heading).length;
      const chain = h("p", { class: "story-chain", title: "The parts of the code this scene passes through, in order" });
      sc.chain.forEach((link, i) => {
        const el = h("span", { class: "story-chain-part" }, nameOf(link.part));
        chainEls.push(el);
        add(chain, i > 0 && h("span", { class: "story-chain-sep", "aria-hidden": "true" }, "›"), el);
      });
      const list = h(
        "ol",
        { class: "story-steps-list" },
        sc.steps.map((s) => {
          const el = h("li", { class: s.heading ? "is-heading" : s.person ? "is-person" : "" }, !s.heading && s.at && h("span", { class: "muted" }, `${nameOf(s.at)} · `), s.text);
          if (!s.heading) stepEls.push({ el, t0: s.t0, t1: s.t1 });
          return el;
        }),
      );
      const steps = h("details", { class: "story-steps" }, h("summary", {}, `All ${lines} ${lines === 1 ? "step" : "steps"}`), list) as HTMLDetailsElement;
      // Reading the list is not watching the scene: opening it pauses.
      steps.addEventListener("toggle", () => {
        if (steps.open && playing) stage.pause();
      });
      const last = index >= scenes.length - 1;
      add(
        into,
        h(
          "div",
          { class: "story-start" },
          h(
            "div",
            { class: "story-start-text" },
            h("div", { class: "story-headline" }, h("strong", { class: "story-chapter" }, started ? sc.title : story.name), h("span", { class: "story-meta" }, started ? `Scene ${index + 1} of ${scenes.length}` : `${scenes.length} ${scenes.length === 1 ? "scene" : "scenes"} · about ${Math.max(5, Math.round(sceneSeconds(scenes) / pace.speed / 5) * 5)} s`)),
            h("p", { class: "story-caption" }, started ? sc.sentence : (story.summary ?? sc.sentence)),
          ),
          !started
            ? h("button", { class: "play start", onclick: () => stage.play() }, "▶ Start")
            : ended && !last
              ? h("button", { class: "play start", title: "The next scene (Right arrow)", onclick: () => stage.next() }, "Next scene ›")
              : ended
                ? h("button", { class: "play start", title: "Play the story again from its first scene", onclick: () => stage.go(0) }, "↻ Again")
                : null,
        ),
        started && sc.chain.length > 1 && chain,
        started &&
          sc.forks
            .filter((fork) => fork.branches.filter((b) => !b.empty).length > 1)
            .map((fork) =>
            h(
              "div",
              { class: "story-branches" },
              fork.branches
                .filter((b) => !b.empty)
                .map((b) => h("button", { class: "branch", "aria-pressed": String(b.index === fork.taken), title: "Play the scene down this way", onclick: () => take(fork.path, b.index) }, h("strong", {}, b.when))),
            ),
          ),
        started && steps,
      );
    },
    debug: () => ({ scenes, index, t, started, ended, playing, ...wires(), places: (scene()?.places ?? []).flatMap((id) => pointOf(id) ?? []).map(({ x, y }) => ({ x, y })) }),
    seek(next, at) {
      begin();
      if (next !== index || !cards.length) setScene(next);
      t = Math.max(0, Math.min(scene()?.seconds ?? 0, at));
      ended = false;
      playing = false;
      hooks.changed();
    },
  };
  return stage;
}
