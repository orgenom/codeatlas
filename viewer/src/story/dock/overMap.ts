// What a walked story draws over the map: its routes, the stations of the overview, the name of where it happens now, why
// it goes there, and the chapter's title. A story told as scenes draws itself (story/stage.ts).
import { add, clear, h } from "../../ui/dom";
import { nearestVisible } from "../../view/visible";
import { componentOf, placeOf } from "../model";
import { PACE, pace } from "../pace";
import { readingSeconds, type Reason } from "../reason";
import type { Desk } from "./desk";
import { chapterColour, chapterHex, clip } from "./svg";

/** How strongly the chapter before this one is still drawn on the map: barely, so it does not clutter. */
const TRAIL_OPACITY = 0.15;

export class OverMap {
  /** The name of where it happens now. */
  private readonly name = h("div", { class: "story-spot-name" });
  /** While the story travels to the next place, why it goes there (story/reason.ts). */
  private readonly why = h("div", { class: "story-why" });
  private readonly title = h("div", { class: "story-title-card" });
  readonly el = h("div", { class: "story-overlay", "aria-hidden": "true" }, this.name, this.why, this.title);
  /** Why the story came to the stop it is on, and when the marker last came to rest there (ms), for the card over the map. */
  reason: Reason | null = null;
  private restedAt: number | null = null;
  /** Numbered stations on the overview: where each chapter starts, one pin per place. */
  private stations: { el: HTMLElement; id: string }[] = [];
  private raf = 0;
  private lastFrame: unknown = null;
  private titleTimer = 0;

  constructor(private readonly desk: Desk) {
    this.el.hidden = true;
  }

  /** A story is open: follow the map from now on. */
  start(): void {
    if (!this.raf && typeof requestAnimationFrame !== "undefined") this.raf = requestAnimationFrame(() => this.paintOverlay());
  }

  stop(): void {
    const { api } = this.desk;
    if (this.raf) cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.el.hidden = true;
    this.clearStations();
    api.storyRoutes?.([]);
  }

  /**
   * The route on the map: the chapter being read, as far as it has come, in its
   * colour; the chapter before it barely there. On the overview, every chapter.
   */
  paintRoutes(): void {
    const { desk } = this;
    const { reader, ride, fork, api } = desk;
    if (!api.storyRoutes) return;
    if (!reader.story || !reader.board || desk.panel.hidden || desk.scenic) return api.storyRoutes([]);
    if (reader.overview()) {
      // Drawn in chapter by chapter, once per opening.
      const per = Math.min(PACE.overview, 5 / Math.max(1, reader.board.parts.length)) / pace.speed;
      api.storyRoutes(reader.board.parts.map((p, i) => ({ id: `overview:${reader.story!.id}:${i}`, links: reader.linksOf(p.from, p.to), color: this.hex(i), opacity: 0.55, reveal: { seconds: per, after: 0.5 + i * per } })));
      return;
    }
    const p = reader.chapterIndex();
    const now = reader.board.parts[p]!;
    const before = reader.board.parts[p - 1];
    const reveal = { seconds: PACE.trace / pace.speed };
    // Where the chapter is going: dashed, ahead of the story.
    const ahead = reader.linksOf(reader.cursor + 1, now.to).filter((l) => !reader.linksOf(now.from, reader.cursor).some((d) => d.key === l.key));
    // At a decision, every way out is drawn faintly, the one previewed brightly.
    const out = now.kind === "choice" ? reader.waysHere().flatMap((w, i) => (w.first < 0 ? [] : [{ id: `way:${reader.story!.id}:${p}:${i}`, links: reader.linksOf(w.first, w.last, w.stops), color: fork.wayHex(i), opacity: fork.preview == null ? 0.4 : fork.preview === i ? 0.95 : 0.1, dashed: fork.preview !== i }])) : [];
    // Before a step that does not always happen, hovering Go there lights the hop.
    const hop = ride.asking && fork.askLit ? [{ links: reader.linksOf(reader.cursor + 1, ride.asking.at), color: this.hex(p), opacity: 0.95, dashed: true }] : [];
    api.storyRoutes([
      ...out,
      ...hop,
      ...(before ? [{ links: reader.linksOf(before.from, before.to), color: this.hex(p - 1), opacity: TRAIL_OPACITY }] : []),
      ...(ahead.length ? [{ id: `ahead:${reader.story.id}:${p}`, links: ahead, color: this.hex(p), opacity: 0.6, dashed: true, reveal }] : []),
      { id: `now:${reader.story.id}:${p}`, links: reader.linksOf(now.from, reader.cursor), color: this.hex(p), opacity: 0.95, reveal: reader.cursor === now.keys[0] ? reveal : undefined },
    ]);
  }

  /** Say why the story is heading where it goes now. The card shows from the next frame on (paintOverlay). */
  setReason(next: Reason | null): void {
    this.reason = next;
    this.restedAt = null;
    clear(this.why);
    this.why.classList.remove("is-on");
    if (!next) return;
    this.why.classList.toggle("is-said", !next.written);
    add(this.why, h("strong", {}, `→ ${next.to}`), h("span", {}, next.text));
  }

  /** Seconds the why card wants: read at the current pace, plus a moment to look up. */
  whyHold(): number {
    return this.reason ? (readingSeconds(this.reason.text) * PACE.why + 0.5) / pace.speed : 0;
  }

  /**
   * The chapter's name over the map for a moment. Not where the page around an embed tells the story
   * (`stories=page`, story/host.ts): its own bar already names the chapter, and the card said it a second time.
   */
  showTitle(p: number): void {
    const { reader } = this.desk;
    if (!reader.board || document.documentElement.classList.contains("stories-on-page")) return;
    clear(this.title);
    add(this.title, h("span", { class: "muted" }, `Chapter ${p + 1} of ${reader.board.parts.length}`), h("strong", {}, reader.board.parts[p]!.label));
    this.title.style.setProperty("--chapter", chapterColour(p));
    this.title.classList.remove("is-on");
    void this.title.offsetWidth;
    this.title.classList.add("is-on");
    window.clearTimeout(this.titleTimer);
    this.titleTimer = window.setTimeout(() => this.title.classList.remove("is-on"), (PACE.title / pace.speed) * 1000);
  }

  /** The name card beside the spotlight: the real place, and the part of the code it is in. */
  nameSpot(): void {
    const { reader, world } = this.desk;
    const at = reader.stop();
    clear(this.name);
    if (at?.beat.kind === "moment" && !reader.overview()) {
      const who = reader.speakerOf(at.beat);
      const entity = who ? world.entities.get(who) : null;
      if (entity) add(this.name, h("strong", {}, entity.raw.name), h("span", { class: "said" }, clip(at.beat.caption, 70)));
      return;
    }
    const place = at && !reader.overview() ? placeOf(at) : null;
    const entity = place ? world.entities.get(place) : null;
    if (!entity) return;
    const component = componentOf(world, entity.id);
    const more = reader.foldedAfter(reader.cursor).filter(Boolean);
    add(
      this.name,
      h("strong", {}, entity.raw.name),
      component !== entity.id && h("span", {}, world.entities.get(component)?.raw.name ?? ""),
      more.length > 0 && h("span", { class: "then", title: more.join("\n") }, `then ${clip(more.join(", "), 60)}`),
    );
  }

  /** On the overview, a pin where each chapter starts. */
  placeStations(): void {
    const { reader, ride, api, world } = this.desk;
    this.clearStations();
    const frame = api.frame();
    if (!frame || !reader.board || !reader.story || !reader.overview()) return;
    const byPlace = new Map<string, number[]>();
    reader.board.parts.forEach((p, i) => {
      const place = placeOf(reader.stops[p.keys[0]!]!);
      const seen = place ? nearestVisible(world, frame.visible, place) : null;
      if (seen) byPlace.set(seen, [...(byPlace.get(seen) ?? []), i]);
    });
    for (const [id, parts] of byPlace) {
      const el = h(
        "button",
        {
          class: "story-station",
          title: parts.map((i) => `${i + 1}. ${reader.board!.parts[i]!.label}`).join("\n"),
          style: `--chapter:${chapterColour(parts[0]!)}`,
          onclick: () => {
            ride.halt();
            ride.to(parts[0]!);
          },
        },
        parts.slice(0, 3).map((i) => String(i + 1)).join(" · ") + (parts.length > 3 ? " …" : ""),
      );
      this.el.append(el);
      this.stations.push({ el, id });
    }
  }

  private clearStations(): void {
    for (const s of this.stations) s.el.remove();
    this.stations = [];
  }

  /** Scenes name the places themselves. */
  clearPlaces(): void {
    clear(this.name);
    this.clearStations();
  }

  /** Keep what is drawn over the map where the map is, every frame while a story is open. */
  private paintOverlay(): void {
    const { desk } = this;
    const { reader, api, world } = desk;
    this.raf = requestAnimationFrame(() => this.paintOverlay());
    const frame = api.frame();
    if (frame !== this.lastFrame) {
      this.lastFrame = frame;
      this.paintRoutes();
    }
    // Scenes draw themselves over the map (story/stage.ts): no name card or stations.
    this.el.hidden = !reader.story || desk.panel.hidden || desk.scenic;
    if (this.el.hidden) return;
    for (const s of this.stations) {
      const at = api.screenOf?.(s.id);
      s.el.hidden = !at;
      if (at) s.el.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
    }
    const here = reader.stop();
    const place = here && !reader.overview() ? placeOf(here) : null;
    // A moment is said by the person: the name card is on them, or on the moment's own place.
    const speaker = here?.beat.kind === "moment" ? reader.speakerOf(here.beat) : null;
    const target = speaker ? (frame ? nearestVisible(world, frame.visible, speaker) : speaker) : (frame?.marker?.at ?? (place && frame ? nearestVisible(world, frame.visible, place) : null));
    const resting = (api.arrival?.() ?? 0) < 0.05;
    const spot = target && (resting || speaker) ? api.screenOf?.(target) : null;
    this.el.classList.toggle("is-lit", Boolean(spot));
    this.el.classList.toggle("is-travelling", !resting && !speaker);
    // The why shows while the marker travels, and stays long enough to read once it has arrived.
    if (!resting) this.restedAt = null;
    else if (this.restedAt == null) this.restedAt = performance.now();
    const reading = this.restedAt == null || performance.now() - this.restedAt < this.whyHold() * 1000;
    this.why.classList.toggle("is-on", Boolean(this.reason) && reading);
    if (spot) {
      this.el.style.setProperty("--x", `${Math.round(spot.x)}px`);
      this.el.style.setProperty("--y", `${Math.round(spot.y)}px`);
      this.el.style.setProperty("--r", `${Math.round(Math.min(64, Math.max(18, spot.r)))}px`);
      this.placeName(spot.x, spot.y, Math.min(64, Math.max(18, spot.r)));
    }
  }

  /**
   * Where the name card goes: right of the ring when it fits, else left, else under, always inside the frame.
   */
  private placeName(x: number, y: number, r: number): void {
    const w = this.name.offsetWidth;
    const h = this.name.offsetHeight;
    const gap = r * 1.3 + 8;
    const edge = 8;
    const width = this.el.clientWidth || innerWidth;
    const height = this.el.clientHeight || innerHeight;
    let left = x + gap;
    let top = y - 14;
    if (left + w > width - edge) {
      left = x - gap - w;
      if (left < edge) {
        left = x - w / 2;
        top = y + gap;
        if (top + h > height - edge) top = y - gap - h;
      }
    }
    this.name.style.left = `${Math.round(Math.max(edge, Math.min(width - w - edge, left)))}px`;
    this.name.style.top = `${Math.round(Math.max(edge, Math.min(height - h - edge, top)))}px`;
  }

  /** A chapter's colour, for what the scene draws. */
  hex(chapter: number): string {
    return chapterHex(this.desk.panel, chapter);
  }
}
