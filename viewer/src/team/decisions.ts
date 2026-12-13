// Decisions: why it is built this way. Decision records (ADRs) the team keeps,
// linked to the parts of the map they shaped.
//
//   layer   "Decisions": a small flag over each thing a decision shaped,
//           grey once it no longer holds
//   panel   "Why it is built this way" for a selected thing: its decisions and
//           those of what it sits in, each with its status, date and record
import type { Api } from "../ui/api";
import { describers } from "../ui/describe";
import { h } from "../ui/dom";
import { panelSections, tabRequest, reference } from "../ui/panel";
import { layers, type FrameExtra } from "../view/layers";
import { nearestVisible } from "../view/visible";
import { decisionsFor, knowledge, stillHolds, type DecisionNode } from "./knowledge";

/** Flags over one place, at most. More are counted in the panel. */
const MAX_FLAGS = 3;

layers.register("decisions", {
  label: "Decisions",
  meaning: "A flag over each thing a decision record shaped. Grey when the decision no longer holds.",
  available: (world) => knowledge(world).decisions.some((d) => d.affects.length > 0),
  compose({ world, visible, boxes, tokens, solid }) {
    const extras: FrameExtra[] = [];
    const placed = new Map<string, number>();
    for (const decision of knowledge(world).decisions) {
      const seen = new Set<string>();
      for (const target of decision.affects) {
        const at = nearestVisible(world, visible, target);
        if (!at || seen.has(at)) continue;
        seen.add(at);
        const box = boxes.get(at);
        const n = placed.get(at) ?? 0;
        if (!box || n >= MAX_FLAGS) continue;
        placed.set(at, n + 1);
        const color = stillHolds(decision) ? (tokens["accent-2"] ?? "#c58bff") : (tokens.muted ?? "#7d8aa3");
        const opacity = solid && !solid.has(at) ? 0.25 : 0.95;
        const x = box.center[0] - box.size[0] / 2 + 0.3 + n * 0.55;
        const z = box.center[2] - box.size[2] / 2 + 0.3;
        const foot = box.center[1] + box.size[1] / 2;
        const ref = { type: "decision" as const, id: decision.id, part: "flag" as const };
        extras.push(
          { kind: "tube", key: `decision:${decision.id}:${at}:pole`, ref, points: [[x, foot, z], [x, foot + 1.5, z]], radius: 0.03, color, opacity },
          { kind: "box", key: `decision:${decision.id}:${at}:flag`, ref, center: [x + 0.22, foot + 1.32, z], size: [0.44, 0.3, 0.04], color, opacity },
        );
      }
    }
    return { extras };
  },
});

const find = (api: Api, id: string) => knowledge(api.world).decisions.find((d) => d.id === id);

/** Select the first visible thing a decision shaped and bring the decision into view. */
export function showDecision(api: Api, decision: DecisionNode): void {
  const target = decision.affects.find((id) => api.world.entities.has(id));
  if (!target) return;
  tabRequest.ask("overview");
  api.reveal(target);
  api.store.set({ panel: true });
  api.store.flush();
  tabRequest.settle(api);
  const el = document.querySelector<HTMLElement>(`[data-decision="${CSS.escape(decision.id)}"]`);
  el?.scrollIntoView({ block: "center" });
  el?.classList.add("is-pointed");
  window.setTimeout(() => el?.classList.remove("is-pointed"), 2400);
}

describers.register("decision.flag", {
  card(ref, api) {
    const d = find(api, ref.id);
    if (!d) return null;
    const rows = [{ label: "Status", value: d.status ?? "unknown" }];
    if (d.date) rows.push({ label: "Date", value: d.date });
    rows.push({ label: "Shaped", value: d.affects.map((id) => api.world.entities.get(id)?.raw.name ?? id).join(", ") });
    return { title: d.title, kind: "decision", rows, hint: stillHolds(d) ? "Click to read why" : "No longer holds" };
  },
  click(ref, api) {
    const d = find(api, ref.id);
    if (d) showDecision(api, d);
  },
  actions(ref, api) {
    const d = find(api, ref.id);
    if (!d) return [];
    return [
      { label: "Read why", run: () => showDecision(api, d) },
      { label: "Light up what it shaped", run: () => api.store.set({ filter: `decision=${JSON.stringify(d.id)}`, selection: null }) },
    ];
  },
});

function decisionRow(api: Api, decision: DecisionNode, inherited: string | null): HTMLElement {
  const holds = stillHolds(decision);
  const next = decision.superseded_by ? find(api, decision.superseded_by) : undefined;
  const source = decision.source ?? api.world.docs[decision.doc]?.atlas.sources?.[0]?.id;
  return h(
    "div",
    { class: `decision${holds ? "" : " is-past"}`, "data-decision": decision.id },
    h(
      "div",
      { class: "owner-head" },
      h("strong", {}, decision.title),
      decision.status && h("span", { class: "chip" }, decision.status),
      decision.date && h("span", { class: "muted" }, decision.date),
    ),
    inherited && h("p", { class: "hint" }, `For all of ${api.world.entities.get(inherited)?.raw.name ?? inherited}.`),
    next && h("p", { class: "hint" }, "Replaced by ", h("button", { class: "ghost small", onclick: () => showDecision(api, next) }, next.title), "."),
    decision.file && source ? reference(api, decision.doc, { source, path: decision.file }) : null,
  );
}

panelSections.registerAfter("homes", "decisions", (target, api) => {
  if (target.type !== "entity") return null;
  const found = decisionsFor(api.world, target.entity.id);
  if (!found.length) return null;
  // What holds now first, then what it replaced.
  found.sort((a, b) => Number(stillHolds(b.decision)) - Number(stillHolds(a.decision)));
  return h(
    "section",
    { class: "panel-section team-section" },
    h("h3", {}, "Why it is built this way"),
    found.map(({ decision, inherited }) => decisionRow(api, decision, inherited)),
  );
});
