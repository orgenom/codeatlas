// Answers to the questions each role asks a shared map, from the atlas alone.
// The same answers as `codeatlas ask` (src/codeatlas/team/ask.py), which is
// the one to change first: tests/ask-parity.test.ts asks both the same
// questions and compares every line. The patterns are in questions.json,
// finding a part by name is find.ts, following links and flows is graph.ts.
//
//   where do I start           a flow to play, the ways in, what everything leans on
//   what is untested           code no test on the map checks
//   where is sensitive data    parts tagged with what they handle
//   where does <thing> go      a home, or the part most like it
//   where is <thing>           an entity, by name, id, path or the team's word
//   who owns <thing>           teams and how to reach them
//   what uses <thing>          what links to it or to anything in it
//   what does <thing> use      what it links to
//   how does <thing> work      the flow that shows it, step by step
//   what breaks if <thing> ... what a change or an outage reaches
//   how do I add <thing>       a recipe, or the home's recipe
//   how do I run it            the run-it commands
//   what does <word> mean      the team's words
//
// Every answer ends in a place, a person and a next step, and says how sure
// it is. Typed into the Find box, it shows above the names that match.
import type { FlowNode, World } from "../atlas/world";
import { byCode, holds, match, roots, shared, words, type Match } from "./find";
import { GRAMMAR, isQuestion, loses, parse, type Shape } from "./grammar";
import { Graph, type Tie, type Visit } from "./graph";
import { knowledge, healthText, STATUS, type HomeNode, type Status } from "./knowledge";
import { ownersOf, orderedCommands, teams } from "./model";

export { isQuestion, parse, type Shape };
export { findEntity } from "./find";

/** One line of a section, with what it points at so a click can go there. */
export interface Line {
  text: string;
  entity?: string;
  flow?: string;
  /** The step of the flow, from 1. */
  step?: number;
}

/** A titled list in an answer: "Hit first", "Steps". `total` counts the lines left out too. */
export interface Section {
  title: string;
  lines: Line[];
  total: number;
  /** Short names that read best on one line. */
  inline: boolean;
}

export interface Answer {
  asked: string;
  shape: Shape;
  found: boolean;
  subject: string;
  /** Where: an entity to show, and a path on disk. */
  entity: string | null;
  path: string | null;
  /** How to name it, for a home. */
  nameIt: string | null;
  /** The next step: a recipe's steps, commands, what it does. */
  then: string[];
  /** Who to ask: team names with their contact. */
  ask: string[];
  health: string | null;
  /** How sure: agreed by a person, read from a file, proposed, a guess. */
  checked: string | null;
  more: string[];
  /** Longer answers, in titled lists. */
  sections: Section[];
  /** Things the viewer can act on. */
  home: string | null;
  guide: string | null;
  /** The flow that shows it best, to play. */
  flow: string | null;
}

/** How many lines a section shows. */
export const LIMIT = 12;
/** What a guess says about itself. */
const GUESS = "worked out from the map's links and flows, not tested";

/** A question on its way to an answer. */
interface Asked {
  world: World;
  text: string;
  subject: string;
  graph: Graph;
}

const blank = (asked: string, shape: Shape, subject: string): Answer => ({
  asked, shape, found: false, subject, entity: null, path: null, nameIt: null, then: [], ask: [], health: null, checked: null, more: [], sections: [], home: null, guide: null, flow: null,
});

/** An answer about a part. */
const about = (q: Asked, shape: Shape, id: string, more: Partial<Answer> = {}): Answer => ({
  ...blank(q.text, shape, id), found: true, entity: id, ask: teamLines(q.world, id), ...more,
});

function list(out: Answer, title: string, lines: Line[], { limit = LIMIT, inline = false } = {}): void {
  if (lines.length) out.sections.push({ title, lines: lines.slice(0, limit), total: lines.length, inline });
}

const STOP = new Set(["a", "an", "the", "new", "my", "where", "go", "does", "do", "i", "put"]);

/** How well a home matches plain words. 0 is no match. */
export function scoreHome(home: HomeNode, asked: string): number {
  const want = new Set([...words(asked)].filter((w) => !STOP.has(w)));
  if (!want.size) return 0;
  let best = 0;
  [home.for, ...(home.aliases ?? [])].forEach((phrase, i) => {
    const have = words(phrase);
    if (!have.size) return;
    const both = shared(want, have);
    // How much of the question fits, and a little for how much of the phrase it takes up.
    let hit = (both / want.size) * (0.5 + (0.5 * both) / have.size);
    if (phrase.toLowerCase().trim() === asked.toLowerCase().trim()) hit = 1.5;
    best = Math.max(best, hit * (i === 0 ? 1 : 0.9));
  });
  if (!best) {
    const others = words([home.id, home.where, ...(home.formats ?? [])].join(" "));
    best = (0.5 * shared(want, others)) / want.size;
  }
  return best;
}

const RANK: Record<string, number> = { agreed: 0, read: 1, proposed: 2 };

/** Homes that answer "where does <asked> go", best first, with how well each fits. Agreed homes win ties. */
export function homesFor(world: World, asked: string): { home: HomeNode; score: number }[] {
  return knowledge(world)
    .homes.map((home) => ({ home, score: scoreHome(home, asked) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || (RANK[a.home.status ?? "proposed"] ?? 3) - (RANK[b.home.status ?? "proposed"] ?? 3) || byCode(a.home.id, b.home.id));
}

function teamLines(world: World, entity: string | null, only?: string): string[] {
  const known = teams(world);
  if (only) {
    const team = known.get(only);
    const name = team?.name ?? only;
    return [[name, team?.contact && team.contact !== name ? team.contact : null].filter(Boolean).join(", ")];
  }
  const node = entity ? world.entities.get(entity) : undefined;
  if (!node) return [];
  return ownersOf(node, world).map((o) => `${o.team.name}${o.share < 1 ? ` (${Math.round(o.share * 100)}%)` : ""}${o.team.contact && o.team.contact !== o.team.name ? `, ${o.team.contact}` : ""}`);
}

const statusWords = (status: string | null | undefined) => {
  const s = (status ?? "proposed") as Status;
  return s in STATUS ? (s === "agreed" ? "agreed by a person" : s === "read" ? "read from the team's files" : "proposed, not agreed yet") : s;
};

/** Where a part's code is. A part with none of its own answers with what its parts share. */
function pathOf(q: Asked, id: string): string | null {
  const own = q.world.entities.get(id)?.raw.source ?? [];
  if (own.length) return own[0]!.path;
  const paths = q.graph.children(id).flatMap((c) => (q.world.entities.get(c)!.raw.source ?? []).slice(0, 1).map((r) => r.path));
  if (paths.length < 2) return paths[0] ?? null;
  const folders = paths.map((p) => p.split("/").slice(0, -1));
  const same: string[] = [];
  for (let i = 0; folders.every((f) => i < f.length && f[i] === folders[0]![i]); i++) same.push(folders[0]![i]!);
  return same.length ? `${same.join("/")}/` : null;
}

/** No answer, with the parts the words could mean when there are several. */
function unknown(q: Asked, shape: Shape, m: Match): Answer {
  const out = blank(q.text, shape, q.subject);
  list(out, "Several parts fit. Ask about one of them", m.others.map((i) => ({ text: `${q.graph.label(i)} (${i})`, entity: i })));
  return out;
}

/** Says when the part was picked by some of its words, or shares its name. */
function also(q: Asked, m: Match): string[] {
  if (!m.id) return [];
  const out = m.exact ? [] : [`'${q.subject}' was taken to mean ${q.graph.label(m.id)}`];
  // A part inside the one picked, or around it, is already in the answer.
  const others = m.others.filter((i) => i !== m.id && !q.world.isAncestor(m.id!, i) && !q.world.isAncestor(i, m.id!));
  if (others.length) out.push(`it could also mean ${others.map((i) => `${q.graph.label(i)} (${i})`).join(", ")}`);
  return out;
}

// -- lines ------------------------------------------------------------------------------

/** "service gateways in frontend (calls main.go; gRPC)". */
function tieLine(q: Asked, tie: Tie, subject: string): Line {
  let how = tie.kinds.join(", ").replaceAll("_", " ");
  if (tie.inner.length) {
    const inner = tie.inner.map((i) => q.graph.name(i));
    how += ` ${inner.slice(0, 3).join(", ")}${inner.length > 3 ? ` and ${inner.length - 3} more` : ""}`;
  }
  if (tie.labels.length) how += `; ${tie.labels.slice(0, 3).join(", ")}`;
  return { text: `${q.graph.label(tie.id, subject)} (${how})`, entity: tie.id };
}

/** "An order is placed, step 9 of 16: Payment validates the card.". */
function visitLine({ flow, steps }: Visit): Line {
  const first = steps[0]!;
  const last = steps[steps.length - 1]!;
  const step = flow.steps[first - 1]!;
  return { text: `${flow.raw.name}, ${first === last ? `step ${first}` : `steps ${first} to ${last}`} of ${flow.steps.length}: ${step.raw.caption}`, entity: step.at, flow: flow.id, step: first };
}

function partLine(q: Asked, id: string, seenFrom?: string): Line {
  const summary = q.world.entities.get(id)!.raw.summary;
  const label = q.graph.label(id, seenFrom);
  return { text: summary ? `${label}: ${summary}` : label, entity: id };
}

/** A sentence made to sit inside another: no capital, no full stop. "API key" keeps its own. */
function clause(text: string): string {
  const t = text.trim().replace(/\.+$/, "");
  return /^.(?: |\p{Ll})/u.test(t) ? t[0]!.toLowerCase() + t.slice(1) : t;
}

function notes(q: Asked, id: string, aspect: string): Line[] {
  return (q.world.entities.get(id)!.raw.notes ?? []).filter((n) => n.aspect === aspect).map((n) => ({ text: n.text, entity: id }));
}

function stepLines(q: Asked, flow: FlowNode, first: number, last: number): Line[] {
  return flow.steps.slice(first - 1, last).map((s, i) => ({
    text: `${first + i}. ${q.graph.label(s.at)}: ${s.raw.caption}${s.raw.condition ? ` (${clause(s.raw.condition)})` : ""}`,
    entity: s.at,
    flow: flow.id,
    step: first + i,
  }));
}

// -- where things go --------------------------------------------------------------------

function go(q: Asked): Answer {
  const { world, subject } = q;
  const found = homesFor(world, subject);
  const holder = holds(world, subject);
  const like: Match = holder ? { id: holder, score: 1, exact: true, others: [] } : match(world, subject, 1 / 3);
  const best = found[0];
  // A home a person agreed on always answers. One that only half fits gives way to a part that fits better.
  if (best && (best.home.status === "agreed" || best.score >= 0.7 || !like.id || like.score <= best.score)) return home(q, found.map((f) => f.home));
  if (!like.id) {
    const out = unknown(q, "go", like);
    out.more.unshift("No home matches. Homes are written under [[home]] in .codeatlas/team.toml.");
    return out;
  }
  return beside(q, like, found.slice(0, 2).map((f) => f.home));
}

function home({ world, text }: Asked, found: HomeNode[]): Answer {
  const home = found[0]!;
  const guide = home.recipe ? knowledge(world).guides.find((g) => g.id === home.recipe) : undefined;
  return {
    ...blank(text, "go", home.id),
    found: true,
    entity: home.entity,
    path: home.where,
    nameIt: home.name ? `${home.name}${home.limits?.max_kb ? `, at most ${home.limits.max_kb} KB` : ""}` : null,
    then: [
      ...(guide ? [`Recipe '${guide.name}': ${guide.beats.length} steps`] : []),
      ...(home.template ? [`Copy ${home.template}`] : home.example ? [`Like ${home.example}`] : []),
    ],
    ask: home.owner ? teamLines(world, null, home.owner) : teamLines(world, home.entity),
    health: healthText(home),
    checked: statusWords(home.status),
    more: found.slice(1, 3).map((h) => `or ${h.for}: ${h.where}`),
    home: home.id,
    guide: guide?.id ?? null,
  };
}

/** No home says where it goes, so point at the part most like it and how that is wired. */
function beside(q: Asked, like: Match, homes: HomeNode[]): Answer {
  const { graph } = q;
  const near = like.id!;
  const out = about(q, "go", near, { path: pathOf(q, near) });
  const children = graph.children(near);
  if (graph.grouping(near)) {
    out.then = [`Beside the parts already in ${graph.name(near)}`];
    list(out, "Already there", children.map((c) => partLine(q, c, near)));
  } else {
    const links = new Map(children.map((c) => [c, graph.users(c).length + graph.needs(c).length]));
    const busiest = [...children].sort((a, b) => links.get(b)! - links.get(a)! || byCode(b, a))[0] ?? near;
    const path = pathOf(q, busiest);
    out.then = [`Start from ${graph.name(busiest)}${path ? ` (${path})` : ""}`];
    const lines = (ties: Tie[]) => ties.map((t) => tieLine(q, t, near));
    list(out, "Reached from", lines(graph.users(near)));
    list(out, "It uses", lines(graph.needs(near)));
    list(out, "Flows to extend", graph.visits(near).map(visitLine));
    list(out, "Tests to extend", lines(graph.tests(near)));
  }
  out.checked = "a guess: the part most like it. No home is written for this";
  out.more = [...also(q, like), ...homes.map((h) => `or ${h.for}: ${h.where}`)];
  return out;
}

// -- places and people ------------------------------------------------------------------

function where(q: Asked): Answer {
  const m = match(q.world, q.subject);
  if (!m.id) return unknown(q, "where", m);
  const { raw } = q.world.entities.get(m.id)!;
  return about(q, "where", m.id, { path: raw.source?.[0]?.path ?? null, then: raw.summary ? [raw.summary] : [], more: also(q, m) });
}

function who(q: Asked): Answer {
  const m = match(q.world, q.subject);
  const ask = teamLines(q.world, m.id);
  if (!m.id || !ask.length) {
    const out = unknown(q, "who", m);
    return { ...out, entity: m.id, more: ["No owner is known."] };
  }
  const origins = ownersOf(q.world.entities.get(m.id)!, q.world).map((o) => o.origin);
  return about(q, "who", m.id, { checked: origins.length ? `from ${[...new Set(origins)].join(", ")}` : null, more: also(q, m) });
}

// -- links ------------------------------------------------------------------------------

function uses(q: Asked): Answer {
  const { graph, world } = q;
  const m = match(world, q.subject);
  if (!m.id) return unknown(q, "uses", m);
  const id = m.id;
  const out = about(q, "uses", id, { more: also(q, m) });
  const users = graph.users(id);
  list(out, "Used by", users.map((t) => tieLine(q, t, id)));
  list(out, "Tested by", graph.tests(id).map((t) => tieLine(q, t, id)));
  list(out, "Made or told by", graph.makers(id).map((t) => tieLine(q, t, id)));
  if (!users.length) {
    out.then = ["Nothing in the atlas uses it."];
    const holder = world.ancestors(id).find((a) => !graph.grouping(a) && graph.users(a).length > 0);
    if (holder) {
      out.then.push(`It is part of ${graph.name(holder)}, which is used:`);
      list(out, `Used by, for ${graph.name(holder)}`, graph.users(holder).map((t) => tieLine(q, t, holder)));
    }
  }
  return out;
}

function needs(q: Asked): Answer {
  const m = match(q.world, q.subject);
  if (!m.id) return unknown(q, "needs", m);
  const id = m.id;
  const out = about(q, "needs", id, { more: also(q, m) });
  list(out, "Uses", q.graph.needs(id).map((t) => tieLine(q, t, id)));
  if (!out.sections.length) out.then = ["It links to nothing outside itself in the atlas."];
  return out;
}

function breaks(q: Asked): Answer {
  const m = match(q.world, q.subject);
  if (!m.id) return unknown(q, "breaks", m);
  const said = loses(q.text, q.subject);
  const lost = said ?? GRAMMAR.runs.includes(q.world.entities.get(m.id)!.raw.kind);
  const out = impact(q, m.id, lost);
  out.more = [...also(q, m), ...out.more];
  if (said === null) out.more.push(`read as ${lost ? "it stops running" : "its code changes"}; ask 'what breaks if ${lost ? `I change ${q.subject}` : `${q.subject} goes down`}' for the other`);
  return out;
}

/** What a part's change reaches, or its loss at run time (`lost`). */
function impact(q: Asked, id: string, lost: boolean): Answer {
  const { graph } = q;
  const out = about(q, "breaks", id, { path: pathOf(q, id), checked: GUESS });
  const ties = graph.leaning(id, lost);
  const visits = graph.visits(id, lost);
  list(out, lost ? "Hit first" : "Look at first", ties.map((t) => tieLine(q, t, id)));
  list(out, lost ? "Flows that stop" : "Flows to try", visits.map(visitLine));
  if (lost) {
    list(out, "Goes quiet", graph.starved(id).map(([reader, store]) => ({ text: `${graph.label(reader)}, nothing new in ${graph.name(store)}`, entity: reader })));
  } else {
    list(out, "Tests to run", graph.tests(id).map((t) => tieLine(q, t, id)));
    list(out, "Rules to keep", notes(q, id, "rule"));
  }
  if (!out.sections.length) out.then = ["Nothing in the atlas leans on it."];
  list(out, "Who notices", graph.stories(visits.map((v) => v.flow.id)).map((s) => ({ text: `${s.actor}: ${s.name}` })));
  list(out, "Further out", graph.further(id, ties.map((t) => t.id), lost).map((i) => ({ text: graph.label(i), entity: i })), { inline: true });
  list(out, "Known risks", notes(q, id, "risk"));
  if (lost && ties.length) out.more = ["the map does not know which callers retry or carry on without it"];
  return out;
}

// -- behaviour --------------------------------------------------------------------------

/** The flow a phrase tells ("placing an order"), and how much of the phrase it fits. */
function findFlow(world: World, subject: string): { flow: FlowNode; score: number } | null {
  const want = roots(subject);
  let best: { flow: FlowNode; score: number; size: number } | null = null;
  for (const flow of want.size ? world.flows : []) {
    const name = roots(flow.raw.name);
    const rest = new Set([...roots(`${flow.raw.summary ?? ""} ${flow.raw.trigger}`)].filter((w) => !name.has(w)));
    const score = (shared(want, name) + 0.5 * shared(want, rest)) / want.size;
    if (score >= 0.5 && (!best || score > best.score || (score === best.score && name.size < best.size))) best = { flow, score, size: name.size };
  }
  return best;
}

function how(q: Asked): Answer {
  const { world, graph } = q;
  const m = match(world, q.subject);
  const told = findFlow(world, q.subject);
  if (told && !m.exact && told.score >= m.score) return tell(q, told.flow);
  if (!m.id) return unknown(q, "how", m);
  const id = m.id;
  const { raw } = world.entities.get(id)!;
  const out = about(q, "how", id, { path: pathOf(q, id), then: raw.summary ? [raw.summary] : [], more: also(q, m) });
  list(out, "How", notes(q, id, "how"));
  const want = roots(q.subject);
  const named = (v: Visit) => Number(shared(want, roots(`${v.flow.raw.name} ${v.flow.raw.trigger}`)) > 0);
  const [main, ...rest] = graph.visits(id).sort((a, b) => b.steps.length - a.steps.length || named(b) - named(a));
  if (main) {
    out.flow = main.flow.id;
    // From the step that hands over to it, to the step it hands on to.
    list(out, `In '${main.flow.raw.name}'`, stepLines(q, main.flow, Math.max(1, main.steps[0]! - 1), Math.min(main.flow.steps.length, main.steps[main.steps.length - 1]! + 1)), { limit: Infinity });
    list(out, "Also in", rest.map(visitLine));
  } else {
    list(out, "Inside", graph.children(id).map((c) => partLine(q, c, id)));
    list(out, "Used by", graph.users(id).map((t) => tieLine(q, t, id)));
    list(out, "Uses", graph.needs(id).map((t) => tieLine(q, t, id)));
  }
  list(out, "Why", notes(q, id, "why"));
  return out;
}

/** A whole flow, for a question about something that happens rather than about a part. */
function tell(q: Asked, flow: FlowNode): Answer {
  const { world } = q;
  const start = flow.steps[0]!.at;
  const prefix = world.docs[flow.doc]!.prefix;
  const out: Answer = { ...blank(q.text, "how", flow.id), found: true, entity: start, ask: teamLines(world, start), flow: flow.id };
  out.then = [...(flow.raw.summary ? [flow.raw.summary] : []), `Starts when: ${flow.raw.trigger}`];
  list(out, `In '${flow.raw.name}'`, stepLines(q, flow, 1, flow.steps.length), { limit: Infinity });
  for (const other of world.flows) {
    const fork = other.raw.forks;
    if (fork && prefix + fork.flow === flow.id && other.doc === flow.doc) out.more.push(`after step ${fork.after}, when ${clause(fork.when)}: ${other.raw.name}`);
  }
  return out;
}

// -- the whole map ----------------------------------------------------------------------

/** How many parts to read first a newcomer is given. */
const READ_FIRST = 5;

/** The flow that shows the most, the ways in, and the parts everything leans on. */
function start(q: Asked): Answer {
  const { graph, world } = q;
  const out = blank(q.text, "start", "");
  const main = world.flows.filter((f) => !f.raw.forks).reduce<FlowNode | null>((best, f) => (best && best.steps.length >= f.steps.length ? best : f), null);
  if (main) {
    out.flow = main.id;
    out.then.push(`Play '${main.raw.name}': ${main.raw.summary || main.raw.trigger}`);
  }
  const tour = knowledge(world).guides.find((g) => g.kind === "tour");
  if (tour) {
    out.guide = tour.id;
    out.then.push(`Follow the tour '${tour.name}'`);
  }
  list(out, "Ways in", [...world.entities.values()].filter((e) => e.raw.tags?.includes("entry-point")).map((e) => partLine(q, e.id)));
  const leaned = graph.leaned();
  const first: string[] = [];
  for (const id of graph.code().sort((a, b) => (leaned.get(b) ?? 0) - (leaned.get(a) ?? 0) || byCode(a, b))) {
    if (leaned.get(id) && !first.some((f) => f === id || world.isAncestor(f, id) || world.isAncestor(id, f))) first.push(id);
    if (first.length === READ_FIRST) break;
  }
  list(out, "Most leaned on", first.map((id) => partLine(q, id)));
  if (world.docs.some((d) => (d.atlas.sources ?? []).some((s) => s.commands?.length))) out.more.push("'How do I run it?' gives the commands");
  out.found = out.then.length > 0 || out.sections.length > 0;
  return out;
}

function untested(q: Asked): Answer {
  const out = blank(q.text, "untested", "");
  const bare = q.graph.untested();
  if (!bare) return { ...out, more: ["This map records no tests: it has no verifies links."] };
  list(out, "No test on the map, the most used first", bare.map((id) => partLine(q, id)));
  return { ...out, found: true, checked: "read from the map's test links, not measured", then: bare.length ? [] : ["Every part of the code on this map has a test."] };
}

function sensitive(q: Asked): Answer {
  const out = blank(q.text, "sensitive", "");
  for (const [tag, title] of Object.entries(GRAMMAR.sensitive)) {
    list(out, title, [...q.world.entities.values()].filter((e) => e.raw.tags?.includes(tag)).map((e) => partLine(q, e.id)));
  }
  return out.sections.length ? { ...out, found: true, checked: "as tagged on the map" } : { ...out, more: ["No sensitive data is marked on this map."] };
}

// -- doing things -----------------------------------------------------------------------

function add(q: Asked): Answer {
  const want = words(q.subject);
  for (const guide of knowledge(q.world).guides) {
    if (guide.kind === "recipe" && shared(want, words(guide.name))) {
      return { ...blank(q.text, "add", guide.id), found: true, then: guide.beats.map((b) => b.caption ?? ""), checked: guide.status ?? null, guide: guide.id };
    }
  }
  return { ...go(q), shape: "add" };
}

function run({ world, text, subject }: Asked): Answer {
  let sources = world.docs.flatMap((doc) => doc.atlas.sources ?? []);
  if (subject) {
    const narrowed = sources.filter((s) => `${s.id} ${s.name ?? ""}`.toLowerCase().includes(subject.toLowerCase()));
    if (narrowed.length) sources = narrowed;
  }
  const then = sources.flatMap((s) => orderedCommands(s).map((c) => `${s.id} ${c.does}: ${c.cmd}${c.cwd && c.cwd !== "." ? ` (in ${c.cwd})` : ""}`));
  const needs = sources.flatMap((s) => s.needs ?? []);
  return { ...blank(text, "run", subject), found: then.length > 0, subject: sources.map((s) => s.id).join(", "), then, more: needs.length ? [`needs ${needs.join(", ")}`] : [] };
}

function means(q: Asked): Answer {
  const low = q.subject.toLowerCase();
  for (const term of knowledge(q.world).terms) {
    if ([term.term, ...(term.aliases ?? [])].some((n) => n.toLowerCase() === low)) {
      return { ...blank(q.text, "means", term.term), found: true, entity: term.maps[0] ?? null, then: [term.means], more: term.maps.slice(1).map((m) => `see ${m}`), checked: term.status ?? null };
    }
  }
  const m = match(q.world, q.subject);
  if (m.id) {
    const { raw } = q.world.entities.get(m.id)!;
    return about(q, "means", m.id, { ask: [], then: [raw.summary || raw.name], more: also(q, m) });
  }
  const out = unknown(q, "means", m);
  out.more.unshift("Not in the glossary. Terms go under [[term]] in team.toml.");
  return out;
}

/** What answers each kind of question in questions.json. */
const ANSWER: Record<Shape, (q: Asked) => Answer> = { start, untested, sensitive, go, where, who, uses, needs, breaks, how, add, run, means };

export function answer(world: World, question: string): Answer {
  const { shape, subject } = parse(question);
  return ANSWER[shape]({ world, text: question, subject, graph: new Graph(world) });
}
