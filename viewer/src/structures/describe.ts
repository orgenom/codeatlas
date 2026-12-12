// What the structures' drawn parts say and do. One describer per part, in the
// same registry as the core's (ui/describe.ts), so a rung or a lamp answers
// hover, click, double click and right click like a station does.
import type { DataRef } from "../scene/dataref";
import type { Api } from "../ui/api";
import { describers, extendCard, type Action } from "../ui/describe";
import { beltFindings } from "../view/health";
import { lifecycleOf, stateTarget } from "./marksLayers";
import { visibleCouplings } from "./overlays";
import { branchesOf, parentOf } from "./rise";

const name = (api: Api, id: string) => api.world.entities.get(id)?.raw.name ?? id;
const flowOf = (api: Api, id: string) => api.world.flows.find((f) => f.id === id);

function playFrom(api: Api, flow: string, step: number): void {
  api.startFlow(flow);
  api.store.flush();
  api.setStep(step);
}

/** Rows a step adds to any card that shows it: what moves, and the state it leaves behind. */
export function stepRows(api: Api, flowId: string, index: number): { label: string; value: string }[] {
  const flow = flowOf(api, flowId);
  const step = flow?.steps[index - 1];
  if (!flow || !step) return [];
  const rows: { label: string; value: string }[] = [];
  const carries = (step.raw as { carries?: string | null }).carries;
  if (carries) rows.push({ label: "Carries", value: carries });
  const change = stateTarget(api.world, flow, index - 1);
  if (change) {
    const state = lifecycleOf(api.world.entities.get(change.entity))?.states.find((s) => s.id === change.state);
    rows.push({ label: `Leaves ${lifecycleOf(api.world.entities.get(change.entity))?.of ?? name(api, change.entity)}`, value: state?.name ?? change.state });
  }
  return rows;
}

describers.register("step.rung", {
  card(ref, api) {
    const flow = flowOf(api, ref.id);
    const step = flow?.steps[(ref.index ?? 1) - 1];
    if (!flow || !step) return null;
    const open = api.store.state.flow;
    const shared = open?.id !== flow.id;
    return {
      title: flow.raw.name,
      kind: shared ? "shared step" : "step",
      text: step.raw.caption,
      rows: [
        { label: "Height · Order", value: `${ref.index} of ${flow.steps.length}` },
        { label: "At", value: name(api, step.at) },
        ...(step.raw.condition ? [{ label: "Only when", value: step.raw.condition }] : []),
        ...stepRows(api, flow.id, ref.index ?? 1),
      ],
      hint: shared ? "Click to open the flow this one branched from" : "Click to go to this step",
    };
  },
  click: (ref, api) => playFrom(api, ref.id, ref.index ?? 1),
  actions: (ref, api) => [{ label: `▶ ${flowOf(api, ref.id)?.raw.name ?? ref.id}, from step ${ref.index}`, run: () => playFrom(api, ref.id, ref.index ?? 1) }],
});

describers.register("step.fork", {
  card(ref, api) {
    const flow = flowOf(api, ref.id);
    const parent = flow && parentOf(api.world, flow);
    if (!flow || !parent) return null;
    return {
      title: flow.raw.name,
      kind: "another way on",
      text: flow.raw.summary ?? flow.raw.trigger,
      rows: [
        { label: "Taken when", value: parent.when },
        { label: "Leaves after step", value: `${parent.after} of ${parent.flow.raw.name}` },
      ],
      hint: "Click to follow this branch",
    };
  },
  click: (ref, api) => playFrom(api, ref.id, 1),
});

function switchActions(ref: DataRef, api: Api): Action[] {
  const flow = flowOf(api, ref.id);
  if (!flow) return [];
  const after = ref.index ?? 1;
  return [
    ...(after < flow.steps.length ? [{ label: `▶ Carry on: ${flow.raw.name}`, hint: flow.steps[after]?.raw.caption, run: () => playFrom(api, flow.id, after + 1) }] : []),
    ...branchesOf(api.world, flow)
      .filter((b) => b.after === after)
      .map((b) => ({ label: `▶ ${b.flow.raw.name}`, hint: b.when, run: () => playFrom(api, b.flow.id, 1) })),
  ];
}

describers.register("step.switch", {
  card(ref, api) {
    const flow = flowOf(api, ref.id);
    const step = flow?.steps[(ref.index ?? 1) - 1];
    if (!flow || !step) return null;
    const branches = branchesOf(api.world, flow).filter((b) => b.after === ref.index);
    return {
      title: name(api, step.at),
      kind: "decision",
      text: `After "${step.raw.caption}" the flow ${flow.raw.name} can go ${branches.length + 1} ways.`,
      rows: branches.map((b) => ({ label: b.when, value: b.flow.raw.name })),
      hint: "Click to choose a way on",
    };
  },
  click: (ref, api) => api.menu(switchActions(ref, api)),
  actions: switchActions,
});

describers.register("entity.lamp", {
  card(ref, api) {
    const entity = api.world.entities.get(ref.id);
    const cycle = lifecycleOf(entity);
    const state = cycle?.states[ref.index ?? -1];
    if (!entity || !cycle || !state) return null;
    const out = (cycle.transitions ?? []).filter((t) => t.from === state.id);
    const stateName = (id: string) => cycle.states.find((s) => s.id === id)?.name ?? id;
    return {
      title: `${state.name}`,
      kind: `state of ${cycle.of}`,
      text: state.summary ?? undefined,
      rows: [
        { label: "Kept by", value: entity.raw.name },
        ...(state.initial ? [{ label: "Lit green", value: "where it starts" }] : []),
        ...(state.final ? [{ label: "Pale", value: "nothing leaves this state" }] : []),
        ...out.map((t) => ({ label: `→ ${stateName(t.to)}`, value: t.guard ? `${t.trigger} (${t.guard})` : t.trigger })),
      ],
      hint: "Click for the whole lifecycle",
    };
  },
  click: (ref, api) => api.select({ type: "entity", id: ref.id }),
  open: (ref, api) => api.select({ type: "entity", id: ref.id }),
  actions: (ref, api) => describers.get("entity")?.actions?.({ type: "entity", id: ref.id }, api) ?? [],
});

describers.register("entity.pillar", {
  card(ref, api) {
    const entity = api.world.entities.get(ref.id);
    const open = api.store.state.flow;
    const flow = open && flowOf(api, open.id);
    if (!entity || !flow) return null;
    const steps = flow.steps.map((s, i) => ({ s, n: i + 1 })).filter(({ s }) => s.at === ref.id || api.world.isAncestor(ref.id, s.at));
    return {
      title: entity.raw.name,
      kind: "takes part",
      text: entity.raw.summary ?? undefined,
      rows: [{ label: `Steps of ${flow.raw.name} here`, value: steps.map((x) => x.n).join(", ") || "only in the shared part" }],
    };
  },
  click: (ref, api) => api.select({ type: "entity", id: ref.id }),
  actions: (ref, api) => describers.get("entity")?.actions?.({ type: "entity", id: ref.id }, api) ?? [],
});

function coupling(ref: DataRef, api: Api) {
  const frame = api.frame();
  return frame ? visibleCouplings({ world: api.world, visible: frame.visible }).get(ref.id) : undefined;
}

const EXPECTED: Record<string, string> = {
  tests: "tests",
  tooling: "build or CI tooling",
  generated: "a file generated or published from code",
};

describers.register("coupling", {
  card(ref, api) {
    const c = coupling(ref, api);
    if (!c) return null;
    return {
      title: `${name(api, c.a)} ⇄ ${name(api, c.b)}`,
      kind: "change together",
      text: c.linked
        ? "These change in the same commits, and the code links them."
        : c.expected
          ? `These change in the same commits with no link, as expected: one side is ${EXPECTED[c.expected] ?? c.expected}.`
          : "These change in the same commits, but nothing in the atlas links them.",
      rows: [
        { label: "Thickness · How often", value: `${Math.round(c.degree * 100)}% of the rarer one's commits` },
        { label: "Commits touching both", value: String(c.shared) },
        { label: c.linked ? "Solid" : "Dashes", value: c.linked ? "also linked in the code" : "no link in the code" },
        ...(c.count > 1 ? [{ label: "Pairs inside", value: String(c.count) }] : []),
      ],
      hint: "Click to go to either end",
    };
  },
  click(ref, api) {
    const c = coupling(ref, api);
    if (c) api.menu([c.a, c.b].map((id) => ({ label: `Go to ${name(api, id)}`, run: () => api.reveal(id) })));
  },
  actions(ref, api) {
    const c = coupling(ref, api);
    return c ? [c.a, c.b].map((id) => ({ label: `Go to ${name(api, id)}`, run: () => api.reveal(id) })) : [];
  },
});

// -- more rows on cards the core already shows --------------------------------------------

const extend = extendCard;

const FINDING = { cycle: "Dependency loop", against_grain: "Against the grain", broken_constraint: "Breaks a rule" };

extend("edge", (ref, api, card) => {
  const bundle = api.frame()?.bundles.find((b) => b.key === ref.id);
  const findings = bundle ? beltFindings(api.world, bundle) : [];
  if (!findings.length) return card;
  const on = api.store.state.show.has("health");
  return { ...card, rows: [...(card.rows ?? []), ...findings.slice(0, 3).map((f) => ({ label: `${on ? "Colour · " : ""}${FINDING[f.kind]}`, value: f.text }))] };
});

for (const key of ["edge.crate", "step"]) {
  extend(key, (ref, api, card) => ({ ...card, rows: [...(card.rows ?? []), ...stepRows(api, ref.flow ?? ref.id, ref.index ?? 1)] }));
}

extend("entity", (ref, api, card) => {
  const entity = api.world.entities.get(ref.id);
  const cycle = lifecycleOf(entity);
  const rows = [...(card.rows ?? [])];
  if (cycle) rows.push({ label: `Lamps · States of ${cycle.of}`, value: cycle.states.map((s) => s.name).join(", ") });
  if (entity?.raw.kind !== "actor" && api.world.relationships.some((r) => r.raw.kind === "verifies")) {
    const inside = new Set([ref.id, ...api.world.descendants(ref.id)]);
    const tests = api.world.relationships.filter((r) => r.raw.kind === "verifies" && inside.has(r.to)).length;
    if (!api.world.relationships.some((r) => r.raw.kind === "verifies" && inside.has(r.from))) rows.push({ label: "Tests", value: tests ? String(tests) : "none recorded" });
  }
  return { ...card, rows };
});
