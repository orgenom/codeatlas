// The compare grid (memory/tuner-pages.md): it replaces the view with one row per situation and one column per
// option of a row's setting, every other setting held at the current picks and one camera across a row.
//
// It draws with the one frame on the page: for each situation the frame is put in it (layout, depth) and framed
// once; then for each option the knob is set, the frame draws, a picture of its canvas is kept, and the knob
// goes back. Software drawing cannot afford a live frame per cell. A situation where every option composes the
// same frame (view/signature.ts) is not drawn: it is listed under the grid. At the end the frame is put back as
// it was, camera and all.
import { h } from "../ui/dom";
import { settle, type FrameDebug, type Pose } from "./frame";
import { projector } from "./measure";
import { inLayout, optionsOf, same, type Choice, type Row, type Value } from "./rows";

export interface CompareHost {
  viewport: HTMLElement;
  debug(): FrameDebug | null;
  /** The row's value as the tuner holds it. */
  value(row: Row): Value;
  /** Pick a value: kept, written to the frame, drawn. */
  setValue(row: Row, value: Value): void;
  /** Write a value to the frame and draw, without keeping it. */
  apply(row: Row, value: Value): void;
  status(text: string): void;
  /** A picture of the parts a row reaches, at a value (tuner/parts.ts), or null where it has none. */
  partsFor(row: Row, value: Value): Promise<string | null>;
}

interface Situation {
  label: string;
  kind: "map" | "parts";
  layout: string;
  /** The depth to open to, or null for what is open on screen now. */
  level: number | null;
}

interface Cell {
  picture: string | null;
  /** Where the map stands in the picture, in its pixels: the row's pictures are cut to all of them together. */
  box: Box | null;
  el: HTMLButtonElement;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * The situations a row is compared in: this map as on screen and at up to two more depths (the first level, the
 * middle one, the deepest), the other layout where the row draws there, and its parts where a builder reads it.
 */
export function situationsFor(row: Row, layout: string, layouts: string[], levels: number): Situation[] {
  const out: Situation[] = [];
  const title = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
  if (inLayout(row, layout)) {
    out.push({ label: `${title(layout)}, as on screen`, kind: "map", layout, level: null });
    for (const level of [...new Set([1, Math.ceil(levels / 2), levels])].filter((l) => l >= 1 && l <= levels).slice(0, 2)) out.push({ label: `${title(layout)}, level ${level}`, kind: "map", layout, level });
  }
  for (const other of layouts) if (other !== layout && inLayout(row, other)) out.push({ label: `${title(other)}, as on screen`, kind: "map", layout: other, level: null });
  if (row.set.probe === "builders" || row.set.probe === "always") out.push({ label: "Parts", kind: "parts", layout, level: null });
  return out;
}

export function openCompare(host: CompareHost, row: Row, onClose: () => void): () => void {
  const options: Choice[] = optionsOf(row);
  let current = host.value(row);
  let cancelled = false;
  let running = true;
  let closing = false;

  const progress = h("span", { class: "compare-progress" }, "Getting ready");
  const cancelBtn = h("button", { onclick: () => (cancelled = true) }, "Cancel");
  const diffBox = h("input", { type: "checkbox" }) as HTMLInputElement;
  const closeBtn = h("button", { class: "primary", onclick: () => close() }, "Back to the map");
  const heads = options.map((option) =>
    h(
      "button",
      { class: "col-head", title: `Pick ${option.label}`, onclick: () => choose(option.value) },
      h("span", {}, option.label),
      h("small", {}, [same(option.value, row.picked) ? "ships" : "", same(option.value, row.today) && !same(row.today, row.picked) ? "today" : ""].filter(Boolean).join(" · ")),
    ),
  );
  const grid = h("div", { class: "compare-grid", style: `grid-template-columns: 9.5rem repeat(${options.length}, minmax(0, 1fr))` }, h("div", { class: "corner" }), heads);
  const sameList = h("ul", {});
  const sameBox = h("div", { class: "compare-same", hidden: true } as never, h("h4", {}, "Every option draws the same here"), sameList);
  const panel = h(
    "div",
    { class: "compare", role: "dialog", "aria-label": `Compare ${row.label}` },
    h(
      "div",
      { class: "compare-head" },
      h("strong", {}, `Compare: ${row.label}`),
      h("span", { class: "soft" }, row.group),
      h("label", { class: "check", title: "Tint what differs from the column now picked" }, diffBox, "Show differences"),
      progress,
      cancelBtn,
      closeBtn,
    ),
    h("div", { class: "compare-body" }, grid, sameBox, h("p", { class: "soft compare-note" }, "Each picture is the frame's own canvas, drawn with one camera per row. Floating name pins sit over the canvas and are not in the pictures. Click a heading to pick that option; click a picture to open it live.")),
  );
  host.viewport.append(panel);
  markCurrent();

  const rowsDrawn: { situation: Situation; cells: Cell[]; pose: Pose | null }[] = [];

  function markCurrent(): void {
    heads.forEach((head, i) => head.classList.toggle("current", same(options[i]!.value, current)));
  }

  function choose(value: Value): void {
    if (running) {
      host.status("Picks wait until the grid is drawn");
      return;
    }
    host.setValue(row, value);
    current = value;
    markCurrent();
    if (diffBox.checked) void showDifferences();
  }

  async function run(): Promise<void> {
    const d = host.debug();
    const scene = d?.scene;
    const state = d?.store?.state;
    if (!d || !scene || !state) return;
    const saved = { layout: state.strategy, open: new Set(state.open), pose: scene.pose(), motion: state.motion };
    const knob = d.knobs(row.knob);
    const depth = d.depth();
    const list = situationsFor(row, saved.layout, d.layouts().map((l) => l.name), depth?.levels ?? 0);
    const total = list.length * options.length;
    let done = 0;
    scene.setMotion(false);
    try {
      for (const situation of list) {
        if (cancelled) break;
        const label = h("div", { class: "sit-label" }, situation.label);
        const cells: Cell[] = options.map((option) => {
          const el = h("button", { class: "cell waiting", title: `${situation.label}: ${option.label}`, onclick: () => openLive(situation, option.value, entry.pose) }) as HTMLButtonElement;
          return { picture: null, box: null, el };
        });
        const entry = { situation, cells, pose: null as Pose | null };
        if (situation.kind === "parts") {
          grid.append(label, ...cells.map((c) => c.el));
          for (let i = 0; i < options.length && !cancelled; i++) {
            progress.textContent = `Drawing ${++done} of ${total}`;
            const picture = await host.partsFor(row, options[i]!.value);
            cells[i]!.picture = picture;
            fill(cells[i]!, picture);
          }
          rowsDrawn.push(entry);
          continue;
        }
        // Into the situation: its layout and depth, every other setting as picked.
        if (d.store!.state.strategy !== situation.layout) d.store!.set({ strategy: situation.layout });
        if (situation.level == null) d.store!.set({ open: new Set(saved.open), tierCap: null });
        else d.openTo(situation.level);
        d.store!.flush();
        await settle(d, 6000);
        // Options that compose the same frame need no picture.
        if (knob && row.set.probe !== "always") {
          const now = knob[row.field];
          const signatures = options.map((option) =>
            d.probe(
              () => void (knob[row.field] = option.value),
              () => void (knob[row.field] = now),
            )?.all ?? "",
          );
          const shapes = d.signature()?.shapes ?? [];
          const reached = row.set.probe === "builders" && row.set.builders!.some((s) => shapes.includes(s));
          if (signatures.every((s) => s === signatures[0]) && !reached) {
            sameList.append(h("li", {}, situation.label));
            sameBox.hidden = false;
            done += options.length;
            continue;
          }
        }
        grid.append(label, ...cells.map((c) => c.el));
        // One camera for the whole row: framed once, with the option now picked.
        scene.fit(false);
        await settle(d, 4000);
        entry.pose = scene.pose();
        for (let i = 0; i < options.length && !cancelled; i++) {
          progress.textContent = `Drawing ${++done} of ${total}`;
          host.apply(row, options[i]!.value);
          await settle(d, 8000);
          cells[i]!.picture = scene.snapshot();
          cells[i]!.box = mapBox(d);
          fill(cells[i]!, cells[i]!.picture);
        }
        host.apply(row, current);
        await cropRow(cells);
        rowsDrawn.push(entry);
      }
    } finally {
      // Back as it was: the knob, the layout, what was open, the camera.
      host.apply(row, current);
      if (d.store!.state.strategy !== saved.layout) d.store!.set({ strategy: saved.layout });
      d.store!.set({ open: saved.open, tierCap: null });
      d.store!.flush();
      await settle(d, 6000);
      scene.setPose(saved.pose);
      scene.setMotion(saved.motion);
      running = false;
      cancelBtn.hidden = true;
      progress.textContent = cancelled ? `Stopped after ${done} of ${total}` : rowsDrawn.length ? `${rowsDrawn.reduce((n, r) => n + r.cells.length, 0)} pictures` : "Nothing to draw";
      if (!rowsDrawn.length && !sameList.children.length) grid.append(h("p", { class: "soft compare-empty" }, "This row has no situation to draw on this map."));
      if (closing) finish();
    }
  }

  function fill(cell: Cell, picture: string | null): void {
    cell.el.classList.remove("waiting");
    cell.el.replaceChildren(picture ? h("img", { alt: cell.el.title } as never) : h("span", { class: "soft" }, "Not drawn"));
    const img = cell.el.querySelector("img");
    if (img && picture) img.src = picture;
  }

  /** Tint each picture where it differs from the one in the column now picked. */
  async function showDifferences(): Promise<void> {
    const at = options.findIndex((o) => same(o.value, current));
    for (const entry of rowsDrawn) {
      const base = entry.cells[at]?.picture;
      for (const cell of entry.cells) {
        if (!cell.picture) continue;
        const img = cell.el.querySelector("img");
        if (!img) continue;
        img.src = diffBox.checked && base && cell.picture !== base ? await difference(base, cell.picture) : cell.picture;
      }
    }
  }
  diffBox.addEventListener("change", () => void showDifferences());

  function openLive(situation: Situation, value: Value, pose: Pose | null): void {
    if (running) return;
    const d = host.debug();
    close();
    if (situation.kind === "parts" || !d?.store) {
      host.setValue(row, value);
      return;
    }
    if (d.store.state.strategy !== situation.layout) d.store.set({ strategy: situation.layout });
    if (situation.level != null) d.openTo(situation.level);
    host.setValue(row, value);
    if (pose) void settle(d, 4000).then(() => d.scene?.setPose(pose));
  }

  function finish(): void {
    panel.remove();
    onClose();
  }

  function close(): void {
    closing = true;
    if (running) {
      cancelled = true;
      progress.textContent = "Putting the map back";
      return;
    }
    finish();
  }

  void run();
  return close;
}

/** Where the map's parts and areas stand in the frame's canvas, in its pixels. */
function mapBox(d: FrameDebug): Box | null {
  const scene = d.scene;
  const frame = d.frame();
  if (!scene || !frame) return null;
  const canvas = scene.renderer.domElement;
  const view = projector(scene.camera, canvas.width, canvas.height);
  const box: Box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const thing of [...frame.nodes, ...frame.enclosures]) {
    for (const dx of [-0.5, 0.5])
      for (const dy of [-0.5, 0.5])
        for (const dz of [-0.5, 0.5]) {
          const at = view.at([thing.center[0] + dx * thing.size[0], thing.center[1] + dy * thing.size[1], thing.center[2] + dz * thing.size[2]]);
          if (!at) continue;
          box.x0 = Math.min(box.x0, at.x);
          box.y0 = Math.min(box.y0, at.y);
          box.x1 = Math.max(box.x1, at.x);
          box.y1 = Math.max(box.y1, at.y);
        }
  }
  return Number.isFinite(box.x0) ? box : null;
}

/** Cut a row's pictures to the map in all of them, the same cut for each, so the row still compares like for like. */
async function cropRow(cells: Cell[]): Promise<void> {
  const boxes = cells.flatMap((c) => (c.box ? [c.box] : []));
  const first = cells.find((c) => c.picture)?.picture;
  if (!boxes.length || !first) return;
  const probe = await load(first);
  const [w, hgt] = [probe.width, probe.height];
  const pad = 0.04 * Math.max(w, hgt);
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x0)) - pad);
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y0)) - pad);
  const x1 = Math.min(w, Math.max(...boxes.map((b) => b.x1)) + pad);
  const y1 = Math.min(hgt, Math.max(...boxes.map((b) => b.y1)) + pad);
  if (x1 - x0 < 16 || y1 - y0 < 16 || (x1 - x0) * (y1 - y0) > 0.8 * w * hgt) return;
  // The row's cells take the cut's shape, within reason, so a wide map is not a strip in a tall box.
  const aspect = Math.min(3, Math.max(1.1, (x1 - x0) / (y1 - y0)));
  for (const cell of cells) cell.el.style.aspectRatio = aspect.toFixed(3);
  for (const cell of cells) {
    if (!cell.picture) continue;
    const img = await load(cell.picture);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(x1 - x0);
    canvas.height = Math.round(y1 - y0);
    canvas.getContext("2d")!.drawImage(img, x0, y0, x1 - x0, y1 - y0, 0, 0, canvas.width, canvas.height);
    cell.picture = canvas.toDataURL("image/png");
    const shown = cell.el.querySelector("img");
    if (shown) shown.src = cell.picture;
  }
}

function load(src: string): Promise<HTMLImageElement> {
  return new Promise((done, fail) => {
    const img = new Image();
    img.onload = () => done(img);
    img.onerror = fail;
    img.src = src;
  });
}

/** Two pictures, the second dimmed with what differs from the first in a strong tint. Small, so it is quick. */
async function difference(a: string, b: string): Promise<string> {
  const [ia, ib] = await Promise.all([load(a), load(b)]);
  const w = Math.min(480, ib.width);
  const hgt = Math.round((ib.height / ib.width) * w);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = hgt;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(ia, 0, 0, w, hgt);
  const pa = g.getImageData(0, 0, w, hgt).data;
  g.drawImage(ib, 0, 0, w, hgt);
  const out = g.getImageData(0, 0, w, hgt);
  const pb = out.data;
  for (let i = 0; i < pb.length; i += 4) {
    const delta = Math.abs(pa[i]! - pb[i]!) + Math.abs(pa[i + 1]! - pb[i + 1]!) + Math.abs(pa[i + 2]! - pb[i + 2]!);
    if (delta > 40) {
      pb[i] = 255;
      pb[i + 1] = 40;
      pb[i + 2] = 200;
    } else {
      pb[i] = pb[i]! * 0.35;
      pb[i + 1] = pb[i + 1]! * 0.35;
      pb[i + 2] = pb[i + 2]! * 0.35;
    }
  }
  g.putImageData(out, 0, 0);
  return canvas.toDataURL("image/png");
}
