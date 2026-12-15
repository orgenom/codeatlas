# Phase 7: Join

Goal: what holds the codebases together. Skip this phase when there is one codebase.

Run `{{cli}} outline <work>` to see every id each codebase produced. Use those ids. Do not invent new entities for things that already exist on the other side.

## Steps

1. **Cross-codebase links.** For each "talks to something outside" that a codebase reported:
   - If the other end is another codebase here, the link should currently point at that codebase's repository entity. Repoint it: edit its `to` in the fragment that holds it so it names the other side's `interface` (or whatever precisely receives it). If a reported contact has no link yet, create it. Evidence comes from the calling side: the client code, the base address, the configuration key.
   - **Contracts.** If one codebase publishes a contract (an OpenAPI file, a schema, a shared package) and others generate code or clients from it, this is the spine of the system. One `artifact`, `publishes` from its owner, `consumes` from each user, `generates` to each generated folder.
   - **Shared stores and services.** If two codebases named the same database or outside service separately, keep one, under the system entity, with an id that starts with the system's id (`shop/outside/stripe`), and keep its canonical `attrs.engine` / `attrs.family` or `attrs.provider`. Fragments cannot delete, so do it by editing: remove the duplicate entities from the fragments that define them, move their notes to the one you keep, and replace the old ids everywhere they are used (links, groups, flow steps). A script is safer than hand edits. Run `{{cli}} assemble` afterwards: a missed reference is an error that names itself.
   - **A contract and its pinned copies** are one `artifact`, owned by the publisher. Give it a `source` reference for each copy (one per codebase), so every copy stays covered.

2. **System entities.** Complete the `system` entity from phase 1 with a summary and a `how` note saying what joins the parts. Outside services used by more than one codebase go under the system, in a `cluster` if there are more than a few.

3. **System groups.** Hosts, networks and containers that hold parts of several codebases. A `domain` for a feature that crosses codebases. Where two codebases each made a group for the same machine or network, keep one and add the other's members to it. Ids start with the kind and the system: `host/shop-dev`.

4. **System flows.** The most valuable flows cross a boundary. For each flow that stopped at the edge of one codebase and continues in another, write it as one flow, start to finish, here: remove the two halves from their fragments if the whole replaces them. Add the flows nobody inside a single codebase could see: a contract change that ripples to every consumer, a release that ends as a download on the site.

   Every boundary between codebases should be crossed by at least one flow. A flow is a straight line, so when one event fans out to several codebases, either visit them in turn in one flow or write one flow per branch.

5. **Importance.** Set `layout.importance` to 1 on the handful of things that define the system: the contract, the main entry points, the shared store.

Write `80-system.links.json`, `80-system.groups.json`, `80-system.flows.json` and add to `05-system.json`.

## Done when

No codebase is an island, the contract (if any) is one entity that both sides link to, and at least one flow crosses each boundary.
