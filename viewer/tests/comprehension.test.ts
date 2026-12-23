// Round 22 Phase I: Automated headless comprehension proxy gates across public atlases.
import { BOARD, PICKED as BOARD_PICKED } from "../src/view/board";
import { isSpecial } from "../src/view/standout";
import { afterEach, describe, expect, it } from "vitest";
import "../src/circuit";
import "../src/factory";
import "../src/layout/strategies";
import type { Atlas } from "../src/atlas/types";
import { World } from "../src/atlas/world";
import { SMALL } from "../src/circuit/small";
import { FAMILY, FAMILY_PICKED, HOLDERS } from "../src/view/families";
import { evaluateComprehension, silhouetteIoU } from "../src/view/metrics";
import { atlas, ctx } from "./helpers";

const PUBLIC_ATLASES = [
  "examples/tiny/tiny.atlas.json",
  "src/codeatlas/showcase/codeatlas.atlas.json",
  "examples/otel-demo/otel-demo.atlas.json",
] as const;

describe("headless comprehension metrics (Phase I)", () => {
  it.each(PUBLIC_ATLASES)("%s satisfies far-view family budget, hue budget, title, and determinism in circuit & factory", (relPath) => {
    const doc = atlas(relPath);
    const w1 = new World(ctx);
    w1.addDoc(doc);
    const wRelShuffled = new World(ctx);
    wRelShuffled.addDoc({
      ...doc,
      relationships: [...(doc.relationships ?? [])].reverse(),
    });
    const wEntShuffled = new World(ctx);
    wEntShuffled.addDoc({
      ...doc,
      entities: [...doc.entities].reverse() as Atlas["entities"],
      relationships: [...(doc.relationships ?? [])].reverse(),
    });

    for (const strategy of ["circuit", "factory"] as const) {
      const m1 = evaluateComprehension(w1, strategy);
      const mRepeat = evaluateComprehension(w1, strategy);
      const mRelShuffled = evaluateComprehension(wRelShuffled, strategy);
      const mEntShuffled = evaluateComprehension(wEntShuffled, strategy);

      // M10 Title present
      expect(m1.hasTitle, `${relPath} ${strategy} M10 title`).toBe(true);
      // M13 At Fit at most six part shapes, not counting the holders (lids, modules) that are areas rather than parts,
      // nor the few special parts that keep their own shape so they can be found (view/standout.ts).
      const parts = [...m1.fitShapes.keys()].filter((shape) => !HOLDERS.has(shape) && !isSpecial(shape));
      expect(parts.length, `${relPath} ${strategy} M13 shapes at Fit: ${parts.join(", ")}`).toBeLessThanOrEqual(6);
      // M15 Distinct district hue budget <= 7
      expect(m1.distinctDistrictHues, `${relPath} ${strategy} M15 hues`).toBeLessThanOrEqual(7);
      // M17 Determinism + relationship-order independence + high stability under reversed entity order
      expect(m1.layoutHash).toBe(mRepeat.layoutHash);
      expect(m1.layoutHash).toBe(mRelShuffled.layoutHash);
      expect(silhouetteIoU(m1.silhouette, mEntShuffled.silhouette)).toBeGreaterThanOrEqual(0.85);
      // M8 Label noise floor: Fit titles never land in the 3–12 px unreadable noise band
      expect(m1.labelNoiseCount, `${relPath} ${strategy} M8 noise band`).toBe(0);
      // Aspect sanity
      expect(m1.aspect).toBeGreaterThan(0.3);
      expect(m1.aspect).toBeLessThan(4.5);
    }
  });

  it("maintains silhouette stability under minor edits and distinguishes different systems (M18, M19)", () => {
    const tinyDoc = atlas("examples/tiny/tiny.atlas.json");
    const showcaseDoc = atlas("src/codeatlas/showcase/codeatlas.atlas.json");

    const wTiny = new World(ctx);
    wTiny.addDoc(tinyDoc);
    const wTinyEdited = new World(ctx);
    wTinyEdited.addDoc({
      ...tinyDoc,
      entities: [
        ...tinyDoc.entities,
        { id: "todo/server/audit-helper", kind: "module", name: "audit-helper", parent: "todo/server" },
      ],
    });
    const wShow = new World(ctx);
    wShow.addDoc(showcaseDoc);

    const mTiny = evaluateComprehension(wTiny, "circuit");
    const mEdited = evaluateComprehension(wTinyEdited, "circuit");
    const mShow = evaluateComprehension(wShow, "circuit");

    expect(silhouetteIoU(mTiny.silhouette, mEdited.silhouette)).toBeGreaterThanOrEqual(0.7);
    expect(silhouetteIoU(mTiny.silhouette, mShow.silhouette)).toBeLessThan(0.95);
  });
});

describe("outside services on the right, people on the left", () => {
  afterEach(() => {
    SMALL.sides = true;
    Object.assign(BOARD, BOARD_PICKED);
  });

  it.each(PUBLIC_ATLASES)("%s puts every outside service right of the middle, and people and most ways in left of it", (relPath) => {
    const world = new World(ctx);
    world.addDoc(atlas(relPath));
    for (const strategy of ["circuit", "factory"] as const) {
      const { grammar } = evaluateComprehension(world, strategy);
      expect(grammar.externalRightShare, `${relPath} ${strategy} outside on the right`).toBe(1);
      expect(grammar.peopleLeftShare, `${relPath} ${strategy} people on the left`).toBe(1);
      // In columns an area stands where work reaches it, so a way in that belongs to a late area (telemetry's own
      // intake, the buttons and pages of CodeAtlas's own viewer) stands with that area.
      expect(grammar.entryLeftShare, `${relPath} ${strategy} entries on the left`).toBeGreaterThanOrEqual(strategy === "circuit" ? 0.5 : 1);
    }
  });

  it("fails on the OpenTelemetry demo without the lean, so the check above can fail", () => {
    SMALL.sides = false;
    BOARD.place = "flow"; // The columns put what is outside last by its mount, lean or no lean.
    const world = new World(ctx);
    world.addDoc(atlas("examples/otel-demo/otel-demo.atlas.json"));
    expect(evaluateComprehension(world, "circuit").grammar.externalRightShare).toBeLessThan(1);
  });
});

describe("six families at Fit (M13)", () => {
  afterEach(() => void (Object.assign(FAMILY, FAMILY_PICKED), Object.assign(BOARD, BOARD_PICKED)));
  const otel = () => {
    const world = new World(ctx);
    world.addDoc(atlas("examples/otel-demo/otel-demo.atlas.json"));
    return world;
  };

  it("counts the shapes the scene draws, so drawing every variant at Fit fails the budget", () => {
    FAMILY.twoLevel = false;
    for (const strategy of ["circuit", "factory"] as const) {
      const parts = [...evaluateComprehension(otel(), strategy).fitShapes.keys()].filter((shape) => !HOLDERS.has(shape));
      expect(parts.length, `${strategy}: ${parts.join(", ")}`).toBeGreaterThan(6);
    }
  });

  it("draws one part per family at Fit, and special parts as themselves", () => {
    const special = [...evaluateComprehension(otel(), "circuit").fitShapes.keys()].filter(isSpecial);
    expect(special).toContain("role-agent");
    BOARD.special = 1; // Not set apart: every part as its family's.
    const circuit = [...evaluateComprehension(otel(), "circuit").fitShapes.keys()].filter((shape) => !HOLDERS.has(shape));
    for (const shape of circuit) expect(["chip", "memory", "header", "jack", "standee", "rail"]).toContain(shape);
    const factory = [...evaluateComprehension(otel(), "factory").fitShapes.keys()].filter((shape) => !HOLDERS.has(shape));
    for (const shape of factory) expect(["machine", "racks", "gatehouse", "truck", "worker", "main"]).toContain(shape);
  });
});

describe("when a part shows what it is for", () => {
  it("needs the camera well inside Fit and the part big enough to read", async () => {
    const { showsVariant, FAMILY_PICKED: picked } = await import("../src/view/families");
    // At Fit, however big: the family.
    expect(showsVariant(100, 100, 400, picked)).toBe(false);
    // Zoomed in past Fit but the part is a speck: still the family.
    expect(showsVariant(50, 100, 10, picked)).toBe(false);
    // Zoomed in and big enough: itself.
    expect(showsVariant(50, 100, 60, picked)).toBe(true);
    // Two levels off: itself everywhere.
    expect(showsVariant(100, 100, 1, { ...picked, twoLevel: false })).toBe(true);
  });

  it("is judged on the view, not each part, so tilting never flips a part", async () => {
    const { FAMILY_PICKED: picked } = await import("../src/view/families");
    expect(picked.levelBy).toBe("view");
  });

  it("holds a part drawn as itself until it is clearly past the line, so zooming at the line never flickers", async () => {
    const { showsVariant, LEVEL_HOLD, FAMILY_PICKED: picked } = await import("../src/view/families");
    // Just outside the zoom line: a stand-in stays a stand-in, a part drawn as itself stays itself.
    const edge = (100 / picked.zoomIn) * (1 + (LEVEL_HOLD - 1) / 2);
    expect(showsVariant(edge, 100, 400, picked, false)).toBe(false);
    expect(showsVariant(edge, 100, 400, picked, true)).toBe(true);
    // Clearly past it: both flip.
    expect(showsVariant((100 / picked.zoomIn) * LEVEL_HOLD * 1.05, 100, 400, picked, true)).toBe(false);
    // The same for size on screen.
    expect(showsVariant(10, 100, picked.nearPx * 0.97, picked, false)).toBe(false);
    expect(showsVariant(10, 100, picked.nearPx * 0.97, picked, true)).toBe(true);
  });
});

describe("when a link shows what kind it is", () => {
  it("with patternsNear, is plain at Fit and patterned once the camera is well inside it", async () => {
    const { showsPattern, FAMILY_PICKED, FAMILY_TODAY: today } = await import("../src/view/families");
    const near = { ...FAMILY_PICKED, patternsNear: true };
    expect(showsPattern(100, 100, near)).toBe(false);
    expect(showsPattern(50, 100, near)).toBe(true);
    // Picked on the smart tuner (2026-12-16): patterns at every distance.
    expect(showsPattern(100, 100, FAMILY_PICKED)).toBe(true);
    // Before the round: patterns at every distance.
    expect(showsPattern(100, 100, today)).toBe(true);
  });
});
