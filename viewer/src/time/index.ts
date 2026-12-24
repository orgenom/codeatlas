// One time strip for the whole map. It sits above the bottom bar, and turns
// with the "Timeline" switch. Whatever clocks are available (see clock.ts)
// share it: a History | Live choice appears when there is more than one.
//
//   ▶          play from the start (history), or back to now (live)
//   track      bars for how much happened at each stop, and a playhead.
//              Press anywhere on it and drag: the playhead and the date
//              follow the pointer at once, and the map catches up once per
//              frame with the latest position, so a slow map never makes the
//              drag stick. Arrow keys, Home and End work when it has focus;
//              , and . step from anywhere.
//   Now        back to the present
//
// The strip is built once per clock and then only updated in place, so
// nothing under the pointer is replaced while it is held.
//
// Moving the history clock off now also turns Colour to "Commits, last 90
// days" if Colour was left as the atlas has it, so the map shows where work
// was happening at that date, not just how big things were.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import { onEscape } from "../ui/escape";
import { facet } from "../view/facets";
import { layers } from "../view/layers";
import { fmtAgo } from "../live/model";
import { live } from "../live/store";
import { clocks, stopIndex, type Clock, type Span } from "./clock";
import { ticks } from "./ticks";
import "./time.css";

const PLAY_MS = 900;
const MONTH = new Intl.DateTimeFormat("en", { month: "short", year: "numeric" });
const DAY = new Intl.DateTimeFormat("en", { day: "numeric", month: "short", year: "numeric" });

clocks.register("history", {
  label: "History",
  meaning: "Months of git history, from the overlay `codeatlas history` writes. Heights, colours and arcs take their values at that date.",
  available: (api) => (api.world.timeline?.dates.length ?? 0) > 1,
  span(api) {
    const t = api.world.timeline!;
    return { min: t.dates[0]!, max: t.dates[t.dates.length - 1]!, stops: t.dates, activity: t.activity, unit: "commits" };
  },
  at: (api) => api.store.state.time,
  go(api, t) {
    const state = api.store.state;
    const patch: Parameters<typeof api.store.set>[0] = { time: t };
    // Colour left as the atlas has it would not change with time: show recent work instead.
    if (t != null && state.colorBy === "atlas" && facet(api.world, "churn_90d")) {
      patch.colorBy = "churn_90d";
      api.notify("Colour now shows commits in the 90 days before the date shown.");
    }
    api.store.set(patch);
  },
  format(t, api) {
    const dates = api.world.timeline?.dates ?? [];
    const step = dates.length > 1 ? (dates[dates.length - 1]! - dates[0]!) / (dates.length - 1) : 0;
    return (step < 20 * 86400 ? DAY : MONTH).format(new Date(t * 1000));
  },
  status(api) {
    if (api.store.state.time == null) return null;
    let unborn = 0;
    for (const id of api.world.entities.keys()) if (api.world.unborn(id)) unborn++;
    return unborn ? `${unborn} not written yet` : null;
  },
});

clocks.register("live", {
  label: "Live",
  meaning: "The last minutes of live data. Moving back pauses the live layer and shows that moment.",
  available: () => live.status !== "off" && live.status !== "snapshot",
  span() {
    const now = Date.now() / 1000;
    return { min: Math.floor(now - 900), max: Math.ceil(now) };
  },
  at: () => (live.paused ? (live.at ?? Date.now() / 1000) : null),
  go: (_api, t) => void (t == null ? live.pause(false) : live.scrub(t)),
  format: (t) => fmtAgo(t, Date.now() / 1000),
  watch(_api, changed) {
    const stop = live.subscribe((event) => (event === "view" || event === "status") && changed());
    const timer = window.setInterval(changed, 5000);
    return () => {
      stop();
      window.clearInterval(timer);
    };
  },
});

// The switch: in the bar's panel list, and in the Show tray elsewhere. No compose: it only shows the strip.
layers.register("timeline", {
  label: "Timeline",
  meaning: "A slider over dates: git history, or the last minutes of live data. The map shows its numbers as they were then.",
  available: (world) => (world.timeline?.dates.length ?? 0) > 1 || live.status === "live" || live.status === "lost" || live.status === "connecting",
});

/** Which clock the strip is on, so the Live bar can open it on the live clock. */
let chosen: string | null = null;
let rerender: (() => void) | null = null;

/** Open the strip on a clock: used by the Live bar's "Back in time" button. */
export function openTimeline(api: Api, clock: string): void {
  chosen = clock;
  if (!api.store.state.show.has("timeline")) api.store.set({ show: new Set([...api.store.state.show, "timeline"]) });
  rerender?.();
}

/** Where a moment sits along the track, 0 to 1: stops sit in the middle of their column. */
export function place(span: Span, t: number | null): number {
  if (span.stops) return (stopIndex(span.stops, t) + 0.5) / span.stops.length;
  const at = t ?? span.max;
  return span.max > span.min ? (at - span.min) / (span.max - span.min) : 1;
}

/** The moment at a point along the track, 0 to 1. Null is now. */
export function momentAt(span: Span, x: number): number | null {
  x = Math.max(0, Math.min(1, x));
  if (span.stops) {
    const i = Math.min(span.stops.length - 1, Math.floor(x * span.stops.length));
    return i >= span.stops.length - 1 ? null : span.stops[i]!;
  }
  const t = Math.round(span.min + x * (span.max - span.min));
  return t >= span.max - 1 ? null : t;
}

export function mountTime(root: HTMLElement, api: Api): () => void {
  const strip = h("div", { class: "time-strip surface", role: "group", "aria-label": "Time", "data-cover": "bottom" });
  strip.hidden = true;
  root.append(strip);
  let playing = 0;
  let stopWatch: (() => void) | null = null;
  let watched: string | null = null;

  // What the track is drawn for: rebuilt only when this changes.
  let built = "";
  let clockName = "";
  let span: Span = { min: 0, max: 1 };
  let bars: HTMLElement[] = [];

  // Dragging: the playhead shows `preview` at once; `go` reaches the map once per frame.
  let dragging = false;
  let preview: number | null | undefined; // undefined: not previewing
  let pending: number | null | undefined;
  let frame = 0;

  const switches = h("div", { class: "segmented", role: "group", "aria-label": "Which time" });
  const playButton = h("button", { class: "ghost small time-play" });
  const track = h("div", { class: "time-track", role: "slider", tabindex: 0 });
  const barsBox = h("div", { class: "time-bars", "aria-hidden": "true" });
  const head = h("div", { class: "time-head", "aria-hidden": "true" });
  const tip = h("div", { class: "time-tip", "aria-hidden": "true" });
  const axis = h("div", { class: "time-axis", "aria-hidden": "true" });
  track.append(barsBox, axis, head, tip);
  const label = h("strong", { class: "time-label" });
  const status = h("span", { class: "hint time-status" });
  const readout = h("div", { class: "time-readout" }, label, status);
  const nowButton = h("button", { class: "ghost small", title: "Back to the present (End)" }, "Now");
  const close = h("button", { class: "ghost small close", title: "Hide the timeline (stays at the date shown until you press Now)", "aria-label": "Hide the timeline" }, "×");
  strip.append(switches, playButton, track, readout, nowButton, close);

  const current = (): [string, Clock] | null => {
    const open = clocks.entries().filter(([, c]) => c.available(api));
    return open.find(([name]) => name === chosen) ?? open[0] ?? null;
  };
  const clock = () => clocks.get(clockName)!;

  const stopPlay = () => {
    window.clearInterval(playing);
    playing = 0;
  };

  const go = (t: number | null) => {
    const c = clock();
    if ((c.at(api) ?? null) !== t) c.go(api, t);
  };

  const flush = () => {
    if (frame) window.cancelAnimationFrame(frame);
    frame = 0;
    if (pending === undefined) return;
    const t = pending;
    pending = undefined;
    go(t);
    if (!dragging) {
      preview = undefined;
      paint();
    }
  };

  /** Show a moment on the strip now, and bring the map to it on the next frame. */
  const seek = (t: number | null) => {
    preview = t;
    pending = t;
    paint();
    if (!frame) frame = window.requestAnimationFrame(flush);
  };

  const step = (by: number) => {
    const c = clock();
    const s = c.span(api);
    const at = preview !== undefined ? preview : c.at(api);
    if (s.stops) {
      const i = stopIndex(s.stops, at) + by;
      const clamped = Math.max(0, Math.min(s.stops.length - 1, i));
      seek(clamped >= s.stops.length - 1 ? null : s.stops[clamped]!);
    } else {
      const t = Math.max(s.min, Math.min(s.max, (at ?? s.max) + by * 10));
      seek(t >= s.max ? null : t);
    }
  };

  const play = () => {
    if (playing) return stopPlay();
    const c = clock();
    const s = c.span(api);
    if (!s.stops) return go(null); // live: playing is being at now
    if (c.at(api) == null) go(s.stops[0]!);
    playing = window.setInterval(() => {
      const stops = c.span(api).stops!;
      const i = stopIndex(stops, c.at(api));
      if (i >= stops.length - 2) {
        stopPlay();
        go(null);
      } else go(stops[i + 1]!);
      paint();
    }, PLAY_MS);
  };

  /** The track's bars, for this clock's span. Only when the span's stops or activity change. */
  const build = (name: string) => {
    const c = clocks.get(name)!;
    span = c.span(api);
    const key = `${name}|${span.stops?.join(",") ?? `${span.min}`}|${span.activity?.join(",") ?? ""}`;
    if (key === built) return;
    built = key;
    const most = Math.max(1, ...(span.activity ?? [0]));
    bars = (span.stops ?? []).map((_, i) => {
      const n = span.activity?.[i] ?? 0;
      const fill = h("i");
      // Square root, so a quiet week still shows beside a busy one; empty stays a sliver.
      fill.style.height = n ? `${18 + 82 * Math.sqrt(n / most)}%` : "6%";
      return h("div", { class: "time-bar" }, fill);
    });
    barsBox.replaceChildren(...bars);
    track.classList.toggle("is-continuous", !span.stops);
    nameDates();
  };

  /** The dates under the bars, as many as fit the track. */
  const nameDates = () => {
    const width = track.clientWidth;
    if (!clocks.has(clockName) || !width) return;
    const c = clock();
    axis.replaceChildren(
      ...ticks(span, width, (t) => c.format(t, api)).map(({ x, text }) => {
        const el = h("span", {}, text);
        el.style.left = `${x * 100}%`;
        // The outer two lean inward, so neither hangs over the buttons beside the track.
        el.classList.toggle("at-start", x * width < 30);
        el.classList.toggle("at-end", (1 - x) * width < 30);
        return el;
      }),
    );
  };
  const sized = new ResizeObserver(nameDates);
  sized.observe(track);

  /** Everything that moves with time, updated in place. */
  const paint = () => {
    if (!clockName) return;
    const c = clock();
    if (!span.stops) span = c.span(api); // a live span slides with the clock
    const at = preview !== undefined ? preview : c.at(api);
    const x = place(span, at);
    head.style.left = `${x * 100}%`;
    const on = span.stops ? stopIndex(span.stops, at) : -1;
    bars.forEach((bar, i) => {
      bar.classList.toggle("is-on", i === on);
      bar.classList.toggle("is-later", i > on);
    });
    const text = at == null ? "Now" : c.format(at, api);
    label.textContent = text;
    track.setAttribute("aria-valuetext", text);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(span.stops ? span.stops.length - 1 : Math.round(span.max - span.min)));
    track.setAttribute("aria-valuenow", String(span.stops ? on : Math.round((at ?? span.max) - span.min)));
    track.setAttribute("aria-label", `${c.label}: drag, or use the arrow keys`);
    // While dragging, the status would describe the map, which may be a frame behind: keep it quiet.
    const said = dragging ? status.textContent : (c.status?.(api) ?? "");
    status.textContent = said;
    status.hidden = !said;
    nowButton.disabled = at == null;
    nowButton.classList.toggle("is-on", at == null);
    playButton.textContent = playing ? "❚❚" : "▶";
    playButton.title = playing ? "Stop" : span.stops ? "Play from the start" : "Back to now";
    playButton.setAttribute("aria-label", playing ? "Stop" : "Play");
  };

  const render = () => {
    const pick = api.store.state.show.has("timeline") ? current() : null;
    strip.hidden = !pick;
    if (!pick) {
      stopPlay();
      return;
    }
    const [name] = pick;
    if (watched !== name) {
      stopWatch?.();
      stopWatch = clocks.get(name)!.watch?.(api, () => (build(name), paint())) ?? null;
      watched = name;
    }
    if (clockName !== name) {
      clockName = name;
      preview = undefined;
    }
    const others = clocks.entries().filter(([, c]) => c.available(api));
    switches.hidden = others.length < 2;
    switches.replaceChildren(
      ...others.map(([n, c]) =>
        h("button", { class: `ghost small${n === name ? " is-on" : ""}`, "aria-pressed": String(n === name), title: c.meaning, onclick: () => ((chosen = n), stopPlay(), render()) }, c.label),
      ),
    );
    build(name);
    paint();
  };

  // -- the track ---------------------------------------------------------------
  const fraction = (event: PointerEvent) => {
    const box = track.getBoundingClientRect();
    return box.width ? (event.clientX - box.left) / box.width : 1;
  };
  const showTip = (event: PointerEvent) => {
    const x = Math.max(0, Math.min(1, fraction(event)));
    const t = momentAt(span, x);
    let text = t == null ? "Now" : clock().format(t, api);
    if (span.stops) {
      const i = Math.min(span.stops.length - 1, Math.floor(x * span.stops.length));
      const n = span.activity?.[i];
      if (n != null) text += ` · ${n.toLocaleString("en")} ${span.unit ?? ""}`.trimEnd();
    }
    tip.textContent = text;
    tip.style.left = `${place(span, t) * 100}%`;
    tip.hidden = false;
  };
  track.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    track.focus({ preventScroll: true });
    track.classList.add("by-pointer"); // no focus ring for a click; the keys bring it back
    track.setPointerCapture(event.pointerId);
    stopPlay();
    dragging = true;
    track.classList.add("is-dragging");
    seek(momentAt(span, fraction(event)));
    showTip(event);
  });
  track.addEventListener("pointermove", (event) => {
    showTip(event);
    if (dragging) seek(momentAt(span, fraction(event)));
  });
  const release = () => {
    if (!dragging) return;
    dragging = false;
    track.classList.remove("is-dragging");
    flush();
    preview = undefined;
    paint();
  };
  track.addEventListener("pointerup", release);
  track.addEventListener("pointercancel", release);
  track.addEventListener("lostpointercapture", release);
  track.addEventListener("pointerleave", () => !dragging && (tip.hidden = true));
  track.addEventListener("blur", () => track.classList.remove("by-pointer"));
  tip.hidden = true;
  track.addEventListener("keydown", (event) => {
    track.classList.remove("by-pointer");
    const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -3, PageUp: 3 }[event.key];
    if (by) step(by);
    else if (event.key === "Home") seek(span.stops ? (span.stops.length > 1 ? span.stops[0]! : null) : span.min);
    else if (event.key === "End") seek(null);
    else return;
    event.preventDefault();
  });

  playButton.addEventListener("click", () => (play(), paint()));
  nowButton.addEventListener("click", () => (stopPlay(), seek(null)));
  close.addEventListener("click", () => api.store.set({ show: new Set([...api.store.state.show].filter((s) => s !== "timeline")) }));

  const keys = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (strip.hidden || target === track || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || target.isContentEditable || event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === ",") step(-1);
    else if (event.key === ".") step(1);
  };
  window.addEventListener("keydown", keys);
  // Esc hides the timeline the way its × does: the map stays at the date shown (escape.ts).
  const dropEscape = onEscape({ name: "timeline", layer: "dock", el: strip, isOpen: () => !strip.hidden, close: () => close.click() });
  const stopStore = api.store.subscribe((_, changed) => {
    if (changed.has("show")) render();
    else if (changed.has("time") || changed.has("colorBy")) {
      paint();
    }
  });
  rerender = render;
  render();
  return () => {
    stopPlay();
    if (frame) window.cancelAnimationFrame(frame);
    stopWatch?.();
    sized.disconnect();
    stopStore();
    window.removeEventListener("keydown", keys);
    dropEscape();
    rerender = null;
    strip.remove();
  };
}
