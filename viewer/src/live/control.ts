// The Live bar: is data coming in, over which window, and a way to stop the
// map and look back. Its count of unplaced events opens a tray that lists what
// could not be placed, with a rule for each to fill in.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import { fmtAgo, WINDOW_LABELS } from "./model";
import { live } from "./store";
import { openTimeline } from "../time";

const STATUS: Record<string, string> = {
  off: "Live off",
  connecting: "Connecting…",
  live: "Live",
  lost: "Reconnecting…",
  snapshot: "Snapshot",
};

export function mountControl(root: HTMLElement, api: Api): () => void {
  const bar = h("div", { class: "live-bar surface", role: "toolbar", "aria-label": "Live data" });
  const tray = h("div", { class: "live-tray surface" });
  tray.hidden = true;
  root.append(bar, tray);
  const label = h("span", { class: "hint live-at" });

  const render = () => {
    const shown = live.shown;
    const now = Date.now() / 1000;
    const on = api.store.state.show.has("live");
    const failing = live.sources.filter((s) => s.status === "error");
    const kept = live.kept;
    const oldest = kept[0]?.t ?? now;
    const scrubbing = live.status !== "snapshot";
    const parts: (Node | false | null | undefined | 0)[] = [
      h(
        "button",
        {
          class: `live-dot is-${live.status}${on ? "" : " is-hidden"}`,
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
        STATUS[live.status] ?? live.status,
      ),
      h(
        "div",
        { class: "segmented", role: "group", "aria-label": "Window" },
        WINDOW_LABELS.map((label, w) =>
          h("button", { class: `ghost small${live.window === w ? " is-on" : ""}`, "aria-pressed": String(live.window === w), title: `Numbers over the last ${label}`, onclick: () => live.setWindow(w) }, label),
        ),
      ),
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
    bar.replaceChildren(...parts.filter((p): p is Node => p instanceof Node));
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
    bar.remove();
    tray.remove();
  };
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
