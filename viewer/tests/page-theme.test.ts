import { describe, expect, it } from "vitest";
import { fullAddress } from "../src/ui/embed";
import { pageThemeUrl } from "../src/ui/pageTheme";

describe("a page's own look (?ui=)", () => {
  it("is off without the parameter: the viewer keeps its own look", () => {
    expect(pageThemeUrl("https://site.test/static/v/index.html?embed=1")).toBeNull();
    expect(pageThemeUrl("https://site.test/static/v/index.html?ui=")).toBeNull();
  });

  it("takes a path on the viewer's own origin", () => {
    expect(pageThemeUrl("https://site.test/static/v/index.html?ui=/static/core/css/atlas-ui.css")).toBe("https://site.test/static/core/css/atlas-ui.css");
    expect(pageThemeUrl("https://site.test/static/v/index.html?ui=../look.css")).toBe("https://site.test/static/look.css");
    expect(pageThemeUrl("https://site.test/static/v/index.html?ui=https://site.test/look.css")).toBe("https://site.test/look.css");
  });

  it("refuses another origin or scheme, so a link cannot pull in someone else's styles", () => {
    expect(pageThemeUrl("https://site.test/v/index.html?ui=https://evil.test/look.css")).toBeNull();
    expect(pageThemeUrl("https://site.test/v/index.html?ui=//evil.test/look.css")).toBeNull();
    expect(pageThemeUrl("https://site.test/v/index.html?ui=data:text/css,a{}")).toBeNull();
    expect(pageThemeUrl("https://site.test/v/index.html?ui=javascript:alert(1)")).toBeNull();
  });

  it("travels with the full-screen link, so the page a themed frame opens is themed too", () => {
    const full = fullAddress("https://site.test/v/index.html?embed=1&full=0&ui=%2Fstatic%2Flook.css&site=a.json");
    expect(pageThemeUrl(full)).toBe("https://site.test/static/look.css");
  });
});
