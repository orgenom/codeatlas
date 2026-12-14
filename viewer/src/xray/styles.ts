// What an X-ray is made of, and the ways to draw one.
//
// This half of the X-ray has no user interface in it, so a layout can add its
// own way of pulling a thing apart (`xrayStyles`) without loading the panel,
// the cards and everything they reach. xray/index.ts draws the stock stack of
// floors and holds the cards.
import type { FileFacts, World } from "../atlas/world";
import type { SourceRef } from "../atlas/types";
import { Registry } from "../registry";
import type { FrameExtra, LayerContext } from "../view/layers";

export type Floor =
  | { kind: "file"; file: FileFacts; index: number; measured: boolean }
  | { kind: "entity"; id: string }
  /** One symbol of a one-file station: `index` is the file's, `sub` the symbol's. `nested` inside a class. */
  | { kind: "symbol"; file: FileFacts; index: number; sub: number; nested: boolean };

/** Most floors in one stack. The rest are counted on the top floor's card. */
export const MAX_FLOORS = 40;

/** Branches per 100 lines at which a floor is fully warm. Around 25 is dense, branch-heavy code. */
export const DENSE = 25;


export const SYMBOL_TOKENS: Record<string, string> = {
  class: "accent-2",
  type: "accent-4",
  function: "accent-1",
  method: "accent-3",
  signal: "accent-5",
};

export const sameFile = (ref: SourceRef, file: FileFacts) => ref.source === file.source && ref.path.replace(/\\/g, "/").replace(/^\.\//, "") === file.path;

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

/** Kinds that stand for people, not code: there is nothing to open in them. */
const PEOPLE = new Set(["actor", "person", "user"]);

/**
 * Whether opening a thing shows anything the closed thing does not: parts inside,
 * files, or notes to read on its die. A person or a part the atlas knows only by
 * name has nothing inside, and says so on its card instead of opening to a blank
 * (opening-up study, round 14, pick 14C). Parts that open carry a seam (pick 12C).
 */
export function opensTo(world: World, id: string): boolean {
  const entity = world.entities.get(id);
  if (!entity || PEOPLE.has(entity.raw.kind)) return false;
  return entity.children.length > 0 || Boolean(entity.raw.child_atlas) || (entity.raw.notes?.length ?? 0) > 0 || floorsOf(world, id).length > 0;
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

/**
 * Another way to draw a thing pulled apart, for a layout whose idiom is not a stack of floors (the
 * circuit takes a chip's lid off). Registered under the layout's name; the stack is drawn when the
 * layout in use has none, or when its style returns null. Keys must start `xray:<id>:` and the pieces be boxes, so the
 * camera frames them.
 */
export type XrayStyle = (ctx: LayerContext, id: string, floors: Floor[]) => FrameExtra[] | null;
export const xrayStyles = new Registry<XrayStyle>("x-ray style");

