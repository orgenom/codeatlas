// How the click card reads (part card study, round 17). The card's words come from the describers
// (ui/describe.ts); this file decides what kind of thing a card is about, how a fact that names a
// drawing channel is shown, which facts are numbers worth a tile, and which facts are warnings.
//
// Each of these is a registry or a plain table, so a plugin that draws a new kind of thing gives
// its cards a family (colour edge and icon) and its channels a picture the same way the core does.
import { Registry } from "../registry";
import type { DataRef } from "../scene/dataref";
import { ASPECT_TOKENS } from "../view/marks";
import type { Card, Notice } from "./describe";

/** What kind of thing a card is about: the colour of its left edge and the icon before its name. */
export interface CardFamily {
  /** A CSS colour, usually a theme token: "var(--accent-3)". */
  colour: string;
  /** One or two characters, drawn in a small rounded square. */
  icon: string;
}

/**
 * Families, asked in order; the first that answers wins. A plugin registers its own ahead of
 * "part" (the catch-all) with `{ after }`, or sets `family` on the card itself.
 */
export const cardFamilies = new Registry<(ref: DataRef, card: Card) => CardFamily | null>("card family");

const tok = (name: string) => `var(--${name})`;
cardFamilies
  .register("note", (ref, card) => (ref.part === "pip" ? { colour: tok(ASPECT_TOKENS[card.kind.split(" ")[0] ?? ""] ?? "muted"), icon: "N" } : null))
  .register("file", (ref) => (ref.type === "file" ? { colour: tok("warn"), icon: "F" } : null))
  .register("symbol", (ref) => (ref.type === "symbol" ? { colour: tok("warn"), icon: "ƒ" } : null))
  .register("trouble", (ref) => (ref.part === "issue" || ref.part === "ring" ? { colour: tok("bad"), icon: "!" } : null))
  .register("live", (ref) => (ref.type === "live" || ["meter", "work", "bead", "tank", "drift"].includes(ref.part ?? "") ? { colour: tok("good"), icon: "~" } : null))
  .register("link", (ref) => (ref.type === "edge" || ref.type === "coupling" ? { colour: tok("accent-4"), icon: "→" } : null))
  .register("flow", (ref) => (ref.type === "step" || ref.type === "start" || ref.type === "story" ? { colour: tok("accent-2"), icon: "▶" } : null))
  .register("state", (ref) => (ref.part === "lamp" ? { colour: tok("accent-5"), icon: "●" } : null))
  .register("group", (ref) => (ref.type === "group" ? { colour: tok("muted"), icon: "◌" } : null))
  .register("area", (ref, card) => (ref.type === "entity" && /^(system|repository|cluster|area|zone|layer|domain|folder)$/.test(card.kind) ? { colour: tok("accent-1"), icon: "▦" } : null))
  .register("part", () => ({ colour: tok("accent-3"), icon: "▣" }));

export function familyOf(ref: DataRef, card: Card): CardFamily {
  if (card.family) return card.family;
  for (const [, find] of cardFamilies.entries()) {
    const found = find(ref, card);
    if (found) return found;
  }
  return { colour: tok("muted"), icon: "•" };
}

/** A little picture of a drawing channel, by the word the describers print before " · ". 12 by 12, in currentColor. */
export const channelGlyphs = new Registry<string>("channel glyph");
const svg = (body: string) => `<svg class="glyph" viewBox="0 0 12 12" aria-hidden="true">${body}</svg>`;
channelGlyphs
  .register("Height", svg('<rect x="4" y="1" width="4" height="10" rx="1" fill="currentColor"/>'))
  .register("Colour", svg('<circle cx="6" cy="6" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="6" cy="6" r="2" fill="currentColor"/>'))
  .register("Thickness", svg('<rect x="1" y="2" width="10" height="2" fill="currentColor"/><rect x="1" y="5" width="10" height="2" fill="currentColor"/><rect x="1" y="8" width="10" height="2" fill="currentColor"/>'))
  .register("Front edge", svg('<rect x="1" y="7" width="10" height="3" fill="currentColor"/><rect x="2" y="3" width="1.5" height="4" fill="currentColor"/><rect x="5.2" y="3" width="1.5" height="4" fill="currentColor"/><rect x="8.5" y="3" width="1.5" height="4" fill="currentColor"/>'))
  .register("Width", svg('<rect x="1" y="4" width="10" height="4" rx="1" fill="currentColor"/>'))
  .register("Base", svg('<rect x="1" y="8" width="10" height="3" fill="currentColor"/><rect x="3" y="3" width="6" height="5" fill="none" stroke="currentColor"/>'))
  .register("Depth", svg('<path d="M2 9l4-6 4 6z" fill="none" stroke="currentColor" stroke-width="1.4"/>'))
  .register("Studs", svg('<circle cx="3" cy="6" r="1.6" fill="currentColor"/><circle cx="6" cy="6" r="1.6" fill="currentColor"/><circle cx="9" cy="6" r="1.6" fill="currentColor"/>'))
  .register("Crates", svg('<rect x="2" y="3" width="8" height="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2 6h8" stroke="currentColor"/>'))
  .register("See-through", svg('<rect x="2" y="2" width="8" height="8" fill="none" stroke="currentColor" stroke-dasharray="2 1.5"/>'))
  .register("Size", svg('<rect x="2" y="2" width="8" height="8" rx="1" fill="currentColor"/>'))
  .register("Lamps", svg('<circle cx="6" cy="6" r="3.5" fill="currentColor"/>'))
  .register("Sparks", svg('<path d="M6 1l1.2 3.8L11 6 7.2 7.2 6 11 4.8 7.2 1 6l3.8-1.2z" fill="currentColor"/>'))
  .register("Loads and speed", svg('<path d="M1 6h8M6 3l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.5"/>'));

/** "Height · Lines of code" → the channel and the measure. A label without a known channel is all measure. */
export function splitLabel(label: string): { channel: string | null; measure: string } {
  const at = label.indexOf(" · ");
  if (at < 0) return { channel: null, measure: label };
  const channel = label.slice(0, at);
  return channelGlyphs.has(channel) ? { channel, measure: label.slice(at + 3) } : { channel: null, measure: label };
}

/** A value short and numeric enough to stand as a tile: "5,388 lines", "19.0", "4 (3 public)", "1.1/s", "9.1%". */
export function isTileValue(value: string): boolean {
  return value.length <= 16 && /^[-+]?[\d.,]+\s?(%|\/s|\/min|\/h|ms|s|lines?|GB|MB|KB|a second|source pointers?)?(\s\(.*\))?$/.test(value);
}

/** At most this many facts become tiles; the rest stay rows. */
export const TILES = 3;

/**
 * The card's warnings, said once in a strip under its head: what the describer gave, and two read
 * from the facts so every describer gets them, a link or note nobody cited and something failing.
 * Returns the facts that are left once a warning has taken their place.
 */
export function noticesOf(card: Card): { notices: Notice[]; rows: NonNullable<Card["rows"]> } {
  const notices = [...(card.notices ?? [])];
  const rows: NonNullable<Card["rows"]> = [];
  for (const row of card.rows ?? []) {
    if (/\binferred\b/.test(row.value)) {
      if (!notices.some((n) => n.id === "inferred")) notices.push({ id: "inferred", text: "No source cited: this is inferred", tone: "info" });
      continue;
    }
    const failing = /failing/i.test(row.label) ? parseFloat(row.value) : NaN;
    if (failing >= 5 && !notices.some((n) => n.id === "failing")) notices.push({ id: "failing", text: `Failing: ${row.value} of requests`, tone: "bad" });
    rows.push(row);
  }
  return { notices, rows };
}
