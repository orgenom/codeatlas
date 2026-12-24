// One press does one thing: no letter both travels the camera and runs a command, and Enter opens the details
// only where nothing with focus wants it.
import { describe, expect, it } from "vitest";
import { APP_LETTERS, DETAILS_KEY, isDetailsKey } from "../src/keys";
import { TRAVEL_KEYS } from "../src/scene/cameras";
import { readFileSync } from "node:fs";

const press = (over: Record<string, unknown> = {}) =>
  isDetailsKey({ key: DETAILS_KEY.key, repeat: false, metaKey: false, ctrlKey: false, altKey: false, target: null, ...over } as never);

describe("keys", () => {
  it("no letter both travels and runs a command", () => {
    const travels = Object.keys(TRAVEL_KEYS);
    expect(travels).toContain("d");
    for (const letter of APP_LETTERS) expect(travels, letter).not.toContain(letter);
    expect(travels).not.toContain(DETAILS_KEY.key.toLowerCase());
  });

  it("lists every letter app.ts listens for", () => {
    const code = readFileSync(new URL("../src/app.ts", import.meta.url), "utf8");
    const heard = new Set([...code.matchAll(/(?:event|e)\.key === "([a-z])"/g)].map((m) => m[1]!));
    expect(heard.size).toBeGreaterThan(0);
    for (const letter of heard) expect(APP_LETTERS as readonly string[], letter).toContain(letter);
  });

  it("the Stories dock takes no letter the camera travels by", () => {
    const code = readFileSync(new URL("../src/story/dock.ts", import.meta.url), "utf8");
    const heard = [...code.matchAll(/event\.key === "([A-Za-z])"/g)].map((m) => m[1]!.toLowerCase());
    for (const letter of heard) expect(Object.keys(TRAVEL_KEYS), letter).not.toContain(letter);
  });

  it("Enter opens the details from the map, not from a focused control", () => {
    expect(press()).toBe(true);
    expect(press({ key: "d" })).toBe(false);
    expect(press({ repeat: true })).toBe(false);
    expect(press({ ctrlKey: true })).toBe(false);
    expect(press({ target: { closest: () => null } })).toBe(true);
    expect(press({ target: { closest: () => ({}) } })).toBe(false);
  });
});

describe("the controls table in docs/viewer.md", () => {
  it("has one row per control", () => {
    const doc = readFileSync(new URL("../../docs/viewer.md", import.meta.url), "utf8");
    const table = doc.slice(doc.indexOf("| Control | Does |")).split("\n\n")[0]!.split("\n").slice(2);
    const controls = table.map((row) => row.split("|")[1]!.trim());
    expect(controls.length).toBeGreaterThan(15);
    expect(controls.filter((c, i) => controls.indexOf(c) !== i)).toEqual([]);
    expect(controls).toContain(`\`${DETAILS_KEY.label}\``);
  });
});
