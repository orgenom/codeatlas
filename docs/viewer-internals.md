# Viewer internals

For changing the viewer in `viewer/`. To add a shape, a layout, a layer or anything else without changing the core, see [Extending](extending.md#the-viewer). Everything registered is listed in the generated [viewer reference](viewer-reference.md).

## Work on it

```shell
cd viewer
npm install
npm run dev            # hot reload at localhost:5173. Run `codeatlas view FILE --no-open --port 8765` beside it for the API.
npm run build          # writes viewer/dist, which `codeatlas view` serves
npm test               # unit tests, no browser needed
npm run typecheck
npm run gen            # after changing the schema or the core pack (gen:check fails when stale)
npm run docs           # rewrites docs/viewer-reference.md from the registries (docs:check fails when stale)
node scripts/smoke.mjs # end-to-end checks in a real browser (needs Playwright)
node scripts/perf.mjs ../examples/tiny/tiny.atlas.json                     # what a frame and each interaction cost
node scripts/lag.mjs ../examples/otel-demo/otel-demo.atlas.json -- --sim   # where real use stands still
```

`dist/gallery.html`, also `/gallery.html` on a running `codeatlas view`, shows every shape with live controls for its params, in both themes.

## How it is put together

```
atlas.json, vocab.json, layout.json
   -> load     src/atlas/load.ts        schema check, repair dangling references
   -> world    src/atlas/world.ts       merged lookups over every loaded document
   -> looks    src/style/               the style cascade and bindings, to plain param values
   -> visible  src/view/visible.ts      what is open, and the tier cap
   -> edges    src/view/edges.ts        lift to visible ancestors, bundle
   -> layout   src/layout/              a 3D box for each visible thing, and a route for each link
   -> frame    src/view/compose.ts      focus, lenses, pins: exactly what is on screen
   -> scene    src/scene/SceneView.ts   the only part that draws (camera schemes are in src/scene/cameras.ts)
```

Everything before the scene is plain data and runs in tests without a browser.
The vocabulary, the atlas types and the style-cascade fixtures are generated from the Python package by `npm run gen`, and tests on both sides fail if they drift.

`codeatlas publish` writes the viewer with a `site.json` beside it. `--one-file` uses a second build, `dist/one/index.html` (`vite.one.config.ts`), with everything inlined, because a page opened from disk may not load files beside it. `src/pack.ts` answers its fetches from the page.

### Where a job lives

The scene, the page around it and the Stories dock are each one file that puts pieces together, and a folder with one class per piece. A piece owns its element and its state, and reaches the others only through one written contract. To add a piece, write a class that takes the contract and create it in the first file.

| | Puts it together | The pieces | What they share |
|---|---|---|---|
| The scene | `scene/SceneView.ts` | `scene/`: `partsLayer`, `linksLayer`, `detail` (print and opened parts), `trips` (where the camera goes), `pointing`, `names`, `emphasis`, `storyRide`, `storyRoutes` and smaller ones | `scene/stage.ts` |
| The page around the map | `ui/chrome.ts` | `ui/chrome/`: `bar`, `trays`, `findBox`, `clickCard`, `menu`, `outline`, `legend`, `crumb`, a file per tray and smaller ones | `ui/chrome/page.ts` |
| The Stories dock | `story/dock.ts` | `story/dock/`: `reader` (where the reader is), `ride` (moving), `overMap`, `forkCard`, `head`, `picker`, `boardArt`, `foot` | `story/dock/desk.ts` |

`ui/style.css` and `story/story.css` only list their parts, in `ui/style/` and `story/style/`. A later part overrules an earlier one.

## Rules that hold everywhere

- **Nothing drawn is decoration.** Every object carries a data reference and answers to the pointer. The few exceptions are named in `src/scene/dataref.ts`, and `tests/interactive.test.ts` fails on any other.
- **Colour, height and base mean what the reader chose.** A layout may tint a body, but not take a channel over. Red means something is wrong.
- **Opening moves nothing.** A small map is laid out once with everything open, and each container keeps that outline. It costs a larger closed map, and the reader keeps their place.
- **No print too small to read.** Print under 12 px where the camera rests is not drawn. This is decided once the camera stops, so a still map draws nothing.
- **A layout draws the shape the style rules chose, not the kind**, so an atlas that draws something differently on purpose keeps its meaning.
- **A panel never hides what the reader picked.** At Fit the map is fitted again into the free space, an opened part is framed again, and closer in the map slides just far enough. It slides back when the panel goes, unless the reader has moved. Any element with `data-cover="top|right|bottom|left"` counts as a panel, a plugin's own included. Flows and stories frame their own steps.
- **An overlay closes with Esc.** Join in through `viewer.onEscape` (`src/ui/escape.ts`).

## Knobs

Choices about looks are fields of plain objects, registered with `knobs.register` and read with `debug().knobs(name)`. Where a file has a `PICKED`, that is what ships and the live object starts as a copy of it. A plugin reaches them through the `knobs` registry.

A field is worth having while there is more than one value to choose. When a design round is settled, the options nobody picked are taken out with their code and their rows, so nobody downloads them. What a part looks like is not a knob: it is a [design](extending.md#a-parts-design) in a registry (`shapes/designs/`).

| To change | Look in |
|---|---|
| The first view: names, landmarks, how much opens | `view/firstView.ts` (`FIRST`), `view/landmarks.ts` |
| How full the board is, what stands out, what wires say | `view/board.ts` (`BOARD`), `view/standout.ts`, `view/linkKinds.ts` |
| Fit, and how each camera moves | `scene/framing.ts` (`FIT`), `scene/cameras.ts` (`MAP_STYLE`) |
| How the map makes room for a panel | `scene/keepClear.ts` |
| Which parts are named close in, and where names go when they would overlap | `scene/legible.ts` (`nearNames`), `view/firstView.ts` (`FIRST.near`), `scene/pinSlots.ts` (`SLOTS`) |
| Where a link ends when its container is open | `view/doors.ts` (`DOORS`) |
| Cards, the pictures on them, and where they stand | `ui/cardLook.ts` (`cardFamilies`, `channelGlyphs`), `ui/cardPlace.ts` |
| What each thing says and does on click | `ui/describe.ts` |
| Circuit boards | `circuit/small.ts` (`SMALL`), `circuit/chassis.ts` (`CHASSIS`), `circuit/cut.ts` (`CUT`) |
| What a plain chip's package and an area's floor pattern say | `circuit/variety.ts` |
| How the special parts and the far stand-ins look | `shapes/designs/special.ts`, `shapes/designs/far.ts` |
| Shadows, outlines, glow and smoothing, with and without a graphics card | `scene/look.ts` (`FULL`, `lite`) |
| Which part a module's role draws | `circuit/role.ts`, `factory/roles.ts` |
| The factory | `factory/knobs.ts` (`FACTORY`) |
| Opened parts | `xray/fileList.ts`, `circuit/decap.ts` (`DECAP`), `factory/xray.ts` (`factoryDress`), the shared `xray/card.ts` |
| How stories move and how long each stage lasts | `story/scenes.ts` (`SCENES`), `story/motion.ts` (`MOTION`), `story/pace.ts` (`PACE`) |
| A map in a small frame | `ui/embedFrame.ts`, `ui/style/embed.css` |

All paths are under `viewer/src/`. How each look was chosen, and the options it was compared with, is in [the guide as it was](https://github.com/orgenom/codeatlas/blob/a5a1e16523aab4dbb02f7a02495dcf1bd0b0a7a17aac94c304a71084d1b6d988/docs/viewer.md).

Every option that changes how a map looks also needs a row in `src/tuner/rows.ts`, with its label, choices and shipped value. `tests/tuner.test.ts` fails without one. The rows feed private pages that compare options as pictures. For those, `debug().probe(set, reset)` returns a fingerprint of the frame with a change, and `debug().snapshot()` a picture.

## Where things stand

**Small circuit maps** (under 2,000 parts) are packed in columns (`layout/columns.ts`): people and ways in on the left, what is outside on the right, and spare room shared out so that areas touch. Each area offers several outlines, and the map takes the set that is drawn largest. On a phone held upright the board is planned twice as deep as it is wide (`FIRST.upright`). That is decided when the map opens and never saved, and a map with dragged parts keeps its shared board.

Parts that have outgrown that plan are placed by signal flow instead (`circuit/small.ts`): columns by how far along the work they are, broken into rows that all read left to right. A line that folds back like a snake would make many links run backwards.

Only that placement, and the factory, read an entity's `layout.arrangement`, or the `layout.archetype` that `assemble` works out: `layers` (or `bands`) for columns in declared order, `block` for parts in a loop, `strip` for a long pipeline, `grid` for a catalogue in name order, `row` for listed order.

**Boards** stand where their cables are shortest (`circuit/chassis.ts`). Up to six, every order is tried. `PLACERS` in `circuit/small.ts` takes another method in one line.

**Large circuit maps** (2,000 parts and up) are planned from the top down, as a chip is (`circuit/floorplan.ts`). The board gets an outline sized for its parts, and is cut in two again and again with linked areas kept together. Sizing each container from its children instead multiplies the waste of every level: the Linux kernel's parts covered 0.09% of the board that way.

- An area that most others link to becomes a backplane across the board. Folders that look alike stand as cards in slots.
- Files that end the same stand together as flat cells.
- What is not product (tools, tests, samples, docs) stands in a strip at the side (`view/aside.ts`).
- Folders open once they are 70 px on screen and close below 40 px (`view/zoomOpen.ts`). `?zoomopen=0` turns this off.

**The factory** arranges work in a line, by stage. A loop's weakest link runs backwards.

## How links run

- On small circuit maps no wire passes under a part, and wires turn at 45 degrees. Links between two areas share a trunk (`circuit/bus.ts`).
- On large ones, all links between two areas share one path through the channels, wider as it carries more.
- A **rail** is something so many others link to that its wires would hide the rest (`view/rails.ts`): on a small circuit map 8 or more, on a large map the top 30 with at least 200. Its links are drawn only when an end is selected.
- A link to an open container runs on to the part inside where work enters or leaves. That is a reading of the links inside, and the link's record does not change.
- `codeatlas health` and the viewer run the same cases from `tests/fixtures/health/`, so they agree. A link to or from an outside service never closes a loop.

## Stories

Scenes are cut and timed by pure functions in `story/scenes.ts` and drawn by `story/stage.ts`, and `story/labels.ts` places the words clear of each other and of the names on the map. The camera takes one shot per scene, and may look down more steeply than Fit to fill the space above the dock (`SCENES.steepest`). Two registries take additions: `MOVES`, how a kind of link moves, and `BEATS`, how a kind of beat is laid out in time. The order of a story, its chapters and the chapter map are pure functions in `story/model.ts`, and the dock is `story/dock.ts` with its pieces in `story/dock/`. `story/host.ts` holds the messages to a page [around the frame](embed.md#talk-to-the-frame).

## Add a structure

Structures such as the matrix, history arcs and lifecycle lamps are layers in one registry (`view/layers.ts`), added by a file in `src/structures/`:

1. Register a layer. Return `extras` (tubes and boxes), `marks` or link colours from its `compose`, or give it a `mount` to draw beside the scene.
2. Give every part a `DataRef`, and register a describer for it in `src/structures/describe.ts`. `tests/structures.test.ts` fails without one.
3. Import the file in `src/structures/index.ts`.

A plugin does the same through `viewer.layers` and `viewer.describers`: see [Extending](extending.md#a-layer-and-what-its-parts-say). The timeline takes another clock the same way (`src/time/clock.ts`).

The team features live in `src/team/`, mounted by one call in `app.ts`.

## Measure speed

`scripts/perf.mjs` prints frame time, draw calls and triangles from a headless browser, to compare one build with another.

`scripts/lag.mjs` uses the map as a person does and rates each action by its longest wait and its late frames.

| Option | Does |
|---|---|
| `--only <text>` | Runs only the matching surfaces. |
| `--profile` | Names the functions that filled each wait. Build with `npx vite build --minify false --outDir <dir>`, and pass `--viewer-dir <dir>`. |
| `--url` | Attaches to a viewer that is already running. |
| `--browser-dir <dir>` | Keeps the browser's folder between runs, so a second run measures a returning reader. |
| `-- <options>` | Goes to `codeatlas view`, such as `-- --sim`. |

`LAG_GPU=1` runs it in the installed Chrome, on the real graphics card.
