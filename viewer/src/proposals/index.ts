// Registers the candidate builders. Adding a proposal is a shape file and an
// entry in proposals/proposals.json, a builder file here, and one line below.
import { proposals } from "./registry";
import { builder as beaconAntenna } from "./builders/beacon--antenna";
import { builder as beaconLighthouse } from "./builders/beacon--lighthouse";
import { builder as drumGrooved } from "./builders/drum--grooved";
import { builder as drumPlatters } from "./builders/drum--platters";
import { builder as gatePortal } from "./builders/gate--portal";
import { builder as orbCloud } from "./builders/orb--cloud";
import { builder as orbFaceted } from "./builders/orb--faceted";

proposals
  .register("drum--grooved", drumGrooved)
  .register("drum--platters", drumPlatters)
  .register("orb--faceted", orbFaceted)
  .register("orb--cloud", orbCloud)
  .register("beacon--lighthouse", beaconLighthouse)
  .register("beacon--antenna", beaconAntenna)
  .register("gate--portal", gatePortal);

export { proposals, staged, type ProposalInfo } from "./registry";
