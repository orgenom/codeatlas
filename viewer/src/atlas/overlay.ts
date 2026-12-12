// Turning a JSON value into an overlay the viewer can trust. An overlay
// (`<name>.overlay.json`, see src/codeatlas/model/overlay.py) holds numbers that
// go stale faster than the atlas, so it is optional: when it does not fit its
// schema it is left out and the problems say why, and the atlas is drawn as if
// there were none.
//
// Entity ids are found through the schema itself: a field marked
// `x-entity-ref` holds one ("value") or is a map keyed by them ("keys"). A new
// section added on the Python side is checked here with no change.
import Ajv2020 from "ajv/dist/2020";
import type { Problem } from "./load";
import type { CodeAtlasOverlay } from "./overlay.gen";
import schema from "./overlay.schema.json";

export type Overlay = CodeAtlasOverlay;

export interface LoadedOverlay {
  overlay: Overlay | null;
  problems: Problem[];
}

export const SUPPORTED_OVERLAY = { major: 0, minor: 1 };
const ENTITY_REF = "x-entity-ref";

let compiled: ReturnType<Ajv2020["compile"]> | null = null;

function validator() {
  if (!compiled) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
    compiled = ajv.compile(schema as object);
  }
  return compiled;
}

const escape = (key: string) => key.replaceAll("~", "~0").replaceAll("/", "~1");

type Schema = { $ref?: string; [ENTITY_REF]?: string; properties?: Record<string, Schema>; additionalProperties?: Schema | boolean; items?: Schema; anyOf?: Schema[] };

function resolve(node: Schema): Schema {
  const name = node.$ref?.replace("#/$defs/", "");
  return name ? ((schema as { $defs: Record<string, Schema> }).$defs[name] ?? node) : node;
}

/** Every entity id a value names, with a JSON pointer to where, by the marks in the schema. */
export function overlayReferences(value: unknown, node: Schema = schema as Schema, pointer = ""): [string, string][] {
  const out: [string, string][] = [];
  const s = resolve(node);
  if (s[ENTITY_REF] === "value" && typeof value === "string") out.push([pointer, value]);
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const object = value as Record<string, unknown>;
    if (s[ENTITY_REF] === "keys") for (const key of Object.keys(object)) out.push([`${pointer}/${escape(key)}`, key]);
    for (const [key, inner] of Object.entries(object)) {
      const child = s.properties?.[key] ?? (typeof s.additionalProperties === "object" ? s.additionalProperties : null);
      if (child) out.push(...overlayReferences(inner, child, `${pointer}/${escape(key)}`));
    }
  }
  if (Array.isArray(value) && s.items) value.forEach((item, i) => out.push(...overlayReferences(item, s.items!, `${pointer}/${i}`)));
  for (const branch of s.anyOf ?? []) out.push(...overlayReferences(value, branch, pointer));
  return out;
}

/**
 * Check a parsed overlay. `name` prefixes every pointer, so a problem says which
 * file it is in. `known` is the atlas's entity ids: ids it lacks are a warning.
 */
export function loadOverlay(value: unknown, name: string, known?: (id: string) => boolean): LoadedOverlay {
  const validate = validator();
  if (!validate(value)) {
    const problems: Problem[] = (validate.errors ?? []).slice(0, 20).map((error) => ({
      severity: "error",
      code: "E100",
      pointer: `${name}${error.instancePath || "/"}`,
      message: `${error.message ?? "is not valid"}${error.keyword === "additionalProperties" ? ` ('${String(error.params.additionalProperty)}')` : ""}`,
    }));
    problems.push({ severity: "warning", pointer: name, message: "The overlay does not fit its schema, so it was left out." });
    return { overlay: null, problems };
  }
  const overlay = value as Overlay;
  const match = /^(\d+)\.(\d+)\./.exec(overlay.overlay_version);
  const [major, minor] = [Number(match?.[1]), Number(match?.[2])];
  if (major !== SUPPORTED_OVERLAY.major || (major === 0 && minor !== SUPPORTED_OVERLAY.minor)) {
    const { major: m, minor: n } = SUPPORTED_OVERLAY;
    return {
      overlay: null,
      problems: [{ severity: "error", code: "E101", pointer: `${name}/overlay_version`, message: `This viewer reads overlay format ${m}.${n}.x, but the file is ${overlay.overlay_version}. It was left out.` }],
    };
  }
  const problems: Problem[] = [];
  if (known) {
    const missing = overlayReferences(overlay).filter(([, id]) => !known(id));
    if (missing.length) {
      const ids = [...new Set(missing.map(([, id]) => id))];
      problems.push({
        severity: "warning",
        code: "W701",
        pointer: `${name}${missing[0]![0]}`,
        message: `${ids.length} entity id${ids.length === 1 ? " is" : "s are"} not in the atlas, so ${ids.length === 1 ? "its" : "their"} numbers are not shown: ${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ", …" : ""}. Write the overlay again (\`codeatlas history\`, \`codeatlas metrics\`, \`codeatlas live snapshot\`).`,
      });
    }
  }
  return { overlay, problems };
}
