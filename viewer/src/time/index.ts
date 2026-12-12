// One time strip for the whole map. It sits above the bottom bar, and turns
// with the "Timeline" switch. Whatever clocks are available (see clock.ts)
// share it: a History | Live choice appears when there is more than one.
//
//   ▶          play from the start (history), or back to now (live)
//   ‹ ›        one step back or forward (also , and . on the keyboard)
//   bars       how much happened at each stop; click one to go there
//   slider     drag through time; the map follows
//   Now        back to the present
//
// Moving the history clock off now also turns Colour to "Commits, last 90
// days" if Colour was left as the atlas has it, so the map shows where work
// was happening at that date, not just how big things were.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import { facet } from "../view/facets";
import { layers } from "../view/layers";
import { fmtAgo } from "../live/model";
import { live } from "../live/store";
import { clocks, stopIndex, type Clock } from "./clock";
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

// The switch: in the bar's panel list, and in the Layers tray elsewhere. No compose: it only shows the strip.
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

export function mountTime(root: HTMLElement, api: Api): () => void {
  const strip = h("div", { class: "time-strip surface", role: "group", "aria-label": "Time" });
  strip.hidden = true;
  root.append(strip);
  let playing = 0;
  let stopWatch: (() => void) | null = null;
  let watched: string | null = null;

  const current = (): [string, Clock] | null => {
    const open = clocks.entries().filter(([, c]) => c.available(api));
    return open.find(([name]) => name === chosen) ?? open[0] ?? null;
  };

  const stopPlay = () => {
    window.clearInterval(playing);
    playing = 0;
  };

  const step = (clock: Clock, by: number) => {
    const span = clock.span(api);
    if (span.stops) {
      const i = stopIndex(span.stops, clock.at(api)) + by;
      const t = span.stops[Math.max(0, Math.min(span.stops.length - 1, i))]!;
      clock.go(api, i >= span.stops.length - 1 ? null : t);
    } else {
      const at = clock.at(api) ?? span.max;
      const t = Math.max(span.min, Math.min(span.max, at + by * 10));
      clock.go(api, t >= span.max ? null : t);
    }
  };

  const play = (clock: Clock) => {
    if (playing) return stopPlay();
    const span = clock.span(api);
    if (!span.stops) return clock.go(api, null); // live: playing is being at now
    if (clock.at(api) == null) clock.go(api, span.stops[0]!);
    playing = window.setInterval(() => {
      const i = stopIndex(span.stops!, clock.at(api));
      if (i >= span.stops!.length - 2) {
        clock.go(api, null);
        stopPlay();
        render();
      } else clock.go(api, span.stops![i + 1]!);
    }, PLAY_MS);
  };

  const render = () => {
    const pick = api.store.state.show.has("timeline") ? current() : null;
    strip.hidden = !pick;
    if (!pick) {
      stopPlay();
      return;
    }
    const [name, clock] = pick;
    if (watched !== name) {
      stopWatch?.();
      stopWatch = clock.watch?.(api, render) ?? null;
      watched = name;
    }
    const span = clock.span(api);
    const at = clock.at(api);
    const others = clocks.entries().filter(([, c]) => c.available(api));
    const stops = span.stops;
    const value = stops ? stopIndex(stops, at) : Math.round(at ?? span.max);
    const most = Math.max(1, ...(span.activity ?? [0]));
    const status = clock.status?.(api);

    const parts: unknown[] = [
      h(
        "span",
        { class: "time-group" },
        others.length > 1 &&
        h(
          "div",
          { class: "segmented", role: "group", "aria-label": "Which time" },
          others.map(([n, c]) =>
            h("button", { class: `ghost small${n === name ? " is-on" : ""}`, "aria-pressed": String(n === name), title: c.meaning, onclick: () => ((chosen = n), stopPlay(), render()) }, c.label),
          ),
        ),
      ),
      h("button", { class: "ghost small", title: playing ? "Stop" : stops ? "Play from the start" : "Back to now", "aria-label": playing ? "Stop" : "Play", onclick: () => (play(clock), render()) }, playing ? "❚❚" : "▶"),
      h("button", { class: "ghost small", title: "One step back (,)", "aria-label": "Step back", onclick: () => step(clock, -1) }, "‹"),
      h(
        "div",
        { class: "time-track" },
        stops &&
          h(
            "div",
            { class: "time-bars", "aria-hidden": "true" },
            stops.map((t, i) => {
              const n = span.activity?.[i] ?? 0;
              const bar = h("button", {
                class: `time-bar${i === value ? " is-on" : ""}${i > value ? " is-later" : ""}`,
                title: `${clock.format(t, api)} · ${n.toLocaleString("en")} ${span.unit ?? ""}`.trim(),
                tabindex: -1,
                onclick: () => clock.go(api, i === stops.length - 1 ? null : t),
              });
              bar.style.height = `${12 + (88 * n) / most}%`;
              return bar;
            }),
          ),
        h("input", {
          type: "range",
          class: "time-slider",
          min: String(stops ? 0 : span.min),
          max: String(stops ? stops.length - 1 : span.max),
          step: "1",
          value: String(value),
          "aria-label": clock.label,
          oninput: (event) => {
            const v = Number((event.target as HTMLInputElement).value);
            if (stops) clock.go(api, v >= stops.length - 1 ? null : stops[v]!);
            else label.textContent = clock.format(v, api);
          },
          onchange: (event) => {
            const v = Number((event.target as HTMLInputElement).value);
            if (!stops) clock.go(api, v >= span.max - 1 ? null : v);
          },
        }),
      ),
      h("button", { class: "ghost small", title: "One step forward (.)", "aria-label": "Step forward", onclick: () => step(clock, 1) }, "›"),
      label,
      status && h("span", { class: "hint time-status" }, status),
      h("button", { class: `ghost small${at == null ? " is-on" : ""}`, title: "Back to the present", disabled: at == null, onclick: () => (stopPlay(), clock.go(api, null)) }, "Now"),
      h("button", { class: "ghost small close", title: "Hide the timeline (stays at the date shown until you press Now)", "aria-label": "Hide the timeline", onclick: () => api.store.set({ show: new Set([...api.store.state.show].filter((s) => s !== "timeline")) }) }, "×"),
    ];
    strip.replaceChildren(...parts.filter((p): p is Node => p instanceof Node));
    label.textContent = at == null ? "Now" : clock.format(at, api);
  };
  const label = h("strong", { class: "time-label" });

  const keys = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (strip.hidden || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName) || event.metaKey || event.ctrlKey) return;
    const pick = current();
    if (!pick) return;
    if (event.key === ",") step(pick[1], -1);
    else if (event.key === ".") step(pick[1], 1);
  };
  window.addEventListener("keydown", keys);
  const stopStore = api.store.subscribe((_, changed) => {
    if (changed.has("time") || changed.has("show") || changed.has("colorBy")) render();
  });
  rerender = render;
  render();
  return () => {
    stopPlay();
    stopWatch?.();
    stopStore();
    window.removeEventListener("keydown", keys);
    rerender = null;
    strip.remove();
  };
}
