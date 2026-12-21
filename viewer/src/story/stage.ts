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
  reading(): StageReading | null;
  /** The bar of scenes, one filling segment each. */
  drawBar(into: HTMLElement): void;
  /** The scene on: its sentence, the parts it passes through by name, and the list of its steps. */
  drawCard(into: HTMLElement): void;
  /** For tests, screenshots and tuners: the timeline and where it is, and a way to stand at a time. */
  debug(): { scenes: Scene[]; index: number; t: number; started: boolean; ended: boolean; playing: boolean };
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
    if (api.frameFill) api.frameFill(ids);
    else api.frameThings?.(ids);
  }

  // -- words over the map ----------------------------------------------------------------

  function buildWords(): void {
    clear(words);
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

  const place = (el: HTMLElement, x: number, y: number): void => {
    el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  };

  function paintWords(sc: Scene): void {
    const width = layer.clientWidth;
    const rows = new Map<string, number>();
    const taken: { x: number; y: number; w: number }[] = [];
    for (const { need, card, pin } of cards) {
      const p = pointOf(need.at);
      const asked = t < need.tFill;
      const age = t - need.tFill;
      const live = Boolean(p) && started && t >= need.tShow && (asked || age < ANSWER_SECONDS);
      card.classList.toggle("is-on", live);
      card.classList.toggle("is-answered", !asked);
      const pinned = Boolean(p) && started && !asked && age >= ANSWER_SECONDS - 0.3;
      pin.classList.toggle("is-on", pinned);
      if (!p) continue;
      if (live) place(card, Math.max(110, Math.min(width - 110, p.x)), p.y - Math.min(40, p.r * 0.5) - 14);
      if (pinned) {
        const row = rows.get(p.seen) ?? 0;
        rows.set(p.seen, row + 1);
        // Chips of neighbouring parts step down past each other instead of overlapping.
        const w = (pin.dataset.w ? Number(pin.dataset.w) : 0) || pin.offsetWidth || 90;
        pin.dataset.w = String(w);
        const x = Math.max(70, Math.min(width - 70, p.x));
        let y = p.y + Math.min(40, p.r * 0.5) + 12 + row * 21;
        for (let tries = 0; tries < 6 && taken.some((o) => Math.abs(o.x - x) < (o.w + w) / 2 + 4 && Math.abs(o.y - y) < 19); tries++) y += 21;
        taken.push({ x, y, w });
        place(pin, x, y);
      }
    }
    for (const { mark, el } of said) {
      const p = mark.at ? pointOf(mark.at) : null;
      if (mark.type === "moment") {
        const on = started && t >= mark.t && t < mark.t + mark.seconds;
        el.classList.toggle("is-on", on);
        // Said by the person where the map draws them, else over the top of the map.
        if (on) place(el, p ? Math.max(170, Math.min(width - 170, p.x)) : width / 2, p ? p.y - Math.min(40, p.r * 0.5) - 14 : 56);
      } else if (mark.type === "loop") {
        const on = Boolean(p) && started && t >= mark.t && t < mark.end + 1.2;
        el.classList.toggle("is-on", on);
        if (on && p) {
          const pass = passAt(mark, t);
          el.textContent = `↻ ${pass} of ${mark.of} · ${mark.label}`;
          el.classList.toggle("is-bump", mark.ticks.some((tick) => t >= tick && t < tick + 0.22));
          place(el, Math.max(90, Math.min(width - 90, p.x)), p.y + Math.min(40, p.r * 0.5) + 12 + (rows.get(p.seen) ?? 0) * 21);
        }
      } else if (mark.type === "way") {
        const on = Boolean(p) && started && t >= mark.t;
        el.classList.toggle("is-on", on);
        if (on && p) place(el, Math.max(90, Math.min(width - 90, p.x)), p.y - Math.min(40, p.r * 0.5) - 12);
      }
    }
    void sc;
  }

  // -- movement over the map -------------------------------------------------------------

  let colours = { main: "#ffb84d", good: "#4ed38f", road: "#ff7a6b", ink: "#ffffff" };
  function readColours(): void {
    const style = getComputedStyle(layer);
    const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
    colours = { main: read("--warn", "#ffb84d"), good: read("--good", "#4ed38f"), road: read("--bad", "#ff7a6b"), ink: read("--ui-ink", "#ffffff") };
  }

  /** A leg's path on screen: a shallow curve, so there and back do not draw over each other. */
  function curve(a: Point, b: Point): { cx: number; cy: number } {
    const k = 0.16;
    return { cx: (a.x + b.x) / 2 - (b.y - a.y) * k, cy: (a.y + b.y) / 2 + (b.x - a.x) * k };
  }
  function pointOn(a: Point, b: Point, u: number): { x: number; y: number } {
    const { cx, cy } = curve(a, b);
    const v = 1 - u;
    return { x: v * v * a.x + 2 * v * u * cx + u * u * b.x, y: v * v * a.y + 2 * v * u * cy + u * u * b.y };
  }
  function stroke(a: Point, b: Point, u0: number, u1: number, width: number, colour: string, alpha: number, dash: number[] | null): void {
    if (!g || u1 <= u0) return;
    g.strokeStyle = colour;
    g.globalAlpha = alpha;
    g.lineWidth = width;
    g.lineCap = "round";
    g.setLineDash(dash ?? []);
    g.beginPath();
    const n = Math.max(2, Math.ceil((u1 - u0) * 22));
    for (let i = 0; i <= n; i++) {
      const p = pointOn(a, b, u0 + ((u1 - u0) * i) / n);
      if (i) g.lineTo(p.x, p.y);
      else g.moveTo(p.x, p.y);
    }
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
    if (leg.road) return stroke(a, b, 0, u, 1.6, colours.road, 0.6, [5, 6]);
    if (leg.ghost) return stroke(a, b, 0, done ? 1 : u, done ? 1 : 1.3, colours.main, done ? 0.12 : 0.45, dash);
    const width = leg.thin ? 1.5 : 3;
    stroke(a, b, 0, done ? 1 : u, width, colours.main, done ? (leg.back || leg.thin ? 0.28 : 0.6) : 0.95, dash);
  }

  function paintHead(leg: Leg): void {
    if (leg.road || t < leg.t0 || t >= leg.t1) return;
    const a = pointOf(leg.from);
    const b = pointOf(leg.to);
    if (!a || !b || same(a, b)) return;
    const u = along(leg, t);
    const p = pointOn(a, b, u);
    const radius = leg.ghost ? 3 : leg.thin ? 3.5 : 6;
    stroke(a, b, Math.max(0, u - 0.3), u, radius * 0.9, colours.main, leg.ghost ? 0.25 : 0.5, null);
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
      // The line from a part to the card that asks it.
      for (const { need } of cards) {
        const p = pointOf(need.at);
        if (!p || t < need.tShow || t >= need.tFill + ANSWER_SECONDS) continue;
        g.strokeStyle = t < need.tFill ? colours.ink : colours.good;
        g.globalAlpha = 0.8;
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(p.x, p.y - 2);
        g.lineTo(Math.max(110, Math.min(width - 110, p.x)), p.y - Math.min(40, p.r * 0.5) - 14);
        g.stroke();
        g.globalAlpha = 1;
      }
      for (const leg of sc.legs) paintHead(leg);
    }
    paintWords(sc);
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
    hooks.starting?.();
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
    debug: () => ({ scenes, index, t, started, ended, playing }),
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
