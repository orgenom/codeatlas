import { afterEach, describe, expect, it, vi } from "vitest";
import { isPhone, isSoftware } from "../src/scene/graphics";
import { GUIDES, guideFor } from "../src/ui/graphicsGuide";
import { noGraphics, noticeDue, UNAVAILABLE } from "../src/ui/graphicsNotice";

describe("what is drawing the map", () => {
  it("knows a software renderer by its name", () => {
    for (const name of [
      "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)",
      "ANGLE (Microsoft, Microsoft Basic Render Driver (0x0000008C) Direct3D11 vs_5_0 ps_5_0, D3D11)",
      "llvmpipe (LLVM 15.0.7, 256 bits)",
      "Apple Software Renderer",
    ])
      expect(isSoftware(name), name).toBe(true);
  });

  it("takes a real card, and a hidden name, as fine", () => {
    for (const name of ["ANGLE (NVIDIA, NVIDIA GeForce RTX 3080 Ti (0x00002208) Direct3D11 vs_5_0 ps_5_0, D3D11)", "Apple M2", "Mesa Intel(R) UHD Graphics 620 (KBL GT2)", "ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)", ""])
      expect(isSoftware(name), name).toBe(false);
  });
});

describe("the notice", () => {
  const soft = { renderer: "SwiftShader", software: true };
  const card = { renderer: "NVIDIA", software: false };

  it("shows for software drawing only, and stays away once put away", () => {
    expect(noticeDue(soft, { automated: false, forced: null }, false)).toBe(true);
    expect(noticeDue(card, { automated: false, forced: null }, false)).toBe(false);
    expect(noticeDue(soft, { automated: false, forced: null }, true)).toBe(false);
  });

  it("leaves a browser driven by a script alone, unless asked", () => {
    expect(noticeDue(soft, { automated: true, forced: null }, false)).toBe(false);
    expect(noticeDue(card, { automated: true, forced: "on" }, false)).toBe(true);
    expect(noticeDue(soft, { automated: false, forced: "off" }, false)).toBe(false);
  });
});

describe("the steps for each browser", () => {
  const chrome = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";
  it("picks the browser in use, the named Chromium ones before Chrome", () => {
    expect(guideFor(chrome, ["Chromium", "Google Chrome", "Not.A/Brand"])?.id).toBe("chrome");
    expect(guideFor(`${chrome} Edg/158.0.0.0`, ["Chromium", "Microsoft Edge"])?.id).toBe("edge");
    expect(guideFor(chrome, ["Chromium", "Brave"])?.id).toBe("brave");
    expect(guideFor(`${chrome} OPR/120.0.0.0`, ["Chromium", "Opera"])?.id).toBe("opera");
    expect(guideFor("Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0")?.id).toBe("firefox");
    expect(guideFor("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Safari/605.1.15")?.id).toBe("safari");
    expect(guideFor("curl/8")).toBeNull();
  });

  it("keeps every guide short, with something to do", () => {
    for (const g of GUIDES) {
      expect(g.steps.length, g.id).toBeGreaterThan(0);
      expect(g.steps.length, g.id).toBeLessThanOrEqual(4);
      for (const step of g.steps) expect(step.length, `${g.id}: ${step}`).toBeLessThanOrEqual(110);
    }
  });
});

describe("no 3D graphics at all", () => {
  it("tells the browser refusing WebGL from a broken atlas", () => {
    expect(noGraphics(new Error("THREE.WebGLRenderer: Error creating WebGL context."))).toBe(true);
    expect(noGraphics(new Error("tiny.atlas.json is not a valid atlas."))).toBe(false);
  });

  it("says the browser, not the file, is the problem, and what to try", () => {
    expect(UNAVAILABLE.title).toMatch(/3D graphics are not available in this browser/);
    expect(UNAVAILABLE.intro).toMatch(/atlas file itself is fine/);
    expect(`${UNAVAILABLE.title} ${UNAVAILABLE.intro}`).not.toMatch(/not a valid atlas|WebGLRenderer/);
    expect(UNAVAILABLE.tries.length).toBeGreaterThan(1);
  });
});

describe("a phone", () => {
  const stub = (coarse: boolean, width: number, height: number, search = "") => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query.includes("coarse") && coarse }));
    vi.stubGlobal("screen", { width, height });
    vi.stubGlobal("location", { search });
  };
  afterEach(() => vi.unstubAllGlobals());

  it("is a touch screen whose short side is under 600 px", () => {
    stub(true, 390, 844);
    expect(isPhone()).toBe(true);
    stub(true, 844, 390);
    expect(isPhone()).toBe(true);
    stub(true, 820, 1180); // a tablet
    expect(isPhone()).toBe(false);
    stub(false, 390, 844); // a narrow desktop window has a mouse
    expect(isPhone()).toBe(false);
  });

  it("follows ?look= when asked", () => {
    stub(true, 390, 844, "?look=full");
    expect(isPhone()).toBe(false);
    stub(false, 1920, 1080, "?embed=1&look=lite");
    expect(isPhone()).toBe(true);
  });
});
