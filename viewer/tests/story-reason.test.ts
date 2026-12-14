import { describe, expect, it } from "vitest";
import { loneStory, sequence, emptyRoute } from "../src/story/model";
import { readingSeconds, reasonOf } from "../src/story/reason";
import { tinyWorld } from "./helpers";

const world = tinyWorld();
const flow = world.flows.find((f) => f.id === "add-todo")!;
const stops = sequence(loneStory(flow), emptyRoute());
const at = (step: number) => stops.find((s) => s.step === step)!;

describe("why a story goes where it goes", () => {
  it("says nothing where nothing travels: the trigger and the first step", () => {
    expect(reasonOf(world, at(0))).toBeNull();
    expect(reasonOf(world, at(1))?.written ?? false).toBe(false);
  });

  it("reads the step's own why, with where it leaves and where it heads", () => {
    const reason = reasonOf(world, at(4))!;
    expect(reason.written).toBe(true);
    expect(reason.text).toBe("Only the store talks to the database.");
    expect(reason.to).toBe(world.entities.get(flow.steps[3]!.at)!.raw.name);
    expect(reason.from).toBe(world.entities.get(flow.steps[2]!.at)!.raw.name);
  });

  it("says a step without a why from its link, what it carries and when", () => {
    const first = reasonOf(world, at(1))!;
    expect(first.written).toBe(false);
    expect(first.text).toContain("carrying a title and maybe a due date");
  });

  it("gives a sentence time to be read", () => {
    expect(readingSeconds("Only the store talks to the database.")).toBeCloseTo(7 / 3);
    expect(readingSeconds("Go.")).toBe(1.5);
  });
});
