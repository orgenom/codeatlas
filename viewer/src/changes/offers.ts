// What there is to compare, asked for once a map is open and again when the reader comes back
// to the page, because that is when the code has usually moved.
import type { World } from "../atlas/world";
import type { Api } from "../ui/api";
import type { Offers } from "./model";

const known = new WeakMap<World, Offers>();

export const offersOf = (api: Pick<Api, "world">): Offers | null => known.get(api.world) ?? null;

/** Ask the host. A server that cannot say is the same as one with nothing to offer. */
export async function askOffers(api: Api): Promise<Offers | null> {
  const offers = (await api.host.changes?.offers().catch(() => null)) ?? null;
  if (offers) known.set(api.world, offers);
  return offers;
}
