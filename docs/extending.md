# Extending CodeAtlas

Everything CodeAtlas looks up by name is a registry, on both sides, and each can be added to without touching the core.

- **Python** (the CLI, the skill's tools, live data): an installed package adds parts through an entry point group. `codeatlas plugins` lists every registry, its group and what is in it. A registry is a `codeatlas.registry.Registry`; the core registers its own parts into the same object, so a plugin adds one exactly the way the core does, and can replace one.
- **The viewer**: a plugin is one JavaScript module that adds to the viewer's registries ([The viewer](#the-viewer)).

| Entry point group | Adds | Section |
|---|---|---|
| `codeatlas.packs` | vocabulary: kinds, aspects, shapes | [Packs](#packs) |
| `codeatlas.checks` | validator checks | [Checks](#checks) |
| `codeatlas.ecosystems` | ecosystem packs (what a stack means to the survey) | [An ecosystem pack](#an-ecosystem-pack) |
| `codeatlas.gates` | what `check` requires before an atlas is finished | [A gate](#a-gate) |
| `codeatlas.profiles`, `codeatlas.skill.layouts` | agent hosts the skill is packaged for, and how | [A profile](#a-profile-for-another-agent-host) |
| `codeatlas.live` | live adapters (an `Adapter` class, imported when a live file names it) | [Live adapters](#live-adapters) |
| `codeatlas.exporters` | `codeatlas export --format` text diagrams: `fn(atlas, options) -> str` | |
| `codeatlas.eval` | `codeatlas eval` scoring categories (`@category`) | [skill-eval.md](skill-eval.md) |
| `codeatlas.survey.sections` | sections of the survey's text (`@section`) | |
| `codeatlas.describers` | where `codeatlas map` finds a part's one-sentence summary (`@DESCRIBERS.register`, in `explore/propose/words.py`) | |
| `codeatlas.team.sections` | tables read from `team.toml` (`@section`) | [team.md](team.md) |
| `codeatlas.lazy.digesters`, `.signals`, `.runners`, `.facts` | the lazy pipeline's file digests, ranking signals, model runners and build-system facts | [lazy.md](lazy.md) |
| `codeatlas.commands` | subcommands of `codeatlas`: `register(sub, ctx)` | [A command](#a-command) |
| `codeatlas.comparisons` | comparisons `codeatlas changes` and the viewer offer: `fn(checkout) -> Span or None` (in `changes/compare.py`) | |
| `codeatlas.change_formats` | `codeatlas changes --format`: `fn(changes, graph) -> str` (in `changes/render.py`) | |
| `codeatlas.mcp_tools` | tools a coding agent can call: `fn(atlas, ...) -> str` | [A tool for coding agents](#a-tool-for-coding-agents) |

An entry point names a module that registers its parts with the decorator as it is imported (`mine = "my_package.checks"`), or, for a registry of named things, the thing itself under the entry point's name (`plantuml = "my_package:plantuml"` in `codeatlas.exporters`). A plugin that fails to load is reported by `codeatlas plugins` and exits it with 1.

## Packs

A pack is a folder:

```
neon/
  pack.json                 name, version, theme_tokens, common_params
  kinds.json                entity_kinds, relationship_kinds, group_kinds, aspects
  shapes/
    spire.shape.json        one file per shape
```

```json
{ "name": "neon", "version": "1.0" }
```

```json
{ "entity_kinds": {
    "shader": { "tier": 3, "meaning": "A GPU shader.", "default_shape": "neon:spire" } } }
```

```json
{ "name": "spire", "category": "node", "meaning": "Tall and thin.", "fallback": "block",
  "params": { "twist": { "type": "number", "default": 0, "min": 0, "max": 1, "bindable": true } } }
```

- An atlas refers to pack names with a prefix: `neon:shader`, `neon:spire`. It lists the pack under `extensions`.
- A shape's category is `node`, `connector` or `enclosure`. It inherits that category's shared params from core.
- Param types are `number`, `integer`, `color`, `enum` (with `values`), `boolean` and `string`.
- `fallback` names the shape a viewer draws when it has no builder for this one, so an atlas always renders.
- The built-in vocabulary in `src/codeatlas/packs/core/` is a pack like any other and is the best example to copy.

Load a pack with `--pack <dir>`, or ship it in a Python package that exposes the folder through an entry point:

```toml
[project.entry-points."codeatlas.packs"]
neon = "neon_pack:pack_dir"   # a function returning the folder path
```

Without the pack loaded, its names produce warning W301 and are not checked. With it loaded they are checked fully.

## Checks

A check is a function from a `Context` to diagnostics, registered into a pass:

```python
from codeatlas.validate import check, warning


@check("lint")
def repositories_have_a_readme(ctx):
    for i, entity in enumerate(ctx.atlas.entities):
        if entity.kind == "repository" and not any("README" in r.path for r in entity.source):
            yield warning("W900", f"/entities/{i}", f"'{entity.id}' does not reference a README.")
```

The passes are `references`, `vocabulary`, `lint` and `sources`.
Expose the module through an entry point and it is picked up on the next run:

```toml
[project.entry-points."codeatlas.checks"]
mine = "my_checks"
```

Use codes outside the built-in ranges (for example `E9xx` and `W9xx`), and keep a code's meaning fixed once published, since tools and agents key on it.

## The viewer

Everything the viewer looks up by name is a registry: shapes, part designs, surfaces, animations, scales, layout strategies, link routers, camera schemes, themes, skins, layers, facets, describers, clocks (the time strip), look feeds, detail-panel sections and settings.
A plugin is one JavaScript module that adds entries. It is named when the viewer is launched, never by an atlas, because atlases are treated as untrusted data.
Each registry on the plugin API is the same object the core registers its own parts into, so a plugin adds a part exactly the way the core does, and can also replace one. A test (`viewer/tests/plugin.test.ts`) fails if a registry is added to the viewer without being put on the plugin API, unless the test lists it, with the reason, as not for plugins. Only one is: the gallery's shape proposals, which are kept out of the runtime on purpose.

```powershell
codeatlas view examples/plugin/neon.atlas.json --pack examples/plugin/neon --plugin examples/plugin/spire.plugin.js
```

For a static deployment, list plugin addresses in a `plugins.json` array next to `index.html`.

### A shape

[`examples/plugin/`](../examples/plugin/) is a complete worked example: a pack that defines the `neon:spire` shape, and the plugin that draws it.

```js
export function register(viewer) {
  const { THREE, kit } = viewer;
  viewer.shapes.register("neon:spire", {
    category: "node",
    bounds: (params) => [0.8, kit.num(params, "height", 2.5), 0.8],
    build(params, ctx) {
      const geometry = new THREE.ConeGeometry(0.4, kit.num(params, "height", 2.5), 4, 12);
      return kit.group(kit.part(geometry, kit.nodeFinish(params, ctx)), kit.halo(geometry, params));
    },
  });
}
```

- The definition (meaning, params, ranges, `fallback`) stays in the pack's `shapes/*.shape.json`, where the validator reads it. The plugin only says how to draw.
- `bounds` is the box layout reserves, so it must match what `build` draws. `build` returns a three.js object centred on the origin.
- A builder gets plain values. Bindings are already evaluated, colours are already hex, numbers are already clamped to the definition's range.
- Use `viewer.THREE`, not your own copy. Use `kit.nodeFinish` for materials so `color`, `opacity`, `emphasis` and `surface` work, and so glass focus can swap them.
- Categories: a `node` has `bounds` and `build`. A `connector`'s `build` returns `{ object, setEnds, pointAt, tick?, setPath? }`, and `kit.buildPath` does that for any path. `setPath` takes a routed run of points and is what lets a connector be drawn as a belt, and `ctx.routing` says which router is in use. An `enclosure`'s `build` gets `ctx.size` and `ctx.mode` (`space` or `ground`).
- Without the plugin the viewer draws the definition's `fallback`, then the kind's default, so the atlas always renders. If a builder throws, the viewer draws a plain shape and says so.
- Look at it in the gallery (`/gallery.html`), which lists plugin shapes too.

A built-in shape is the same thing: one file in `viewer/src/shapes/core/` plus one line in its `index.ts`. A test fails if a shape in the core pack has no builder.

### A part's design

An agent, a model, a chat bot, a queue, a gateway, a plugin host and a sign-in part are each drawn in a design, on every layout. So is an ordinary part seen from afar: a `chip`, `memory`, `header`, `jack` or `rail` on the circuit, a `machine`, `racks`, `gatehouse` or `main` in the factory. Register another under the same name to change it:

```js
viewer.designs.register("queue", {
  accent: "#a78bfa",                       // the part's light colour: k.glow()
  draw(k) {
    k.pad();                               // the plate it stands on
    for (const x of [-0.4, 0, 0.4]) k.box(k.body, 0.3, 0.25, 0.6, x, 0.08, 0, true);
    k.ball(k.glow(), 0.05, 0.6, 0.1, 0);
  },
});
```

`k` holds the part's size (`w`, `h`, `d`), the layout's own materials (`body`, `dark`, `base`, `metal`, `metal2`, `ink`) and a few primitives that stand on the part's floor. What sticks out of the part's room is scaled in, so a design never moves the map. `long: true` turns a design to lie along the part's longer side.

Designs compared in a design round are not all shipped: the ones nobody picked are taken out. They are kept in the code's history, at [the commit before they were removed](https://github.com/orgenom/codeatlas/tree/3777223067af473431621a78d0fffa273367a76183dcd4c5f4ac7effa1f87ba3/viewer/src/shapes) (`heroStyles.ts`, `familyStyles.ts`). To use one, copy its function into a plugin.

An opened part is drawn the same way in pieces. `viewer.xray.factory` and `viewer.xray.circuit` are the two dresses. Spread one, replace a piece, and register it for the layout:

```js
const dress = { ...viewer.xray.factory, tie: (card, board) => { /* what holds the card over the part */ } };
viewer.xrayStyles.register("factory", (ctx, id, floors) => viewer.xray.liftedCard(ctx, id, floors, dress));
```

### A layout

```js
viewer.strategies.register("shelf", {
  label: "Shelf",
  description: "Everything in one long row.",
  mode: "space",
  viewFrom: [0.2, 0.3, 1],
  layout: (input) =>
    viewer.layout.runLayout(input, {
      mode: "space",
      arrangements: { row: viewer.arrangements.get("row") },
      fallback: "row",
      rootArrangement: "row",
      gap: 0.6,
    }),
});
```

A strategy takes the visible tree, affinities, a seed and pinned positions, and returns a 3D box per entity. `runLayout` is the shared engine: you supply arrangements (how one container's children sit) and it handles nesting, pins and sizes. A strategy may also ignore it and place everything itself.
It appears in Settings as soon as it is registered, and an atlas can ask for it with `layout.strategy`.

An arrangement is a function `(items, ctx) => centres`. Besides `ctx.links` (which siblings belong together) it gets `ctx.flows` (which way work passes between them) and `ctx.bias` (whether an item takes work in from outside its container or hands it out). The factory's `line` arrangement is built on those, and yours can be too. `viewer.arrangements` holds every arrangement by name (`cloud`, `grid`, `ring`, `row`, `rows`, `stack`, the factory's `line` and the circuit's `pcb`); register yours there with `viewer.arrangements.register(name, fn)` and other strategies can use it. `viewer.layout.arrangements` is the older list of the first six and the factory's `line`.

Two optional fields on a strategy change how the scene is drawn around the boxes:

- `routing` names a router. `direct` (the default) draws each link straight between its ends. `conveyor` routes belts along the floor around the stations. A router is `(requests, scene) => Map<key, points> | null` and is registered with `viewer.routers.register(name, fn)`. It is plain data, so it can be tested without a browser.
- `floor: true` draws a grid under a grounded scene.

### A camera scheme

```js
viewer.cameras.register("turntable", {
  label: "Turntable",
  description: "The scene turns slowly by itself.",
  help: ["Scroll: zoom"],
  create(camera, dom, env) {
    const target = new viewer.THREE.Vector3();
    return {
      target,
      enabled: true,
      setView(position, lookAt) { camera.position.copy(position); target.copy(lookAt); camera.lookAt(target); },
      update(dt) { /* move the camera, return true if it moved */ return false; },
      dispose() {},
    };
  },
});
```

A scheme owns the mouse and keys for moving the camera. The scene only asks it for `target`, calls `setView` to frame things, and calls `update` once a frame. Return `true` from `update` only when the camera moved, because the scene is not redrawn otherwise. `env.pointUnder(x, y)` gives the point in the scene under a screen position, for zooming towards it or turning around it. The built-in `free` and `orbit` schemes are in `viewer/src/scene/cameras.ts`.
A layout must be deterministic: use `ctx.random` in an arrangement, never `Math.random`.

### A layer, and what its parts say

A layer is something drawn over the map that the reader switches on under **Show**: the time rungs, the health colours and the history arcs are all layers. The worked example registers one: `neon:glow`, a beam over every shader.

```js
viewer.layers.register("neon:glow", {
  label: "Glow",
  meaning: "A beam over every shader, as tall as its code is long.",
  available: (world) => [...world.entities.values()].some((e) => e.raw.kind === "neon:shader"),
  compose({ world, visible, boxes, solid, tokens }) {
    const extras = [];
    for (const entity of world.entities.values()) {
      if (entity.raw.kind !== "neon:shader") continue;
      const id = viewer.view.nearestVisible(world, visible, entity.id); // itself, or the closed box it is in
      const box = id && boxes.get(id);
      if (!box) continue;
      extras.push({
        kind: "box",
        key: `neon:glow:${id}`,
        ref: { type: "neon:beam", id },          // what this part stands for
        center: [box.center[0], box.center[1] + box.size[1] / 2 + 0.6, box.center[2]],
        size: [0.14, 1, 0.14],
        color: tokens["accent-2"],
        opacity: solid && !solid.has(id) ? 0.2 : 0.85,
      });
    }
    return { extras };
  },
});

viewer.describers.register("neon:beam", {
  card: (ref, api) => ({ title: api.world.entities.get(ref.id).raw.name, kind: "glow", rows: [{ label: "Height · Lines of shader code", value: "160 lines" }] }),
  click: (ref, api) => api.select({ type: "entity", id: ref.id }),
  actions: (ref, api) => viewer.describers.get("entity").actions({ type: "entity", id: ref.id }, api),
});
```

- `compose` gets the frame as plain data (`world`, `state`, `visible`, `placement`, `bundles`, `boxes` for every drawn station and open container, `solid` for the focus, and the theme's `tokens`) and returns plain data: `extras` (free-standing `tube`, `box` or `figure`), `marks` (small boxes riding on a station or a belt) or `edges` (belt colours to override, by bundle key). It runs only while the layer is switched on. A name that starts with `+` is always on and has no switch.
- **Nothing drawn is inert.** Every extra and every mark carries a `ref` (a `DataRef`): what it stands for. Name your own `type` with your pack's prefix (`neon:beam`), or reuse a core one (`entity`, `edge`, `step`) with a `part` of your own. Then register a describer for it.
- A describer is looked up by `type.part`, then by `type`. It answers `card` (the hover card: a title, a kind, some text, and one row per channel, `Height · Lines of shader code`), `click`, and optionally `open` (double click) and `actions` (the right-click menu). Reuse the core's entity describer for open and the menu, as above, so your part behaves like the thing it stands for.
- To add a row to a card the core already shows, wrap it instead of replacing it: `viewer.extendCard("entity", (ref, api, card) => ({ ...card, rows: [...card.rows, { label: "Shaders inside", value: "2" }] }))`.
- A layer drawn beside the scene instead of in it (the matrix and the mini-map are) has `mount(root, api)` in place of `compose`. It is called once per atlas, shows itself while `api.store.state.show` has the layer's name, and returns a function that removes it.
- `viewer/tests/plugin.test.ts` loads the example plugin, draws its layer, and fails if any mesh carries no ref or any part has no describer. Copy it for your own plugin.

### A facet

A facet is a fact about an entity that **Colour**, **Height**, **Base** and the filter bar can use. Every metric in the atlas (and in its overlay) is one already; register a facet for anything worked out.

```js
viewer.facets.register("neon:shaders", {
  label: "Shaders",
  kind: "number",              // or "category" for words
  unit: "shaders",
  meaning: "How many shaders this is or holds.",
  value: (entity, world) => [entity.id, ...world.descendants(entity.id)].filter((id) => world.entities.get(id).raw.kind === "neon:shader").length,
});
```

It appears in the toolbar's lists and answers `neon:shaders>1` in the filter. The hover card names it on any channel it drives.

### A skin

A skin redraws everything in a layout's own idiom, after the atlas's style rules and the facet controls have decided each look. It only maps looks to looks, so it can be tested without a browser. A layout strategy names it with `skin`.

```js
viewer.skins.register("blueprint", {
  entity: (look, entity, world) => ({ ...look, params: { ...look.params, surface: "wireframe" } }),
  edge: (look, bundle, world) => look,
  group: (look, group, world) => look,
});
viewer.strategies.register("blueprint", { ...viewer.strategies.get("circuit"), label: "Blueprint", skin: "blueprint" });
```

The circuit layout (`viewer/src/circuit/skin.ts`) is the full example.

### A look feed

A look feed lets data that changes while the map is open set the params of shapes that are already drawn: live traffic fills a drum's tank and makes an orb's lights blink. It runs after the style rules, the facets and the skin, once per entity per frame, and maps a look to a look. The scene rebuilds a shape whenever its params change, so round what you set and change it only when the number really moves.

```js
viewer.lookFeeds.register("queue-depth", (look, entity, world, state) => {
  const depth = myFeed.depth(entity.id); // your own data source
  if (depth == null || look.shape !== "drum") return look;
  return { ...look, params: { ...look.params, monitored: true, fill: Math.round(depth * 20) / 20 } };
});
```

The live layer's feed (`viewer/src/live/layer.ts`) is the full example.

### A panel section

```js
viewer.panelSections.register("made-with", (target, api) => {
  if (target.type !== "entity") return null;            // nothing to say about links, groups, steps
  const tech = target.entity.raw.tech ?? [];
  if (!tech.length) return null;
  const section = document.createElement("section");
  section.className = "panel-section";
  section.innerHTML = "<h3>Made with</h3><p></p>";
  section.querySelector("p").textContent = tech.join(", ");
  return section;
});
viewer.panelPlaces.set("made-with", "work");             // the Work on it tab; Overview by default
```

A section is called each time the details panel shows something, and returns an element or `null` when it has nothing to say. `target` says what is shown:

| `target.type` | Also holds |
|---|---|
| `entity` | `entity`: `id`, `parent`, `children`, and `raw`, the atlas entry |
| `edge` | `bundle`, the drawn link, and `rels`, the atlas relationships in it |
| `group` | `group` |
| `step` | `flow` and `step` (null before the first), with its `index` |

`api` is the same one the rest of the viewer uses: `api.world` for the whole atlas, `api.reveal(id)` to go to another part. An entity's sections are split into tabs by `viewer.panelPlaces` (`top`, `overview`, `connections`, `work`, `numbers`); links, groups and steps have one list. `viewer.panelActions` adds a button to the panel's header the same way.

### API versions

`viewer.apiVersion` is 2. Version 1 had shapes, surfaces, animations, scales, layouts, routers, cameras, themes, panel sections and settings. Version 2 added part designs (`designs`), the pieces of an opened part (`xray`), skins, layers (and `mount`), facets, describers, clocks, look feeds (`lookFeeds`), Find answers (`findAnswers`), bar trays (`barTrays`), `extendCard` and `viewer.view` (`facet`, `format`, `health`, `nearestVisible`, `describer`: the questions the core's own layers ask). Nothing was taken away, so a version 1 plugin runs unchanged.
A plugin may export the version it was written for, `export const apiVersion = 2`. A viewer older than that refuses it with a message that names the version, instead of failing partway through `register`.
For a plugin written in TypeScript, `viewer/src/plugin.ts` also exports the types of everything a plugin hands over: `PartDesign`, `Kit`, `Dress`, `DataRef`, `Describer`, `Card`, `Action`, `Api`, `Layer`, `LayerContext`, `LayerOutput`, `FrameExtra`, `FrameMark`, `Facet`, `Skin`, `LookFeed`, `PanelSection`, `Setting`, `Theme` and the world's nodes.

### The rest

| Registry | An entry is | Shows up |
|---|---|---|
| `viewer.surfaces` | `(spec) => { fill, edge }`, three.js materials for a `surface` name | Any shape using that surface |
| `viewer.animations` | `(object, t) => void`, called each frame | The `animation` param |
| `viewer.scales` | `{ position(value, min, max) }` or `{ categorical: true }` | A binding's `scale` |
| `viewer.themes` | Values for the theme tokens and the UI colours | Settings, and `theme.name` in an atlas |
| `viewer.panelSections` | `(target, api) => HTMLElement or null` ([A panel section](#a-panel-section)) | The detail panel |
| `viewer.settings` | A label, a view state key and its choices | Settings |

New surface, animation and scale names also need to be allowed by the vocabulary, so declare them in your pack's params.

What a plugin cannot reach yet:

- **The filter's text keys** (`name`, `id`, `tag`, `tech`, `aspect`, `group`, `in`) are a fixed table in `src/view/filter.ts`. A facet adds a key, but only one that compares a single value.
- **What a layer can draw** is the fixed set of primitives: tubes, boxes and figures as extras, small boxes as marks, and belt colours. New geometry needs a shape (on an entity) or a change to `src/scene/extrasLayer.ts`.
- **The exemptions** from "nothing drawn is inert" (selection, hover, flow highlight, backdrop) are deliberately closed.
- **The health checks** (loops, against the grain, broken constraints) are fixed on both sides; a plugin can read `viewer.view.health` but not add a check.
- **Where the viewer runs** (the host: atlas, sidecar, overlay and editor) and the vocabulary are not plugin territory: the vocabulary comes from packs, so the validator sees it too.

## Live adapters

A live adapter reads one monitoring stack and turns what it reads into `Event`s (`codeatlas.live.events`): spans, logs, errors and metric samples, with OpenTelemetry attribute names where there is one. Placing them on the map, summing, redaction and the stream to the page are not its business.

```python
from codeatlas.live.adapters.base import Adapter
from codeatlas.live.events import Event


class Honeycomb(Adapter):
    name = "honeycomb"
    signals = frozenset({"span"})
    mode = "poll"  # or "push": override run(emit, stop) instead
    interval = 15.0  # seconds between polls; the live file can override it

    def configure(self) -> None:
        self.url, self.headers = self.connection("https://api.honeycomb.io")
        self.dataset = self.option("dataset", required=True)

    def poll(self, start: float, end: float) -> list[Event]:
        # read [start, end) and return events; raise AdapterError with a message a person can act on
        ...
```

Register it in your package's `pyproject.toml`, and the live file can name it as `"adapter": "honeycomb"`:

```toml
[project.entry-points."codeatlas.live"]
honeycomb = "codeatlas_honeycomb:Honeycomb"
```

- `option(key, default, required=)` reads the source's entry in the live file. `secret(key)` reads one named there as `env:NAME` or `keyring:...`. `connection(default_url)` does both for the usual `url`, `token`, `user` and `password`, `org` and `headers`.
- `poll` is called with windows that follow on from each other. `backfill(start, end)` reads a past window for snapshots and scrubbing back; it is `poll` unless you set `can_backfill = False` or know a better way.
- Put what places an event in its attributes: `code.file.path`, `code.function.name`, `http.route`, the logger name, or stack `frames`. Give `codeatlas.entity` only when the backend really knows the entity id.
- Tests can stand in for the network: the built-in adapters' tests in `tests/test_live.py` replace `get` with recorded answers.

## The exploration skill

Three registries, each fed by one file or folder and an entry point group.

### A profile for another agent host

A profile is a folder with a `profile.toml` and the template it names:

```toml
name = "myhost"
description = "Rules file for MyHost."
layout = "single-file"            # or "skill-folder"
default_target = ".myhost/rules"
subagents = false                 # true if the host can run sub-agents

[tools]                           # what the host calls its tools, used in the text
read = "the open_file tool"
search = "the search tool"
run = "the terminal"

[templates]
entry = "codeatlas.md"
```

The template is the host's wrapper around the instructions. `{{procedure}}` is the always-loaded part. A `single-file` layout also gets `{{phases}}`, and a `skill-folder` layout gets `{{phase_list}}` and writes each phase to `phases/`. Templates use `{{name}}`, `{{#name}}...{{/name}}` (kept if true) and `{{^name}}...{{/name}}` (kept if false).

Try it with `codeatlas skill install --profile path/to/folder`. Ship it by exposing the folder path, or any object with `name`, `description`, `default_target` and `render(core, cli=...)`, through the `codeatlas.profiles` entry point group.
A new way of packaging is a function registered with `codeatlas.skill.profile.layout`.

The instructions themselves are in `src/codeatlas/skill/core/`. Kind, aspect and tag tables in them are filled from the loaded vocabulary, and a test checks that every command, flag, diagnostic code and gate they mention exists.

### An ecosystem pack

Not to be confused with a vocabulary pack ([Packs](#packs), `--pack`): an ecosystem pack tells the survey what a stack's files mean, a vocabulary pack adds kinds and shapes to the format.

Start one anywhere, without installing anything:

```
codeatlas ecosystem new elixir --dir packs            # pack.toml and guide.md to fill in (--detect: detect.py too)
codeatlas ecosystem check packs/elixir                # the loader's errors and the conventions below
codeatlas ecosystem try packs/elixir ~/code/chat      # what this pack alone finds in a source
codeatlas --ecosystem packs survey work               # every command, with the pack loaded
```

`--ecosystem DIR` (or `CODEATLAS_ECOSYSTEMS`, folders separated as in `PATH`) names a pack folder or a folder of packs; they load after the built-in and installed ones, and one with a built-in pack's name replaces it. Only folders a person names are loaded, never one inside a source being mapped, since `detect.py` runs. A `detect.py` outside CodeAtlas imports shared code absolutely (`from codeatlas.explore.ecosystems.shared.paths import join`). `codeatlas ecosystem list` shows every loaded pack. When the survey of a codebase ends its Languages list with "No pack names these", that is where a pack is missing.

The built-in packs are one folder per stack in `src/codeatlas/explore/ecosystems/`. `pack.toml` holds what can be said as a table and `detect.py` holds what needs code. Both are optional past the name.

```toml
name = "go"
description = "Go modules and commands."
markers = ["go.mod"]            # the pack runs only where one of these exists
requires = []                   # other packs to switch on with this one
ignore = ["vendor"]             # left out of the survey, and reported

[[ignore_beside]]               # output folders that are output only next to a manifest
manifest = "go.mod"
paths = ["bin"]

[[present]]                     # optional: a framework that is only a line in a manifest
file = "go.mod"                 # with markers too, both must hold; any one row is enough
contains = 'github\.com/spf13/cobra'

generated = ["*.pb.go"]          # written by a tool: listed and resolvable, never counted as code

[languages]
".go" = "go"
".tmpl" = { name = "go-template", role = "data" }   # roles: code, scene, data, config, docs, markup
"**/testdata/*.go" = { name = "go", role = "data" } # a key with a / is a path glob

[[units]]                       # a manifest file makes a build unit
manifest = "go.mod"
kind = "go-module"
tech = ["go"]
# refines = true               # a framework: fold into the unit already found in this folder

[[entries]]                     # a line worth opening as an entry point
suffixes = [".go"]
pattern = '^func main\('
what = "program"
trigger = "The process starts."
trigger_kind = "lifecycle"      # person, request, timer, event, lifecycle, pipeline, data

[[references]]                  # one file using another
suffixes = [".go"]
pattern = '^\s*(?:import\s+)?"([^"]+)"'
resolve = "go-import"           # a function in detect.py turns the match into paths, or a
                                # built-in one: relative, root, relative-or-root, dotted
basis = "path"                  # or "name" when it is matched by a declared name
kind = "import"                 # optional: import, include, mount, loads, ...
                                # a group named `label` is kept as the reference's label
                                # a match past a line comment's marker, or inside a docstring,
                                # is skipped (src/codeatlas/explore/lexical.py knows the syntax)

[[declarations]]                # names usable everywhere without an import
suffixes = [".gd"]
declare = '^class_name\s+(\w+)'
comment = "#"                   # lines starting with this are skipped; names inside strings
                                # and comments never count, for languages lexical.py knows

[[literals]]                    # strings that tie code to something outside it
suffixes = [".go"]
exclude = ["**/*_test.go"]      # every row type takes include and exclude path globs
pattern = '\.(?P<method>GET|POST)\("(?P<value>[^"]+)"'   # other named groups are kept as detail
kind = "route"
role = "producer"               # or "consumer", when the pack knows which end this is

[[tables]]                      # a table or collection a file defines (a use is a `table` literal)
suffixes = [".sql"]
pattern = '(?i)^\s*create\s+table\s+(\w+)'   # the name: group `value`, else the first unnamed group
kind = "table"                  # table, collection or view
store = "postgres"              # optional; a group named `store` says it per line
```

```python
# detect.py: every function is optional
from codeatlas.explore.ecosystems import resolver
from codeatlas.explore.refs import RefIndex
from codeatlas.explore.survey import Findings, SourceFiles


def detect(files: SourceFiles) -> Findings: ...  # units, entries, dependencies, references, tables
def global_names(files: SourceFiles) -> dict[str, str]: ...  # name -> path, beyond [[declarations]]


# A Reference of kind "signal" (a line connecting to a signal, toward the file declaring it) or
# "signal-emit" (the line raising it, toward a listener), with the name as label, becomes a
# candidate `notifies` link in `codeatlas refs`. The godot pack's detect.py shows how.


@resolver("go-import")
def go_import(index: RefIndex, origin: str, target: str) -> str | list[str] | None: ...
```

`guide.md` beside them is the field guide: what the stack's files mean, where it starts and what its links look like. The survey names it only when the pack is present, and `codeatlas guide <name>` prints it.

Code two packs share goes in a module under `ecosystems/shared/`, which is not a pack because it has no `pack.toml`.
The built-in resolvers need no Python. `relative` reads the capture as a path from the citing file's folder, `root` from the source root, `relative-or-root` tries both, and `dotted` reads `app.models.user` as `app/models/user` from the root or any folder above the citing file. Each tries the path as written, then with the citing file's extension, then as a folder's `index` or `__init__` file. A `resolve` that names no resolver stops the packs from loading, with the closest names.
Paths and lines have one module there, `shared/paths.py`: `join` and `resolve` (a path written in a file, seen from the source root), `folder_of` and `parent` (the two spellings of the root, `.` and `""`), `under`, `relative_to`, `nearest`, `child`, `join_parts`, `line_of`, `key_line`, `match_line` and `read_json`. Use them rather than a copy of your own.
A pack's `detect.py` imports from `shared/` and never from another pack, and a shared module imports no pack; a test checks both.

How the survey puts the findings together:

- **Languages.** Only the packs present in a source claim its files, so `.m` is Objective-C only where an Apple pack is there. The most specific key wins: a key with `override = true` first (Unreal's `*.Build.cs` over the dotnet pack's `.cs`), then path globs, then file-name globs, then the longest suffix (`.tf.json` before `.json`). Ties go to pack name order, `base` last.
- **Generated files.** A file one of the present packs lists in `generated` keeps its language with `-generated` added and the role `generated`: it is out of the code totals and the largest files, entry, literal and table rows skip it, and references to and from it still resolve. Use `ignore` for output nobody reads, `generated` for code a tool writes that the rest of the source imports.
- **Duplicates.** Two packs that find the same entry (same `what`, name, file and line) or the same literal on the same line report it once. Two packs whose file-level candidates (named by their path) are of the same `what` in the same file are one candidate at the first line, counting each matched line once (a `detect.py` candidate does not say its lines: the larger count stands). Compose `workload` rows for one service in one folder, from the base file and its override files, are one row on the base file with `detail["files"]`. A line two packs or two rows resolve to the same file counts once; one row matching twice on a line counts twice.
- **References.** A pair of files is one reference per `kind`, with the first line, the strongest basis (`path` over `name`) and the count of lines. In the survey's `references` rows the kind and label follow the count when present.
- **detect.py** returns `Findings` with `units`, `entry_points`, `dependencies`, `runtime`, `literals`, `tables`, `references` (`survey.Reference(from_path, to_path, line, basis, kind, label)`, dropped when the target is not in the source) and `guidance`.

### Conventions for packs

- The pack's `name` is its folder name, with `_` between words (`node_server`, `aws_sam`). A kind or `what` that belongs to one stack starts with that stack: the pack's name with `-` (`aws-sam-...`), the first word of it (`aws-`, `ml-`), or a prefix in `STACK_ALIASES` (`k8s`, `proto`, `apple`, `discord`, `cobra`, `signalr`, `artisan`, `ngrx`, `gitops`).
- Literal kinds shared by all packs (`LITERAL_KINDS`), so the two ends of a link can be paired across codebases:

  | Kind | The value is |
  |---|---|
  | `env` | an environment variable name, read or set |
  | `secret` | the name of a secret (never its value) |
  | `config-key` | a key in a config file the code reads (`spring.datasource.url`) |
  | `route` | an HTTP path as the framework writes it (`/users/{id}`, `/users/:id`, `[slug]`) |
  | `route-prefix` | a path prefix a router, mount or dev proxy puts in front of routes |
  | `http-call` | a URL or path code calls over HTTP (role `consumer`) |
  | `operation-id` | an API contract's operation id |
  | `grpc-service`, `grpc-method` | `pkg.Service` and `/pkg.Service/Method` |
  | `queue`, `topic`, `channel` | a message queue, a pub/sub topic, a named channel (IPC, websocket, broker) |
  | `job`, `task-name` | a scheduled or background job's name; a task queue's task name |
  | `schedule` | a cron expression or interval as written |
  | `table`, `collection` | a table or collection that code names (a definition is a `[[tables]]` row) |
  | `bucket` | an object-store bucket |
  | `port` | a port a process listens on or publishes |
  | `image` | a container image reference |
  | `uri-scheme` | a custom URL scheme or deep-link scheme an app registers |
  | `deploy-environment` | a deployment environment's name (`staging`, `prod`) |

  Anything else carries its stack's prefix (`discord-id`, `nx-tag`, `unity-scene`). A test fails on a kind that is neither.
- Runtime row kinds shared by all packs (`RUNTIME_KINDS`): `workload` (something that runs: a compose service, a Kubernetes Deployment, an ECS service, a function), `endpoint` (what traffic arrives at: a Kubernetes Service or Ingress, a load balancer, an API gateway, static hosting), `datastore` (database, cache, object store, search index), `broker` (queue, stream, message broker), `process` (a process of a desktop app or a worker), `image`, `volume`, `network`, `external-service`. `detail["platform"]` (`kubernetes`, `compose`, `aws`) and `detail["role"]` (`ingress`, `cache`, `result-backend`) say the rest. Others carry their stack's prefix (`aws-state-machine`, `helm-release`, `ci-deploy-job`).
- Entry `what` values to reuse when they fit: `program`, `http-app`, `http-routes`, `http-start`, `http-middleware`, `cli`, `schedule`, `queue-worker`, `message-listener`, `migration`, `grpc-service`, `ci-pipeline`, `ci-schedule`, `task-pipeline`, `script`. `trigger_kind` is one of `person`, `request`, `timer`, `event`, `lifecycle`, `pipeline`, `data`.
- Runtime boundaries (containers, services, workloads) and proven stores are `runtime` rows, not units. A framework inside another pack's unit is a unit with `refines = true`, not a second unit.
- Precision over recall: a row that fires in nearly every file is noise. Rows keep out of tests with `exclude`.

Why a folder and not a module: the tables are the part most people change, and a table needs no Python. The `godot` pack is the fullest one to copy.
A third party ships a package whose folder holds a `pack.toml` and exposes it through the `codeatlas.ecosystems` entry point. The older `codeatlas.detectors` entry point and `@detector` still work.

### A gate

```python
from codeatlas.explore.gates import GateContext, GateResult, gate


@gate("owners")
def owners(ctx: GateContext) -> GateResult:
    missing = [e.id for e in ctx.atlas.entities if e.kind == "package" and "owner" not in e.attrs]
    return GateResult(
        "owners", not missing, f"{len(missing)} packages have no owner.", missing[:12]
    )
```

Expose the module through `codeatlas.gates`. `codeatlas check` then refuses to say an atlas is done until it passes. A gate that has something worth a look but nothing that blocks returns `passed=True` with `warnings=[...]`; `check` prints it as `WARN`. The built-in `health` gate works this way for dependency loops.

## A command

Every group of `codeatlas` subcommands is added the same way, built-ins included: a function `register(sub, ctx)` that adds its parsers to `sub` (argparse's subparsers). `ctx` is a `codeatlas.commands.CliContext`, which reads and adds the options commands share, so `--root`, `--work` and `--pack` mean the same thing in yours:

```python
# my_package/cli.py
def register(sub, ctx):
    p = sub.add_parser("owners", help="List the packages with no owner.")
    p.add_argument("file")
    ctx.add_roots(p)  # --root ID=PATH, --work WORKDIR
    ctx.add_pack(p)  # --pack DIR
    p.set_defaults(func=lambda args: run(args.file, ctx.work_roots(args), ctx.registry(args)))
```

```toml
[project.entry-points."codeatlas.commands"]
owners = "my_package.cli:register"
```

`func` gets the parsed arguments and returns the exit code. Plugin groups come after the built-in ones in `codeatlas --help`, and one that fails to load is left out and named by `codeatlas plugins` instead of breaking the command line.

## A tool for coding agents

`codeatlas mcp` offers an agent what is in one registry, `TOOLS`. A tool is a function that takes the atlas file first and returns text. The agent sees the other arguments and the docstring, so the docstring says when to call it.

```python
# my_package/agent.py
from codeatlas.mcp.tools import TOOLS, AtlasFile


@TOOLS.register("atlas_risks")
def risks(atlas: AtlasFile, part: str) -> str:
    """The risks written on a part, by its id. Call this before planning work on it."""
    notes = atlas.graph.entities[part].get("notes", [])
    return "\n".join(n["text"] for n in notes if n.get("aspect") == "risk") or "None written."
```

```toml
[project.entry-points."codeatlas.mcp_tools"]
risks = "my_package.agent"
```

`atlas.doc` is the atlas as written, `atlas.graph` follows its links and flows (`codeatlas.team.graph.Graph`), and `atlas.place(id)` is the path to show for a part. The file is read again when it changes.

## A question the map can answer

The kinds of question `codeatlas ask` and the viewer's Find box know are in `src/codeatlas/team/questions.json`: patterns, an example, and the words and link kinds the answers go by. A new kind needs an entry there, a function in `ANSWERS` in `team/ask.py`, and its copy in `viewer/src/team/ask.ts`. Add questions of the new kind to `scripts/ask_fixture.py` and run `npm run gen` in `viewer/`; a test then checks that both answer the same.

## Changing the format itself

The pydantic models in `src/codeatlas/model/` are the source of truth.
After changing them, run `codeatlas schema export` (it says when the change needs [a new format version](atlas-format.md#versioning)), then `npm run gen` in `viewer/` so the viewer's types and schema copy follow, and commit the results. Tests fail when either is stale.
If the change affects the examples, edit `examples/tiny/build_tiny.py` or `examples/invalid/build_invalid.py` and run them again.
