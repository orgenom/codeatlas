// Putting a change on the map and taking it off again: the parts take its colours, and the
// panel beside the map lists it.
import type { Api } from "../ui/api";
import { CHANGE, paint } from "./facet";
import { changesOn, setChanges, type ChangeSet } from "./model";

const listeners = new Set<() => void>();
/** The colour before the change was shown, to go back to. */
let before = "atlas";

/** Runs whenever the change on the map is another one, or none. */
export function onChanges(run: () => void): () => void {
  listeners.add(run);
  return () => listeners.delete(run);
}

export function showChanges(api: Api, set: ChangeSet): void {
  const { world, store } = api;
  if (store.state.colorBy !== CHANGE) before = store.state.colorBy;
  setChanges(world, set);
  paint(world);
  redraw(api, CHANGE);
}

export function hideChanges(api: Api): void {
  if (!changesOn(api.world)) return;
  setChanges(api.world, null);
  api.highlight(null);
  // A colour picked since is the reader's own.
  const { colorBy } = api.store.state;
  redraw(api, colorBy === CHANGE ? before : colorBy);
}

function redraw(api: Api, colorBy: string): void {
  // The same colour with other values behind it is no change of state, so say that it is one.
  if (api.store.state.colorBy === colorBy) api.store.set({ colorBy: "atlas" });
  api.store.flush();
  api.store.set({ colorBy });
  api.store.flush();
  for (const run of [...listeners]) run();
}

/** Fetch a comparison. Says why in a message, and gives null, when there is nothing to show. */
export async function findChanges(api: Api, spec: string): Promise<ChangeSet | null> {
  try {
    const set = await api.host.changes!.of(spec);
    if (set.parts.length || set.unmapped.length) return set;
    api.notify(`${set.title}.${set.left_out ? " Only files the map leaves out changed." : ""}`);
  } catch (error) {
    api.notify(error instanceof Error ? error.message : String(error));
  }
  return null;
}

/** Fetch a comparison and show it. */
export async function openChanges(api: Api, spec: string): Promise<boolean> {
  const set = await findChanges(api, spec);
  if (set) showChanges(api, set);
  return set !== null;
}
