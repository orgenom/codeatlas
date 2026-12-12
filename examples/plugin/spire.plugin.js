// A worked example of a viewer plugin for the `neon` pack. It adds one of each
// kind of thing a pack usually wants in the viewer, through the same
// registries the core uses:
//
//   a shape     `neon:spire`, how to draw the pack's shape
//   a facet     `neon:shaders`, a number Colour, Height, Base and the filter can use
//   a layer     `neon:glow`, a beam over each shader, switched on under Show
//   describers  what a beam says on hover and does on click, and a row on the
//               card of anything that holds shaders
//
// The shape's definition (its meaning and params) lives in the pack next to
// this file, where the validator reads it. This file only says how to draw it.
// Without the plugin the viewer draws the definition's `fallback` instead.
//
//   codeatlas view examples/plugin/neon.atlas.json \
//     --pack examples/plugin/neon --plugin examples/plugin/spire.plugin.js

/** The plugin API this was written for. Layers, facets and describers came in version 2. */
export const apiVersion = 2;

const SHADER = "neon:shader";

export function register(viewer) {
  const { THREE, kit } = viewer;

  // -- a shape --------------------------------------------------------------------------

  viewer.shapes.register("neon:spire", {
    category: "node",

    // Layout uses this box, so it must match what `build` draws.
    bounds: (params) => [0.8, kit.num(params, "height", 2.5), 0.8],

    build(params, ctx) {
      const height = kit.num(params, "height", 2.5);
      const twist = kit.num(params, "twist", 0.5);
      // A four-sided cone, twisted around its axis.
      const geometry = new THREE.ConeGeometry(0.4, height, 4, 12);
      const position = geometry.attributes.position;
      for (let i = 0; i < position.count; i++) {
        const angle = (position.getY(i) / height + 0.5) * twist * Math.PI;
        const [x, z] = [position.getX(i), position.getZ(i)];
        position.setX(i, x * Math.cos(angle) - z * Math.sin(angle));
        position.setZ(i, x * Math.sin(angle) + z * Math.cos(angle));
      }
      geometry.computeVertexNormals();
      // `nodeFinish` honours the shared params: color, opacity, emphasis and surface.
      return kit.group(kit.part(geometry, kit.nodeFinish(params, ctx)), kit.halo(geometry, params));
    },
  });

  // -- a facet: how many shaders a thing is, or holds ----------------------------------

  /** The shaders at or inside an entity. */
  const shadersIn = (id, world) => [id, ...world.descendants(id)].filter((at) => world.entities.get(at)?.raw.kind === SHADER);

  viewer.facets.register("neon:shaders", {
    label: "Shaders",
    kind: "number",
    unit: "shaders",
    meaning: "How many shaders this is or holds.",
    value: (entity, world) => shadersIn(entity.id, world).length,
  });

  // -- a layer: a beam of light over every shader ---------------------------------------

  /** Lines of shader code that stand behind a station: its own, or those of the shaders inside it. */
  const linesOf = (world, ids) => ids.reduce((n, id) => n + (world.entities.get(id)?.raw.metrics?.loc ?? 0), 0);

  viewer.layers.register("neon:glow", {
    label: "Glow",
    meaning: "A beam over every shader, as tall as its code is long. A closed box with shaders inside gets one beam for all of them.",
    available: (world) => [...world.entities.values()].some((e) => e.raw.kind === SHADER),
    compose({ world, visible, boxes, solid, tokens }) {
      // Each shader lands on what is drawn for it: itself, or the closed box it is in.
      const held = new Map();
      for (const entity of world.entities.values()) {
        if (entity.raw.kind !== SHADER) continue;
        const at = viewer.view.nearestVisible(world, visible, entity.id);
        if (at) held.set(at, [...(held.get(at) ?? []), entity.id]);
      }
      const extras = [];
      for (const [id, shaders] of held) {
        const box = boxes.get(id);
        if (!box) continue;
        const height = 0.6 + Math.log1p(linesOf(world, shaders)) * 0.35;
        const top = box.center[1] + box.size[1] / 2;
        extras.push({
          kind: "box",
          key: `neon:glow:${id}`,
          // Every part a layer draws names what it stands for. The describer below answers for it.
          ref: { type: "neon:beam", id },
          center: [box.center[0], top + 0.15 + height / 2, box.center[2]],
          size: [0.14, height, 0.14],
          color: tokens["accent-2"] ?? "#4fd1ff",
          opacity: solid && !solid.has(id) ? 0.2 : 0.85,
        });
      }
      return { extras };
    },
  });

  // -- describers: what a beam says and does ------------------------------------------

  const entityCard = () => viewer.describers.get("entity");
  const name = (api, id) => api.world.entities.get(id)?.raw.name ?? id;

  viewer.describers.register("neon:beam", {
    card(ref, api) {
      if (!api.world.entities.has(ref.id)) return null;
      const shaders = shadersIn(ref.id, api.world);
      return {
        title: name(api, ref.id),
        kind: "glow",
        text: shaders.length === 1 && shaders[0] === ref.id ? "A shader." : `Holds ${shaders.map((id) => name(api, id)).join(", ")}.`,
        rows: [{ label: "Height · Lines of shader code", value: viewer.view.format(linesOf(api.world, shaders), "lines") }],
        hint: "Click to select it",
      };
    },
    click: (ref, api) => api.select({ type: "entity", id: ref.id }),
    open: (ref, api) => entityCard()?.open?.({ type: "entity", id: ref.id }, api),
    actions: (ref, api) => entityCard()?.actions?.({ type: "entity", id: ref.id }, api) ?? [],
  });

  // A row on the card the core already shows for anything that holds shaders.
  viewer.extendCard("entity", (ref, api, card) => {
    const inside = shadersIn(ref.id, api.world).filter((id) => id !== ref.id);
    return inside.length ? { ...card, rows: [...(card.rows ?? []), { label: "Shaders inside", value: String(inside.length) }] } : card;
  });
}
