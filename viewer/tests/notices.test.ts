// Licence notices for the packages the viewer bundles (notices.ts).
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { noticesText, packageRoot } from "../notices";

const modules = join(import.meta.dirname, "..", "node_modules");

describe("packageRoot", () => {
  it("finds the package a bundled module came from", () => {
    // The root comes back with forward slashes on every system.
    const slashed = (path: string) => path.replace(/\\/g, "/");
    expect(packageRoot(join(modules, "three", "build", "three.module.js"))).toBe(slashed(join(modules, "three")));
    expect(packageRoot(`${sep}x${sep}node_modules${sep}@scope${sep}pkg${sep}lib${sep}a.js`)).toBe("/x/node_modules/@scope/pkg");
  });

  it("reads a Windows path in either separator, as Vite names modules with forward slashes there too", () => {
    expect(packageRoot("D:/w/viewer/node_modules/three/build/three.module.js")).toBe("D:/w/viewer/node_modules/three");
    expect(packageRoot("D:\\w\\viewer\\node_modules\\@scope\\pkg\\lib\\a.js")).toBe("D:/w/viewer/node_modules/@scope/pkg");
    expect(packageRoot("D:/w/viewer/src/main.ts")).toBeNull();
  });

  it("leaves the viewer's own code out", () => {
    expect(packageRoot(join(import.meta.dirname, "..", "src", "main.ts"))).toBeNull();
  });
});

describe("noticesText", () => {
  it("carries each package's name, version, licence and its own text", () => {
    const text = noticesText([join(modules, "three"), join(modules, "fast-uri"), join(modules, "three")]);
    expect(text.match(/^three \S+ \(MIT\)$/gm)).toHaveLength(1);
    expect(text).toMatch(/^fast-uri \S+ \(BSD-3-Clause\)$/m);
    expect(text).toContain("three.js authors");
    expect(text.indexOf("fast-uri")).toBeLessThan(text.indexOf("three "));
  });
});
