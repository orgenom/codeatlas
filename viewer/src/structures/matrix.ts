// The dependency structure matrix: the same links the belts draw, as a grid.
// A row depends on a column. Rows follow the floor's reading order, so a tidy
// system fills one triangle and anything in the other runs against the grain.
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import { beltFindings, DEPENDENCY_KINDS } from "../view/health";
import type { Bundle } from "../view/edges";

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

export function mountMatrix(root: HTMLElement, api: Api): () => void {
  const grid = h("div", { class: "matrix-grid" });
  const note = h("p", { class: "hint" });
  const close = h("button", { class: "ghost small", title: "Hide the matrix", onclick: () => toggle(false) }, "✕");
  const el = h("section", { class: "matrix surface", "aria-label": "Dependency matrix" }, h("header", {}, h("h3", {}, "Row depends on column"), close), grid, note);
  el.hidden = true;
  root.append(el);

  function toggle(on: boolean): void {
    const show = new Set(api.store.state.show);
    if (on) show.add("matrix");
    else show.delete("matrix");
    api.store.set({ show });
  }

  let signature = "";
  function render(): void {
    const frame = api.frame();
    const on = api.store.state.show.has("matrix") && !!frame;
    el.hidden = !on;
    if (!on || !frame) return;
    const selection = api.store.state.selection;
    const next = `${frame.bundles.map((b) => `${b.key}:${b.rels.length}`).join()}|${frame.nodes.map((n) => `${n.id}@${Math.round(n.center[0])},${Math.round(n.center[2])}`).join()}|${JSON.stringify(selection)}`;
    if (next === signature) return;
    signature = next;
    // Reading order of the floor: left to right, then front to back.
    // An open container can carry links of its own, so it gets a row too.
    const seats = [...frame.nodes, ...frame.enclosures.filter((e) => e.type === "entity")];
    const order = seats.sort((a, b) => a.center[0] - b.center[0] || a.center[2] - b.center[2]).map((n) => n.id);
    const matrix = buildMatrix(api, order, frame.bundles);
    const name = (id: string) => api.world.entities.get(id)?.raw.name ?? id;
    const chosen = selection?.type === "entity" ? selection.id : null;
    const edge = selection?.type === "edge" ? selection.key : null;
    grid.replaceChildren();
    grid.style.gridTemplateColumns = `minmax(60px, 140px) repeat(${matrix.ids.length}, 16px)`;
    grid.append(h("span", {}));
    matrix.ids.forEach((id, i) => grid.append(h("button", { class: `matrix-col${id === chosen ? " on" : ""}`, title: name(id), onclick: () => api.reveal(id) }, String(i + 1))));
    matrix.ids.forEach((id, row) => {
      grid.append(h("button", { class: `matrix-row${id === chosen ? " on" : ""}`, title: name(id), onclick: () => api.reveal(id) }, h("span", { class: "n" }, String(row + 1)), name(id)));
      matrix.cells[row]!.forEach((cell, col) => {
        if (row === col) return void grid.append(h("span", { class: "matrix-cell self" }));
        if (!cell) return void grid.append(h("span", { class: `matrix-cell${col > row ? " upper" : ""}` }));
        const lit = cell.bundles.some((b) => b.key === edge);
        const why = cell.bad === "cycle" ? " Part of a loop." : cell.bad === "against_grain" ? " Runs against the layers." : cell.bad === "broken_constraint" ? " Breaks a rule." : "";
        grid.append(
          h(
            "button",
            {
              class: `matrix-cell full${cell.bad ? ` bad-${cell.bad}` : ""}${lit ? " on" : ""}`,
              title: `${name(id)} depends on ${name(matrix.ids[col]!)}: ${cell.count} link${cell.count === 1 ? "" : "s"}.${why}`,
              onclick: () => api.select({ type: "edge", key: cell.bundles[0]!.key }),
            },
            cell.count > 9 ? "+" : String(cell.count),
          ),
        );
      });
    });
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
    cancelAnimationFrame(queued);
    el.remove();
  };
}
