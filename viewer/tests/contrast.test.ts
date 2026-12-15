// Text on the accent (filled buttons: the role ask's "Just show me the map", Details, a pin's tab) must read
// at WCAG AA (4.5:1) in both built-in themes.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { themes } from "../src/style/themes";

const css = (name: string) => readFileSync(resolve(import.meta.dirname, "../src", name), "utf8");

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("text on the accent", () => {
  it("the team css's primary button uses the accent ink token, not a fixed colour", () => {
    const rule = /\.role-skip \.primary\s*\{([^}]*)\}/.exec(css("team/team.css"))?.[1] ?? "";
    expect(rule).toMatch(/color:\s*var\(--ui-accent-ink\)/);
  });

  it("reads at 4.5:1 or better in the dark and light themes", () => {
    const style = css("ui/style.css");
    const lightInk = /#app:where\(\[data-theme="light"\]\)\s*\{[^}]*--ui-accent-ink:\s*(#[0-9a-f]{6})/i.exec(style)?.[1];
    expect(lightInk).toBeDefined();
    const dark = themes.get("dark")!;
    const light = themes.get("light")!;
    // Dark: the accent ink is the page colour (`--ui-accent-ink: var(--bg)`).
    expect(ratio(dark.background, dark.tokens["accent-1"]!)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(lightInk!, light.tokens["accent-1"]!)).toBeGreaterThanOrEqual(4.5);
  });
});
