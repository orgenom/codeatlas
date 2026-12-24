// Format versions of a document, and reading a file from a newer release. The rule is the
// Python package's (src/codeatlas/model/formats.py): a later patch only adds what a reader
// can do without, so its fields are left out with a warning; a later minor is refused.
import type { Problem } from "./load";

export interface Schema {
  $ref?: string;
  $defs?: Record<string, Schema>;
  /** The format this schema describes (the root only). */
  version?: string;
  properties?: Record<string, Schema>;
  patternProperties?: Record<string, unknown>;
  additionalProperties?: Schema | boolean;
  items?: Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  discriminator?: { propertyName: string; mapping?: Record<string, string> };
}

export type Version = readonly [major: number, minor: number, patch: number];

export function parseVersion(version: unknown): Version | null {
  const match = typeof version === "string" ? /^(\d+)\.(\d+)\.(\d+)$/.exec(version) : null;
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
}

/** True if `theirs` is a later patch of the same minor as `ours`. */
export function isLaterPatch(theirs: Version | null, ours: Version): boolean {
  return !!theirs && theirs[0] === ours[0] && theirs[1] === ours[1] && theirs[2] > ours[2];
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Take every field the schema does not know out of `value`, in place. Counts them by name. */
export function leaveOutUnknown(value: unknown, root: Schema): Map<string, number> {
  const found = new Map<string, number>();
  const named = (ref: string | undefined): Schema | undefined => root.$defs?.[ref?.replace("#/$defs/", "") ?? ""];

  /** The branch of a choice the value belongs to. Null when that cannot be told, and nothing is touched. */
  const branchOf = (value: unknown, node: Schema): Schema | null => {
    const branches = node.oneOf ?? node.anyOf;
    if (!branches) return node;
    const tag = node.discriminator;
    if (tag && isObject(value)) return named(tag.mapping?.[String(value[tag.propertyName])]) ?? null;
    const fits = branches.map((b) => ({ ...b, ...named(b.$ref) }) as Schema).filter((b) => (Array.isArray(value) ? b.items : b.properties || typeof b.additionalProperties === "object" || b.oneOf || b.anyOf));
    return fits.length === 1 ? branchOf(value, fits[0]!) : null;
  };

  const visit = (value: unknown, given: Schema): void => {
    const at = given.$ref ? named(given.$ref) : given;
    const node = at && branchOf(value, at);
    if (!node) return;
    if (node.$ref) return visit(value, node);
    if (Array.isArray(value)) {
      if (node.items) for (const item of value) visit(item, node.items);
      return;
    }
    if (!isObject(value)) return;
    for (const [key, inner] of Object.entries(value)) {
      const known = node.properties?.[key];
      if (known) visit(inner, known);
      else if (typeof node.additionalProperties === "object") visit(inner, node.additionalProperties);
      else if (node.additionalProperties === false && !key.startsWith("x-")) {
        delete value[key];
        found.set(key, (found.get(key) ?? 0) + 1);
      }
    }
  };
  visit(value, root);
  return found;
}

/** The warning for what a later patch added, or null if there was nothing to leave out. */
export function leftOutProblem(found: Map<string, number>, pointer: string, theirs: unknown, ours: string): Problem | null {
  if (!found.size) return null;
  const what = [...found].sort(([a], [b]) => a.localeCompare(b)).map(([name, n]) => `${name} (${n} time${n === 1 ? "" : "s"})`).join(", ");
  return {
    severity: "warning",
    code: "W104",
    pointer,
    message: `This map was made by a newer CodeAtlas (format ${String(theirs)}, this viewer reads up to ${ours}). Everything else is shown; what is newer was left out: ${what}. Update CodeAtlas to see it.`,
  };
}
