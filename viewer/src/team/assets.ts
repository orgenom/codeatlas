// Asset sets: a folder of one kind of asset (images, sounds, models, fonts),
// drawn as a shelf like any other entity. What the viewer adds is the one fact
// an artist asks first: are any of these used by nothing? An amber block on
// the shelf counts the files no code or scene file names.
import { describers } from "../ui/describe";
import { layers, type FrameExtra } from "../view/layers";

const unusedOf = (metrics: Record<string, unknown> | null | undefined): number => {
  const n = metrics?.unused;
  return typeof n === "number" ? n : 0;
};

layers.register("+assets", {
  label: "Unused assets",
  meaning: "An amber block on each asset set that holds files nothing names.",
  available: (world) => world.keep("asset-sets", () => [...world.entities.values()].some((e) => e.raw.kind === "asset_set")),
  compose({ world, visible, boxes, tokens, solid }) {
    const extras: FrameExtra[] = [];
    for (const id of visible.keys()) {
      const entity = world.entities.get(id);
      if (entity?.raw.kind !== "asset_set") continue;
      const unused = unusedOf(entity.raw.metrics as Record<string, unknown> | undefined);
      const box = boxes.get(id);
      if (!unused || !box) continue;
      const files = Number((entity.raw.metrics as Record<string, unknown> | undefined)?.files) || unused;
      const share = Math.min(1, unused / files);
      const [w, hgt, d] = box.size;
      extras.push({
        kind: "box",
        key: `unused:${id}`,
        ref: { type: "entity", id, part: "unused" },
        center: [box.center[0] + w / 2 - 0.25, box.center[1] - hgt / 2 + (hgt * share) / 2 + 0.02, box.center[2] + d / 2 + 0.12],
        size: [0.3, Math.max(0.2, hgt * share), 0.12],
        color: tokens.warn ?? "#ffc857",
        opacity: solid && !solid.has(id) ? 0.2 : 0.9,
      });
    }
    return { extras };
  },
});

describers.register("entity.unused", {
  card(ref, api) {
    const entity = api.world.entities.get(ref.id);
    if (!entity) return null;
    const metrics = entity.raw.metrics as Record<string, unknown> | undefined;
    const unused = unusedOf(metrics);
    return {
      title: `${unused} file${unused === 1 ? "" : "s"} nothing names`,
      kind: "unused assets",
      text: "No code or scene file in the repository names them. Check before deleting: a name can be built at run time.",
      rows: [{ label: "In", value: entity.raw.name }, ...(metrics?.files != null ? [{ label: "Of", value: `${metrics.files} files` }] : [])],
    };
  },
  click: (ref, api) => api.reveal(ref.id),
  actions: (ref, api) => describers.get("entity")?.actions?.({ type: "entity", id: ref.id }, api) ?? [],
});
