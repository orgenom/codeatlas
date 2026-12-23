// Team knowledge in the viewer. Importing this module registers it all:
//
//   owners      the Team facet, `owner:` in the filter, the answer card (panel.ts)
//   homes       where things go: a layer and a panel section (homes.ts)
//   words       the team's terms in the panel and as plain labels (terms.ts)
//   decisions   why it is built this way: a layer and a panel section (decisions.ts)
//   viewpoints  what Data and Design colour by (viewpointFacets.ts)
//   stage       and sensitivity, as facets and filter keys (facet.ts)
//   assets      unused files on asset shelves (assets.ts)
//   ask         questions typed into Find, answered (ask.ts, answer.ts)
//   roles       role lenses and their questions (lens.ts)
//   site        a published site's freshness (site.ts)
import type { Api } from "../ui/api";
import "./facet";
import "./viewpointFacets";
import "./panel";
import "./terms";
import "./homes";
import "./decisions";
import "./assets";
import "./answer";
import { useTags } from "./facet";
import { mountRoles, type LinkRole } from "./lens";
import { mountSite } from "./site";
import "./team.css";
export { ownersOf, sourcesRootedAt, teams, unowned } from "./model";
export { knowledge } from "./knowledge";
export { answer } from "./ask";
export { applyLens, lensesOf } from "./lens";

/** Once an atlas is on screen: the site notice, the vocabulary's tags, and the reader's role. */
export function mountTeam(root: HTMLElement, api: Api, link: LinkRole): void {
  useTags(api.vocab.tags());
  mountSite(root, api);
  mountRoles(api, root, link);
}
