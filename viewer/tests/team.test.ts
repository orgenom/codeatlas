// Team knowledge in the viewer: owners, the Team facet and filter, the run-it card source.
import { describe, expect, it } from "vitest";
import { matchFilter } from "../src/view/filter";
import { encode, facet } from "../src/view/facets";
import "../src/team/facet";
import { orderedCommands, ownersOf, sourcesRootedAt, teams, unowned } from "../src/team/model";
import { Registry } from "../src/registry";
import { atlas, ctx, tinyWorld } from "./helpers";
import { World } from "../src/atlas/world";

describe("team knowledge", () => {
  const world = tinyWorld();
  const entity = (id: string) => world.entities.get(id)!;

  it("reads teams and owners as the atlas wrote them, named and largest share first", () => {
    expect([...teams(world).keys()]).toContain("notify");
    const root = ownersOf(entity("todo"), world);
    expect(root[0]!.team.name).toBe("Core");
    expect(root.map((o) => o.share)).toEqual([...root.map((o) => o.share)].sort((a, b) => b - a));
    expect(ownersOf(entity("todo/server/mailer"), world)[0]).toMatchObject({ share: 1, origin: "codeowners" });
    expect(ownersOf(entity("todo/client"), world)[0]!.origin).toBe("team-file");
  });

  it("knows what has code but no owner", () => {
    expect(unowned(entity("todo/server/models"), world)).toBe(true);
    expect(unowned(entity("todo/outside"), world)).toBe(false); // no code, nothing to own
  });

  it("filters by owner, including nobody", () => {
    expect([...matchFilter(world, "owner=Notifications")!]).toEqual(["todo/server/mailer"]);
    expect(matchFilter(world, 'owner="API guild"')!.has("todo/client")).toBe(true);
    expect([...matchFilter(world, "owner:nobody")!]).toEqual(["todo/server/models"]);
  });

  it("colours by team with a legend that names each team", () => {
    expect(facet(world, "owner")?.kind).toBe("category");
    const enc = encode(world, { colorBy: "owner", sizeBy: "atlas", baseBy: "atlas" });
    expect(enc.legend?.kind).toBe("category");
    const names = enc.legend?.kind === "category" ? enc.legend.entries.map((e) => e.value) : [];
    expect(names).toEqual(expect.arrayContaining(["Core", "Notifications", "nobody"]));
  });

  it("colours a container no one is named for by the team with the largest share inside it", () => {
    const doc = atlas("examples/tiny/tiny.atlas.json");
    // A grouping with no code of its own (an area the explorer made): no owners, no source.
    for (const e of doc.entities) if (e.id === "todo/server" || e.id === "todo/server/app") delete e.owners, delete e.source;
    const w = new World(ctx);
    w.addDoc(doc);
    const team = (id: string) => facet(w, "owner")!.value(w.entities.get(id)!, w);
    expect(team("todo/server/tests")).toBe("@tinytodo/qa"); // its own (a team the file does not describe, named by its id)
    expect(team("todo/server/app")).toBe("Core"); // rolled up from what is inside
    expect(team("todo/server")).toBe("Core");
    expect(team("todo/outside")).toBeNull(); // nothing inside has code to own
    // The filter still asks about the thing itself.
    expect(matchFilter(w, "owner=Core")!.has("todo/server")).toBe(false);
  });

  it("finds the run-it card on the entity that stands for a whole source, in newcomer order", () => {
    const [source] = sourcesRootedAt(entity("todo/server"), world);
    expect(source?.id).toBe("tinytodo");
    expect(orderedCommands(source!).map((c) => c.does)).toEqual(["setup", "test", "run"]);
    expect(sourcesRootedAt(entity("todo/server/mailer"), world)).toEqual([]);
    expect(sourcesRootedAt(entity("todo"), world)).toEqual([]); // the repository inside has the card
  });

  it("places a registry item after another", () => {
    const r = new Registry<number>("n").register("a", 1).register("b", 2).registerAfter("a", "x", 9);
    expect(r.names()).toEqual(["a", "x", "b"]);
    expect(r.registerAfter("missing", "y", 3).names()).toEqual(["a", "x", "b", "y"]);
  });
});
