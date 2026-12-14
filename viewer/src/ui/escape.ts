// Esc puts away what is on top, one thing per press (Chris: hiding an overlay is as
// easy as bringing it up).
//
// Everything that can be opened over or beside the map registers here: the card and
// the menu, the bar's trays, the big mini-map, the Stories dock, the outline, the
// matrix, the timeline, the details panel. Each press closes the topmost one that is
// open and nothing else:
//
//   popup  a menu, a card, the big mini-map: brought up by one press, gone by the next
//   tray   a tray or note opened from the bar (Find, Show, Settings, Help, roles, Live)
//   dock   a panel kept beside the map (Stories, details, outline, matrix, timeline)
//
// Within a layer the one opened last goes first. Only when nothing here is open does
// Esc reach the map itself (app.ts): out of an opened part, then the selection, the
// flow, the trace and the filter.
//
// A plugin registers its own overlays the same way (`viewer.onEscape`).

export type EscapeLayer = "popup" | "tray" | "dock";

export interface Closable {
  /** For tests and debugging: which overlay this is. */
  name: string;
  layer: EscapeLayer;
  isOpen(): boolean;
  close(): void;
  /**
   * The element that shows it. Watched, so that within a layer the one opened last
   * goes first; without one, the one registered last does.
   */
  el?: HTMLElement;
}

const RANK: Record<EscapeLayer, number> = { popup: 0, tray: 1, dock: 2 };

interface Entry {
  closable: Closable;
  /** When it was last seen opening: a counter, not a time. */
  opened: number;
  order: number;
  watch: MutationObserver | null;
}

const entries: Entry[] = [];
let clock = 0;
let order = 0;

/**
 * The one Esc closes now: the lowest layer first, and within a layer the one opened last.
 * Pure, for tests: `opened` and `order` come from the registry.
 */
export function topmost<T extends { layer: EscapeLayer; open: boolean; opened: number; order: number }>(items: readonly T[]): T | null {
  let best: T | null = null;
  for (const item of items) {
    if (!item.open) continue;
    if (
      !best ||
      RANK[item.layer] < RANK[best.layer] ||
      (RANK[item.layer] === RANK[best.layer] && (item.opened > best.opened || (item.opened === best.opened && item.order > best.order)))
    )
      best = item;
  }
  return best;
}

/** What is open now, in the order Esc would close it. For the debug hook and tests. */
export function openOverlays(): string[] {
  const items = entries.map((e) => ({ ...e, layer: e.closable.layer, open: safeOpen(e.closable) }));
  const out: string[] = [];
  for (;;) {
    const top = topmost(items);
    if (!top) return out;
    out.push(top.closable.name);
    top.open = false;
  }
}

function safeOpen(closable: Closable): boolean {
  try {
    return closable.isOpen();
  } catch {
    return false;
  }
}

const typing = (el: Element | null): el is HTMLElement =>
  !!el && (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || (el as HTMLElement).isContentEditable);

/**
 * Close the topmost open overlay. True if something was closed.
 * In a text box, a popup or tray closes with it (Find's results go with the Find box),
 * but a dock does not: the first Esc only leaves the box, so typing never closes Stories.
 */
export function escape(): boolean {
  const focus = typeof document === "undefined" ? null : document.activeElement;
  const items = entries.map((e) => ({ ...e, layer: e.closable.layer, open: safeOpen(e.closable) }));
  const top = topmost(items);
  if (typing(focus) && (!top || top.layer === "dock")) {
    focus.blur();
    return true;
  }
  if (!top) return false;
  top.closable.close();
  if (typing(focus)) focus.blur();
  return true;
}

let bound = false;
function bind(): void {
  if (bound || typeof window === "undefined") return;
  bound = true;
  // Capture, so this runs before anything else that listens for Esc, and stops it when it closed something.
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.metaKey || event.ctrlKey || event.altKey) return;
      if (!escape()) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    },
    true,
  );
}

/** Let Esc close an overlay. Returns a function that takes it off again (when the overlay is destroyed). */
export function onEscape(closable: Closable): () => void {
  bind();
  const entry: Entry = { closable, opened: 0, order: ++order, watch: null };
  let was = safeOpen(closable);
  if (was) entry.opened = ++clock;
  if (closable.el && typeof MutationObserver !== "undefined") {
    entry.watch = new MutationObserver(() => {
      const now = safeOpen(closable);
      if (now && !was) entry.opened = ++clock;
      was = now;
    });
    entry.watch.observe(closable.el, { attributes: true, attributeFilter: ["hidden", "class"] });
  }
  entries.push(entry);
  return () => {
    entry.watch?.disconnect();
    const i = entries.indexOf(entry);
    if (i >= 0) entries.splice(i, 1);
  };
}
