// Turning a JSON value into an atlas the rest of the viewer can trust.
//
// Structure is checked against the exported JSON Schema. References are then
// repaired instead of rejected: a relationship with a missing end is dropped,
// an unknown parent makes the entity a root. Each repair is reported, so a
// slightly broken atlas still renders and says what was wrong with it.
import Ajv2020 from "ajv/dist/2020";
import schema from "./atlas.schema.json";
import { isLaterPatch, leaveOutUnknown, leftOutProblem, parseVersion, type Schema, type Version } from "./formats";
import type { Atlas } from "./types";

export interface Problem {
  severity: "error" | "warning" | "info";
  code?: string;
  /** JSON pointer to the offending value. */
  pointer: string;
  message: string;
}

export interface Loaded {
  atlas: Atlas | null;
  problems: Problem[];
}

/** The format this viewer is built for, from the schema itself. */
export const ATLAS_FORMAT = parseVersion(schema.version) as Version;
/** The oldest minor this viewer still reads. Each 0.x minor so far only added to the one before. */
export const OLDEST_MINOR = 1;

let compiled: ReturnType<Ajv2020["compile"]> | null = null;

function validator() {
  if (!compiled) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
    compiled = ajv.compile(schema as object);
  }
  return compiled;
}

function versionProblem(version: unknown): Problem | null {
  const theirs = parseVersion(version);
  if (!theirs) return null; // The schema check reports a malformed version.
  const [major, minor] = ATLAS_FORMAT;
  if (theirs[0] === major && theirs[1] <= minor && (major > 0 || theirs[1] >= OLDEST_MINOR)) return null;
  return {
    severity: "error",
    code: "E101",
    pointer: "/atlas_version",
    message: `This viewer reads atlas formats ${major}.${OLDEST_MINOR}.x to ${major}.${minor}.x, but the file is ${String(version)}. Update CodeAtlas, or make the map again with this release.`,
  };
}

/** Drop or repair dangling references in place, reporting each one. */
function repair(atlas: Atlas, problems: Problem[]): void {
  const warn = (pointer: string, message: string) =>
    problems.push({ severity: "warning", pointer, message });

  const ids = new Set<string>();
  atlas.entities = atlas.entities.filter((entity, i) => {
    if (ids.has(entity.id)) {
      warn(`/entities/${i}/id`, `Duplicate id '${entity.id}'. The later entity was dropped.`);
      return false;
    }
    ids.add(entity.id);
    return true;
  }) as Atlas["entities"];

  const byId = new Map(atlas.entities.map((e) => [e.id, e]));
  for (const entity of atlas.entities) {
    if (entity.parent && !byId.has(entity.parent)) {
      warn(`/entities/${entity.id}/parent`, `Unknown parent '${entity.parent}'. Shown as a root.`);
      entity.parent = null;
    }
  }
  // A parent cycle would hide everything inside it, so cut it at the first repeat.
  for (const entity of atlas.entities) {
    const seen = new Set([entity.id]);
    for (let at = entity; at.parent; at = byId.get(at.parent)!) {
      if (seen.has(at.parent)) {
        warn(`/entities/${at.id}/parent`, `Parent cycle at '${at.id}'. Shown as a root.`);
        at.parent = null;
        break;
      }
      seen.add(at.parent);
    }
  }

  atlas.relationships = (atlas.relationships ?? []).filter((rel, i) => {
    const ok = ids.has(rel.from) && ids.has(rel.to);
    if (!ok) warn(`/relationships/${i}`, `Relationship ${rel.from} -> ${rel.to} has an unknown end.`);
    return ok;
  });

  const groupIds = new Set((atlas.groups ?? []).map((g) => g.id));
  for (const group of atlas.groups ?? []) {
    const members = group.members ?? [];
    group.members = members.filter((m) => ids.has(m));
    if (group.members.length !== members.length) {
      warn(`/groups/${group.id}/members`, `Group '${group.id}' lists unknown members.`);
    }
    if (group.parent && !groupIds.has(group.parent)) group.parent = null;
  }

  const relIds = new Set((atlas.relationships ?? []).map((r) => r.id).filter(Boolean));
  atlas.flows = (atlas.flows ?? []).filter((flow) => {
    const steps = flow.steps.filter((step) => ids.has(step.at));
    if (steps.length !== flow.steps.length) {
      warn(`/flows/${flow.id}/steps`, `Flow '${flow.id}' has steps at unknown entities.`);
    }
    for (const step of steps) if (step.via && !relIds.has(step.via)) step.via = null;
    flow.steps = steps as typeof flow.steps;
    return steps.length > 0;
  });
}

/** Check and repair a parsed JSON value. The input is not modified. */
export function loadAtlas(value: unknown): Loaded {
  const problems: Problem[] = [];
  const declared = (value as Partial<Atlas> | null)?.atlas_version;
  // A format this viewer cannot read is the one thing worth saying: what else does not fit follows from it.
  const refused = versionProblem(declared);
  if (refused) return { atlas: null, problems: [refused] };
  const atlas = structuredClone(value) as Atlas;
  if (isLaterPatch(parseVersion(declared), ATLAS_FORMAT)) {
    const news = leftOutProblem(leaveOutUnknown(atlas, schema as unknown as Schema), "/atlas_version", declared, schema.version);
    if (news) problems.push(news);
  }
  const validate = validator();
  if (!validate(atlas)) {
    for (const error of validate.errors ?? []) {
      const extra =
        error.keyword === "additionalProperties"
          ? ` ('${String(error.params.additionalProperty)}')`
          : "";
      problems.push({
        severity: "error",
        code: "E100",
        pointer: error.instancePath || "/",
        message: `${error.message ?? "is not valid"}${extra}`,
      });
    }
    return { atlas: null, problems: problems.slice(0, 50) };
  }
  repair(atlas, problems);
  return { atlas, problems };
}

/** Parse text, then check and repair it. */
export function parseAtlas(text: string): Loaded {
  try {
    return loadAtlas(JSON.parse(text));
  } catch (error) {
    return {
      atlas: null,
      problems: [{ severity: "error", pointer: "/", message: `Not valid JSON: ${String(error)}` }],
    };
  }
}
