// The Live bar: is data coming in, over which window, and a way to stop the
// map and look back. Its count of unplaced events opens a tray that lists what
// could not be placed, with a rule for each to fill in.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import { onEscape } from "../ui/escape";
import { fmtAgo, fmtRate, linear, logScale, merge, WINDOW_LABELS, type Scale, type SourceStatus } from "./model";
import { live } from "./store";
import { openTimeline } from "../time";

const STATUS: Record<string, string> = {
  off: "Live off",
  connecting: "Connecting…",
  live: "Live",
  lost: "Reconnecting…",
  snapshot: "Snapshot",
};

/**
 * Real data is switched on and nothing has arrived yet: what the bar says, and what each source is waiting on.
 * Null once anything has come in, in Simulated, and when there is no stream.
 */
export function waitingFor(status: string, mode: string | undefined, sources: readonly SourceStatus[]): { text: string; detail: string } | null {
  if (status !== "live" || mode === "sim") return null;
  const real = sources.filter((s) => !s.simulated && s.adapter !== "sim" && s.adapter !== "demo");
  if (real.some((s) => (s.events ?? 0) > 0)) return null;
  const detail = real.map((s) => `${s.id}: ${s.message || s.status}`).join("\n");
  return { text: "Waiting for data: nothing received yet", detail: `${detail || "No real source is set up."}\nNothing is drawn until a source sends something.` };
}

export function mountControl(root: HTMLElement, api: Api): () => void {
  const bar = h("div", { class: "live-bar surface", role: "toolbar", "aria-label": "Live data", "data-cover": "top" });
  const tray = h("div", { class: "live-tray surface" });
  tray.hidden = true;
  // Opened from the Live bar: Esc closes it like its × (escape.ts).
  const dropEscape = onEscape({ name: "live", layer: "tray", el: tray, isOpen: () => !tray.hidden, close: () => (tray.hidden = true) });
  root.append(bar, tray);
  const label = h("span", { class: "hint live-at" });
  /** Folded to one pill by default (UI study round 13, pick 15C); a click opens the full controls. */
  let open = false;

  /** Requests a second over the last minute or so, from the kept states, for the pill's sparkline. */
  const recent = (): number[] => {
    const kept = live.kept.slice(-40);
    const out: number[] = [];
    for (let i = 1; i < kept.length; i++) {
      const [a, b] = [kept[i - 1]!, kept[i]!];
      if (a.events == null || b.events == null || b.t <= a.t) continue;
      out.push(Math.max(0, (b.events - a.events) / (b.t - a.t)));
    }
    return out.slice(-30);
  };

  const sparkline = (values: number[]): SVGSVGElement | null => {
    if (values.length < 2) return null;
    const max = Math.max(...values, 1e-9);
    const [w, ht] = [56, 14];
    const points = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(ht - 1 - (v / max) * (ht - 2)).toFixed(1)}`).join(" ");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", `0 0 ${w} ${ht}`);
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(ht));
    svg.setAttribute("class", "live-spark");
    svg.setAttribute("aria-hidden", "true");
    const line = document.createElementNS("http://www.w3.org/2000/svg", "polyline");
    line.setAttribute("points", points);
    svg.append(line);
    return svg;
  };

  const pill = (): HTMLElement => {
    const series = recent();
    const rate = live.simulated && live.sim ? (live.sim.now?.load ?? live.sim.load) : (series[series.length - 1] ?? 0);
    const failing = live.sources.filter((s) => s.status === "error").length;
    // Green says data is arriving. Connected to a server that has received nothing is not that.
    const waiting = waitingFor(live.status, live.latest?.mode, live.sources);
    const word = waiting ? "No live data yet" : live.simulated && live.status === "live" ? "Simulated" : (STATUS[live.status] ?? live.status);
    return h(
      "button",
      { class: `live-pill is-${waiting ? "waiting" : live.status}`, "aria-expanded": "false", title: waiting ? `Nothing has arrived. Click to see what each source is waiting on.\n${waiting.detail}` : "Live data: where it comes from, the window, pause and back. Click to open.", onclick: () => ((open = true), render()) },
      h("i"),
      `${word}${live.status === "live" && !waiting ? ` · ${fmtRate(rate)}` : ""}`,
      !waiting && sparkline(series),
      failing > 0 && h("span", { class: "badge bad" }, `${failing} failing`),
      h("span", { "aria-hidden": "true" }, "▾"),
    );
  };

  const render = () => {
    bar.classList.toggle("is-pill", !open);
    if (!open) {
      bar.replaceChildren(pill());
      return;
    }
    const shown = live.shown;
    const now = Date.now() / 1000;
    const on = api.store.state.show.has("live");
    const failing = live.sources.filter((s) => s.status === "error");
    const kept = live.kept;
    const oldest = kept[0]?.t ?? now;
    const scrubbing = live.status !== "snapshot";
    const waiting = waitingFor(live.status, live.latest?.mode, live.sources);
    // With the Real | Simulated switch on show, the switch names the source, so the dot does not say it again.
    const switching = (live.latest?.modes?.length ?? 0) > 1;
    const parts: (Node | false | null | undefined | 0)[] = [
      h("button", { class: "ghost small live-fold", title: "Fold back to the pill", "aria-label": "Fold the live controls", "aria-expanded": "true", onclick: () => ((open = false), render()) }, "▴"),
      h(
        "button",
        {
          class: `live-dot is-${waiting ? "waiting" : live.status}${on ? "" : " is-hidden"}`,
          title: on ? "Hide live data on the map" : "Show live data on the map",
          "aria-pressed": String(on),
          onclick: () => {
            const show = new Set(api.store.state.show);
            if (on) show.delete("live");
            else show.add("live");
            api.store.set({ show });
          },
        },
        h("i"),
        live.simulated && live.status === "live" && !switching ? "Simulated" : (STATUS[live.status] ?? live.status),
      ),
      // Real and simulated data: one feeds the map at a time, and the reader picks.
      switching &&
        h(
          "div",
          { class: "segmented live-mode", role: "group", "aria-label": "Data" },
          (["live", "sim"] as const).map((mode) =>
            h(
              "button",
              {
                class: `ghost small${live.latest?.mode === mode ? " is-on" : ""}`,
                "aria-pressed": String(live.latest?.mode === mode),
                title: mode === "live" ? "Real data from the sources in the live file" : "Simulated traffic from the sim profile. Not connected to anything.",
                onclick: () => void live.setMode(mode),
              },
              mode === "live" ? "Real" : "Simulated",
            ),
          ),
        ),
      waiting && h("span", { class: "badge warn live-waiting", title: waiting.detail }, waiting.text),
      waiting && (live.latest?.modes ?? []).includes("sim") &&
        h("button", { class: "ghost small", title: "Play the simulated traffic from the sim profile instead. Not connected to anything.", onclick: () => void live.setMode("sim") }, "Show simulated"),
      live.simulated && live.sim &&
        h("button", { class: "ghost small live-traffic", title: "Tune the simulated traffic: load, errors, latency, spikes, flows", onclick: () => openTraffic() }, `Traffic · ${fmtRate(live.sim.now?.load ?? live.sim.load)}${live.sim.now?.spiking ? " ⚡" : ""}`),
      h(
        "div",
        { class: "segmented", role: "group", "aria-label": "Window" },
        WINDOW_LABELS.map((label, w) =>
          h("button", { class: `ghost small${live.window === w ? " is-on" : ""}`, "aria-pressed": String(live.window === w), title: `Numbers over the last ${label}`, onclick: () => live.setWindow(w) }, label),
        ),
      ),
      live.perDot > 1 && h("span", { class: "hint", title: "More requests arrive than can be drawn one by one, so whole requests are left out evenly. The numbers still count every one." }, `1 drawn in ${live.perDot} requests`),
      scrubbing &&
        h(
          "button",
          { class: "ghost small", title: live.paused ? "Back to now" : "Hold the map still while data keeps coming", onclick: () => live.pause(!live.paused) },
          live.paused ? "▶ Now" : "❚❚ Pause",
        ),
      // Going back in time is the one time strip's job, shared with git history.
      scrubbing &&
        h(
          "button",
          { class: "ghost small", title: `Wind back through the last minutes on the timeline. Earlier than ${fmtAgo(oldest, now)} is read again from sources that can.`, onclick: () => openTimeline(api, "live") },
          "⏱ Back",
        ),
      scrubbing && live.paused && ((label.textContent = live.at ? fmtAgo(live.at, now) : "now"), label),
      live.status === "snapshot" && live.snapshotWindow && h("span", { class: "hint" }, `${new Date(live.snapshotWindow.start * 1000).toLocaleString()} to ${new Date(live.snapshotWindow.end * 1000).toLocaleTimeString()}`),
      shown && shown.unplaced != null && shown.unplaced > 0 &&
        h("button", { class: "ghost small live-unplaced", title: "Events that could not be put on anything. Click for the list.", onclick: () => void openTray() }, `${shown.unplaced.toLocaleString()} unplaced`),
      failing.length > 0 && h("span", { class: "badge bad", title: failing.map((s) => `${s.id}: ${s.message}`).join("\n") }, `${failing.length} source${failing.length > 1 ? "s" : ""} failing`),
      (shown?.revisions ?? []).some((r) => r.match === false) &&
        h(
          "span",
          {
            class: "badge bad",
            title: (shown?.revisions ?? []).filter((r) => r.match === false).map((r) => `${r.service} runs ${r.running}; the atlas was drawn from ${r.atlas}`).join("\n"),
          },
          "code changed since the map",
        ),
      h("button", { class: "ghost small", title: "Where live data comes from", onclick: () => void openTray("sources") }, "Sources"),
    ];
    bar.classList.toggle("is-sim", live.simulated);
    bar.replaceChildren(...parts.filter((p): p is Node => p instanceof Node));
  };

  // -- the Traffic controls, for simulated traffic ----------------------------------------
  // Each change goes to the server at once (a quarter second after the slider stops), so the
  // map answers while the reader drags. "Keep" writes the tuning to <name>.sim.json.
  let pending: Record<string, unknown> = {};
  let sendTimer = 0;
  const send = (changes: Record<string, unknown>) => {
    pending = merge(pending, changes);
    window.clearTimeout(sendTimer);
    sendTimer = window.setTimeout(() => {
      const body = pending;
      pending = {};
      void live.tune(body).then(render);
    }, 250);
  };
  const openTraffic = () => {
    const sim = live.sim;
    if (!sim) return;
    tray.hidden = false;
    const close = h("button", { class: "ghost close", "aria-label": "Close", onclick: () => (tray.hidden = true) }, "×");
    const flows = Object.entries(sim.flows);
    const every = h(
      "select",
      { onchange: (e: Event) => send({ spikes: { every: Number((e.target as HTMLSelectElement).value) } }) },
      [0, 60, 300, 900].map((s) => h("option", { value: String(s) }, s ? `${s / 60} min` : "never")),
    );
    every.value = String(sim.spikes.every ?? 0);
    tray.replaceChildren(
      close,
      h("h3", {}, "Simulated traffic"),
      h("p", { class: "hint" }, `Made up from ${sim.path ?? "the atlas's flows and stories"}, not connected to anything. It goes through the same placing and summing as real data.`),
      h(
        "div",
        { class: "sim-controls" },
        slider("Load", "Requests a second arriving at the ways in", logScale(0.1, 500), sim.load, fmtRate, (v) => send({ load: v })),
        slider("Errors", "Multiplies every error rate. 0 is none.", linear(0, 10, 0.1), sim.errors, (v) => `×${v.toFixed(1)}`, (v) => send({ errors: v })),
        slider("Latency", "Multiplies every step's time", logScale(0.25, 10), sim.latency, (v) => `×${v.toFixed(2)}`, (v) => send({ latency: v })),
        slider("Daily wave", "How far load rises and falls over the wave's period", linear(0, 0.9, 0.05), sim.wave.depth ?? 0, (v) => `±${Math.round(v * 100)}%`, (v) => send({ wave: { depth: v } })),
        slider("Spike size", "Load during a spike", linear(1, 10, 0.5), sim.spikes.factor ?? 4, (v) => `×${v.toFixed(1)}`, (v) => send({ spikes: { factor: v } })),
        h(
          "label",
          { class: "sim-row" },
          h("span", { class: "sim-name" }, "Spikes every"),
          every,
          h("button", { class: "ghost small", title: "A 30 second burst, now", onclick: () => send({ spike_now: 30 }) }, "Spike now"),
        ),
      ),
      ...(flows.length ? [h("h4", {}, "How often each flow runs")] : []),
      h(
        "div",
        { class: "sim-controls" },
        flows.map(([id, f]) =>
          slider(sim.flow_names?.[id] ?? id, f.why ?? "", linear(0, 5, 0.05), f.share ?? 1, (v) => (v === 0 ? "off" : v.toFixed(2)), (v) => send({ flows: { [id]: { share: v } } })),
        ),
      ),
      h(
        "div",
        { class: "sim-actions" },
        h(
          "button",
          {
            class: "small",
            title: "Write this tuning to the sim profile beside the atlas, so the next run starts from it",
            onclick: () => void live.saveSim().then((r) => api.notify(r ? `Kept in ${r.saved}.` : "Could not write the profile.")),
          },
          "Keep this tuning",
        ),
        (live.latest?.modes?.length ?? 0) > 1 && h("button", { class: "ghost small", onclick: () => void live.setMode("live") }, "Back to real data"),
      ),
    );
  };

  const openTray = async (what: "unplaced" | "sources" = "unplaced") => {
    tray.hidden = false;
    const close = h("button", { class: "ghost close", "aria-label": "Close", onclick: () => (tray.hidden = true) }, "×");
    if (what === "sources") {
      tray.replaceChildren(
        close,
        h("h3", {}, "Sources"),
        live.sources.length
          ? h(
              "div",
              { class: "live-sources" },
              live.sources.map((s) =>
                h("div", { class: `live-source is-${s.status}` }, h("strong", {}, s.id), h("span", { class: "hint" }, `${s.adapter} · ${s.status}${s.events != null ? ` · ${s.events.toLocaleString()} events` : ""}`), s.message && h("p", { class: "hint" }, s.message)),
              ),
            )
          : h("p", { class: "hint" }, "No sources."),
        h("p", { class: "hint" }, "Sources, rules and redaction are set in the live file beside the atlas. See docs/live.md."),
      );
      return;
    }
    tray.replaceChildren(close, h("h3", {}, "Unplaced"), h("p", { class: "hint" }, "Loading…"));
    const data = await live.unplaced();
    const rows = data?.unplaced ?? [];
    tray.replaceChildren(
      close,
      h("h3", {}, "Unplaced"),
      h("p", { class: "hint" }, "Events the map could not put on anything, most first. Copy a rule, fill in the entity, and add it to the live file's rules. Runtime hints in the atlas do the same for every name at once (codeatlas live hints)."),
      rows.length
        ? h(
            "div",
            { class: "live-unplaced-list" },
            rows.slice(0, 40).map((row) =>
              h(
                "div",
                { class: "live-unplaced-row" },
                h("span", { class: "count" }, row.count.toLocaleString()),
                h("span", { class: "kind" }, row.kind),
                h("span", { class: "name", title: row.name }, row.name),
                h("button", { class: "ghost small", title: "Copy a rule for this", onclick: () => copyRule(api, row) }, "rule"),
              ),
            ),
          )
        : h("p", {}, data ? "Everything was placed." : "The server did not answer."),
    );
  };

  render();
  const stop = live.subscribe((event) => {
    if (event === "status" || event === "state" || event === "view") render();
  });
  const timer = window.setInterval(render, 5000);
  return () => {
    stop();
    window.clearInterval(timer);
    dropEscape();
    bar.remove();
    tray.remove();
  };
}

// -- sliders -------------------------------------------------------------------------------

function slider(name: string, help: string, scale: Scale, value: number, show: (v: number) => string, change: (v: number) => void): HTMLElement {
  const out = h("output", {}, show(value));
  const input = h("input", { type: "range", min: String(scale.min), max: String(scale.max), step: String(scale.step), value: String(scale.from(value)), "aria-label": name }) as HTMLInputElement;
  input.addEventListener("input", () => {
    const v = scale.to(Number(input.value));
    out.textContent = show(v);
    change(v);
  });
  return h("label", { class: "sim-row", title: help }, h("span", { class: "sim-name" }, name), input, out);
}

function copyRule(api: Api, row: { kind: string; name: string }): void {
  const [service, rest = ""] = row.name.split(" · ");
  const match: Record<string, string> = {};
  if (service && service !== "?") match["service.name"] = service;
  if (rest.startsWith("route ")) match["http.route"] = rest.slice(6);
  else if (rest.startsWith("logger ")) match["logger.name"] = rest.slice(7);
  else if (rest) match.name = rest;
  const selected = api.store.state.selection;
  const entity = selected?.type === "entity" ? selected.id : "";
  const text = JSON.stringify({ match, entity, kinds: [row.kind] }, null, 2);
  void navigator.clipboard?.writeText(text).then(
    () => api.notify(entity ? `Rule copied, pointing at ${api.world.entities.get(entity)?.raw.name ?? entity}.` : "Rule copied. Select the thing it belongs to first to fill in 'entity'."),
    () => api.notify(text),
  );
}
