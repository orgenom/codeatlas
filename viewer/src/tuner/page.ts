// The tuner page: the map frozen on the left, every option that changes how a map looks scrolling on the
// right, with details under them (memory/tuner-pages.md). An option change never moves the camera; only a new
// situation (layout, depth, frame size, viewpoint) or Fit does.
//
// The rows come from tuner/rows.ts. A row writes to the frame's own knob object (`debug().knobs`) and the frame
// draws again in the way its set asks (`Apply`). What differs from what ships is kept in the browser
// (tuner/persist.ts) and put back on the frame when it opens.
import { themes, type Theme } from "../style/themes";
import { h } from "../ui/dom";
import { openCompare, type CompareHost } from "./compare";
import { changedBySet, copyAll, copyChanged, copyJson } from "./copy";
import { frames, settle, webglAvailable, whenOpen, type FrameDebug, type Pose } from "./frame";
import { glance, pinSizes, projector, pixelsPerUnit } from "./measure";
import { openParts, type PartsView } from "./parts";
import { browserStore, readPage, readPicks, writePage, writePicks, type Picks } from "./persist";
import { inLayout, KNOB_SETS, labelOf, optionsOf, parseValue, ROWS, same, type Apply, type KnobSet, type Row, type Value } from "./rows";

/** Frame sizes for the size picker: what a reader's screen would be, so depth and Fit can be judged per screen. */
export const SIZES: { id: string; label: string; w: number; h: number }[] = [
  { id: "fill", label: "Fill the stage", w: 0, h: 0 },
  { id: "desktop", label: "Desktop 1920×1080", w: 1920, h: 1080 },
  { id: "laptop", label: "Laptop 1366×768", w: 1366, h: 768 },
  { id: "embed", label: "Site embed 736×480", w: 736, h: 480 },
  { id: "phone", label: "Phone 390×844", w: 390, h: 844 },
];

type Same = { state: "same" | "differs" | "elsewhere" | "never" | "always" | "waiting"; why?: string };

export function mountTuner(root: HTMLElement): void {
  const store = browserStore();
  let held: Picks = readPicks(store);
  const page = readPage(store);
  let debug: FrameDebug | null = null;
  let parts: PartsView | null = null;
  let closeGrid: (() => void) | null = null;
  const sameness = new Map<string, Same>();
  /** The last change, for the hold-to-compare button: the row and its value before and after. */
  let lastChange: { row: Row; before: Value; after: Value } | null = null;

  // -- the theme of the page itself: the viewer's own tokens (style/themes.ts), as the app sets them ----------
  const applyTheme = (theme: Theme) => {
    const style = root.style;
    style.setProperty("--bg", theme.background);
    style.setProperty("--bg-edge", theme.backgroundEdge);
    style.setProperty("--panel", theme.panel);
    style.setProperty("--panel-border", theme.panelBorder);
    for (const [token, value] of Object.entries(theme.tokens)) style.setProperty(`--${token}`, value);
    root.dataset.theme = theme.dark ? "dark" : "light";
    document.documentElement.style.colorScheme = theme.dark ? "dark" : "light";
  };
  applyTheme(themes.getOr("dark", "dark"));

  // -- values ------------------------------------------------------------------------------------------------
  const value = (row: Row): Value => (row.id in held ? held[row.id]! : row.picked);
  const changed = (row: Row) => !same(value(row), row.picked);
  const layoutNow = () => debug?.store?.state.strategy ?? "circuit";

  /** Redraw the frame for the strongest way any of these sets asks. */
  function redraw(applies: Set<Apply>): void {
    const d = debug;
    if (!d) return;
    if (applies.has("look")) d.restyle();
    if (applies.has("build")) {
      d.retune(false);
      d.scene?.restyle();
    } else if (applies.has("layout")) d.retune(false);
    else if (applies.has("light")) d.retune(true);
  }

  /** Write values into the frame's knobs, then draw once. */
  function write(changes: [Row, Value][]): void {
    const d = debug;
    if (!d || !changes.length) return;
    const applies = new Set<Apply>();
    for (const [row, v] of changes) {
      const target = d.knobs(row.knob);
      if (!target) continue;
      target[row.field] = v;
      applies.add(row.set.apply);
    }
    redraw(applies);
  }

  function setValues(changes: [Row, Value][]): void {
    if (!changes.length) return;
    for (const [row, v] of changes) {
      if (same(v, row.picked)) delete held[row.id];
      else held[row.id] = v;
    }
    writePicks(store, held);
    write(changes);
    refreshRows();
    recheck();
  }
  function setValue(row: Row, v: Value): void {
    lastChange = { row, before: value(row), after: v };
    setValues([[row, v]]);
    status(`${row.label}: ${labelOf(row, v)}`);
    abButton.disabled = false;
    abButton.title = `Hold to see "${row.label}" at ${labelOf(row, lastChange.before)} again`;
  }

  // -- the stage ---------------------------------------------------------------------------------------------
  const facts = h("span", { class: "facts" }, "Waiting for the map");
  const layoutPick = h("select", { "aria-label": "Layout", title: "Draw the map as a circuit or a factory. Frames the map again." }) as HTMLSelectElement;
  const depthPick = h("select", { "aria-label": "Depth", title: "How far the map is opened. Frames the map again." }) as HTMLSelectElement;
  const sizePick = h("select", { "aria-label": "Frame size", title: "The frame as a reader's screen would be: Fit and the opening depth follow it." }, SIZES.map((s) => h("option", { value: s.id }, s.label))) as HTMLSelectElement;
  const themePick = h("select", { "aria-label": "Theme" }, themes.entries().map(([name, t]) => h("option", { value: name }, t.label))) as HTMLSelectElement;
  const lensPick = h("select", { "aria-label": "Viewpoint", title: "Look through a viewer role's lens: colour, layers, filter and depth." }, h("option", { value: "" }, "No viewpoint")) as HTMLSelectElement;
  const comparePick = h("select", { "aria-label": "Compare a row", class: "compare-pick" }) as HTMLSelectElement;
  const partsBtn = h("button", { "aria-pressed": "false", title: "Every part a map can draw, built from made-up facts" }, "Parts");
  const fitBtn = h("button", { title: "Frame the whole map (F)" }, "Fit");
  const viewport = h("div", { class: "viewport" });
  const frameBox = h("div", { class: "frame-box" });
  const frame = h("iframe", { title: "The map being tuned" }) as HTMLIFrameElement;
  frameBox.append(frame);
  const message = h("div", { class: "message", hidden: true } as never);
  viewport.append(frameBox, message);
  const metrics = h("div", { class: "metrics", title: "Worked out from the frame's own data and camera, not from its pixels: estimates." }, "Estimates appear once the map is open.");
  const abButton = h("button", { disabled: true, title: "Change a row first" }, "Hold: before");
  const allPicks = h("button", { title: "Every row back to what ships" }, "Reset all");
  const allToday = h("button", { title: "Every row as the map looked before the round that added it" }, "All today");
  const statusLine = h("span", { class: "status", role: "status" }, "");
  const status = (text: string) => (statusLine.textContent = text);

  const stage = h(
    "div",
    { class: "stage" },
    h(
      "div",
      { class: "topbar" },
      h("span", { class: "title" }, "Tuner"),
      h("span", { class: "tag" }, "dev page"),
      facts,
      h("div", { class: "situation" }, label("Layout", layoutPick), label("Depth", depthPick), label("Size", sizePick), label("Theme", themePick), label("Viewpoint", lensPick), comparePick, partsBtn, fitBtn),
    ),
    viewport,
    metrics,
    h("div", { class: "bottombar" }, allPicks, allToday, abButton, statusLine, h("span", { class: "hint" }, "An option never moves the camera; Fit and a new situation do.")),
  );

  function label(text: string, control: HTMLElement): HTMLElement {
    return h("label", { class: "pick" }, h("span", {}, text), control);
  }

  // -- the side column ---------------------------------------------------------------------------------------
  const search = h("input", { type: "search", placeholder: "Find an option ( / )", "aria-label": "Find an option", autocomplete: "off" }) as HTMLInputElement;
  const changedOnly = h("input", { type: "checkbox", checked: page.changedOnly }) as HTMLInputElement;
  const sameOnly = h("input", { type: "checkbox" }) as HTMLInputElement;
  const copyStatus = h("span", { class: "copy-status", role: "status" }, "");
  const checking = h("span", { class: "checking" }, "");
  const copyBox = h(
    "div",
    { class: "copy" },
    h(
      "div",
      { class: "copy-head" },
      h("button", { class: "primary", onclick: () => void copy("changed"), title: "Only what differs from what ships, by file" }, "Copy picks"),
      h("button", { onclick: () => void copy("all"), title: "Every row, by file" }, "Copy all"),
      h("button", { onclick: () => void copy("json"), title: "Every row as JSON" }, "JSON"),
      copyStatus,
    ),
    h("div", { class: "copy-count" }),
    h("div", { class: "filters" }, search, h("label", { class: "check" }, changedOnly, "Changed only"), h("label", { class: "check", title: "Hide rows whose options all draw the same on this map" }, sameOnly, "Hide same here")),
    checking,
  );
  const copyCount = copyBox.querySelector(".copy-count") as HTMLElement;
  const groupsBox = h("div", { class: "groups" });
  const details = h("div", { class: "details" });
  const side = h("div", { class: "side" }, copyBox, groupsBox, details);
  root.replaceChildren(stage, side);
  // Group headings stick under the copy box, however tall it wraps.
  new ResizeObserver(() => root.style.setProperty("--copy-h", `${copyBox.offsetHeight}px`)).observe(copyBox);

  async function copy(mode: "changed" | "all" | "json"): Promise<void> {
    const text = mode === "changed" ? copyChanged(value) : mode === "all" ? copyAll(value) : copyJson(value);
    if (!text) {
      copyStatus.textContent = "Nothing differs from what ships";
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      copyStatus.textContent = mode === "changed" ? "Copied what differs" : "Copied";
    } catch {
      window.prompt("Copy the picks", text);
    }
  }

  // -- rows --------------------------------------------------------------------------------------------------
  interface Drawn {
    row: Row;
    el: HTMLElement;
    control: HTMLInputElement | HTMLSelectElement;
    tags: HTMLElement;
    reset: HTMLButtonElement;
  }
  const drawn = new Map<string, Drawn>();
  const groups = new Map<KnobSet, { el: HTMLElement; head: HTMLButtonElement; body: HTMLElement; count: HTMLElement; where: HTMLElement; picks: HTMLButtonElement }>();
  const collapsed = new Set(page.collapsed);
  /** Groups for the other layout the reader opened. */
  const unfolded = new Set<string>();

  function control(row: Row): HTMLInputElement | HTMLSelectElement {
    const id = `row-${row.id.replace(/[^a-z0-9]/gi, "-")}`;
    if (row.kind === "boolean") {
      const box = h("input", { type: "checkbox", id, "aria-label": row.label }) as HTMLInputElement;
      box.addEventListener("change", () => setValue(row, box.checked));
      return box;
    }
    if (row.kind === "enum") {
      const select = h("select", { id, "aria-label": row.label }, optionsOf(row).map((c) => h("option", { value: String(c.value) }, c.label))) as HTMLSelectElement;
      select.addEventListener("change", () => setValue(row, parseValue(row, select.value)));
      return select;
    }
    const input = h("input", { type: row.kind === "range" ? "range" : "number", id, "aria-label": row.label, min: String(row.min ?? 0), max: String(row.max ?? 1), step: String(row.step ?? 0.01) }) as HTMLInputElement;
    input.addEventListener("change", () => setValue(row, parseValue(row, input.value)));
    if (row.kind === "range") input.addEventListener("input", () => (input.title = input.value));
    return input;
  }

  function rowElement(row: Row): HTMLElement {
    const c = control(row);
    const tags = h("span", { class: "row-tags" });
    const reset = h("button", { class: "mini", title: `Back to what ships: ${labelOf(row, row.picked)}`, onclick: () => setValue(row, row.picked) }, "Reset") as HTMLButtonElement;
    const compare = h("button", { class: "mini compare-btn", title: "Draw every option of this row side by side", onclick: () => compareRow(row) }, "Compare");
    const hint = h("div", { class: "row-hint" }, row.hint, " ", h("span", { class: "row-values" }, `Ships: ${labelOf(row, row.picked)}.`, same(row.today, row.picked) ? "" : ` Today: ${labelOf(row, row.today)}.`));
    const el = h("div", { class: "row", "data-row": row.id }, h("div", { class: "row-head" }, h("label", { class: "row-label", for: c.id }, row.label), tags, h("span", { class: "row-actions" }, reset, compare)), c, hint);
    drawn.set(row.id, { row, el, control: c, tags, reset });
    return el;
  }

  function buildGroups(): void {
    groupsBox.replaceChildren();
    drawn.clear();
    groups.clear();
    for (const set of KNOB_SETS) {
      const rows = ROWS.filter((row) => row.set === set);
      const count = h("span", { class: "group-count" });
      const where = h("span", { class: "group-where" });
      const head = h("button", { class: "group-head", "aria-expanded": "true", onclick: () => toggle(set) }, h("span", { class: "caret", "aria-hidden": "true" }), h("span", { class: "group-name" }, set.label), count, where) as HTMLButtonElement;
      const today = h("button", { class: "mini", title: `Every row of ${set.label} as before the round that added it`, onclick: () => preset(set, "today") }, "Today") as HTMLButtonElement;
      today.hidden = rows.every((row) => same(row.today, row.picked));
      const picks = h("button", { class: "mini", title: `Every row of ${set.label} back to what ships`, onclick: () => preset(set, "picks") }, "Picks") as HTMLButtonElement;
      const body = h("div", { class: "group-body" }, h("div", { class: "group-about" }, set.about, " ", h("code", {}, set.file), set.shows ? h("span", { class: "group-shows" }, ` Shows ${set.shows}.`) : null), rows.map(rowElement));
      const el = h("section", { class: "group", "data-set": set.name }, h("div", { class: "group-bar" }, head, today, picks), body);
      groups.set(set, { el, head, body, count, where, picks });
      groupsBox.append(el);
    }
    refreshRows();
  }

  function toggle(set: KnobSet): void {
    if (set.layouts && !set.layouts.includes(layoutNow())) {
      if (unfolded.has(set.name)) unfolded.delete(set.name);
      else unfolded.add(set.name);
      return refreshRows();
    }
    if (collapsed.has(set.name)) collapsed.delete(set.name);
    else collapsed.add(set.name);
    writePage(store, { collapsed: [...collapsed], changedOnly: changedOnly.checked });
    refreshRows();
  }

  function preset(set: KnobSet, which: "today" | "picks"): void {
    const rows = ROWS.filter((row) => row.set === set);
    setValues(rows.map((row) => [row, which === "today" ? row.today : row.picked]));
    status(`${set.label}: ${which === "today" ? "as before" : "back to what ships"}`);
  }

  const words = (row: Row) => `${row.label} ${row.hint} ${row.field} ${row.knob} ${row.group} ${optionsOf(row).map((c) => c.label).join(" ")}`.toLowerCase();

  function refreshRows(): void {
    const query = search.value.trim().toLowerCase();
    const layout = layoutNow();
    let changes = 0;
    for (const [set, g] of groups) {
      let shown = 0;
      let changedHere = 0;
      let sameHere = 0;
      for (const row of ROWS) {
        if (row.set !== set) continue;
        const d = drawn.get(row.id)!;
        const v = value(row);
        const isChanged = changed(row);
        if (isChanged) changedHere++;
        // The control shows the tuner's value.
        if (d.control instanceof HTMLSelectElement) d.control.value = String(v);
        else if (d.control.type === "checkbox") d.control.checked = Boolean(v);
        else if (document.activeElement !== d.control) d.control.value = String(v);
        d.el.classList.toggle("changed", isChanged);
        d.reset.hidden = !isChanged;
        const s = sameness.get(row.id);
        if (s?.state === "same") sameHere++;
        d.el.classList.toggle("idle", s?.state === "same" || s?.state === "elsewhere");
        d.tags.replaceChildren(
          ...(isChanged ? [h("span", { class: "tag-changed", title: `Ships as ${labelOf(row, row.picked)}` }, "changed")] : []),
          ...(s?.state === "same" ? [h("span", { class: "tag-same", title: s.why ?? "Every option draws the same on this map" }, "same here")] : []),
          ...(s?.state === "elsewhere" ? [h("span", { class: "tag-soft" }, `${row.set.layouts?.join(", ")} only`)] : []),
          ...(s?.state === "never" ? [h("span", { class: "tag-soft", title: `Shows ${row.set.shows}` }, "not at rest")] : []),
          ...(s?.state === "waiting" ? [h("span", { class: "tag-soft" }, "…")] : []),
        );
        const match = !query || words(row).includes(query);
        const visible = match && (!changedOnly.checked || isChanged) && !(sameOnly.checked && (s?.state === "same" || s?.state === "elsewhere"));
        d.el.hidden = !visible;
        if (visible) shown++;
      }
      changes += changedHere;
      const away = Boolean(set.layouts && !set.layouts.includes(layout));
      // A group for the other layout starts folded; folding is remembered for the rest.
      const open = query || changedOnly.checked ? true : away ? unfolded.has(set.name) : !collapsed.has(set.name);
      g.body.hidden = !open || !shown;
      g.head.setAttribute("aria-expanded", String(open));
      g.el.hidden = !shown && Boolean(query || changedOnly.checked || sameOnly.checked);
      const total = ROWS.filter((r) => r.set === set).length;
      g.count.textContent = `${total} ${total === 1 ? "row" : "rows"}${changedHere ? ` · ${changedHere} changed` : ""}${sameHere ? ` · ${sameHere} same here` : ""}`;
      g.el.classList.toggle("has-changes", changedHere > 0);
      g.picks.disabled = !changedHere;
      g.where.textContent = away ? `${set.layouts!.join(", ")} only` : "";
      g.el.classList.toggle("away", away);
    }
    // This layout's groups first, the other layout's after them.
    const order = [...groups].sort(([a], [b]) => Number(Boolean(a.layouts && !a.layouts.includes(layout))) - Number(Boolean(b.layouts && !b.layouts.includes(layout))));
    if (order.some(([, g], i) => groupsBox.children[i] !== g.el)) for (const [, g] of order) groupsBox.append(g.el);
    copyCount.textContent = changes ? `${changes} ${changes === 1 ? "option differs" : "options differ"} from what ships, in ${changedBySet(value).size} ${changedBySet(value).size === 1 ? "file" : "files"}.` : "Every option is as it ships.";
    allPicks.disabled = !changes;
    writeDetails();
  }

  search.addEventListener("input", () => refreshRows());
  changedOnly.addEventListener("change", () => {
    writePage(store, { collapsed: [...collapsed], changedOnly: changedOnly.checked });
    refreshRows();
  });
  sameOnly.addEventListener("change", () => refreshRows());

  // -- "same here": which rows draw alike on the map on show -------------------------------------------------
  let epoch = 0;
  let checkTimer = 0;
  function recheck(): void {
    epoch++;
    window.clearTimeout(checkTimer);
    checkTimer = window.setTimeout(() => void runChecks(epoch), 500);
  }

  async function runChecks(mine: number): Promise<void> {
    const d = debug;
    if (!d) return;
    const layout = layoutNow();
    const todo: Row[] = [];
    for (const row of ROWS) {
      if (!inLayout(row, layout)) sameness.set(row.id, { state: "elsewhere" });
      else if (row.set.probe === "never") sameness.set(row.id, { state: "never" });
      else if (row.set.probe === "always") sameness.set(row.id, { state: "always" });
      else {
        if (!sameness.has(row.id) || sameness.get(row.id)!.state === "elsewhere") sameness.set(row.id, { state: "waiting" });
        todo.push(row);
      }
    }
    refreshRows();
    const base = d.probe(
      () => {},
      () => {},
    );
    if (!base) return;
    const started = performance.now();
    for (let i = 0; i < todo.length; i++) {
      if (mine !== epoch || debug !== d) return;
      checking.textContent = `Checking which options change this map: ${i + 1} of ${todo.length}`;
      const row = todo[i]!;
      const knob = d.knobs(row.knob);
      if (!knob) continue;
      const now = knob[row.field];
      let differs = false;
      for (const option of optionsOf(row)) {
        if (same(option.value, now)) continue;
        const sig = d.probe(
          () => void (knob[row.field] = option.value),
          () => void (knob[row.field] = now),
        );
        if (sig && sig.all !== base.all) {
          differs = true;
          break;
        }
      }
      let why = "Every option draws the same parts, places and wires on this map";
      if (!differs && row.set.probe === "builders") {
        const drawnHere = row.set.builders!.filter((shape) => base.shapes.includes(shape));
        if (drawnHere.length) differs = true;
        else why = `Reaches ${row.set.builders!.join(", ")}, and this map draws none`;
      }
      sameness.set(row.id, differs ? { state: "differs" } : { state: "same", why });
      // A frame of its own for the page every few rows, so typing and scrolling stay smooth.
      if (i % 3 === 2) await new Promise((done) => window.setTimeout(done, 0));
    }
    if (mine !== epoch) return;
    const n = todo.filter((row) => sameness.get(row.id)?.state === "same").length;
    checking.textContent = `${n} of ${todo.length} options checked draw the same here (${((performance.now() - started) / 1000).toFixed(1)} s).`;
    refreshRows();
  }

  // -- details under the rows, written from the table --------------------------------------------------------
  function writeDetails(): void {
    const states = [...sameness.values()];
    const count = (state: Same["state"]) => states.filter((s) => s.state === state).length;
    details.replaceChildren(
      h("h3", {}, "About this page"),
      h("p", {}, `Every option that changes how a map looks, ${ROWS.length} rows in ${KNOB_SETS.length} groups, over the real viewer in a frame. A row writes to the frame's own knobs and the frame draws again; the camera stays where it is. Copy picks copies what differs from what ships, by file, to paste back into the code.`),
      h("h3", {}, "On this map"),
      h("p", {}, debug ? `${count("differs") + count("always")} rows change what this map draws. ${count("same")} draw the same here, whatever the option (tagged "same here"). ${count("elsewhere")} belong to the other layout. ${count("never")} show only at other times: during a story, on Fit, in a narrow frame, in the opening reveal.` : "Waiting for the map."),
      h("h3", {}, "How a change is drawn"),
      h("p", {}, "Layout rows lay the map out again. Wire, area-colour and edge-finger rows also build every shape again, because the shape's builder reads them. Look rows relight and refinish without moving anything. Fit rows show the next time Fit is pressed. Story rows show while a story plays, embed rows in a frame narrower than 600 px."),
      h("h3", {}, "Groups"),
      h("ul", { class: "sets" }, KNOB_SETS.map((set) => h("li", {}, h("strong", {}, set.label), ` (${set.rows.length}): `, h("code", {}, `${set.file} ${set.constName}`)))),
      h("h3", {}, "How it was made"),
      h("p", {}, "The rows are one table, viewer/src/tuner/rows.ts; each knob set is registered where it is defined (knobs.register). \"Same here\" composes the frame aside for each option of a row and compares fingerprints of what it draws (debug().probe, view/signature.ts): nothing is drawn and the camera does not move. Compare draws each option in the same frame, one after another, and keeps a picture of each."),
      h("p", {}, "Picks are kept in this browser until Reset all. Keys: / finds an option, F fits, hold B to see the last change undone, Esc closes Compare or Parts."),
    );
  }

  // -- the frame ---------------------------------------------------------------------------------------------
  let size = SIZES[0]!;
  function placeFrame(): void {
    const vw = viewport.clientWidth;
    const vh = viewport.clientHeight;
    if (!size.w) {
      Object.assign(frameBox.style, { width: "100%", height: "100%", left: "0", top: "0", transform: "" });
      frameBox.classList.remove("sized");
      return;
    }
    const scale = Math.min(1, (vw - 16) / size.w, (vh - 16) / size.h);
    Object.assign(frameBox.style, {
      width: `${size.w}px`,
      height: `${size.h}px`,
      left: `${Math.round((vw - size.w * scale) / 2)}px`,
      top: `${Math.round((vh - size.h * scale) / 2)}px`,
      transform: `scale(${scale})`,
    });
    frameBox.classList.add("sized");
    frameBox.dataset.scale = `${Math.round(scale * 100)}%`;
  }
  new ResizeObserver(() => placeFrame()).observe(viewport);

  function showMessage(title: string, text: string, extra?: string, parts = true): void {
    // Without a map nothing on the stage can act; the rows still hold and copy picks.
    root.classList.add("no-map");
    for (const control of [layoutPick, depthPick, sizePick, themePick, lensPick, comparePick, fitBtn]) control.disabled = true;
    partsBtn.disabled = !parts;
    message.hidden = false;
    message.replaceChildren(h("div", { class: "message-box" }, h("h2", {}, title), h("p", {}, text), extra ? h("p", { class: "soft" }, extra) : null));
    frameBox.hidden = true;
  }

  function fillSituation(): void {
    const d = debug;
    if (!d?.store) return;
    layoutPick.replaceChildren(...d.layouts().map((l) => h("option", { value: l.name }, l.label)));
    layoutPick.value = d.store.state.strategy;
    const depth = d.depth();
    depthPick.replaceChildren(
      ...(depth && !depth.exact ? [h("option", { value: "" }, "As it opened")] : []),
      ...Array.from({ length: (depth?.levels ?? 0) + 1 }, (_, i) => h("option", { value: String(i) }, i === 0 ? "Closed" : `Level ${i}`)),
    );
    depthPick.value = depth && !depth.exact ? "" : String(depth?.at ?? 0);
    themePick.value = d.store.state.theme;
    lensPick.replaceChildren(h("option", { value: "" }, "No viewpoint"), ...d.lenses().map((l) => h("option", { value: l.id }, l.name)));
    lensPick.value = d.store.state.role ?? "";
    const counts = d.world ? [...d.world.entities.values()] : [];
    facts.textContent = `${counts.length} things · ${counts.filter((e) => !e.children.length).length} parts · ${d.scene?.graphics().software ? "drawn without a graphics card" : "drawn on the graphics card"}`;
  }

  function fillCompare(): void {
    const layout = layoutNow();
    comparePick.replaceChildren(
      h("option", { value: "" }, "Compare a row…"),
      ...KNOB_SETS.filter((set) => set.probe !== "never" && (!set.layouts || set.layouts.includes(layout) || set.layouts.length)).map((set) =>
        h("optgroup", { label: set.label } as never, ROWS.filter((r) => r.set === set).map((row) => h("option", { value: row.id }, row.label))),
      ),
    );
  }

  /** A situation changed: frame the map again once it has been drawn. */
  async function refit(): Promise<void> {
    const d = debug;
    if (!d) return;
    await settle(d, 4000);
    d.scene?.fit();
  }

  layoutPick.addEventListener("change", () => {
    debug?.store?.set({ strategy: layoutPick.value });
    fillSituation();
    fillCompare();
    sameness.clear();
    recheck();
  });
  depthPick.addEventListener("change", () => {
    if (depthPick.value === "") return;
    debug?.openTo(Number(depthPick.value));
    fillSituation();
    void refit();
    recheck();
  });
  sizePick.addEventListener("change", () => {
    size = SIZES.find((s) => s.id === sizePick.value) ?? SIZES[0]!;
    placeFrame();
    void refit();
  });
  themePick.addEventListener("change", () => {
    debug?.store?.set({ theme: themePick.value });
    applyTheme(themes.getOr(themePick.value, "dark"));
    recheck();
  });
  lensPick.addEventListener("change", () => {
    debug?.lens(lensPick.value || null);
    fillSituation();
    void refit();
    recheck();
  });
  fitBtn.addEventListener("click", () => fit());
  function fit(): void {
    debug?.scene?.fit();
  }

  // -- compare and parts -------------------------------------------------------------------------------------
  const partsView = (): PartsView =>
    (parts ??= openParts(viewport, () => {
      const scene = debug?.scene;
      if (!scene) return 18;
      const canvas = scene.renderer.domElement;
      return pixelsPerUnit(projector(scene.camera, canvas.clientWidth, canvas.clientHeight), scene.pose().target) || 18;
    }));
  const host: CompareHost = {
    viewport,
    debug: () => debug,
    value,
    setValue: (row, v) => setValue(row, v),
    apply: (row, v) => write([[row, v]]),
    status,
    partsFor: (row, v) => partsView().pictureFor(row, v),
  };
  function compareRow(row: Row): void {
    if (!debug) {
      status("Compare needs the map open");
      return;
    }
    closeGrid?.();
    closePartsView();
    stopMetrics = true;
    closeGrid = openCompare(host, row, () => {
      closeGrid = null;
      stopMetrics = false;
      comparePick.value = "";
    });
  }
  comparePick.addEventListener("change", () => {
    const row = ROWS.find((r) => r.id === comparePick.value);
    if (row) compareRow(row);
  });

  function closePartsView(): void {
    if (!parts?.open) return;
    parts.close();
    partsBtn.setAttribute("aria-pressed", "false");
  }
  partsBtn.addEventListener("click", () => {
    if (parts?.open) return closePartsView();
    closeGrid?.();
    partsView().show();
    partsBtn.setAttribute("aria-pressed", "true");
  });

  // -- hold to see the last change undone ----------------------------------------------------------------------
  let holding = false;
  const hold = (on: boolean) => {
    if (!lastChange || holding === on) return;
    holding = on;
    write([[lastChange.row, on ? lastChange.before : lastChange.after]]);
    abButton.classList.toggle("on", on);
    status(on ? `Showing ${lastChange.row.label}: ${labelOf(lastChange.row, lastChange.before)} (let go for ${labelOf(lastChange.row, lastChange.after)})` : `${lastChange.row.label}: ${labelOf(lastChange.row, lastChange.after)}`);
  };
  abButton.addEventListener("pointerdown", () => hold(true));
  for (const type of ["pointerup", "pointerleave", "blur"]) abButton.addEventListener(type, () => hold(false));

  allPicks.addEventListener("click", () => {
    setValues(ROWS.filter(changed).map((row) => [row, row.picked]));
    status("Every row is back to what ships");
  });
  allToday.addEventListener("click", () => {
    setValues(ROWS.filter((row) => !same(value(row), row.today)).map((row) => [row, row.today]));
    status("Every row as before");
  });

  window.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName);
    if (event.key === "Escape") {
      if (closeGrid) closeGrid();
      else closePartsView();
      return;
    }
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "/") {
      event.preventDefault();
      search.focus();
    } else if (event.key === "f") fit();
    else if (event.key === "b" && !event.repeat) hold(true);
  });
  window.addEventListener("keyup", (event) => event.key === "b" && hold(false));

  // -- the live numbers ----------------------------------------------------------------------------------------
  let stopMetrics = false;
  function measureNow(): void {
    const d = debug;
    if (!d || stopMetrics || document.hidden) return;
    const scene = d.scene;
    const f = d.frame();
    if (!scene || !f) return;
    const canvas = scene.renderer.domElement;
    const w = canvas.clientWidth;
    const hgt = canvas.clientHeight;
    if (!w || !hgt) return;
    const g = glance(f, projector(scene.camera, w, hgt), pinSizes(frame.contentDocument, w, hgt));
    const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "–");
    metrics.replaceChildren(
      h("span", { class: "metrics-label" }, "Estimates at this view"),
      h("span", {}, h("b", {}, String(g.parts)), " parts on screen"),
      h("span", { title: "Printed names and floating name pins in view whose letters are 12 CSS px or more" }, "names ≥ 12 px: ", h("b", {}, `${g.names.readable} of ${g.names.all}`), ` (${pct(g.names.readable, g.names.all)})`),
      h("span", { title: "Share of the frame under the map's parts and areas, by their boxes" }, "map fills ", h("b", {}, pct(g.mapShare, 1)), " of the frame"),
      h("span", { title: "Routed links whose far end is left of where they start" }, "right-to-left links ", h("b", {}, pct(g.backward.count, g.backward.of))),
      h("span", { class: "metrics-size" }, `${w}×${hgt}`),
    );
  }
  window.setInterval(measureNow, 1000);

  // -- start -------------------------------------------------------------------------------------------------
  buildGroups();
  fillCompare();
  placeFrame();

  if (!webglAvailable()) {
    showMessage(
      "3D graphics are not available in this browser",
      "The map is drawn with WebGL, and this browser could not start it. Turn on hardware acceleration in the browser's settings, or open the page in another browser.",
      "The options on the right still work: what you change is kept and can be copied.",
      false,
    );
    facts.textContent = "No 3D graphics";
    return;
  }

  frame.src = "./index.html?embed=1&full=0&corner=page&zoomopen=0";
  void whenOpen(frame).then(async (opened) => {
    if (!opened.ok) {
      const titles = { webgl: "3D graphics are not available in this browser", "no-atlas": "No map to tune", failed: "The map could not be shown", timeout: "The map did not open" };
      showMessage(
        titles[opened.reason],
        opened.reason === "no-atlas" ? "The tuner draws the map that codeatlas view was started with. Run codeatlas view <your>.atlas.json --page tuner." : opened.detail,
        "The options on the right still work: what you change is kept and can be copied.",
        opened.reason !== "webgl",
      );
      facts.textContent = titles[opened.reason];
      return;
    }
    const d = opened.app.debug();
    d.holdSaves();
    debug = d;
    // What was picked here before is put back, all at once.
    write(ROWS.filter(changed).map((row) => [row, value(row)]));
    fillSituation();
    fillCompare();
    const kept = Object.keys(held).length;
    status(kept ? `Put back ${kept} ${kept === 1 ? "pick" : "picks"} kept from last time` : "");
    await frames(2);
    recheck();
    measureNow();
  });
}

export type { Pose };
