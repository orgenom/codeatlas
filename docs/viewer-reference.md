# Viewer reference

Generated from the viewer's live registries by `npm run docs` in `viewer/`. Do not edit by hand: `npm run docs:check` fails when it is stale.
Every table is one registry, listed in registration order, and a plugin adds to each the same way the core does (see [Extending](extending.md#the-viewer)).
What each part stands for on the map is in [Layouts](layouts.md), and how the viewer is built in [Viewer internals](viewer-internals.md).

## Layout strategies

`strategies` in `src/layout/types.ts`. Chosen under Settings, or by `layout.strategy` in the atlas.

| Name | Label | Default | Mode | Routing | Skin | What it does |
|---|---|---|---|---|---|---|
| `factory` | Factory |  | ground | `conveyor` | `factory` | A production line. Work enters on the left and moves right, station to station, on belts. |
| `circuit` | Circuit | yes | ground | `trace` | `circuit` | Electronics. Each repository is a circuit board, packages are zones on it, modules are chips, and links are traces. A link that leaves a board becomes a cable. |

## Camera schemes

`cameras` in `src/scene/cameras.ts`. What the mouse and keys do.

| Name | Label | Default | What it does | Controls |
|---|---|---|---|---|
| `map` | Map | yes | Drag grabs the board, right-drag turns around the middle, and the camera stays above the board. | Drag: slide the board; Right-drag: turn around the middle; Scroll: zoom towards the middle; Space and scroll (a two-finger swipe) slides; W A S D: travel over the board, Q and E: turn, Shift: faster; Home or the compass: turn back to straight on; Shift-drag a shape: move it |
| `free` | Free |  | Right-drag turns the camera where it stands, like a free camera in a game. | Right-drag: look around; Drag: slide the view; Scroll: zoom towards the pointer; W A S D: fly, Q and E: down and up, Shift: faster; Shift-drag a shape: move it |
| `orbit` | Orbit |  | Right-drag swings the camera around whatever is under the pointer. | Right-drag: turn around what you point at; Drag: slide the view; Scroll: zoom towards the pointer; W A S D: fly, Q and E: down and up, Shift: faster; Shift-drag a shape: move it |

## Themes

`themes` in `src/style/themes.ts`. An atlas's `theme.tokens` override a theme's colours.

| Name | Label | Default | Dark |
|---|---|---|---|
| `dark` | Dark | yes | yes |
| `light` | Light |  |  |

## Skins

`skins` in `src/style/skins.ts`. A layout's own way of drawing things, applied after the atlas's style rules.

| Name | Used by | Restyles |
|---|---|---|
| `factory` | `factory` | entities, links |
| `circuit` | `circuit` | entities, links, groups |

## Layers

`layers` in `src/view/layers.ts`. Things drawn over the map. **Always** layers have no switch; the others are switched under Show, and the address bar remembers the choice.

| Name | Label | Default | Draws in the scene | What it shows |
|---|---|---|---|---|
| `timeline` | Timeline | off | no, beside it | A slider over dates: git history, or the last minutes of live data. The map shows its numbers as they were then. |
| `+story-figures` | Walkers | always | yes | A little person wherever reading starts, standing on the flows that begin there. |
| `rise` | Time | off | yes | While a flow is open, draw its steps as rungs rising above the stations, lowest first. |
| `live` | Live | off | yes | Traffic, errors, logs and levels from the running system, placed on what they came from. |
| `realtime` | Real time | off | no, beside it | The Time view rises by when each step really happens, from recent traces, instead of by order. |
| `+lifecycle` | Lifecycles | always | yes | A ring of lamps on anything that has states. |
| `+switches` | Forks | always | yes | A post where one flow parts from another. |
| `health` | Health | off | yes | Colour the links that form a dependency loop, run the wrong way between layers, or break a written rule. |
| `history` | History | off | yes | Arcs between things that keep changing in the same commits, for what is selected (or for everything, from the Show tray). Dashed means nothing in the code links them; faint dashes are tests, tooling or generated files, which are expected to. |
| `matrix` | Matrix | off | no, beside it | Every link between the things in view as one grid: a row depends on a column. Marks above the diagonal run against the reading order. |
| `map` | Mini-map | on | no, beside it | The whole floor from above, with what the camera is looking at. Click it to go there. |
| `+xray` | X-ray | always | yes | One station pulled apart into its files and symbols. |
| `homes` | Where things go | off | yes | A lit slot on each place the team keeps one kind of thing. Amber when some files there break its naming or limits. |
| `decisions` | Decisions | off | yes | A flag over each thing a decision record shaped. Grey when the decision no longer holds. |
| `+assets` | Unused assets | always | yes | An amber block on each asset set that holds files nothing names. |
| `+marking` | Names on parts | always | yes | Each part's name printed on the part, and each area's in its corner. |
| `+factory-signs` | Painted names | always | yes | Each bay's and building's name stencilled on its floor. |
| `+seams` | Seams on parts that open | always | yes | A fine seam and a tab across the top of every part that has something inside. |

## Facets

`facets` in `src/view/facets.ts`. Facts about an entity that can drive colour, height and base, and that the filter can ask about. Every metric in an atlas is a facet too, named after the metric.

| Name | Label | Kind | Unit | Meaning |
|---|---|---|---|---|
| `kind` | Kind | category |  |  |
| `tech` | Technology | category |  |  |
| `origin` | Origin | category |  |  |
| `source` | Repository | category |  |  |
| `notes` | Notes | number |  | How much is explained here. |
| `risks` | Risks | number |  | Known traps noted here. |
| `rules` | Rules | number |  | Constraints a reader must not break. |
| `fan_in` | Links in | number |  | How much depends on this. |
| `fan_out` | Links out | number |  | How much this depends on. |
| `flows` | Flows | number |  | How many flows pass through. |
| `evidence` | Source pointers | number |  | How much of this is backed by cited code. |
| `children` | Things inside | number |  |  |
| `live_rate` | Live requests | number | a second | Requests arriving here, from live data. |
| `live_errors` | Live errors | number | % | Share of requests here that fail, from live data. |
| `live_p95` | Live slowest 5% | number | ms | 95th percentile time spent here, from live data. |
| `live_logs` | Live log lines | number | lines | Log lines placed here, from live data. |
| `live_warnings` | Live warnings | number | lines | Warning and error log lines placed here. |
| `live_level` | Live level | number | % | How full: used over limit, from live gauges. |
| `cycle` | Dependency loop | number | things | How many things are in a dependency loop with this one. 0 means none. |
| `findings` | Health findings | number |  | Loops, wrong-way links and broken rules that touch this or anything inside it. |
| `tests` | Tests | number |  | How many `verifies` links point at this or anything inside it. 0 means nothing recorded checks it. |
| `states` | Lifecycle states | number |  | How many states the thing this looks after can be in. |
| `inheritance` | Inheritance depth | number | levels | How many `extends` links lie between this and the top of its hierarchy. |
| `coupled` | Change coupling | number |  | How many other things this keeps changing together with. Needs a history overlay. |
| `owner` | Team | category |  | The team that looks after most of it, from CODEOWNERS and the team file. A container no one is named for takes the team with the largest share of what is inside it. |
| `stage` | Stage | category |  | Experimental, production or deprecated, as the team file or the code says. |
| `sensitivity` | Sensitive data | category |  | The most sensitive data it or anything inside it handles: secrets, payments, personal data... |
| `data_use` | Data use | category |  | Whether it is a store, or reads from or writes to one, itself or through anything inside it. |
| `surface` | UI and assets | category |  | Where screens, asset sets and generated files live, itself or inside it. |
| `change` | Changes | category |  | What a branch or a pull request changed, and the parts that use or test it. |

## Panel sections

`panelSections` in `src/ui/panel.ts`. The detail panel shows them in this order, each only when it has something to say about the selection.

| Order | Name |
|---|---|
| 1 | `header` |
| 2 | `change` |
| 3 | `team` |
| 4 | `team-links` |
| 5 | `run-it` |
| 6 | `homes` |
| 7 | `decisions` |
| 8 | `means` |
| 9 | `live` |
| 10 | `step` |
| 11 | `gauges` |
| 12 | `notes` |
| 13 | `links` |
| 14 | `where` |
| 15 | `relationships` |
| 16 | `membership` |
| 17 | `glance` |
| 18 | `lifecycle` |
| 19 | `health` |
| 20 | `ways-on` |
| 21 | `code` |
| 22 | `files` |

## Settings

`settings` in `src/ui/settings.ts`. One control each in the settings panel, bound to a view-state key. Choices that come from another registry follow it.

| Name | Label | View state | Default | Choices |
|---|---|---|---|---|
| `camera` | Camera | `camera` | `map` | `map`, `free`, `orbit` |
| `theme` | Theme | `theme` | `dark` | `dark`, `light` |
| `labels` | Name pins | `labels` | `few` | `off`, `few`, `more` |
| `edges` | Links | `edges` | `all` | `all`, `focus` |
| `motion` | Motion | `motion` | `true` | `true`, `false` |
| `quality` | Sharpness | `quality` | `auto` | `auto`, `sharp`, `fast` |
| `stats` | Frame rate | `stats` | `false` | `false`, `true` |

## Clocks

`clocks` in `src/time/clock.ts`. The kinds of time the time strip can wind the map back through. The strip offers each one the atlas has data for.

| Name | Label | What moving it does |
|---|---|---|
| `history` | History | Months of git history, from the overlay `codeatlas history` writes. Heights, colours and arcs take their values at that date. |
| `live` | Live | The last minutes of live data. Moving back pauses the live layer and shows that moment. |

## Look feeds

`lookFeeds` in `src/view/feeds.ts`. Data that changes while the map is open, setting the params of shapes already drawn. Each runs after the style rules, the facets and the skin, once per entity per frame, in this order.

| Name |
|---|
| `live` |

## Find answers

`findAnswers` in `src/ui/answers.ts`. Text typed into Find that is not a name or a filter, answered above the names that match. The first one that claims the text answers it.

| Name |
|---|
| `team-ask` |

## Bar trays

`barTrays` in `src/ui/answers.ts`. Buttons in the bottom bar, after Stories, that open a tray of their own. Each shows only when it has something for this atlas.

| Name | Title |
|---|---|
| `role` | Viewpoint: ask the map one question, such as what runs or where sensitive data is |
| `changes` | Changes: what a branch or a pull request changed on this map, and what that reaches |

## Shapes

`shapes` in `src/shapes/types.ts`. Builders for the vocabulary's shapes, and the parts a skin swaps in. Params are in the [vocabulary reference](vocabulary.md).

| Name | Category | In the vocabulary | Meaning |
|---|---|---|---|
| `block` | node | core | A unit of code. The neutral default: floors for its children, with an optional gauge. |
| `pebble` | node | core | A small leaf: one symbol. Its form says its kind; public symbols glow. |
| `drum` | node | core | A place where state lives: one stack of platters per schema, one platter per table. |
| `orb` | node | core | Something outside your control: a wire globe with a socket per endpoint and a moon per caller. |
| `gate` | node | core | A way in: an API surface, a pipe, a CLI. One arch per lane. |
| `tablet` | node | core | A written agreement or a produced file: a stack of ruled sheets. |
| `hub` | node | core | A coordinator that many things route through: a turntable, one rail per connection. |
| `hall` | node | no, drawn by a skin |  |
| `beacon` | node | core | An entry point, or a thing that runs on its own schedule: a lighthouse whose beam sweeps once per run. |
| `figure` | node | core | Someone who uses the system: a cut-out person that faces the camera. Stands where work comes in. |
| `shelf` | node | core | One table of stored records: a tray ruled into columns. |
| `line` | connector | core | A static, structural link. On a factory floor it is paint on the floor, so it never competes with live belts. |
| `arc` | connector | core | A link that jumps a boundary. On a factory floor it is a belt that passes through a lit portal, in the boundary's colour, where it crosses. |
| `pipe` | connector | core | A live channel that carries traffic. On a factory floor it is a dark conveyor between rails in the link's colour. |
| `plate` | enclosure | core | Ground that belongs to one owner. On a factory floor it is a glass slab whose raised kerb is as high as the owner is deeply nested. |
| `dome` | enclosure | core | A runtime boundary: things inside share a process or a network. On a factory floor it is a low ring wall, so nothing inside is hidden. |
| `fence` | enclosure | core | A soft boundary: a layer or a domain. |
| `tint` | enclosure | core | No geometry. Recolours its members. |
| `machine` | node | no, drawn by a skin |  |
| `shed` | node | no, drawn by a skin |  |
| `tanks` | node | no, drawn by a skin |  |
| `racks` | node | no, drawn by a skin |  |
| `dock` | node | no, drawn by a skin |  |
| `truck` | node | no, drawn by a skin |  |
| `cabinet` | node | no, drawn by a skin |  |
| `clock` | node | no, drawn by a skin |  |
| `crate` | node | no, drawn by a skin |  |
| `main` | node | no, drawn by a skin |  |
| `gatehouse` | node | no, drawn by a skin |  |
| `container` | node | no, drawn by a skin |  |
| `notices` | node | no, drawn by a skin |  |
| `arm` | node | no, drawn by a skin |  |
| `bin` | node | no, drawn by a skin |  |
| `totes` | node | no, drawn by a skin |  |
| `worker` | node | no, drawn by a skin |  |
| `sorter` | node | no, drawn by a skin |  |
| `yard` | enclosure | no, drawn by a skin |  |
| `building` | enclosure | no, drawn by a skin |  |
| `bay` | enclosure | no, drawn by a skin |  |
| `roller` | connector | no, drawn by a skin |  |
| `overhead` | connector | no, drawn by a skin |  |
| `frole-pogo` | node | no, drawn by a skin |  |
| `frole-jtag` | node | no, drawn by a skin |  |
| `frole-dip` | node | no, drawn by a skin |  |
| `frole-oled` | node | no, drawn by a skin |  |
| `frole-opto` | node | no, drawn by a skin |  |
| `frole-passives` | node | no, drawn by a skin |  |
| `frole-relay` | node | no, drawn by a skin |  |
| `frole-dial` | node | no, drawn by a skin |  |
| `frole-canmodule` | node | no, drawn by a skin |  |
| `frole-shieldcan` | node | no, drawn by a skin |  |
| `frole-heatsink` | node | no, drawn by a skin |  |
| `frole-labelled` | node | no, drawn by a skin |  |
| `frole-trigger` | node | no, drawn by a skin |  |
| `frole-core` | node | no, drawn by a skin |  |
| `frole-library` | node | no, drawn by a skin |  |
| `frole-driver` | node | no, drawn by a skin |  |
| `frole-storage` | node | no, drawn by a skin |  |
| `frole-agent` | node | no, drawn by a skin |  |
| `frole-model` | node | no, drawn by a skin |  |
| `frole-bot` | node | no, drawn by a skin |  |
| `frole-queue` | node | no, drawn by a skin |  |
| `frole-gateway` | node | no, drawn by a skin |  |
| `frole-plugin` | node | no, drawn by a skin |  |
| `frole-auth` | node | no, drawn by a skin |  |
| `chip` | node | no, drawn by a skin |  |
| `smd` | node | no, drawn by a skin |  |
| `memory` | node | no, drawn by a skin |  |
| `header` | node | no, drawn by a skin |  |
| `jack` | node | no, drawn by a skin |  |
| `rom` | node | no, drawn by a skin |  |
| `module` | node | no, drawn by a skin |  |
| `crystal` | node | no, drawn by a skin |  |
| `led` | node | no, drawn by a skin |  |
| `standee` | node | no, drawn by a skin |  |
| `package` | node | no, drawn by a skin |  |
| `glasslid` | node | no, drawn by a skin |  |
| `rail` | node | no, drawn by a skin |  |
| `cell` | node | no, drawn by a skin |  |
| `board` | enclosure | no, drawn by a skin |  |
| `zone` | enclosure | no, drawn by a skin |  |
| `backplane` | enclosure | no, drawn by a skin |  |
| `card` | enclosure | no, drawn by a skin |  |
| `chassis` | enclosure | no, drawn by a skin |  |
| `shield` | enclosure | no, drawn by a skin |  |
| `trace` | connector | no, drawn by a skin |  |
| `role-pogo` | node | no, drawn by a skin |  |
| `role-jtag` | node | no, drawn by a skin |  |
| `role-dip` | node | no, drawn by a skin |  |
| `role-oled` | node | no, drawn by a skin |  |
| `role-opto` | node | no, drawn by a skin |  |
| `role-passives` | node | no, drawn by a skin |  |
| `role-relay` | node | no, drawn by a skin |  |
| `role-bargraph` | node | no, drawn by a skin |  |
| `role-socketed` | node | no, drawn by a skin |  |
| `role-sealed` | node | no, drawn by a skin |  |
| `role-shieldcan` | node | no, drawn by a skin |  |
| `role-heatsink` | node | no, drawn by a skin |  |
| `role-ghost` | node | no, drawn by a skin |  |
| `role-polished` | node | no, drawn by a skin |  |
| `role-trigger` | node | no, drawn by a skin |  |
| `role-secure` | node | no, drawn by a skin |  |
| `role-potted` | node | no, drawn by a skin |  |
| `role-tainted` | node | no, drawn by a skin |  |
| `role-core` | node | no, drawn by a skin |  |
| `role-library` | node | no, drawn by a skin |  |
| `role-driver` | node | no, drawn by a skin |  |
| `role-storage` | node | no, drawn by a skin |  |
| `role-agent` | node | no, drawn by a skin |  |
| `role-model` | node | no, drawn by a skin |  |
| `role-bot` | node | no, drawn by a skin |  |
| `role-queue` | node | no, drawn by a skin |  |
| `role-gateway` | node | no, drawn by a skin |  |
| `role-plugin` | node | no, drawn by a skin |  |
| `role-auth` | node | no, drawn by a skin |  |

## Describers

`describers` in `src/ui/describe.ts`. What each kind of drawn part says and does, keyed by the type and part of its `DataRef`. Every part the scene can pick has one, since nothing drawn is inert, and every one gives a card and a click.

| Part | Double click | Right-click menu |
|---|---|---|
| `entity` | yes | yes |
| `entity.badge` | yes | yes |
| `entity.pip` | yes | yes |
| `entity.details` |  |  |
| `entity.close` |  |  |
| `edge` |  | yes |
| `edge.trunk` |  | yes |
| `edge.load` |  | yes |
| `edge.spark` |  | yes |
| `edge.port` | yes | yes |
| `edge.crate` |  | yes |
| `step` |  | yes |
| `group` |  | yes |
| `start` |  | yes |
| `start.figure` |  | yes |
| `story` | yes | yes |
| `entity.meter` |  |  |
| `entity.ring` |  |  |
| `entity.bead` |  |  |
| `entity.work` |  |  |
| `entity.spark` |  |  |
| `entity.issue` |  | yes |
| `entity.tank` |  |  |
| `edge.bead` |  |  |
| `live.drift` |  | yes |
| `step.rung` |  | yes |
| `step.fork` |  |  |
| `step.switch` |  | yes |
| `entity.lamp` | yes | yes |
| `entity.pillar` |  | yes |
| `coupling` |  | yes |
| `file` | yes | yes |
| `symbol` | yes | yes |
| `entity.floor` | yes | yes |
| `home.slot` |  | yes |
| `decision.flag` |  | yes |
| `entity.unused` |  | yes |

## Other registries

The smaller registries a shape, layout or plugin draws on.

| Registry | Where | Entries |
|---|---|---|
| Routers (how links are routed) | `src/layout/routing.ts` | `direct`, `conveyor` (`factory`), `trace` (`circuit`) |
| Scales (metric to param) | `src/style/scales.ts` | `linear`, `sqrt`, `log`, `categorical` |
| Surfaces (materials) | `src/shapes/surfaces.ts` | `solid`, `metal`, `striped`, `wireframe`, `hologram`, `glass` |
| Animations | `src/shapes/animations.ts` | `none`, `pulse`, `spin`, `bob` |
