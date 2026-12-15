// The tuner's picks survive a reload: what differs from what ships is kept in the browser, keyed by the page's
// version, and put back on the frame when it opens. A row that no longer exists, or a value a row no longer
// offers, is dropped on reading, so an old entry cannot set something the page does not show.
import { optionsOf, ROWS, same, type Row, type Value } from "./rows";

/** Bump when the meaning of saved picks changes: older entries are then left alone. */
export const PAGE_VERSION = 1;
export const PICKS_KEY = `codeatlas.tuner.picks.v${PAGE_VERSION}`;
export const UI_KEY = `codeatlas.tuner.ui.v${PAGE_VERSION}`;

/** By row id (`<knob>.<field>`): the value the tuner holds where it differs from the shipped pick. */
export type Picks = Record<string, Value>;

/** The part of `localStorage` used here, so tests can hand in a plain object. */
export interface KeyValue {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function acceptable(row: Row, value: unknown): value is Value {
  if (row.kind === "boolean") return typeof value === "boolean";
  if (row.kind === "number" || row.kind === "range") {
    if (typeof value !== "number" || !Number.isFinite(value)) return false;
    return value >= (row.min ?? -Infinity) && value <= (row.max ?? Infinity);
  }
  return optionsOf(row).some((c) => same(c.value, value));
}

/** Only what differs from the shipped picks, and only for rows that exist. */
export function differences(values: (row: Row) => unknown, rows: Row[] = ROWS): Picks {
  const out: Picks = {};
  for (const row of rows) {
    const value = values(row);
    if (value !== undefined && !same(value, row.picked) && acceptable(row, value)) out[row.id] = value;
  }
  return out;
}

export function readPicks(store: KeyValue | null, rows: Row[] = ROWS): Picks {
  if (!store) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(store.getItem(PICKS_KEY) ?? "{}");
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const byId = new Map(rows.map((row) => [row.id, row]));
  const out: Picks = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const row = byId.get(id);
    if (row && acceptable(row, value) && !same(value, row.picked)) out[id] = value;
  }
  return out;
}

export function writePicks(store: KeyValue | null, picks: Picks): void {
  if (!store) return;
  try {
    if (Object.keys(picks).length) store.setItem(PICKS_KEY, JSON.stringify(picks));
    else store.removeItem(PICKS_KEY);
  } catch {
    // A full or switched-off storage: the picks still hold for this visit.
  }
}

/** The page's own state (collapsed groups, the filter): kept the same way, never sent anywhere. */
export interface PageState {
  collapsed: string[];
  changedOnly: boolean;
}

export function readPage(store: KeyValue | null): PageState {
  const fallback: PageState = { collapsed: [], changedOnly: false };
  if (!store) return fallback;
  try {
    const raw = JSON.parse(store.getItem(UI_KEY) ?? "{}") as Partial<PageState>;
    return { collapsed: Array.isArray(raw.collapsed) ? raw.collapsed.filter((x) => typeof x === "string") : [], changedOnly: raw.changedOnly === true };
  } catch {
    return fallback;
  }
}

export function writePage(store: KeyValue | null, state: PageState): void {
  try {
    store?.setItem(UI_KEY, JSON.stringify(state));
  } catch {
    // As above.
  }
}

/** The browser's storage, or null where it is switched off. */
export function browserStore(): KeyValue | null {
  try {
    const store = window.localStorage;
    store.getItem(PICKS_KEY);
    return store;
  } catch {
    return null;
  }
}
