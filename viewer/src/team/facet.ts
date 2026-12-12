// The team as a facet: Colour → Team, and `owner:<team>` / `owner:nobody` in the filter bar.
import { facets } from "../view/facets";
import { hasTeams, ownersOf, unowned } from "./model";

export const NOBODY = "nobody";

facets.register("owner", {
  label: "Team",
  kind: "category",
  meaning: "The team that looks after most of it, from CODEOWNERS and the team file.",
  value(entity, world) {
    if (!hasTeams(world)) return null;
    const first = ownersOf(entity, world)[0];
    if (first) return first.team.name;
    return unowned(entity, world) ? NOBODY : null;
  },
});
