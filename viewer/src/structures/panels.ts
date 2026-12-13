// Panel sections for the structures: the lifecycle of an entity, what is
// wrong with a link, where a flow can go next, and the cited lines of code.
import type { SourceRef } from "../atlas/types";
import type { Api } from "../ui/api";
import { h } from "../ui/dom";
import { glanceFlags } from "../ui/glance";
import { panelSections, reference, type PanelTarget } from "../ui/panel";
import { beltFindings, health } from "../view/health";
import { lifecycleOf } from "./marksLayers";
import { stepRows } from "./describe";
import { branchesOf, parentOf } from "./rise";

type Kid = Node | string | null | undefined | false | Kid[];
const titled = (title: string, ...children: Kid[]) => h("section", { class: "panel-section" }, h("h3", {}, title), children);

const cited = (t: unknown): SourceRef[] => (t as { evidence?: SourceRef[] | null }).evidence ?? [];

function play(api: Api, flow: string, step: number): void {
  api.startFlow(flow);
  api.store.flush();
  api.setStep(step);
}

panelSections.register("lifecycle", (target, api) => {
  if (target.type !== "entity") return null;
  const cycle = lifecycleOf(target.entity);
  if (!cycle) return null;
  const stateName = (id: string) => cycle.states.find((s) => s.id === id)?.name ?? id;
  const doc = target.entity.doc;
  return titled(
    `Lifecycle of ${cycle.of}`,
    h(
      "div",
      { class: "lifecycle" },
      cycle.states.map((state) => {
        const out = (cycle.transitions ?? []).filter((t) => t.from === state.id);
        return h(
          "div",
          { class: `state${state.initial ? " initial" : ""}${state.final ? " final" : ""}` },
          h("div", { class: "state-name" }, h("span", { class: "lamp" }), state.name, state.initial && h("span", { class: "mark" }, "start"), state.final && h("span", { class: "mark" }, "end")),
          state.summary && h("p", {}, state.summary),
          out.map((t) =>
            h(
              "div",
              { class: "move" },
              h("span", { class: "dir" }, "→"),
              h("span", { class: "name" }, stateName(t.to)),
              h("span", { class: "when" }, t.guard ? `${t.trigger} Only if: ${t.guard}` : t.trigger),
              cited(t).length ? h("div", { class: "refs" }, cited(t).map((r) => reference(api, doc, r))) : null,
            ),
          ),
        );
      }),
    ),
  );
});

panelSections.register("health", (target, api) => {
  const findings =
    target.type === "edge"
      ? beltFindings(api.world, target.bundle)
      : target.type === "entity"
        ? (() => {
            const inside = new Set([target.entity.id, ...api.world.descendants(target.entity.id)]);
            return health(api.world).findings.filter((f) => f.entities.some((id) => inside.has(id)));
          })()
        : [];
  if (!findings.length) return null;
  const label = { cycle: "loop", against_grain: "against the grain", broken_constraint: "breaks a rule" };
  const section = titled(
    "Health",
    h(
      "div",
      { class: "findings" },
      findings.slice(0, 12).map((f) =>
        h(
          "div",
          { class: `finding finding-${f.kind}` },
          h("span", { class: "mark" }, label[f.kind]),
          h("p", {}, f.text),
          h("div", { class: "chips" }, f.entities.slice(0, 8).map((id) => h("button", { class: "chip", onclick: () => api.reveal(id) }, api.world.entities.get(id)?.raw.name ?? id))),
        ),
      ),
    ),
    findings.length > 12 && h("p", { class: "hint" }, `and ${findings.length - 12} more`),
    !api.store.state.show.has("health") &&
      h("button", { class: "ghost small", onclick: () => api.store.set({ show: new Set([...api.store.state.show, "health"]) }) }, "Colour these on the map"),
  );
  section.dataset.flag = "health";
  return section;
});

glanceFlags.register("health", (entity, api) => {
  const inside = new Set([entity.id, ...api.world.descendants(entity.id)]);
  const found = health(api.world).findings.filter((f) => f.entities.some((id) => inside.has(id)));
  if (!found.length) return null;
  const loops = found.filter((f) => f.kind === "cycle").length;
  const text = loops === found.length ? (loops === 1 ? "1 dependency loop" : `${loops} dependency loops`) : found.length === 1 ? "1 health finding" : `${found.length} health findings`;
  return { text, section: "health" };
});

panelSections.register("ways-on", (target, api) => {
  if (target.type !== "step") return null;
  const rows = target.index > 0 ? stepRows(api, target.flow.id, target.index) : [];
  const parent = parentOf(api.world, target.flow);
  const branches = branchesOf(api.world, target.flow).filter((b) => target.index === 0 || b.after === target.index);
  if (!rows.length && !parent && !branches.length) return null;
  return titled(
    "This step",
    rows.length ? h("div", { class: "rows" }, rows.map((r) => h("div", { class: "row plain" }, h("span", { class: "kind" }, r.label), h("span", { class: "name" }, r.value)))) : null,
    parent &&
      h(
        "button",
        { class: "row", title: parent.when, onclick: () => play(api, parent.flow.id, parent.after) },
        h("span", { class: "dir" }, "↩"),
        h("span", { class: "kind" }, "branches from"),
        h("span", { class: "name" }, `${parent.flow.raw.name}, step ${parent.after}`),
      ),
    branches.map((b) =>
      h(
        "button",
        { class: "row", title: b.when, onclick: () => play(api, b.flow.id, 1) },
        h("span", { class: "dir" }, "⑂"),
        h("span", { class: "kind" }, target.index === 0 ? `after step ${b.after}` : "or"),
        h("span", { class: "name" }, b.flow.raw.name),
      ),
    ),
  );
});

/** Every cited line range the panel's target carries, most specific first, without repeats. */
function citations(target: PanelTarget): { doc: number; ref: SourceRef }[] {
  const out: { doc: number; ref: SourceRef }[] = [];
  const push = (doc: number, refs: SourceRef[] | undefined) => {
    for (const ref of refs ?? []) if (Array.isArray(ref.lines)) out.push({ doc, ref });
  };
  if (target.type === "entity") {
    push(target.entity.doc, target.entity.raw.source);
    for (const note of target.entity.raw.notes ?? []) push(target.entity.doc, note.evidence);
  } else if (target.type === "edge") {
    for (const rel of target.rels) push(rel.doc, rel.raw.evidence);
  } else if (target.type === "step" && target.step) {
    push(target.flow.doc, target.step.raw.evidence);
  }
  const seen = new Set<string>();
  return out.filter(({ ref }) => {
    const key = `${ref.source}:${ref.path}:${String(ref.lines)}`;
    return !seen.has(key) && seen.add(key);
  });
}

panelSections.register("code", (target, api) => {
  const cited = citations(target).filter(({ ref }) => api.host.hasRoot(ref.source));
  if (!cited.length) return null;
  return titled(
    "Cited lines",
    cited.slice(0, 8).map(({ ref }) => {
      const [start, end] = ref.lines as [number, number];
      const body = h("pre", { class: "code" }, "…");
      const details = h("details", { class: "cite" }, h("summary", { title: ref.note ?? undefined }, `${ref.path}:${start}${end !== start ? `-${end}` : ""}`), body);
      let loaded = false;
      details.addEventListener("toggle", async () => {
        if (!details.open || loaded) return;
        loaded = true;
        const result = await api.host.readLines(ref.source, ref.path, start, end).catch((error: unknown) => ({ error: String(error) }));
        body.replaceChildren();
        if ("error" in result) {
          body.textContent = result.error;
          return;
        }
        // Line numbers are their own elements, so copying the code leaves them out.
        result.lines.forEach((line, i) => body.append(h("span", { class: "ln" }, String(result.start + i)), `${line}\n`));
      });
      return details;
    }),
    cited.length > 8 && h("p", { class: "hint" }, `and ${cited.length - 8} more`),
  );
});
