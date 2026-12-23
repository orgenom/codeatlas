// The Find box and `codeatlas ask` answer alike. The fixture is what the command says (scripts/ask_fixture.py,
// written by `npm run gen`), so when this fails one side changed its rules: change the other to match.
import { describe, expect, it } from "vitest";
import { World } from "../src/atlas/world";
import { answer, type Answer } from "../src/team/ask";
import { atlas, ctx, readJson } from "./helpers";

type Said = Record<string, unknown> & { asked: string; shape: string };

/** An answer as the command writes it: snake case, nothing empty. */
function said(a: Answer): Said {
  const sections = a.sections.map(({ title, lines, total, inline }) => ({ title, lines, ...(total > lines.length ? { total } : {}), ...(inline ? { inline } : {}) }));
  const all = { asked: a.asked, shape: a.shape, found: a.found, subject: a.subject, entity: a.entity, path: a.path, name_it: a.nameIt, then: a.then, ask: a.ask, health: a.health, checked: a.checked, more: a.more, sections, flow: a.flow };
  return Object.fromEntries(Object.entries(all).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length))) as Said;
}

for (const { atlas: file, answers } of readJson("viewer/tests/fixtures/ask.json") as { atlas: string; answers: Said[] }[]) {
  describe(`answers on ${file}`, () => {
    const world = new World(ctx);
    world.addDoc(atlas(file));
    it.each(answers.map((a) => [a.asked, a] as const))("%s", (question, want) => {
      const got = said(answer(world, question));
      // The command can name the rule that decided an owner; the viewer only knows where it came from.
      // And the viewer lists commands in the order a newcomer needs them.
      const skip = want.shape === "who" ? ["checked", "entity"] : want.shape === "run" ? ["then"] : [];
      for (const key of skip) (delete got[key], delete want[key]);
      expect(got).toEqual(want);
    });
  });
}
