// What live parts say when hovered, and the Live section of the panel.
import type { DataRef } from "../scene/dataref";
import type { Api } from "../ui/api";
import { describers, extendCard, type Card, type Describer } from "../ui/describe";
import { h, safeUrl } from "../ui/dom";
import { glanceFlags, glanceTiles } from "../ui/glance";
import { panelSections, panelView, type PanelTarget } from "../ui/panel";
import { sparkline } from "../ui/spark";
import { band, fmtAgo, fmtGauge, fmtMs, fmtRate, fmtShare, own, rolled, stepTimes, WINDOW_LABELS, type FlowTrace, type LiveIssue, type LiveState, type Numbers } from "./model";
import { partNumbers, tokenRate } from "./parts";
import { live } from "./store";

const name = (api: Api, id: string) => api.world.entities.get(id)?.raw.name ?? id;

const METHOD: Record<string, string> = {
  rule: "a rule in the live file",
  explicit: "a codeatlas.entity attribute",
  frame: "a stack frame's file",
  code: "the code file or function the data names",
  route: "its HTTP route",
  attribute: "a runtime hint on an attribute",
  store: "the database or broker the call names",
  peer: "the host the call went to",
  logger: "the logger name",
  span: "the span name",
  service: "the service name only",
};

/** "Placed by its code file, 90% sure", for a card or the panel. */
export function placedBy(id: string): string | null {
  const e = live.shown?.entities[id];
  if (!e?.how) return null;
  const sure = e.confidence != null ? `, ${Math.round(e.confidence * 100)}% sure` : "";
  return `${METHOD[e.how] ?? e.how}${sure}${e.coarse ? ". Coarse: it may belong to something inside" : ""}`;
}

export function numberRows(n: Numbers | null): { label: string; value: string }[] {
  if (!n) return [];
  const rows = [];
  if (n.count > 0) {
    rows.push({ label: "Requests", value: `${fmtRate(n.rate)}${n.derived ? " (from the backend's sums)" : ""}` });
    rows.push({ label: "Failing", value: fmtShare(n.errors) });
    if (n.p95 != null) rows.push({ label: "Slowest 5%", value: fmtMs(n.p95) });
  }
  const logs = n.logs[0] + n.logs[1] + n.logs[2];
  if (logs) rows.push({ label: "Log lines", value: `${logs}${n.logs[2] ? `, ${n.logs[2]} errors` : ""}${n.logs[1] ? `, ${n.logs[1]} warnings` : ""}` });
  return rows;
}

/**
 * What a thing's own parts and gauges say beyond calls and errors: which ways in
 * were busiest, how many calls wrote, its connection pool, messages waiting,
 * cache hits and AI tokens. Shown on its card and in the panel.
 */
export function partRows(state: LiveState, id: string, w: number): { label: string; value: string }[] {
  const rows: { label: string; value: string }[] = [];
  const parts = partNumbers(state, id, w);
  const named = parts.filter((p) => p.key);
  if (named.length) {
    const top = named.slice(0, 3).map((p) => `${p.key === "*" ? "the rest" : p.key} ${fmtRate(p.rate)}${p.errors > (state.error_threshold ?? 0.01) ? ` (${fmtShare(p.errors)} failing)` : ""}`);
    rows.push({ label: named.length > 1 ? "Busiest ways in" : "Way in", value: `${top.join(", ")}${named.length > 3 ? `, and ${named.length - 3} more` : ""}` });
  }
  const count = parts.reduce((sum, p) => sum + p.count, 0);
  const writes = parts.reduce((sum, p) => sum + p.writes * p.count, 0);
  if (writes > 0) rows.push({ label: "Writes", value: `${fmtShare(writes / count)} of calls` });
  const e = state.entities[id];
  if (e?.pool) rows.push({ label: "Connections", value: `${e.pool[0]} of ${e.pool[1]} in use` });
  if (e?.backlog != null) rows.push({ label: "Waiting", value: `${e.backlog} message${e.backlog === 1 ? "" : "s"} not read yet` });
  if (e?.hit_ratio != null) rows.push({ label: "Cache hits", value: `${fmtShare(e.hit_ratio)} of lookups` });
  const tokens = tokenRate(state, id, w);
  if (tokens != null) rows.push({ label: "AI tokens", value: `${tokens >= 10 ? Math.round(tokens) : tokens.toFixed(1)} a second` });
  return rows;
}

const windowLabel = () => WINDOW_LABELS[live.window] ?? "";
/** The window in a sentence: "minute", "5 minutes". */
const windowWords = () => (live.window === 0 ? "minute" : windowLabel().replace(" min", " minutes"));

function entityCard(ref: DataRef, api: Api, kind: string, extra: { label: string; value: string }[] = [], hint?: string): Card | null {
  const state = live.shown;
  if (!state) return null;
  return {
    title: name(api, ref.id),
    kind,
    rows: [...numberRows(rolled(api.world, state, ref.id, live.window)), ...extra, { label: "Over", value: `the last ${windowLabel()}` }],
    hint,
  };
}

const selectEntity: Describer["click"] = (ref, api) => api.select({ type: "entity", id: ref.id });

describers.register("entity.meter", {
  card: (ref, api) => entityCard(ref, api, "live traffic", [], "The bar is this station's share of the busiest one's traffic, on a log scale."),
  click: selectEntity,
});
describers.register("entity.ring", {
  card: (ref, api) => entityCard(ref, api, "failing", [], `Red when more than ${fmtShare(live.shown?.error_threshold ?? 0.01)} of calls fail.`),
  click: selectEntity,
});
describers.register("entity.bead", {
  card: (ref, api) => entityCard(ref, api, "request arriving", [], "A request that came in from outside the map."),
  click: selectEntity,
});
describers.register("entity.work", {
  card: (ref, api) => entityCard(ref, api, "working", [], "One light for each call this is working on right now. They turn yellow past eight."),
  click: selectEntity,
});
describers.register("entity.spark", {
  card(ref, api) {
    const lines = live.logs.filter((l) => l.entity && (l.entity === ref.id || api.world.isAncestor(ref.id, l.entity))).slice(-3).reverse();
    return {
      title: name(api, ref.id),
      kind: "log line",
      text: lines[0]?.body,
      rows: lines.slice(1).map((l) => ({ label: l.level, value: l.body.slice(0, 120) })),
      hint: "Click for the recent lines in the panel",
    };
  },
  click: selectEntity,
});

const issueOf = (ref: DataRef): LiveIssue | undefined => live.shown?.issues[ref.index ?? -1];

describers.register("entity.issue", {
  card(ref, api) {
    const issue = issueOf(ref);
    if (!issue) return null;
    const top = [...issue.frames].reverse().find((f) => f.in_app) ?? issue.frames[issue.frames.length - 1];
    return {
      title: issue.title,
      kind: "error group",
      text: issue.message,
      rows: [
        { label: "In", value: name(api, issue.entity ?? ref.id) },
        { label: "Seen", value: `${issue.counts[live.window] ?? 0} times in the last ${windowLabel()}, ${issue.total} in all` },
        { label: "Last", value: fmtAgo(issue.last, Date.now() / 1000) },
        ...(top?.file ? [{ label: "At", value: `${top.file.split(/[\\/]/).slice(-2).join("/")}${top.line ? `:${top.line}` : ""}${top.function ? ` in ${top.function}` : ""}` }] : []),
      ],
      hint: issue.url ? "Click for details. Right click to open it where it came from" : "Click for details",
    };
  },
  click: selectEntity,
  actions(ref) {
    const url = safeUrl(issueOf(ref)?.url);
    return url ? [{ label: "Open the issue", run: () => window.open(url, "_blank", "noopener") }] : [];
  },
});

describers.register("entity.tank", {
  card(ref, api) {
    const state = live.shown;
    if (!state) return null;
    const ids = [ref.id, ...api.world.descendants(ref.id)].filter((id) => state.entities[id]?.level != null);
    const rows = ids.flatMap((id) => {
      const e = state.entities[id]!;
      const gauges = Object.entries(e.gauges ?? {}).map(([k, g]) => `${k} ${fmtGauge(g)}${g.configured ? " (from the live file)" : ""}`);
      return [{ label: name(api, id), value: `${fmtShare(e.level!)} full${gauges.length ? `: ${gauges.join(", ")}` : ""}` }];
    });
    const level = Math.max(...ids.map((id) => state.entities[id]!.level!));
    return { title: name(api, ref.id), kind: `level · ${band(level) === "ok" ? "fine" : band(level) === "warn" ? "filling up" : "nearly full"}`, rows, hint: "Yellow from 75% full, red from 90%." };
  },
  click: selectEntity,
});

describers.register("edge.bead", {
  card(ref, api) {
    const bundle = api.frame()?.bundles.find((b) => b.key === ref.id);
    if (!bundle) return null;
    return { title: `${name(api, bundle.a)} → ${name(api, bundle.b)}`, kind: "call in flight", rows: edgeRows(api, ref.id), hint: "Each comet is one call, leaving when it really did. The reply rides back once the call is done, red if it failed. Fatter comets carried more bytes." };
  },
  click: (ref, api) => api.select({ type: "edge", key: ref.id }),
});

describers.register("live.drift", {
  card(ref, api) {
    const [a, b] = ref.id.split("|") as [string, string];
    return {
      title: `${name(api, a)} → ${name(api, b)}`,
      kind: "link the map lacks",
      text: "The running code calls between these, but the atlas draws no link here. The map may be out of date, or the call is new.",
      rows: driftRows(api, a, b),
      hint: "Right click to copy the missing link as atlas JSON",
    };
  },
  click: (ref, api) => api.reveal(ref.id.split("|")[0]!),
  actions(ref, api) {
    const [a, b] = ref.id.split("|") as [string, string];
    return [
      { label: `Go to ${name(api, a)}`, run: () => api.reveal(a) },
      { label: `Go to ${name(api, b)}`, run: () => api.reveal(b) },
      {
        label: "Copy the missing link as atlas JSON",
        run: () => {
          const text = JSON.stringify({ from: a, to: b, kind: "calls", summary: "Seen in live traffic; describe what it carries." }, null, 2);
          void navigator.clipboard?.writeText(text).then(() => api.notify("Copied. Add it to the atlas's relationships."), () => api.notify(text));
        },
      },
    ];
  },
});

function driftRows(api: Api, a: string, b: string): { label: string; value: string }[] {
  const state = live.shown;
  if (!state) return [];
  const span = state.windows[live.window] ?? 60;
  const inA = new Set([a, ...api.world.descendants(a)]);
  const inB = new Set([b, ...api.world.descendants(b)]);
  let count = 0;
  let failed = 0;
  for (const e of state.edges) {
    if (inA.has(e.a) && inB.has(e.b) && e.w?.[live.window]) {
      count += e.w[live.window]![0];
      failed += e.w[live.window]![1];
    }
  }
  return [
    { label: "Calls", value: fmtRate(count / span) },
    { label: "Failing", value: fmtShare(count ? failed / count : 0) },
  ];
}

function edgeRows(api: Api, key: string): { label: string; value: string }[] {
  const state = live.shown;
  const bundle = api.frame()?.bundles.find((b) => b.key === key);
  if (!state || !bundle) return [];
  const inA = new Set([bundle.a, ...api.world.descendants(bundle.a)]);
  const inB = new Set([bundle.b, ...api.world.descendants(bundle.b)]);
  const span = state.windows[live.window] ?? 60;
  const sum = (from: Set<string>, to: Set<string>) => {
    let count = 0;
    let failed = 0;
    let p95: number | null = null;
    for (const e of state.edges) {
      const s = e.w?.[live.window];
      if (!s || !from.has(e.a) || !to.has(e.b)) continue;
      count += s[0];
      failed += s[1];
      if (s[3] != null) p95 = Math.max(p95 ?? 0, s[3]);
    }
    return { count, failed, p95 };
  };
  const rows: { label: string; value: string }[] = [];
  for (const [label, s] of [["Calls →", sum(inA, inB)], ["Calls ←", sum(inB, inA)]] as const) {
    if (!s.count) continue;
    rows.push({ label: `Live ${label}`, value: `${fmtRate(s.count / span)}, ${fmtShare(s.failed / s.count)} failing${s.p95 != null ? `, slowest 5% ${fmtMs(s.p95)}` : ""}` });
  }
  return rows;
}

/** A core card gains live rows while live data is on, through the same `extendCard` a plugin uses. */
function extend(key: string, more: (ref: DataRef, api: Api) => { label: string; value: string }[]): void {
  extendCard(key, (ref, api, card) => {
    if (!live.shown || !api.store.state.show.has("live")) return card;
    const rows = more(ref, api);
    return rows.length ? { ...card, rows: [...(card.rows ?? []), ...rows] } : card;
  });
}

extend("entity", (ref, api) =>
  [...numberRows(rolled(api.world, live.shown!, ref.id, live.window)), ...partRows(live.shown!, ref.id, live.window)].map((r) => ({ label: `Live ${r.label.toLowerCase()}`, value: r.value })),
);
extend("edge", (ref, api) => edgeRows(api, ref.id));

// -- the panel ----------------------------------------------------------------------------

// Made-up numbers say so where they are read, not only in the bar.
const titled = (title: string, ...children: (Node | string | null | false)[]) =>
  h("section", { class: "panel-section live-section" }, h("h3", {}, live.simulated && title === "Live" ? "Live · simulated" : title), children);

function issueList(api: Api, inside: Set<string>): HTMLElement | null {
  const issues = (live.shown?.issues ?? []).filter((i) => i.entity && inside.has(i.entity));
  if (!issues.length) return null;
  return h(
    "div",
    { class: "live-issues" },
    issues.slice(0, 8).map((issue) => {
      const url = safeUrl(issue.url);
      const top = [...issue.frames].reverse().find((f) => f.in_app);
      return h(
        "div",
        { class: "live-issue" },
        h("div", { class: "live-issue-head" }, h("strong", {}, issue.title), h("span", { class: "hint" }, `${issue.total}× · ${fmtAgo(issue.last, Date.now() / 1000)}`)),
        issue.message && h("p", {}, issue.message),
        top?.file && h("code", { class: "hint" }, `${top.file.split(/[\\/]/).slice(-2).join("/")}${top.line ? `:${top.line}` : ""}${top.function ? ` ${top.function}` : ""}`),
        issue.entity && issue.entity !== [...inside][0] && h("button", { class: "chip", onclick: () => api.reveal(issue.entity!) }, name(api, issue.entity)),
        url && h("a", { href: url, target: "_blank", rel: "noopener noreferrer" } as never, "open"),
      );
    }),
  );
}

function logList(api: Api, inside: Set<string>): HTMLElement | null {
  const lines = live.logs.filter((l) => l.entity && inside.has(l.entity)).slice(-12).reverse();
  if (!lines.length) return null;
  return h(
    "div",
    { class: "live-logs" },
    lines.map((l) =>
      h(
        "div",
        { class: `live-log level-${l.level}`, title: `${new Date(l.t * 1000).toLocaleTimeString()} · ${l.logger ?? ""} · placed by ${l.how}` },
        h("span", { class: "level" }, l.level),
        h("span", { class: "body" }, l.body),
      ),
    ),
  );
}

function gaugeList(api: Api, inside: Set<string>): HTMLElement | null {
  const state = live.shown!;
  const items = [...inside].flatMap((id) => Object.entries(state.entities[id]?.gauges ?? {}).map(([k, g]) => ({ id, k, g, level: state.entities[id]?.level })));
  if (!items.length) return null;
  return h(
    "div",
    { class: "gauges" },
    items.slice(0, 12).map(({ id, k, g }) =>
      h("div", { class: "gauge" }, h("span", { class: "gauge-label", title: `${name(api, id)}: ${k}` }, inside.size > 1 ? `${name(api, id)} · ${k.replace(/^db\./, "")}` : k.replace(/^db\./, "")), h("span", { class: "gauge-value" }, fmtGauge(g))),
    ),
    [...inside].filter((id) => state.entities[id]?.level != null).map((id) => {
      const level = state.entities[id]!.level!;
      return h(
        "div",
        { class: "gauge" },
        h("span", { class: "gauge-label" }, inside.size > 1 ? name(api, id) : "Full"),
        h("span", { class: `gauge-bar live-${band(level)}` }, h("i", { style: `width:${Math.round(Math.min(1, level) * 100)}%` })),
        h("span", { class: "gauge-value" }, fmtShare(level)),
      );
    }),
  );
}

function flowSection(target: Extract<PanelTarget, { type: "step" }>, api: Api): HTMLElement | null {
  const data = live.flows.get(target.flow.id);
  if (!data) return live.status === "live" ? titled("Live", h("p", { class: "hint" }, "Looking for recent traces that walk this flow…")) : null;
  const c = data.conformance;
  const { at, took, traces } = stepTimes(data);
  const step = target.index;
  const share = c.share == null ? null : c.share;
  return titled(
    "Live",
    c.reached
      ? h("p", {}, `${c.followed} of ${c.reached} recent requests that reached the first step went through every step in order (${fmtShare(share ?? 0)}).${c.partial ? ` ${c.partial} went part of the way.` : ""}`)
      : h("p", { class: "hint" }, "No recent trace reached this flow's first step."),
    step > 0 && at[step - 1] != null && h("p", {}, `This step happens ${fmtMs(at[step - 1])} in and takes ${fmtMs(took[step - 1])} (median of ${traces}).`),
    data.traces.length > 0 &&
      h(
        "div",
        { class: "live-traces" },
        data.traces.slice(0, 6).map((t: FlowTrace) =>
          h(
            "button",
            { class: `ghost small live-trace${t.error ? " is-error" : ""}`, title: `Replay trace ${t.id}`, onclick: () => replayTrace?.(t, target.flow.id) },
            `▶ ${fmtMs(t.duration_ms)}${t.error ? " · failed" : ""} · ${t.hits}/${data.steps.length} steps`,
          ),
        ),
      ),
    !api.store.state.show.has("realtime") &&
      api.store.state.show.has("rise") &&
      h("button", { class: "ghost small", onclick: () => api.store.set({ show: new Set([...api.store.state.show, "realtime"]) }) }, "Raise the Time view by real time"),
  );
}

/** Set by the mount, so a trace can be replayed from the panel. */
export let replayTrace: ((trace: FlowTrace, flow: string) => void) | null = null;
export function setReplay(fn: typeof replayTrace): void {
  replayTrace = fn;
}

/**
 * One number per minute over the last 15 minutes, from the states the store
 * keeps for scrubbing (one every 2 s). Null where nothing was kept.
 */
export function liveSeries(api: Api, id: string, pick: (n: Numbers) => number | null, minutes = 15): (number | null)[] {
  const kept = live.kept;
  const now = live.shown?.t;
  if (!kept.length || now == null) return [];
  const out: (number | null)[] = [];
  let j = 0;
  for (let m = minutes - 1; m >= 0; m--) {
    const t = now - m * 60;
    while (j + 1 < kept.length && Math.abs(kept[j + 1]!.t - t) <= Math.abs(kept[j]!.t - t)) j++;
    const state = kept[j]!;
    if (Math.abs(state.t - t) > 40) {
      out.push(null);
      continue;
    }
    const n = rolled(api.world, state, id, 0);
    out.push(n ? pick(n) : null);
  }
  return out;
}

// The glance tiles that come from live data. Calls first: on a running system
// "is it busy, is it failing" is the first question.
const liveNumbers = (api: Api, id: string) => (live.shown && api.store.state.show.has("live") ? rolled(api.world, live.shown, id, live.window) : null);
glanceTiles.register("calls", {
  order: 10,
  tile(entity, api) {
    const n = liveNumbers(api, entity.id);
    if (!n || n.count === 0) return null;
    return { label: "Calls", value: fmtRate(n.rate), series: liveSeries(api, entity.id, (x) => x.rate), title: `Requests arriving, over the last ${windowWords()}${live.simulated ? " (simulated)" : ""}.`, live: true };
  },
});
glanceTiles.register("failing", {
  order: 20,
  tile(entity, api) {
    const n = liveNumbers(api, entity.id);
    if (!n || n.count === 0) return null;
    const bad = n.errors > (live.shown?.error_threshold ?? 0.01);
    return { label: "Failing", value: fmtShare(n.errors), series: liveSeries(api, entity.id, (x) => (x.count ? x.errors * 100 : null)), color: bad ? "var(--bad)" : "var(--good)", title: "Share of calls that failed.", live: true };
  },
});
glanceTiles.register("slowest", {
  order: 30,
  tile(entity, api) {
    const n = liveNumbers(api, entity.id);
    if (!n || n.p95 == null) return null;
    return { label: "Slowest 5%", value: fmtMs(n.p95), series: liveSeries(api, entity.id, (x) => x.p95), color: "var(--accent-2)", title: "95 in 100 calls finish faster than this.", live: true };
  },
});
glanceFlags.register("live", (entity, api) => {
  if (!live.shown || !api.store.state.show.has("live")) return null;
  const n = rolled(api.world, live.shown, entity.id, live.window);
  if (n && n.count > 0 && n.errors > (live.shown.error_threshold ?? 0.01)) return { text: `${fmtShare(n.errors)} of calls failing`, section: "live" };
  const issues = (live.shown.issues ?? []).filter((i) => i.entity && (i.entity === entity.id || api.world.isAncestor(entity.id, i.entity)));
  if (issues.length) return { text: issues.length === 1 ? "1 error seen" : `${issues.length} errors seen`, section: "live" };
  if (!n || (n.count === 0 && n.logs.every((x) => x === 0))) return arriving(live.shown) ? { text: "No live data for this part", level: "note" } : null;
  return null;
});

/** Data is arriving for some of the map, so a part with none is worth a word. With nothing arriving anywhere the Live pill says so once. */
const arriving = (state: { events?: number | null }): boolean => (state.events ?? 0) > 0;

/** One signal: its name, its last 15 minutes and its value now. */
function signal(label: string, series: (number | null)[], value: string, color?: string): HTMLElement {
  return h("div", { class: "signal" }, h("span", { class: "hint" }, label), sparkline(series, { color, width: 160, height: 20 }) ?? h("span", { class: "hint" }, "…"), h("span", { class: "signal-value" }, value));
}

panelSections.register(
  "live",
  (target, api) => {
    if (!live.shown || !api.store.state.show.has("live")) return null;
    if (target.type === "step") return flowSection(target, api);
    if (target.type === "edge") {
      const rows = edgeRows(api, target.bundle.key);
      return rows.length ? titled(`Live · last ${windowLabel()}`, h("div", { class: "live-rows" }, rows.map((r) => h("p", {}, h("span", { class: "hint" }, r.label), " ", r.value)))) : null;
    }
    if (target.type !== "entity") return null;
    // Opened from the glance tiles; closed, the tiles say enough.
    if (!panelView.liveOpen) return null;
    const id = target.entity.id;
    const inside = new Set([id, ...api.world.descendants(id)]);
    const n = rolled(api.world, live.shown, id, live.window);
    const issues = issueList(api, inside);
    const logs = logList(api, inside);
    const gauges = gaugeList(api, inside);
    const how = placedBy(id);
    if (!n && !issues && !logs && !gauges) {
      return titled("Live", h("p", { class: "hint" }, live.shown.unplaced ? "No live data for this part. If it does run, its events may be among the ones the map could not match: open Live, then Unplaced." : "No live data for this part."));
    }
    const logCount = n ? n.logs[0] + n.logs[1] + n.logs[2] : 0;
    const section = titled(
      `Live · last 15 minutes${live.simulated ? " · simulated" : ""}`,
      n && n.count > 0 && signal("Calls", liveSeries(api, id, (x) => x.rate), fmtRate(n.rate)),
      n && n.count > 0 && signal("Failing", liveSeries(api, id, (x) => (x.count ? x.errors * 100 : null)), fmtShare(n.errors), n.errors > (live.shown.error_threshold ?? 0.01) ? "var(--bad)" : "var(--good)"),
      n?.p95 != null && signal("Slowest 5%", liveSeries(api, id, (x) => x.p95), fmtMs(n.p95), "var(--accent-2)"),
      n && signal("Log lines", liveSeries(api, id, (x) => x.logs[0] + x.logs[1] + x.logs[2]), `${logCount}${n.logs[2] ? `, ${n.logs[2]} errors` : ""}`, "var(--ui-muted)"),
      (() => {
        const rows = partRows(live.shown!, id, live.window);
        return rows.length ? h("div", { class: "live-rows" }, rows.map((r) => h("p", {}, h("span", { class: "hint" }, r.label), " ", r.value))) : null;
      })(),
      h("p", { class: "hint" }, [inside.size > 1 && !own(live.shown, id, live.window) ? "Summed over what is inside. " : "", how ? `Placed by ${how}. ` : "", `Values now are over the last ${windowWords()}.`]),
      gauges,
      issues && h("h4", {}, "Errors"),
      issues,
      logs && h("h4", {}, "Recent log lines"),
      logs,
    );
    section.classList.add("live-detail");
    return section;
  },
  { after: "header" },
);
