// Team knowledge beyond owners: homes, words, decisions, guides, role lenses and
// questions typed into Find. The ask grammar is the same as `codeatlas ask`; the
// questions here are the ones tests/test_team_knowledge.py asks.
import { describe, expect, it } from "vitest";
import "../src/layout/strategies";
import { compose } from "../src/view/compose";
import { matchFilter } from "../src/view/filter";
import { facet } from "../src/view/facets";
import { decodeView, encodeView } from "../src/view/url";
import { initialState } from "../src/view/state";
import { defaultOpen } from "../src/view/visible";
import { guidesOf } from "../src/story/model";
import "../src/team";
import { answer, isQuestion, parse } from "../src/team/ask";
import { decisionsFor, homesIn, knowledge } from "../src/team/knowledge";
import { fillQuestion, knowLenses, lensesOf } from "../src/team/lens";
import { plainName } from "../src/team/terms";
import { whyText } from "../src/team/homes";
import { Vocab } from "../src/vocab/vocab";
import { tinyWorld } from "./helpers";

const world = tinyWorld();

describe("team knowledge from the atlas", () => {
  it("reads homes with their place, measured health and status", () => {
    const k = knowledge(world);
    const icon = k.homes.find((h) => h.id === "icon")!;
    expect(icon).toMatchObject({ where: "app/static/icons/", entity: "todo/server/icons", status: "agreed" });
    expect(icon.health).toMatchObject({ files: 3, follow: 3 });
    expect(homesIn(world, "todo").map((h) => h.id)).toEqual(expect.arrayContaining(["icon", "test"]));
    expect(homesIn(world, "todo/server/mailer")).toEqual([]);
  });

  it("finds the decisions that shaped a thing, its own and those of what holds it", () => {
    const own = decisionsFor(world, "todo/db");
    expect(own.map((d) => d.decision.id)).toEqual(["tinytodo/adr-0001"]);
    expect(own[0]!.inherited).toBeNull();
    expect([...matchFilter(world, 'decision="tinytodo/adr-0001"')!]).toEqual(expect.arrayContaining(["todo/db", "todo/server/store"]));
  });

  it("maps the team's words to the code and uses them as plain names", () => {
    expect(plainName(world, "todo/server/mailer")).toBe("Reminder");
    expect(matchFilter(world, "term=Reminder")!.has("todo/server/mailer")).toBe(true);
  });

  it("offers stage and sensitivity as facets", () => {
    expect(facet(world, "stage")!.value(world.entities.get("todo/server/audit")!, world)).toBe("experimental");
    const sensitivity = facet(world, "sensitivity")!;
    expect(sensitivity.value(world.entities.get("todo/db/todo")!, world)).toBe("user-text");
    // What holds sensitive data handles it too.
    expect(sensitivity.value(world.entities.get("todo/db")!, world)).toBe("user-text");
    expect(sensitivity.value(world.entities.get("todo/server/mailer")!, world)).toBeNull();
  });

  it("says why a file breaks a home in words", () => {
    expect(whyText("size 20 KB > 8 KB")).toBe("too big (20 KB > 8 KB)");
    expect(whyText("name")).toBe("named differently");
  });
});

describe("questions, as codeatlas ask answers them", () => {
  it.each([
    ["Where does a new icon go?", "go", "icon"],
    ["who owns the mailer", "who", "mailer"],
    ["What uses the store?", "uses", "store"],
    ["How do I add an icon?", "add", "icon"],
    ["How do I run it?", "run", ""],
    ["What does Reminder mean?", "means", "Reminder"],
    ["Where is the mailer?", "where", "mailer"],
    ["How does the mailer work?", "how", "mailer"],
    ["What breaks if the store goes down?", "breaks", "store"],
    ["impact of the store", "breaks", "store"],
    ["What does the mailer use?", "needs", "mailer"],
  ])("reads %s by its shape", (question, shape, subject) => {
    expect(parse(question)).toEqual({ shape, subject });
    expect(isQuestion(question)).toBe(true);
  });

  it("tells a question from a name or a filter", () => {
    expect(isQuestion("mailer")).toBe(false);
    expect(isQuestion("kind:module")).toBe(false);
  });

  it("answers with a place, a person and a next step", () => {
    const go = answer(world, "Where does a new icon go?");
    expect(go).toMatchObject({ found: true, path: "app/static/icons/", home: "icon", guide: "add-icon", nameIt: "icon_{name}.svg, at most 8 KB" });
    expect(go.ask).toEqual(["Core, #todo-core"]);
    expect(answer(world, "Who owns the mailer?").ask).toEqual(["Notifications, #todo-notify"]);
    expect(answer(world, "What uses the store?").entity).toBe("todo/server/store");
    expect(answer(world, "What does Reminder mean?").entity).toBe("todo/server/mailer");
    expect(answer(world, "How do I add an icon?").then).toHaveLength(2);
    expect(answer(world, "How do I run it?").then.some((t) => t.includes("pytest"))).toBe(true);
    expect(answer(world, "Where does a new spaceship go?").found).toBe(false);
  });

  it("names a team once when its contact is its name (CODEOWNERS handles)", () => {
    const named = tinyWorld();
    const notify = named.root!.atlas.teams!.find((t) => t.id === "notify")!;
    notify.contact = notify.name;
    expect(answer(named, "Who owns the mailer?").ask).toEqual(["Notifications"]);
  });
});

describe("role lenses", () => {
  const api = { vocab: Vocab.core(), world };

  it("offers the seven pack viewpoints and the atlas's own, built on one", () => {
    const lenses = lensesOf(api);
    for (const id of ["newcomer", "programmer", "designer", "qa", "ops", "security", "data"]) expect(lenses.has(id)).toBe(true);
    expect(lenses.has("artist")).toBe(false);
    const own = lenses.get("mail-on-call")!;
    expect(own.from).toBe("ops");
    expect(own.colour).toBe(lenses.get("ops")!.colour); // taken from the lens it starts from
    expect(own.filter).toBe("owner:Notifications"); // its own
  });

  it("fills a question's gap from the atlas, so a click gives a real answer", () => {
    expect(fillQuestion(world, "Where does … go?")).toBe("Where does icon go?");
    expect(fillQuestion(world, "What does … mean?")).toBe("What does Reminder mean?");
    expect(answer(world, fillQuestion(world, "Where does … go?")).found).toBe(true);
    // The other samples are about a part worth asking about, so none of them comes up empty.
    for (const q of [...lensesOf(api).values()].flatMap((l) => l.questions ?? [])) expect(answer(world, fillQuestion(world, q)).found, fillQuestion(world, q)).toBe(true);
  });

  it("carries the role in a shared link", () => {
    const state = initialState({ role: "designer" });
    expect(decodeView(encodeView(state, { open: new Set() })).role).toBe("designer");
  });

  it("puts the team's word on the map under a plain-labels lens", () => {
    knowLenses(api);
    const open = new Set([...defaultOpen(world), ...world.ancestors("todo/server/mailer")]);
    const names = (role: string | null) =>
      new Map(compose(world, initialState({ open, role }), { seed: 7, pinned: new Map() }).nodes.map((n) => [n.id, n.name]));
    expect(names("newcomer").get("todo/server/mailer")).toBe("Reminder"); // newcomer: plain labels
    expect(names("ops").get("todo/server/mailer")).toBe("mailer.py"); // ops: code labels
    expect(names(null).get("todo/server/mailer")).toBe("mailer.py");
  });
});

describe("guides in the Stories dock", () => {
  it("walks tours and recipes as stories of moments at the places they name", () => {
    const guides = guidesOf(world);
    const recipe = guides.find((g) => g.id === "guide:add-icon")!;
    expect(recipe.guide).toBe("recipe");
    expect(recipe.beats.every((b) => b.kind === "moment")).toBe(true);
    const [first, second] = recipe.beats as Extract<(typeof recipe.beats)[number], { kind: "moment" }>[];
    expect(first!.edit).toBe(true);
    expect(first!.at).toBe("todo/server/icons"); // the home's place
    expect(second!.show?.path).toBe("app/api.py");
    expect(second!.show?.lines).toBeDefined(); // cited by quote when the atlas was made
    const tour = guides.find((g) => g.guide === "tour")!;
    expect(tour.beats.length).toBeGreaterThan(0);
  });
});
