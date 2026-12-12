// The vocabulary: kinds, aspects and shape definitions, exactly as the Python
// package exports them with `codeatlas vocab export`. The viewer never defines
// vocabulary of its own.
import type { Section } from "../atlas/types";
import coreBundle from "./core.vocab.json";

export type ShapeCategory = "node" | "connector" | "enclosure";

export interface ParamDef {
  type: "number" | "integer" | "color" | "enum" | "boolean" | "string";
  default?: unknown;
  min?: number;
  max?: number;
  values?: string[];
  bindable?: boolean;
  description?: string;
}

export interface ShapeDef {
  name: string;
  category: ShapeCategory;
  meaning: string;
  good_for?: string[];
  fallback?: string;
  params?: Record<string, ParamDef>;
}

export interface KindDef {
  meaning: string;
  tier?: number;
  default_shape?: string;
  default_params?: Record<string, unknown>;
}

export interface PackDef {
  name: string;
  version?: string;
  description?: string;
  theme_tokens?: string[];
  common_params?: Partial<Record<ShapeCategory, Record<string, ParamDef>>>;
  entity_kinds?: Record<string, KindDef>;
  relationship_kinds?: Record<string, KindDef>;
  group_kinds?: Record<string, KindDef>;
  aspects?: Record<string, { meaning: string }>;
  shapes?: Record<string, ShapeDef>;
}

export interface VocabBundle {
  vocab_version: number;
  packs: Record<string, PackDef>;
}

const CORE = "core";
const KIND_SECTION = {
  entities: "entity_kinds",
  relationships: "relationship_kinds",
  groups: "group_kinds",
} as const;

/** Split `pack:name`. Unprefixed names belong to core. */
export function splitName(name: string): [pack: string, local: string] {
  const at = name.indexOf(":");
  return at < 0 ? [CORE, name] : [name.slice(0, at), name.slice(at + 1)];
}

export class Vocab {
  constructor(readonly bundle: VocabBundle) {}

  static core(): Vocab {
    return new Vocab(coreBundle as unknown as VocabBundle);
  }

  private pack(name: string): PackDef | undefined {
    return this.bundle.packs[name];
  }

  kind(section: Section, name: string): KindDef | undefined {
    const [pack, local] = splitName(name);
    return this.pack(pack)?.[KIND_SECTION[section]]?.[local];
  }

  /** Tier of an entity kind. Kinds without one (such as `cluster`) return null. */
  tier(kind: string): number | null {
    return this.kind("entities", kind)?.tier ?? null;
  }

  aspect(name: string): { meaning: string } | undefined {
    const [pack, local] = splitName(name);
    return this.pack(pack)?.aspects?.[local];
  }

  shape(name: string | null | undefined): ShapeDef | undefined {
    if (!name) return undefined;
    const [pack, local] = splitName(name);
    return this.pack(pack)?.shapes?.[local];
  }

  /** Every param a shape accepts: its category's shared params, then its own. */
  shapeParams(name: string): Record<string, ParamDef> {
    const def = this.shape(name);
    if (!def) return {};
    const [pack] = splitName(name);
    return {
      ...this.pack(CORE)?.common_params?.[def.category],
      ...this.pack(pack)?.common_params?.[def.category],
      ...def.params,
    };
  }

  shapeNames(): string[] {
    return Object.entries(this.bundle.packs).flatMap(([pack, def]) =>
      Object.keys(def.shapes ?? {}).map((n) => (pack === CORE ? n : `${pack}:${n}`)),
    );
  }

  kindNames(section: Section): string[] {
    return Object.entries(this.bundle.packs).flatMap(([pack, def]) =>
      Object.keys(def[KIND_SECTION[section]] ?? {}).map((n) => (pack === CORE ? n : `${pack}:${n}`)),
    );
  }

  themeTokens(): string[] {
    return [...new Set(Object.values(this.bundle.packs).flatMap((p) => p.theme_tokens ?? []))];
  }
}
