// "Responsibility, not surveillance": a fact whose values are people (a main author, a committer) is never
// offered to colour, size or filter the map. Teams and counts are. `codeatlas history` writes the main author
// as a word fact named `owner`, labelled "Main author"; only the Team facet (team/facet.ts) may answer to `owner`.
import { describe, expect, it } from "vitest";
import type { Overlay } from "../src/atlas/world";
import { facet, facetNames } from "../src/view/facets";
import { matchFilter } from "../src/view/filter";
import { tinyWorld } from "./helpers";

function withFacts() {
  const world = tinyWorld();
  world.applyOverlay({
    overlay_version: "0.2.0",
    fact_defs: {
      owner: { label: "Main author", source: "git", description: "Who made most of the commits." },
      top_committer: { label: "Busiest committer" },
      tier: { label: "Service tier" },
    },
    entities: {
      "todo/server/api": { facts: { owner: "Ada Lovelace", top_committer: "ada@example.invalid", tier: "gold" }, metrics: { authors: 3 } },
      "todo/server/mailer": { facts: { owner: "Alan Turing", email: "alan@example.invalid", tier: "silver" }, metrics: { authors: 1 } },
    },
  } as unknown as Overlay);
  return world;
}

describe("person-valued facts", () => {
  it("are not offered under Colour, Height or Base", () => {
    const names = facetNames(withFacts());
    expect(names).toContain("tier");
    expect(names).toContain("authors"); // a count of people is fine
    for (const person of ["owner", "top_committer", "email"]) expect(names).not.toContain(person);
  });

  it("cannot colour or filter the map even when named by hand (a link, a typed filter)", () => {
    const world = withFacts();
    expect(facet(world, "top_committer")).toBeNull();
    expect(facet(world, "email")).toBeNull();
    expect(facet(world, "owner")).toBeNull(); // no Team facet registered in this file
    expect(facet(world, "tier")?.kind).toBe("category");
    expect(matchFilter(world, "tier=gold")?.has("todo/server/api")).toBe(true);
    expect(matchFilter(world, "top_committer=ada@example.invalid")?.size ?? 0).toBe(0);
  });
});
