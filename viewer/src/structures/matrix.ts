// The dependency structure matrix: the same links the belts draw, as a grid.
// A row depends on a column. Rows follow the floor's reading order, so a tidy
// system fills one triangle and anything in the other runs against the grain.
//
// A big map (FOLDERS_FROM things) gets a grid of folders instead, counted from
// the written relationships with links to rails left out: `folderMatrix`.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import { onEscape } from "../ui/escape";
import { beltFindings, DEPENDENCY_KINDS } from "../view/health";
import type { Bundle } from "../view/edges";
import type { World } from "../atlas/world";
import { railsOf } from "../view/rails";

export const MATRIX_MAX = 36;

export interface MatrixCell {
  /** How many written relationships stand behind the cell. */
  count: number;
  bundles: Bundle[];
  bad: "cycle" | "against_grain" | "broken_constraint" | null;
}

export interface Matrix {
  ids: string[];
  /** cells[row][col]: row depends on col. */
  cells: (MatrixCell | null)[][];
  /** Stations left out because the grid would be too large to read. */
  dropped: number;
}

const WORST = ["broken_constraint", "cycle", "against_grain"] as const;

/** Pure: the grid for the stations in view, in the given order. */
export function buildMatrix(api: Pick<Api, "world">, order: string[], bundles: Bundle[]): Matrix {
  const linked = new Set<string>();
  const relevant = bundles.filter((b) => DEPENDENCY_KINDS.has(b.kind) && b.a !== b.b);
  for (const b of relevant) linked.add(b.a).add(b.b);
  const all = order.filter((id) => linked.has(id));
  const ids = all.slice(0, MATRIX_MAX);
  const at = new Map(ids.map((id, i) => [id, i]));
  const cells: (MatrixCell | null)[][] = ids.map(() => ids.map(() => null));
  for (const bundle of relevant) {
    const findings = beltFindings(api.world, bundle);
    for (const index of bundle.rels) {
      const rel = api.world.relationships[index]!;
      // A bundle joins both directions; each relationship says which way it runs.
      const forward = rel.from === bundle.a || api.world.isAncestor(bundle.a, rel.from);
      const row = at.get(forward ? bundle.a : bundle.b);
      const col = at.get(forward ? bundle.b : bundle.a);
      if (row === undefined || col === undefined) continue;
      const cell = (cells[row]![col] ??= { count: 0, bundles: [], bad: null });
      cell.count += 1;
      if (!cell.bundles.includes(bundle)) cell.bundles.push(bundle);
      const mine = findings.filter((f) => f.rels.includes(index)).map((f) => f.kind);
      cell.bad = WORST.find((k) => k === cell.bad || mine.includes(k)) ?? null;
    }
  }
  return { ids, cells, dropped: all.length - ids.length };
}

/** From this many things on, the grid is of folders and not of what stands in view: see `folderMatrix`. */
export const FOLDERS_FROM = 2000;

export interface FolderMatrix {
  /** The container whose children are the rows, or null for the top of the map. */
  scope: string | null;
  ids: string[];
  /** counts[row][col]: how many relationships run from inside the row to inside the column. */
  counts: number[][];
  /** Children left out because the grid would be too large to read. */
  dropped: number;
  /** Relationships between the rows that end on a rail. Counted in the cells only when rails are asked for. */
  taps: number;
}

const folderCache = new WeakMap<World, Map<string, FolderMatrix>>();

/** The container a grid of folders starts from when nothing is picked: the first from the top with more than one child. */
export function topScope(world: World): string | null {
  let at: string | null = null;
  let kids = world.roots;
  while (kids.length === 1 && world.entities.get(kids[0]!)!.children.length) {
    at = kids[0]!;
    kids = world.entities.get(at)!.children;
  }
  return at;
}

/**
 * The grid for a map too big to list part by part: one row per child of
 * `scope`, each cell counting every dependency from anything inside the row
 * to anything inside the column. It reads the written relationships and not
 * the links in view, which are merged to a budget on a big map.
 *
 * Links to rails (view/rails.ts) are left out unless `rails` is set: a few
 * things everything uses fill their column and say nothing about how the
 * rest hangs together. Rows are the busiest first.
 */
export function folderMatrix(world: World, scope: string | null, rails = false): FolderMatrix {
  let kept = folderCache.get(world);
  if (!kept) folderCache.set(world, (kept = new Map()));
  const key = `${scope ?? ""}|${rails}|${world.relationships.length}|${world.entities.size}`;
  const hit = kept.get(key);
  if (hit) return hit;

  const children = scope == null ? world.roots : (world.entities.get(scope)?.children ?? []);
  const rowOf = new Map<string, number>();
  children.forEach((child, row) => {
    const stack = [child];
    while (stack.length) {
      const id = stack.pop()!;
      rowOf.set(id, row);
      for (const c of world.entities.get(id)?.children ?? []) stack.push(c);
    }
  });
  const isRail = railsOf(world);
  const all = children.map(() => new Map<number, number>());
  const load = children.map(() => 0);
  let taps = 0;
  for (const rel of world.relationships) {
    if (!DEPENDENCY_KINDS.has(rel.raw.kind)) continue;
    const row = rowOf.get(rel.from);
    const col = rowOf.get(rel.to);
    if (row === undefined || col === undefined || row === col) continue;
    if (isRail.has(rel.to)) {
      taps += 1;
      if (!rails) continue;
    }
    all[row]!.set(col, (all[row]!.get(col) ?? 0) + 1);
    load[row]! += 1;
    load[col]! += 1;
  }
  const linked = children.map((_, i) => i).filter((i) => load[i]! > 0);
  const order = linked.sort((a, b) => load[b]! - load[a]! || (children[a]! < children[b]! ? -1 : 1)).slice(0, MATRIX_MAX);
  const matrix: FolderMatrix = {
    scope,
    ids: order.map((i) => children[i]!),
    counts: order.map((row) => order.map((col) => all[row]!.get(col) ?? 0)),
    dropped: linked.length - order.length,
    taps,
  };
  kept.set(key, matrix);
  return matrix;
}

/** A count short enough for a cell 30 pixels wide. */
export function short(count: number): string {
  if (count < 1000) return String(count);
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1e6) return `${Math.round(count / 1000)}k`;
  return `${(count / 1e6).toFixed(1)}M`;
}

/** What each colour in the grid stands for, only for the colours this grid shows. `tone` is the swatch's class. */
export function matrixKey(matrix: Matrix): { tone: string; text: string }[] {
  const shown = new Set(matrix.cells.flat().flatMap((cell) => (cell ? [cell.bad ?? "plain"] : [])));
  const out: { tone: string; text: string }[] = [];
  if (shown.has("plain")) out.push({ tone: "full", text: "uses it, by this many links" });
  // Loops and broken rules share the theme's bad colour, so they share a line.
  const bad = [shown.has("cycle") && "part of a dependency loop", shown.has("broken_constraint") && "breaks a written rule"].filter(Boolean);
  if (bad.length) out.push({ tone: "full bad-cycle", text: bad.join(", or ") });
  if (shown.has("against_grain")) out.push({ tone: "full bad-against_grain", text: "runs against the layers" });
  return out;
}

export function mountMatrix(root: HTMLElement, api: Api): () => void {
  const grid = h("div", { class: "matrix-grid" });
  const note = h("p", { class: "hint" });
  const key = h("div", { class: "matrix-key hint" });
  const close = h("button", { class: "ghost small", title: "Hide the matrix", onclick: () => toggle(false) }, "✕");
  // Docked on the left beside the map, not over it, and linked to it: hovering a row lights the row and its
  // column here, and on the map the part, what it uses (amber) and what uses it (teal). (UI study round 13, pick 17C.)
  const el = h("section", { class: "matrix surface", "aria-label": "Dependency matrix", "data-cover": "left" }, h("header", {}, h("h3", {}, "Row depends on column"), close), key, grid, note);
  el.hidden = true;
  root.append(el);
  let current: Matrix | null = null;

  function cross(r: number | null, c: number | null): void {
    for (const lit of grid.querySelectorAll(".is-cross")) lit.classList.remove("is-cross");
    for (const [attr, at] of [["r", r], ["c", c]] as const) {
      if (at != null) for (const cell of grid.querySelectorAll(`[data-${attr}="${at}"]`)) cell.classList.add("is-cross");
    }
    const m = current;
    if (!m || (r == null && c == null)) return api.highlight(null);
    if (r != null && c != null && r !== c) return api.highlight([{ id: m.ids[r]! }, { id: m.ids[c]!, role: "uses" }]);
    const at = (r ?? c)!;
    const items: { id: string; role?: "uses" | "usedBy" }[] = [{ id: m.ids[at]! }];
    m.ids.forEach((id, i) => {
      if (i === at) return;
      if (m.cells[at]![i]) items.push({ id, role: "uses" });
      else if (m.cells[i]![at]) items.push({ id, role: "usedBy" });
    });
    api.highlight(items);
  }
  grid.addEventListener("mouseover", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-r],[data-c]");
    if (!target || grid.classList.contains("folders")) return;
    const r = target.dataset.r != null ? Number(target.dataset.r) : null;
    const c = target.dataset.c != null ? Number(target.dataset.c) : null;
    // A row's or a column's name stands for that one thing: light its row and its column.
    cross(r ?? c, c ?? r);
  });
  grid.addEventListener("mouseleave", () => cross(null, null));

  function toggle(on: boolean): void {
    const show = new Set(api.store.state.show);
    if (on) show.add("matrix");
    else show.delete("matrix");
    api.store.set({ show });
  }

  // A dock beside the map: Esc hides it, after menus and trays (escape.ts).
  const dropEscape = onEscape({ name: "matrix", layer: "dock", el, isOpen: () => !el.hidden, close: () => toggle(false) });

  let signature = "";
  let withRails = false;
  const title = el.querySelector("h3")!;

  /** The grid of folders, for a big map. The picked container's children are the rows; anything else picked shows its folder's. */
  function renderFolders(): void {
    const world = api.world;
    const selection = api.store.state.selection;
    const picked = selection?.type === "entity" ? world.entities.get(selection.id) : undefined;
    const top = topScope(world);
    let scope = picked ? (picked.children.some((c) => world.entities.get(c)!.children.length) ? picked.id : picked.parent) : top;
    if (scope != null && top != null && scope !== top && !world.isAncestor(top, scope)) scope = top;
    const next = `folders|${scope}|${withRails}|${picked?.id}|${world.relationships.length}`;
    if (next === signature) return;
    signature = next;
    const matrix = folderMatrix(world, scope, withRails);
    const name = (id: string) => world.entities.get(id)?.raw.name ?? id;
    const most = Math.max(1, ...matrix.counts.flat());
    title.textContent = `Row depends on column · folders of ${scope == null ? "the map" : name(scope)}`;
    grid.replaceChildren();
    grid.classList.add("folders");
    key.replaceChildren(h("span", {}, h("i", { class: "matrix-cell full" }), "uses it, and by how many links: the stronger the colour, the more"));
    grid.style.gridTemplateColumns = `fit-content(160px) repeat(${matrix.ids.length}, 30px)`;
    grid.append(h("span", { class: "matrix-corner" }));
    matrix.ids.forEach((id, i) => grid.append(h("button", { class: `matrix-col${id === picked?.id ? " on" : ""}`, title: name(id), onclick: () => api.reveal(id) }, h("span", {}, name(id)))));
    matrix.ids.forEach((id, row) => {
      grid.append(h("button", { class: `matrix-row${id === picked?.id ? " on" : ""}`, title: `${name(id)}: pick it to see the grid of what is inside`, onclick: () => api.reveal(id) }, name(id)));
      matrix.counts[row]!.forEach((count, col) => {
        if (row === col) return void grid.append(h("span", { class: "matrix-cell self" }));
        if (!count) return void grid.append(h("span", { class: "matrix-cell" }));
        // Shade by the order of magnitude: counts on a big map span five of them.
        const weight = Math.log(count + 1) / Math.log(most + 1);
        const cell = h(
          "button",
          { class: "matrix-cell full wide", title: `${name(id)} depends on ${name(matrix.ids[col]!)}: ${count.toLocaleString("en")} link${count === 1 ? "" : "s"}.`, onclick: () => api.reveal(id) },
          short(count),
        );
        cell.style.setProperty("--weight", weight.toFixed(2));
        grid.append(cell);
      });
    });
    const up = scope != null && scope !== top ? world.entities.get(scope)!.parent : undefined;
    note.replaceChildren(
      h("label", { class: "matrix-rails", title: "Rails are the few things almost everything links to. Counting them fills their column." }, h("input", { type: "checkbox", checked: withRails, onchange: (e: Event) => ((withRails = (e.target as HTMLInputElement).checked), render()) }), ` Count links to rails (${matrix.taps.toLocaleString("en")})`),
      ...(up !== undefined ? [h("button", { class: "ghost small", onclick: () => (up == null || up === top ? api.store.set({ selection: null }) : api.reveal(up)) }, "Up a level")] : []),
      ...(matrix.dropped ? [h("span", {}, ` ${matrix.dropped} quieter folders are not listed.`)] : []),
      ...(matrix.ids.length ? [] : [h("span", {}, " No folder here depends on another.")]),
    );
  }

  /** The grid that is built, without what is picked; the row and column heads by part; the cells by link. */
  let built = "";
  const heads = new Map<string, HTMLElement[]>();
  const cells = new Map<string, HTMLElement[]>();
  let lit: HTMLElement[] = [];
  /** Mark the picked part's row and column, or the picked link's cells, and nothing else. */
  function light(chosen: string | null, edge: string | null): void {
    for (const el of lit) el.classList.remove("on");
    lit = [...(chosen ? (heads.get(chosen) ?? []) : []), ...(edge ? (cells.get(edge) ?? []) : [])];
    for (const el of lit) el.classList.add("on");
  }

  function render(): void {
    const frame = api.frame();
    const on = api.store.state.show.has("matrix") && !!frame;
    if (!on && !el.hidden) api.highlight(null);
    el.hidden = !on;
    if (!on || !frame) return;
    if (api.world.entities.size >= FOLDERS_FROM) return renderFolders();
    title.textContent = "Row depends on column";
    grid.classList.remove("folders");
    const selection = api.store.state.selection;
    const chosen = selection?.type === "entity" ? selection.id : null;
    const edge = selection?.type === "edge" ? selection.key : null;
    const shape = `${frame.bundles.map((b) => `${b.key}:${b.rels.length}`).join()}|${frame.nodes.map((n) => `${n.id}@${Math.round(n.center[0])},${Math.round(n.center[2])}`).join()}`;
    const next = `${shape}|${JSON.stringify(selection)}`;
    if (next === signature) return;
    signature = next;
    // Only what is picked changed: the grid is the same grid, so it is lit again rather than built
    // again. A grid is its side squared in cells (9,000 for 95 parts), and a pick is the commonest change.
    if (shape === built) return light(chosen, edge);
    built = shape;
    // Reading order of the floor: left to right, then front to back.
    // An open container can carry links of its own, so it gets a row too.
    const seats = [...frame.nodes, ...frame.enclosures.filter((e) => e.type === "entity")];
    const order = seats.sort((a, b) => a.center[0] - b.center[0] || a.center[2] - b.center[2]).map((n) => n.id);
    const matrix = buildMatrix(api, order, frame.bundles);
    current = matrix;
    const name = (id: string) => api.world.entities.get(id)?.raw.name ?? id;
    heads.clear();
    cells.clear();
    grid.replaceChildren();
    key.replaceChildren(...matrixKey(matrix).map(({ tone, text }) => h("span", {}, h("i", { class: `matrix-cell ${tone}` }), text)));
    grid.style.gridTemplateColumns = `max-content repeat(${matrix.ids.length}, 15px)`;
    grid.append(h("span", { class: "matrix-corner" }));
    const head = (id: string, el: HTMLElement): HTMLElement => {
      heads.set(id, [...(heads.get(id) ?? []), el]);
      return el;
    };
    matrix.ids.forEach((id, i) => grid.append(head(id, h("button", { class: "matrix-col", title: name(id), "data-c": String(i), onclick: () => api.reveal(id) }, h("span", {}, name(id))))));
    matrix.ids.forEach((id, row) => {
      grid.append(head(id, h("button", { class: "matrix-row", title: name(id), "data-r": String(row), onclick: () => api.reveal(id) }, name(id))));
      matrix.cells[row]!.forEach((cell, col) => {
        const at = { "data-r": String(row), "data-c": String(col) };
        if (row === col) return void grid.append(h("span", { class: "matrix-cell self", ...at }));
        if (!cell) return void grid.append(h("span", { class: `matrix-cell${col > row ? " upper" : ""}`, ...at }));
        const why = cell.bad === "cycle" ? " Part of a loop." : cell.bad === "against_grain" ? " Runs against the layers." : cell.bad === "broken_constraint" ? " Breaks a rule." : "";
        const el = h(
          "button",
          {
            class: `matrix-cell full${cell.bad ? ` bad-${cell.bad}` : ""}`,
            ...at,
            title: `${name(id)} depends on ${name(matrix.ids[col]!)}: ${cell.count} link${cell.count === 1 ? "" : "s"}.${why}`,
            onclick: () => api.select({ type: "edge", key: cell.bundles[0]!.key }),
          },
          cell.count > 9 ? "+" : String(cell.count),
        );
        for (const b of cell.bundles) cells.set(b.key, [...(cells.get(b.key) ?? []), el]);
        grid.append(el);
      });
    });
    lit = [];
    light(chosen, edge);
    note.textContent = matrix.ids.length
      ? matrix.dropped
        ? `${matrix.dropped} more are linked but not listed. Zoom into a part to see its own grid.`
        : ""
      : "Nothing in view depends on anything else in view.";
  }

  let queued = 0;
  const off = api.store.subscribe(() => {
    cancelAnimationFrame(queued);
    queued = requestAnimationFrame(render);
  });
  queued = requestAnimationFrame(render);
  return () => {
    off();
    dropEscape();
    cancelAnimationFrame(queued);
    el.remove();
  };
}
