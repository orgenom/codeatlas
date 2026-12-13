// What stands beside the product: tools, tests, samples, docs.
//
// A repository is not all product. The scripts that build it, the tests that
// check it, the samples and the documentation are read differently and by
// different people, and mixed in among the product's zones they take the
// reader's eye for nothing. A layout that knows which zones are beside the
// product can set them apart (circuit/floorplan.ts puts them in a strip at
// the board's edge).
//
// A thing is beside the product when it carries one of ASIDE_TAGS, which an
// atlas's author or an ecosystem pack sets, or, with no tag to go by, when
// its name is one of the folder names convention keeps for this. Both sets
// are exported so a plugin can add to them.
import type { World } from "../atlas/world";

export const ASIDE_TAGS = new Set(["tests", "tooling", "ci", "docs", "samples", "examples"]);
export const ASIDE_NAMES = new Set(["tools", "tooling", "scripts", "samples", "examples", "example", "documentation", "docs", "doc", "test", "tests", "testing", "licenses", "ci"]);

export function isAside(world: World, id: string): boolean {
  const raw = world.entities.get(id)?.raw;
  if (!raw) return false;
  return (raw.tags ?? []).some((tag) => ASIDE_TAGS.has(tag)) || ASIDE_NAMES.has(raw.name.toLowerCase());
}
