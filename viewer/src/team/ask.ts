// Answers to the questions each role asks a shared map, from the atlas alone.
// The same grammar as `codeatlas ask` (src/codeatlas/team/ask.py); the tests
// ask both the same questions.
//
//   where does <thing> go      a home: the folder, how to name it, who to ask
//   where is <thing>           an entity, by name, id or the team's word for it
//   who owns <thing>           teams and how to reach them
//   what uses <thing>          what links to it
//   how do I add <thing>       a recipe, or the home's recipe
//   how do I run it            the run-it commands
//   what does <word> mean      the team's words
//
// Every answer ends in a place, a person and a next step, and says how sure
// it is. Typed into the Find box, it shows above the names that match.
import type { World } from "../atlas/world";
import { knowledge, healthText, STATUS, type HomeNode, type Status } from "./knowledge";
import { ownersOf, orderedCommands, teams } from "./model";

export type Shape = "go" | "where" | "who" | "uses" | "add" | "run" | "means";

const SHAPES: [Shape, RegExp][] = [
  ["go", /^(?:where\s+(?:do(?:es)?|should|would|can)\s+(?:i\s+put\s+|we\s+put\s+)?(?:an?\s+|the\s+|my\s+|new\s+)*(?<x>.+?)\s+go|where\s+(?:do\s+i\s+|to\s+)put\s+(?:an?\s+|the\s+|new\s+)*(?<y>.+?))\??$/i],
  ["where", /^where\s+(?:is|are|lives?|do\s+i\s+find)\s+(?:the\s+|an?\s+)?(?<x>.+?)\??$/i],
  ["who", /^(?:who\s+(?:owns|looks\s+after|maintains|reviews|do\s+i\s+ask\s+about)|owner\s+of)\s+(?:the\s+|an?\s+)?(?<x>.+?)\??$/i],
  ["uses", /^what\s+(?:uses|calls|loads|reads|depends\s+on|needs)\s+(?:the\s+|an?\s+)?(?<x>.+?)\??$/i],
  ["add", /^how\s+(?:do|can|should)\s+(?:i|we)\s+(?:add|make|create)\s+(?:an?\s+|the\s+|new\s+)*(?<x>.+?)\??$/i],
  ["run", /^how\s+(?:do|can)\s+(?:i|we)\s+(?:run|start|build|test|set\s+up|setup)\s*(?:it|this|the\s+project)?\s*(?<x>.*?)\??$/i],
  ["means", /^what\s+(?:does|do|is|are)\s+(?:an?\s+|the\s+)?(?<x>.+?)(?:\s+mean)?\??$/i],
];

/** True when the text reads as a question rather than a name or a filter. */
export function isQuestion(text: string): boolean {
  const t = text.trim();
  return t.endsWith("?") || /^(where|who|what|how|owner of)\b/i.test(t);
}

export function parse(question: string): { shape: Shape; subject: string } {
  const text = question.trim();
  for (const [shape, pattern] of SHAPES) {
    const match = pattern.exec(text);
    if (match) return { shape, subject: (match.groups?.x ?? match.groups?.y ?? "").trim() };
  }
  return { shape: "where", subject: text.replace(/\?+$/, "") };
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
  /** The next step: a recipe's steps, commands, what links to it. */
  then: string[];
  /** Who to ask: team names with their contact. */
  ask: string[];
  health: string | null;
  /** How sure: agreed by a person, read from a file, proposed. */
  checked: string | null;
  more: string[];
  /** Things the viewer can act on. */
  home: string | null;
  guide: string | null;
}

const blank = (asked: string, shape: Shape, subject: string): Answer => ({
  asked, shape, found: false, subject, entity: null, path: null, nameIt: null, then: [], ask: [], health: null, checked: null, more: [], home: null, guide: null,
});

const STOP = new Set(["a", "an", "the", "new", "my", "where", "go", "does", "do", "i", "put"]);
const stem = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const wordsOf = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const stems = (text: string) => new Set(wordsOf(text).map(stem));

/** How well a home matches plain words. 0 is no match. */
export function scoreHome(home: HomeNode, asked: string): number {
  const want = new Set([...stems(asked)].filter((w) => !STOP.has(w)));
  if (!want.size) return 0;
  let best = 0;
  [home.for, ...(home.aliases ?? [])].forEach((phrase, i) => {
    const have = stems(phrase);
    if (!have.size) return;
    let hit = [...want].filter((w) => have.has(w)).length / want.size;
    if (phrase.toLowerCase().trim() === asked.toLowerCase().trim()) hit = 1.5;
    best = Math.max(best, hit * (i === 0 ? 1 : 0.9));
  });
  if (!best) {
    const others = stems([home.id, home.where, ...(home.formats ?? [])].join(" "));
    best = (0.5 * [...want].filter((w) => others.has(w)).length) / want.size;
  }
  return best;
}

const RANK: Record<string, number> = { agreed: 0, read: 1, proposed: 2 };

export function homesFor(world: World, asked: string): HomeNode[] {
  return knowledge(world)
    .homes.map((home) => ({ home, score: scoreHome(home, asked) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || (RANK[a.home.status ?? "proposed"] ?? 3) - (RANK[b.home.status ?? "proposed"] ?? 3) || a.home.id.localeCompare(b.home.id))
    .map((s) => s.home);
}

/** The entity a phrase names: by id, by name, by the team's word for it, then by words. */
export function findEntity(world: World, subject: string): string | null {
  if (world.entities.has(subject)) return subject;
  const low = subject.toLowerCase().trim();
  const depth = (id: string) => world.ancestors(id).length;
  const exact = [...world.entities.values()].filter((e) => {
    const name = e.raw.name.toLowerCase();
    return name === low || name === `${low}.py` || name.replace(/\.[^.]*$/, "") === low;
  });
  if (exact.length) return exact.sort((a, b) => depth(a.id) - depth(b.id) || a.id.localeCompare(b.id))[0]!.id;
  for (const term of knowledge(world).terms) {
    if ([term.term, ...(term.aliases ?? [])].some((n) => n.toLowerCase() === low)) {
      const target = term.maps.find((m) => world.entities.has(m));
      if (target) return target;
    }
  }
  const want = new Set([...stems(subject)].filter((w) => !["the", "a", "an"].includes(w)));
  if (!want.size) return null;
  let best: { score: number; len: number; id: string } | null = null;
  for (const e of world.entities.values()) {
    const have = stems([e.raw.name, e.id.split("/").pop() ?? "", ...(e.raw.tags ?? [])].join(" "));
    const score = [...want].filter((w) => have.has(w)).length / want.size;
    if (score > 0 && (!best || score > best.score || (score === best.score && e.id.length < best.len))) best = { score, len: e.id.length, id: e.id };
  }
  return best && best.score >= 0.5 ? best.id : null;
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

function go(world: World, asked: string, subject: string): Answer {
  const found = homesFor(world, subject);
  const out = blank(asked, "go", subject);
  if (!found.length) {
    out.more = ["No home matches. Homes are written under [[home]] in .codeatlas/team.toml."];
    return out;
  }
  const home = found[0]!;
  const guide = home.recipe ? knowledge(world).guides.find((g) => g.id === home.recipe) : undefined;
  return {
    ...out,
    found: true,
    subject: home.id,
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

function where(world: World, asked: string, subject: string): Answer {
  const id = findEntity(world, subject);
  const out = blank(asked, "where", subject);
  if (!id) return out;
  const e = world.entities.get(id)!;
  return { ...out, found: true, subject: id, entity: id, path: e.raw.source?.[0]?.path ?? null, then: e.raw.summary ? [e.raw.summary] : [], ask: teamLines(world, id) };
}

function who(world: World, asked: string, subject: string): Answer {
  const id = findEntity(world, subject);
  const out = blank(asked, "who", subject);
  const ask = teamLines(world, id);
  if (!id || !ask.length) return { ...out, entity: id, more: ["No owner is known."] };
  const origins = ownersOf(world.entities.get(id)!, world).map((o) => o.origin);
  return { ...out, found: true, subject: id, entity: id, ask, checked: origins.length ? `from ${[...new Set(origins)].join(", ")}` : null };
}

function uses(world: World, asked: string, subject: string): Answer {
  const id = findEntity(world, subject);
  const out = blank(asked, "uses", subject);
  if (!id) return out;
  const users = [...new Set(world.relationships.filter((r) => r.to === id).map((r) => `${world.entities.get(r.from)?.raw.name ?? r.from} (${r.raw.kind})`))].sort();
  return { ...out, found: true, subject: id, entity: id, then: users.length ? users : ["Nothing in the atlas links to it."], ask: teamLines(world, id) };
}

function add(world: World, asked: string, subject: string): Answer {
  const want = stems(subject);
  for (const guide of knowledge(world).guides) {
    if (guide.kind === "recipe" && [...stems(guide.name)].some((w) => want.has(w))) {
      return { ...blank(asked, "add", subject), found: true, subject: guide.id, then: guide.beats.map((b) => b.caption ?? ""), checked: guide.status ?? null, guide: guide.id };
    }
  }
  return { ...go(world, asked, subject), shape: "add" };
}

function run(world: World, asked: string, subject: string): Answer {
  let sources = world.docs.flatMap((doc) => doc.atlas.sources ?? []);
  if (subject) {
    const narrowed = sources.filter((s) => `${s.id} ${s.name ?? ""}`.toLowerCase().includes(subject.toLowerCase()));
    if (narrowed.length) sources = narrowed;
  }
  const then = sources.flatMap((s) => orderedCommands(s).map((c) => `${s.id} ${c.does}: ${c.cmd}${c.cwd && c.cwd !== "." ? ` (in ${c.cwd})` : ""}`));
  const needs = sources.flatMap((s) => s.needs ?? []);
  return { ...blank(asked, "run", subject), found: then.length > 0, subject: sources.map((s) => s.id).join(", "), then, more: needs.length ? [`needs ${needs.join(", ")}`] : [] };
}

function means(world: World, asked: string, subject: string): Answer {
  const low = subject.toLowerCase();
  for (const term of knowledge(world).terms) {
    if ([term.term, ...(term.aliases ?? [])].some((n) => n.toLowerCase() === low)) {
      return { ...blank(asked, "means", subject), found: true, subject: term.term, entity: term.maps[0] ?? null, then: [term.means], more: term.maps.slice(1).map((m) => `see ${m}`), checked: term.status ?? null };
    }
  }
  const id = findEntity(world, subject);
  if (id) {
    const e = world.entities.get(id)!;
    return { ...blank(asked, "means", subject), found: true, subject: id, entity: id, then: [e.raw.summary ?? e.raw.name] };
  }
  return { ...blank(asked, "means", subject), more: ["Not in the team's words yet. Terms go under [[term]] in team.toml."] };
}

const ANSWER: Record<Shape, (world: World, asked: string, subject: string) => Answer> = { go, where, who, uses, add, run, means };

export function answer(world: World, question: string): Answer {
  const { shape, subject } = parse(question);
  return ANSWER[shape](world, question, subject);
}
