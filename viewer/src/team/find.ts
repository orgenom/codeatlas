// Finding the part a phrase names: by id, path, name, the team's word for it, then by words.
// The same steps as src/codeatlas/team/find.py; tests/ask-parity.test.ts asks both the same questions.
import type { EntityNode, World } from "../atlas/world";
import { GRAMMAR } from "./grammar";
import { knowledge } from "./knowledge";

const MAX_OTHERS = 3;

export const byCode = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const split = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const singular = (w: string) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);

export const words = (text: string): Set<string> => new Set(split(text).map(singular));

/** A word with its ending cut, so "placing" and "placed", "validation" and "validator" meet. */
function root(word: string): string {
  for (const end of GRAMMAR.endings) {
    if (word.endsWith(end) && word.length - end.length >= 3 && !word.endsWith("ss")) {
      word = word.slice(0, -end.length);
      break;
    }
  }
  return word.endsWith("at") && word.length > 5 ? word.slice(0, -2) : word;
}

const SMALL = new Set(GRAMMAR.small_words);
export const roots = (text: string): Set<string> => new Set(split(text).filter((w) => !SMALL.has(w)).map(root));

export const shared = (a: Set<string>, b: Set<string>): number => [...a].filter((w) => b.has(w)).length;

export interface Match {
  id: string | null;
  /** 1 for its own name, less when only some words fit. */
  score: number;
  /** True for an id, a path, a full name or an agreed word; false for a guess by words. */
  exact: boolean;
  /** Other parts the words fit as well, or the choices when nothing was picked. */
  others: string[];
}

const found = (id: string | null, score = 0, exact = false, others: string[] = []): Match => ({ id, score, exact, others: others.slice(0, MAX_OTHERS) });
const tail = (e: EntityNode) => e.raw.id.split("/").pop() ?? "";

const BRACKET = /^\[\[?(?:\.\.\.)?[\w-]+\]\]?(?:\.[\w.]+)?$/;
const normalise = (path: string) => path.replaceAll("\\", "/").replace(/^\/+|\/+$/g, "");
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True if a reference path (a file, a folder or a glob) accounts for a file: src/codeatlas/paths.py. */
export function covers(pattern: string, path: string): boolean {
  if (!/[*?]/.test(pattern) && !pattern.split("/").some((part) => part.includes("[") && !BRACKET.test(part))) return path === pattern || path.startsWith(`${pattern}/`);
  const source = pattern
    .split(/(\*\*\/|\*\*|\*|\?|\/)/)
    .map((t) => (t === "**/" ? "(?:.*/)?" : t === "**" ? ".*" : t === "*" ? "[^/]*" : t === "?" ? "[^/]" : BRACKET.test(t) || !/\[.*\]/.test(t) ? escape(t) : t.replace(/[.+^${}()|\\]/g, "\\$&")))
    .join("");
  const regex = new RegExp(`^${source}$`);
  const parts = path.split("/");
  return parts.some((_, n) => regex.test(parts.slice(0, n + 1).join("/")));
}

function byPath(world: World, path: string): string[] {
  path = normalise(path);
  const best: { depth: number; rank: number; id: string }[] = [];
  for (const e of world.entities.values()) {
    for (const ref of e.raw.source ?? []) {
      const where = normalise(ref.path);
      if (where === "" || where === "." || !covers(where, path)) continue;
      const rank = GRAMMAR.code.indexOf(e.raw.kind);
      best.push({ depth: where.length, rank: rank < 0 ? GRAMMAR.code.length : rank, id: e.id });
      break;
    }
  }
  best.sort((a, b) => b.depth - a.depth || a.rank - b.rank || byCode(a.id, b.id));
  return best.filter((b) => b.depth === best[0]!.depth).map((b) => b.id);
}

/** The part a phrase names. `least` is the share of its words that must fit. */
export function match(world: World, subject: string, least = 0.5): Match {
  if (world.entities.has(subject)) return found(subject, 1, true);
  const low = subject.toLowerCase().trim();
  const all = [...world.entities.values()];
  let exact = all.filter((e) => {
    const name = e.raw.name.toLowerCase();
    return name === low || name === `${low}.py` || name.replace(/\.[^.]*$/, "") === low;
  });
  if (!exact.length) exact = all.filter((e) => tail(e).toLowerCase() === low);
  if (exact.length) {
    const ids = exact.map((e) => e.id).sort((a, b) => world.depth(a) - world.depth(b) || byCode(a, b));
    return found(ids[0]!, 1, true, ids.slice(1));
  }
  if (subject.includes("/") || /\w\.\w+$/.test(subject)) {
    const ids = byPath(world, subject);
    if (ids.length) return found(ids[0]!, 1, true, ids.slice(1));
  }
  for (const term of knowledge(world).terms) {
    if ([term.term, ...(term.aliases ?? [])].some((n) => n.toLowerCase() === low)) {
      const target = term.maps.find((m) => world.entities.has(m));
      if (target) return found(target, 1, true);
    }
  }
  const named = all.filter((e) => (e.raw.source ?? []).some((r) => normalise(r.path).toLowerCase().split("/").pop() === low));
  if (named.length) {
    const ids = named.map((e) => e.id).sort((a, b) => world.depth(a) - world.depth(b) || byCode(a, b));
    return found(ids[0]!, 1, true, ids.slice(1));
  }
  const want = words(subject);
  for (const w of ["the", "a", "an"]) want.delete(w);
  if (!want.size) return found(null);
  return byWords(all, want, words, least) ?? byWords(all, roots(subject), roots, least) ?? byKind(all, want);
}

function byWords(all: EntityNode[], want: Set<string>, cut: (text: string) => Set<string>, least: number): Match | null {
  const scored: { score: number; whole: number; id: string }[] = [];
  for (const e of want.size ? all : []) {
    const names = [cut(e.raw.name), cut(tail(e))];
    const have = new Set([...names[0]!, ...names[1]!, ...cut((e.raw.tags ?? []).join(" "))]);
    const score = shared(want, have) / want.size;
    if (score > 0 && score >= least) scored.push({ score, whole: Math.max(...names.map((n) => (n.size ? shared(want, n) / n.size : 0))), id: e.id });
  }
  if (!scored.length) return null;
  scored.sort((a, b) => b.score - a.score || b.whole - a.whole || a.id.length - b.id.length || byCode(a.id, b.id));
  const top = scored[0]!;
  return found(top.id, top.score, false, scored.slice(1).filter((s) => s.score === top.score).map((s) => s.id));
}

/** No name fits: try what things are ("the database") and what they are built with. */
function byKind(all: EntityNode[], want: Set<string>): Match {
  const same = new Map(Object.entries(GRAMMAR.same_word).map(([k, v]) => [singular(k), v]));
  const kinds = [...want].map((w) => same.get(w) ?? w);
  const fits = all
    .filter((e) => {
      const have = words((e.raw.tech ?? []).join(" ")).add(e.raw.kind);
      return kinds.every((w) => have.has(w));
    })
    .map((e) => e.id)
    .sort((a, b) => a.length - b.length || byCode(a, b));
  return fits.length === 1 ? found(fits[0]!, 0.5) : found(null, 0, false, fits);
}

/** The part that holds things of this name: "service" is held by "Shop services". The outermost, when several do. */
export function holds(world: World, subject: string): string | null {
  const want = words(subject);
  const same = (have: Set<string>) => have.size === want.size && shared(want, have) === want.size;
  if (!want.size) return null;
  const fits = [...world.entities.values()].filter((e) => e.children.length > 0 && (same(words(e.raw.name)) || same(words(tail(e)))));
  return fits.map((e) => e.id).sort((a, b) => world.depth(a) - world.depth(b) || byCode(a, b))[0] ?? null;
}

export const findEntity = (world: World, subject: string): string | null => match(world, subject).id;
