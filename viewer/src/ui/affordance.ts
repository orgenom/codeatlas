// What a click will do, said before the click (opening-up study, round 14).
//
// Every spot the pointer can be over gets one answer: does a click there do
// something new, and if so, what. The pointer is a hand only where it does
// (pick 3B), the spot gets its own outline and a chip at the pointer names the
// verb (pick 1C). A spot that only re-selects what is already selected is
// plain: an arrow, no outline, no chip.
//
// The verb comes from the spot's describer (`Describer.verb`), so a plugin that
// draws a new kind of spot says what its click does the same way the core does.
// While a part is opened (X-rayed), its own spots answer for themselves and
// everything else is a neighbour, whose click first puts the part back (pick 8B).
import type { DataRef } from "../scene/dataref";
import type { Api } from "./api";
import { describer } from "./describe";

export interface Affordance {
  /** A click here does something new. */
  acts: boolean;
  /** The chip at the pointer: "Click · read the note". Null for none (a part's name pin already says enough). */
  verb: string | null;
}

const NOTHING: Affordance = { acts: false, verb: null };

const nameOf = (api: Api, id: string) => api.world.entities.get(id)?.raw.name ?? id;

/** The far end of a link, seen from `id`. */
export function farEnd(api: Api, key: string, id: string): string | null {
  const bundle = api.frame()?.bundles.find((b) => b.key === key);
  if (!bundle) return null;
  if (bundle.a === id || api.world.isAncestor(id, bundle.a)) return bundle.b;
  if (bundle.b === id || api.world.isAncestor(id, bundle.b)) return bundle.a;
  return null;
}

/**
 * Whether a spot belongs to the opened part: its own die, plate, notes, symbols
 * and close tab, the parts stacked inside it, and its links (the gold pads and
 * the traces they lead to).
 */
export function insideXray(ref: DataRef, api: Api): boolean {
  const xray = api.store.state.xray;
  if (!xray) return false;
  if (ref.type === "file" || ref.type === "symbol") return ref.id === xray;
  if (ref.type === "entity") return ref.id === xray || (ref.part === "floor" && api.world.isAncestor(xray, ref.id));
  if (ref.type === "edge") return farEnd(api, ref.id, xray) !== null;
  return false;
}

/** The floor of an open container on the map, not a tile inside an opened part: the ground things stand on. */
export function isGround(ref: DataRef, api: Api): boolean {
  return ref.type === "entity" && ref.part === "floor" && !insideXray(ref, api);
}

export function affordance(ref: DataRef | null, api: Api): Affordance {
  if (!ref) return NOTHING;
  const state = api.store.state;
  const xray = state.xray;
  // While a part is open the ground is bare map: a click there only puts away what is showing (pick 9B).
  if (xray && isGround(ref, api)) return NOTHING;
  if (xray && !insideXray(ref, api)) {
    // A neighbour is glass while a part is open: a click puts the part back first (pick 8B).
    const id = ref.type === "entity" || ref.type === "start" ? ref.id : null;
    return { acts: true, verb: id ? `Click · put ${nameOf(api, xray)} back and pick ${nameOf(api, id)}` : `Click · put ${nameOf(api, xray)} back first` };
  }
  const own = describer(ref)?.verb?.(ref, api);
  if (own !== undefined) return own === null ? NOTHING : { acts: true, verb: own };
  // A part's own body, or an open container's floor: new only when it is not already the selection.
  if (ref.type === "entity" && ["body", "floor"].includes(ref.part ?? "body")) {
    const selected = state.selection?.type === "entity" && state.selection.id === ref.id;
    return selected || ref.id === xray ? NOTHING : { acts: true, verb: null };
  }
  return { acts: true, verb: null };
}
