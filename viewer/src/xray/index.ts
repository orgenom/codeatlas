// Station X-ray: one station pulled apart vertically into what it is made of.
//
// Above the station (which turns to glass) stands a stack of floors, one per
// file it owns, read bottom to top in path order. Each floor says something:
//
//   thickness   lines of code, on a log scale within this stack
//   colour      test files in the "how" colour; other files calm to warm by
//               branch density (decision points per line)
//   front edge  a barcode of the file's symbols, in line order and to scale:
//               types and classes as a thin band along the top, functions and
//               methods as blocks below. Bright is public, dim is private
//   roof pips   notes whose evidence cites this file, coloured by aspect
//   studs       TODO and FIXME markers along the back edge, up to eight
//   risers      links of the station whose evidence cites a file climb from
//               the station's edge, on the side facing the other end, to that
//               file's floor. A belt still knows which file it comes from
//
// A container with no files of its own stacks its children instead, each a
// floor that can be X-rayed in turn. With no metrics overlay, the files the
// atlas cites stand in, without sizes or symbols.
//
// Files and symbols come from `codeatlas metrics` (`<name>.metrics.overlay.json`).
// The fixed density scale: calm at 0, amber at half of DENSE, red at DENSE.
import type { FileFacts, World } from "../atlas/world";
import type { SourceRef } from "../atlas/types";
import type { Vec3 } from "../layout/types";
import type { DataRef } from "../scene/dataref";
import { mixHex } from "../style/themes";
import type { Api } from "../ui/api";
import { describers, type Action } from "../ui/describe";
import { h } from "../ui/dom";
import { panelSections, reference } from "../ui/panel";
import { layers, type FrameExtra, type LayerContext } from "../view/layers";
import { ASPECT_TOKENS } from "../view/marks";

export type Floor =
  | { kind: "file"; file: FileFacts; index: number; measured: boolean }
  | { kind: "entity"; id: string }
  /** One symbol of a one-file station: `index` is the file's, `sub` the symbol's. `nested` inside a class. */
  | { kind: "symbol"; file: FileFacts; index: number; sub: number; nested: boolean };

/** Most floors in one stack. The rest are counted on the top floor's card. */
export const MAX_FLOORS = 40;

/** Branches per 100 lines at which a floor is fully warm. Around 25 is dense, branch-heavy code. */
const DENSE = 25;

const XRAY = { lift: 0.55, gap: 0.16, thin: 0.14, thick: 0.6, edge: 0.07, pip: 0.14, stud: 0.07 };

const SYMBOL_TOKENS: Record<string, string> = {
  class: "accent-2",
  type: "accent-4",
  function: "accent-1",
  method: "accent-3",
  signal: "accent-5",
};

const baseName = (path: string) => path.split("/").pop() ?? path;
const sameFile = (ref: SourceRef, file: FileFacts) => ref.source === file.source && ref.path.replace(/\\/g, "/").replace(/^\.\//, "") === file.path;

/** What an entity's X-ray stacks: its files, else its children, else the files the atlas cites. */
export function floorsOf(world: World, id: string): Floor[] {
  const files = world.files.get(id);
  // One file: go a level deeper, to its symbols, standing on the file itself.
  if (files?.length === 1 && (files[0]!.symbols?.length ?? 0) >= 2) {
    const file = files[0]!;
    const symbols = file.symbols!;
    const inside = (j: number) => symbols.some((o, k) => k < j && (o.kind === "class" || o.kind === "type") && o.line < symbols[j]!.line && (o.end ?? o.line) >= (symbols[j]!.end ?? symbols[j]!.line));
    return [
      { kind: "file", file, index: 0, measured: true },
      ...symbols.map((_, sub): Floor => ({ kind: "symbol", file, index: 0, sub, nested: inside(sub) })),
    ];
  }
  if (files?.length) return files.map((file, index) => ({ kind: "file", file, index, measured: true }));
  const entity = world.entities.get(id);
  if (!entity) return [];
  if (entity.children.length) return entity.children.map((child) => ({ kind: "entity", id: child }));
  const seen = new Set<string>();
  const cited: Floor[] = [];
  for (const ref of entity.raw.source ?? []) {
    if (/[*?]/.test(ref.path) || seen.has(`${ref.source}|${ref.path}`)) continue;
    seen.add(`${ref.source}|${ref.path}`);
    const lines = ref.lines ? Number(ref.lines[1]) - Number(ref.lines[0]) + 1 : 0;
    cited.push({ kind: "file", file: { path: ref.path, source: ref.source, loc: lines }, index: cited.length, measured: false });
  }
  return cited;
}

/**
 * The floor some evidence points at: a symbol whose lines hold the cited
 * lines beats the file it is in. -1 when it cites nothing in the stack.
 */
export function floorFor(floors: Floor[], refs: readonly SourceRef[]): number {
  let best = -1;
  let bestScore = 0;
  floors.forEach((floor, i) => {
    if (floor.kind === "entity") return;
    for (const ref of refs) {
      if (!sameFile(ref, floor.file)) continue;
      let score = 1;
      if (floor.kind === "symbol") {
        const s = floor.file.symbols![floor.sub]!;
        const start = ref.lines ? Number(ref.lines[0]) : NaN;
        if (!(start >= s.line && start <= (s.end ?? s.line))) continue;
        score = 2 + (floor.nested ? 1 : 0); // the narrowest symbol wins
      }
      if (score > bestScore) [best, bestScore] = [i, score];
    }
  });
  return best;
}

function compose(ctx: LayerContext): { extras: FrameExtra[] } {
  const { world, state, boxes, tokens, bundles } = ctx;
  const id = state.xray;
  const box = id ? boxes.get(id) : undefined;
  const entity = id ? world.entities.get(id) : undefined;
  if (!id || !box || !entity) return { extras: [] };
  const floors = floorsOf(world, id).slice(0, MAX_FLOORS);
  if (!floors.length) return { extras: [] };
  const token = (name: string) => tokens[name] ?? "#888888";
  const calm = mixHex(token("muted"), token("surface"), 0.35);

  const [cx, , cz] = box.center;
  const top = box.center[1] + box.size[1] / 2;
  const W = Math.max(box.size[0], 1.4);
  const D = Math.max(box.size[2], 1.4);
  const size = (f: Floor) =>
    f.kind === "file"
      ? f.file.loc
      : f.kind === "symbol"
        ? (f.file.symbols![f.sub]!.end ?? f.file.symbols![f.sub]!.line) - f.file.symbols![f.sub]!.line + 1
        : ((world.entities.get(f.id)?.raw.metrics as Record<string, number> | undefined)?.loc ?? 0);
  const symbolMode = floors.some((f) => f.kind === "symbol");
  const maxLoc = Math.max(1, ...floors.map(size));
  // Branches per 100 lines, on a fixed scale so one tangled file does not make every stack look alarming.
  const densities = floors.map((f) => (f.kind === "file" && f.file.loc ? (100 * (f.file.complexity ?? 0)) / f.file.loc : 0));

  const extras: FrameExtra[] = [];
  const key = (part: string) => `xray:${id}:${part}`;
  // The spine: from the station's roof to the first floor. It is the station, so it answers for it.
  extras.push({ kind: "tube", key: key("spine"), ref: { type: "entity", id }, points: [[cx, top, cz], [cx, top + XRAY.lift, cz]], radius: 0.03, color: token("muted"), opacity: 0.8 });

  let y = top + XRAY.lift;
  const placed: { floor: Floor; y0: number; y1: number }[] = [];
  floors.forEach((floor, i) => {
    const loc = size(floor);
    // Standing on its symbols, the file is a thin base plate, so the symbols get the room.
    const thick = symbolMode && floor.kind === "file" ? XRAY.thin : loc ? XRAY.thin + (XRAY.thick - XRAY.thin) * (Math.log1p(loc) / Math.log1p(maxLoc)) : 0.22;
    const y0 = y;
    const y1 = y + thick;
    placed.push({ floor, y0, y1 });
    const mid = (y0 + y1) / 2;
    if (floor.kind === "symbol") {
      const s = floor.file.symbols![floor.sub]!;
      const inset = floor.nested ? 0.8 : 1; // a method sits inside its class: narrower
      extras.push({
        kind: "box",
        key: key(`symfloor:${floor.sub}`),
        ref: { type: "symbol", id, index: floor.index, sub: floor.sub },
        center: [cx, mid, cz],
        size: [W * inset, thick, D * inset],
        color: token(SYMBOL_TOKENS[s.kind] ?? "accent-1"),
        opacity: s.public ? 0.95 : 0.55,
        label: s.name,
      });
    } else if (floor.kind === "entity") {
      const child = world.entities.get(floor.id);
      extras.push({
        kind: "box",
        key: key(`floor:${floor.id}`),
        ref: { type: "entity", id: floor.id, part: "floor" },
        center: [cx, mid, cz],
        size: [W, thick, D],
        color: String((child?.look.params.color as string | undefined) ?? calm),
        opacity: 0.92,
        label: child?.raw.name ?? floor.id,
      });
    } else {
      const f = floor.file;
      const t = Math.min(1, densities[i]! / DENSE);
      const color = f.test ? token(ASPECT_TOKENS.how ?? "accent-3") : !floor.measured ? calm : t < 0.5 ? mixHex(calm, token("warn"), t * 2) : mixHex(token("warn"), token("bad"), t * 2 - 1);
      const ref: DataRef = { type: "file", id, index: floor.measured ? floor.index : -1 - floor.index };
      extras.push({ kind: "box", key: key(`file:${i}`), ref, center: [cx, mid, cz], size: [W, thick, D], color, opacity: 0.94, label: baseName(f.path) });

      // The barcode: symbols in line order along the front edge. Standing on its symbols, the file needs none.
      const symbols = symbolMode ? [] : (f.symbols ?? []);
      const length = Math.max(f.loc, ...symbols.map((s) => s.end ?? s.line), 1);
      symbols.forEach((s, j) => {
        const from = (s.line - 1) / length;
        const span = Math.max(1, (s.end ?? s.line) - s.line + 1) / length;
        const wide = Math.max(0.05, span * W - 0.02);
        const band = s.kind === "class" || s.kind === "type";
        const height = band ? 0.05 : Math.max(0.06, thick * 0.62);
        extras.push({
          kind: "box",
          key: key(`sym:${i}:${j}`),
          ref: { type: "symbol", id, index: floor.index, sub: j },
          center: [cx - W / 2 + from * W + wide / 2 + 0.01, band ? y1 - 0.03 : y0 + 0.02 + height / 2, cz + D / 2 + XRAY.edge / 2 + (band ? 0.03 : 0)],
          size: [wide, height, XRAY.edge],
          color: token(SYMBOL_TOKENS[s.kind] ?? "accent-1"),
          opacity: s.public ? 1 : 0.45,
        });
      });

      // TODO studs along the back edge.
      for (let t = 0; t < Math.min(8, f.todos ?? 0); t++) {
        extras.push({ kind: "box", key: key(`todo:${i}:${t}`), ref, center: [cx - W / 2 + 0.12 + t * 0.14, mid, cz - D / 2 - XRAY.stud / 2], size: [XRAY.stud, XRAY.stud, XRAY.stud], color: token("warn"), opacity: 1 });
      }
    }
    y = y1 + XRAY.gap;
  });

  // Notes as pips on the roof of the floor they cite. Notes citing no floor sit on the top floor.
  const roofs = new Map<number, number[]>();
  (entity.raw.notes ?? []).forEach((note, n) => {
    const at = floorFor(floors, note.evidence ?? []);
    const i = at < 0 ? placed.length - 1 : at;
    roofs.set(i, [...(roofs.get(i) ?? []), n]);
  });
  for (const [i, list] of roofs) {
    const p = placed[i]!;
    list.slice(0, 16).forEach((n, k) => {
      const note = entity.raw.notes![n]!;
      extras.push({
        kind: "box",
        key: key(`note:${n}`),
        ref: { type: "entity", id, part: "pip", index: n },
        center: [cx + W / 2 - 0.15 - k * (XRAY.pip + 0.06), p.y1 + XRAY.pip / 2, cz - D / 2 + 0.2],
        size: [XRAY.pip, XRAY.pip, XRAY.pip],
        color: token(ASPECT_TOKENS[note.aspect] ?? "ink"),
        opacity: 1,
      });
    });
  }

  // Risers: a link whose evidence cites a file climbs to that file's floor, on the side facing its other end.
  for (const bundle of bundles) {
    if (bundle.a !== id && bundle.b !== id) continue;
    const other = boxes.get(bundle.a === id ? bundle.b : bundle.a);
    if (!other) continue;
    const dx = other.center[0] - cx;
    const dz = other.center[2] - cz;
    const along = Math.abs(dx) >= Math.abs(dz);
    const side: Vec3 = along ? [Math.sign(dx) || 1, 0, 0] : [0, 0, Math.sign(dz) || 1];
    const reach = along ? W / 2 + 0.08 : D / 2 + 0.08;
    const rels = bundle.rels.map((r) => world.relationships[r]!.raw);
    const reached = new Set(rels.map((r) => floorFor(floors, r.evidence ?? [])).filter((i) => i >= 0));
    placed.forEach((p, i) => {
      if (!reached.has(i)) return;
      const offset = ((i % 5) - 2) * 0.09; // several risers on one side stand apart
      const foot: Vec3 = [cx + side[0] * reach + (along ? 0 : offset), top, cz + side[2] * reach + (along ? offset : 0)];
      const head: Vec3 = [foot[0], (p.y0 + p.y1) / 2, foot[2]];
      extras.push({
        kind: "tube",
        key: key(`riser:${bundle.key}:${i}`),
        ref: { type: "edge", id: bundle.key },
        points: [foot, head],
        radius: 0.035,
        color: String(bundle.look.params.color ?? token("accent-1")),
        opacity: 0.9,
      });
    });
  }
  return { extras };
}

// Always on ("+"): it draws only while a station is X-rayed.
layers.register("+xray", {
  label: "X-ray",
  meaning: "One station pulled apart into its files and symbols.",
  available: () => true,
  compose,
});

// -- what each part says ----------------------------------------------------------------

/** The file a ref points at: measured files by index, cited ones by -1 - index. */
export function fileOf(api: Api, ref: DataRef): FileFacts | null {
  const floors = floorsOf(api.world, ref.id).filter((f): f is Extract<Floor, { kind: "file" }> => f.kind === "file");
  const i = ref.index ?? 0;
  return (i >= 0 ? floors.find((f) => f.measured && f.index === i) : floors.find((f) => !f.measured && f.index === -1 - i))?.file ?? null;
}

async function openAt(api: Api, file: FileFacts, line: number): Promise<void> {
  if (!api.host.hasRoot(file.source)) {
    api.notify(`${file.path}:${line}. Opening files needs \`codeatlas view --root ${file.source}=<folder>\`.`);
    return;
  }
  const error = await api.host.openInEditor(file.source, file.path, line);
  if (error) api.notify(error);
}

function xrayActions(ref: DataRef, api: Api, file: FileFacts | null, line = 1): Action[] {
  return [
    ...(file ? [{ label: "Open in your editor", hint: `${file.path}:${line}`, run: () => void openAt(api, file, line) }] : []),
    { label: "Put the station back together", hint: "Esc or X", run: () => api.xray(null) },
  ];
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;

describers.register("file", {
  card(ref, api) {
    const file = fileOf(api, ref);
    if (!file) return null;
    const symbols = file.symbols ?? [];
    const rows = [
      { label: "Thickness · Lines of code", value: file.loc ? file.loc.toLocaleString("en") : "not measured" },
      ...(file.complexity != null ? [{ label: "Colour · Branches per 100 lines", value: file.loc ? ((100 * file.complexity) / file.loc).toFixed(1) : "0" }] : []),
      ...(symbols.length ? [{ label: "Front edge · Symbols", value: `${symbols.length} (${symbols.filter((s) => s.public).length} public)` }] : []),
      ...(file.todos ? [{ label: "Studs · TODO markers", value: String(file.todos) }] : []),
    ];
    return { title: baseName(file.path), kind: file.test ? "test file" : "file", text: file.path, rows, hint: "Double-click to open it" };
  },
  click: (ref, api) => api.select({ type: "entity", id: ref.id }),
  open(ref, api) {
    const file = fileOf(api, ref);
    if (file) void openAt(api, file, 1);
  },
  actions: (ref, api) => xrayActions(ref, api, fileOf(api, ref)),
});

describers.register("symbol", {
  card(ref, api) {
    const file = fileOf(api, ref);
    const symbol = file?.symbols?.[ref.sub ?? -1];
    if (!file || !symbol) return null;
    const span = (symbol.end ?? symbol.line) - symbol.line + 1;
    return {
      title: symbol.name,
      kind: `${symbol.public ? "public" : "private"} ${symbol.kind}`,
      text: `${file.path}:${symbol.line}`,
      rows: [{ label: "Width · Lines", value: plural(span, "line") }],
      hint: "Double-click to open it at this line",
    };
  },
  click: (ref, api) => api.select({ type: "entity", id: ref.id }),
  open(ref, api) {
    const file = fileOf(api, ref);
    const symbol = file?.symbols?.[ref.sub ?? -1];
    if (file && symbol) void openAt(api, file, symbol.line);
  },
  actions(ref, api) {
    const file = fileOf(api, ref);
    return xrayActions(ref, api, file, file?.symbols?.[ref.sub ?? -1]?.line ?? 1);
  },
});

// A child stacked as a floor: the entity describer, with X-ray as its double click.
const entityDescriber = describers.get("entity");
if (entityDescriber) {
  describers.register("entity.floor", {
    ...entityDescriber,
    open: (ref, api) => api.xray(ref.id),
    actions: (ref, api) => [{ label: "X-ray this one", run: () => api.xray(ref.id) }, ...(entityDescriber.actions?.(ref, api) ?? [])],
  });
}

// -- the panel: the files, for whatever is selected ---------------------------------------

panelSections.register("files", (target, api) => {
  if (target.type !== "entity") return null;
  const id = target.entity.id;
  const floors = floorsOf(api.world, id).filter((f): f is Extract<Floor, { kind: "file" }> => f.kind === "file" && f.measured);
  const on = api.store.state.xray === id;
  const canXray = on || floorsOf(api.world, id).length > 0;
  if (!floors.length && !canXray) return null;
  const doc = target.entity.doc;
  return h(
    "section",
    { class: "panel-section xray-files" },
    h("h3", {}, floors.length ? `Files (${floors.length})` : "Inside"),
    canXray &&
      h("button", { class: "ghost small", title: on ? "Put it back together (Esc)" : "Pull it apart into its files and symbols (X)", onclick: () => api.xray(on ? null : id) }, on ? "Put back together" : "X-ray"),
    floors.length > 0 &&
      h(
        "div",
        { class: "xray-file-list" },
        floors.map(({ file }) =>
          h(
            "div",
            { class: "xray-file" },
            reference(api, doc, { source: file.source, path: file.path }),
            h(
              "span",
              { class: "hint" },
              [
                `${file.loc.toLocaleString("en")} lines`,
                file.complexity ? `${file.complexity} branches` : "",
                file.symbols?.length ? plural(file.symbols.length, "symbol") : "",
                file.todos ? plural(file.todos, "TODO") : "",
                file.test ? "test" : "",
              ]
                .filter(Boolean)
                .join(" · "),
            ),
          ),
        ),
      ),
  );
});
