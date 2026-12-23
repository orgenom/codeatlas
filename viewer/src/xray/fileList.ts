// An opened part's files as a list: a row each, the longest first, with a bar for its size and the names it is known
// for, and everything a tool wrote folded into one line at the front. The other way is a chip per file (xray/card.ts);
// `BOARD.card` picks. Used by both layouts' cards.
import type { DataRef } from "../scene/dataref";
import { BOARD } from "../view/board";
import type { Card, Rect } from "./card";
import type { Floor } from "./styles";

type FileFloor = Extract<Floor, { kind: "file" }>;
/** A file and its place among the card's floors, which is what links and notes point at. */
export interface Entry {
  floor: FileFloor;
  index: number;
}
/** Where a file ended up on the card, so links and notes can reach it. */
type Placed = (index: number, r: Rect, height: number) => void;

const BODY = "#15171c";
const BAR = "#e3b341";

/** A file a tool wrote, told by its name: what a reader opens a part to see is not in it. */
export const isGenerated = (path: string) =>
  /(\.gen\.|_pb2|\.pb\.|\.g\.|\.lock$|-lock\.json$|\.min\.|generated|\.(overlay|schema|vocab|resolved)\.json$)/i.test(path);

const nameOf = (path: string) => path.replace(/\/+$/, "").split("/").pop() ?? path;
const lines = (n: number) => `${n.toLocaleString("en")} ${n === 1 ? "line" : "lines"}`;
const refTo = (id: string, floor: FileFloor): DataRef => ({ type: "file", id, index: floor.measured ? floor.index : -1 - floor.index });

/** The generated files in one line along the front of the die. Returns what is left of the die. */
export function foldGenerated({ id, key, push, faint, surface }: Card, die: Rect, files: readonly Entry[], placed: Placed): Rect {
  if (!files.length) return die;
  const d = 0.3 * BOARD.cardPrint;
  const r: Rect = { x: die.x + 0.08, z: die.z + die.d - d - 0.04, w: die.w - 0.16, d };
  const first = files[0]!.floor;
  const what = files.length === 1 ? nameOf(first.file.path) : `${files.length} files`;
  const ref = refTo(id, first);
  push({ kind: "box", key: key("fold"), ref, center: [r.x + r.w / 2, surface + 0.015, r.z + r.d / 2], size: [r.w, 0.03, r.d], color: BODY, opacity: 1 });
  push({ kind: "print", key: key("fold:name"), ref, at: [r.x + 0.1, surface + 0.036, r.z + r.d / 2], text: `${what} · generated, ${lines(files.reduce((sum, f) => sum + f.floor.file.loc, 0))}`, height: d * 0.56, width: r.w - 0.2, color: faint, opacity: 0.95, mono: true });
  for (const { index } of files) placed(index, r, 0.03);
  return { ...die, d: die.d - d - 0.1 };
}

export function fileList({ id, key, push, faint, surface }: Card, silk: string, die: Rect, files: readonly Entry[], placed: Placed): void {
  const sorted = [...files].sort((a, b) => b.floor.file.loc - a.floor.file.loc);
  const pitch = Math.max(0.34 * BOARD.cardPrint, Math.min(0.62, die.d / Math.max(1, sorted.length)));
  const fit = Math.max(1, Math.floor(die.d / pitch + 1e-6));
  const shown = sorted.length > fit ? sorted.slice(0, Math.max(1, fit - 1)) : sorted;
  const most = Math.max(1, sorted[0]?.floor.file.loc ?? 1);
  const text = Math.min(pitch * 0.62, 0.3);
  shown.forEach(({ floor, index }, row) => {
    const { file } = floor;
    const ref = refTo(id, floor);
    const r: Rect = { x: die.x + 0.08, z: die.z + row * pitch + 0.03, w: die.w - 0.16, d: pitch - 0.06 };
    const [y, middle] = [surface + 0.026, r.z + r.d / 2];
    const bar = r.w * 0.3 * Math.max(0.02, file.loc / most);
    push({ kind: "box", key: key(`file:${index}`), ref, center: [r.x + r.w / 2, surface + 0.01, middle], size: [r.w, 0.02, r.d], color: BODY, opacity: 1 });
    push({ kind: "box", key: key(`file:${index}:bar`), ref, center: [r.x + r.w - 0.06 - bar / 2, surface + 0.03, r.z + r.d - 0.06], size: [bar, 0.03, 0.05], color: BAR, opacity: 1 });
    push({ kind: "print", key: key(`file:${index}:name`), ref, at: [r.x + 0.1, y, middle], text: nameOf(file.path), height: text, width: r.w * 0.46, color: silk, opacity: 0.97, bold: true });
    push({ kind: "print", key: key(`file:${index}:loc`), ref, at: [r.x + r.w - 0.08, y, r.z + r.d * 0.42], text: lines(file.loc), height: text * 0.72, width: r.w * 0.2, color: faint, opacity: 0.95, align: "right", mono: true });
    const known = knownFor(file);
    if (known) push({ kind: "print", key: key(`file:${index}:known`), ref, at: [r.x + r.w * 0.48, y, middle], text: known, height: text * 0.72, width: r.w * 0.3, color: faint, opacity: 0.9 });
    placed(index, r, 0.02);
  });
  const left = sorted.slice(shown.length);
  if (!left.length) return;
  const r: Rect = { x: die.x + 0.08, z: die.z + shown.length * pitch + 0.03, w: die.w - 0.16, d: pitch - 0.06 };
  push({ kind: "print", key: key("file:rest"), ref: { type: "entity", id }, at: [r.x + 0.1, surface + 0.01, r.z + r.d / 2], text: `and ${left.length} smaller ${left.length === 1 ? "file" : "files"}`, height: text * 0.8, width: r.w - 0.2, color: faint, opacity: 0.95 });
  for (const { index } of left) placed(index, r, 0);
}

/** The two longest things a file offers to others. */
function knownFor({ symbols = [] }: FileFloor["file"]): string {
  const long = (s: (typeof symbols)[number]) => (s.end ?? s.line) - s.line;
  return symbols
    .filter((s) => s.public)
    .sort((a, b) => long(b) - long(a))
    .slice(0, 2)
    .map((s) => s.name)
    .join(", ");
}
