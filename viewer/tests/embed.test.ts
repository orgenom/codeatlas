import { describe, expect, it } from "vitest";
import { siteAddress } from "../src/host";
import { cornerOnPage, fullAddress, isEmbedded, showsFullLink } from "../src/ui/embed";
import { decodeView } from "../src/view/url";

describe("embed mode", () => {
  it("is on for ?embed=1 and off for 0, false or no parameter", () => {
    expect(isEmbedded("https://x.test/atlas/index.html?embed=1")).toBe(true);
    expect(isEmbedded("https://x.test/atlas/index.html?embed")).toBe(true);
    expect(isEmbedded("https://x.test/atlas/index.html?embed=0")).toBe(false);
    expect(isEmbedded("https://x.test/atlas/index.html?embed=false")).toBe(false);
    expect(isEmbedded("https://x.test/atlas/index.html")).toBe(false);
  });

  it("opens full screen at the same view, without embed", () => {
    expect(fullAddress("https://x.test/v/index.html?embed=1&site=../a/site.json#flow=a%400")).toBe(
      "https://x.test/v/index.html?site=..%2Fa%2Fsite.json#flow=a%400",
    );
  });

  it("leaves out its own full-screen link for full=0, where the page has one", () => {
    expect(showsFullLink("https://x.test/v/index.html?embed=1")).toBe(true);
    expect(showsFullLink("https://x.test/v/index.html?embed=1&full=0")).toBe(false);
    expect(fullAddress("https://x.test/v/index.html?embed=1&full=0&site=a.json")).toBe("https://x.test/v/index.html?site=a.json");
  });

  it("leaves its corner controls to the page for corner=page", () => {
    expect(cornerOnPage("https://x.test/v/index.html?embed=1&corner=page")).toBe(true);
    expect(cornerOnPage("https://x.test/v/index.html?embed=1")).toBe(false);
    expect(cornerOnPage("https://x.test/v/index.html?corner=page")).toBe(false);
    expect(fullAddress("https://x.test/v/index.html?embed=1&corner=page&site=a.json")).toBe("https://x.test/v/index.html?site=a.json");
  });

  it("starts a flow playing only when the link names one", () => {
    expect(decodeView("#flow=app%2Fsave%400&play=1")).toMatchObject({ flow: { id: "app/save", step: 0 }, playing: true });
    expect(decodeView("#flow=app%2Fsave%400").playing).toBeUndefined();
    expect(decodeView("#play=1").playing).toBeUndefined();
  });
});

describe("site address", () => {
  it("is site.json beside the page by default", () => {
    expect(siteAddress("https://x.test/atlases/_viewer/index.html")).toBe("https://x.test/atlases/_viewer/site.json");
  });

  it("follows ?site= on the same origin, relative to the page", () => {
    expect(siteAddress("https://x.test/atlases/_viewer/index.html?site=../code-atlas/site.json")).toBe(
      "https://x.test/atlases/code-atlas/site.json",
    );
  });

  it("ignores ?site= on another origin", () => {
    expect(siteAddress("https://x.test/v/index.html?site=https://evil.test/site.json")).toBe("https://x.test/v/site.json");
  });
});
