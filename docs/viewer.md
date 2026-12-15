# The viewer

The viewer renders any valid atlas as an interactive 3D scene in the browser.
It is a static web app in `viewer/`, with a small local server behind `codeatlas view` for the two things a browser cannot do alone: save dragged positions next to the atlas, and open source files in your editor.

## Run it

```powershell
cd viewer
npm install
npm run build          # writes viewer/dist
cd ..
uv run codeatlas view examples/tiny/tiny.atlas.json --root tinytodo=examples/tiny/project
```

Installed from a release wheel, the built viewer comes with it, so no Node is needed: `codeatlas view FILE` works anywhere.
`codeatlas demo` opens the example atlas that ships in the package (`src/codeatlas/showcase/`), with made-up live traffic; it takes `--port`, `--no-open`, `--no-live` and `--root`.

| Option | Does |
|---|---|
| `--root ID=PATH` | Says where a source lives on this machine. Evidence links then get an "open" button that opens the file at the line in your editor. Repeatable. |
| `--editor "code -g {path}:{line}"` | The command used for that. The default is VS Code. |
| `--pack DIR` | Loads an extra vocabulary pack, the same as for `validate`. |
| `--plugin FILE.js` | Loads a viewer plugin: builders for a pack's shapes, a layout, a theme. Repeatable. |
| `--port N`, `--no-open` | A fixed port, and do not open a browser. |
| `--viewer-dir DIR` | Where the built viewer is, if it is neither in the installed package nor in `viewer/dist`. |
| `--live` | Lays live data on the map, from the sources in `<name>.live.json` (OpenTelemetry on port 4318 when there is none). See [live.md](live.md). |
| `--demo` | Live mode with made-up traffic along the atlas's flows. |
| `--live-config FILE`, `--otlp-port N` | Another live file, and another OTLP port (0 for none). |

Without the server, `viewer/dist` is a plain static site. Host it anywhere, then drop an atlas file on the page or pass `?atlas=<address>`.
To include child atlases when dropping, drop the parent and children together.
In that mode dragged positions are kept in the browser and can be downloaded from Settings.

These address options are for putting a published map on another site:

| Option | Does |
|---|---|
| `?embed=1` | The map alone, for a frame on another page: no bottom bar, breadcrumb or overview map. Dragging, zooming, cards, the details panel and a flow's strip stay. The depth control (− and + or the level buttons, as in the bar) stands in the top-left corner, and the layout switch (Circuit, Factory, and any layout a plugin adds) in the top-right. A **Full screen ↗** link above the switch opens the same view in a new tab (`&full=0` leaves it out, for a page that has its own). |
| `?embed=1&stories=page` | The page around the frame draws the stories itself, beside the frame, and the map plays them as the full viewer does. The Stories dock stays out of the frame. The frame tells the page its stories and where the reader is, and takes play, pause, next, back, a chapter and close from it, with `postMessage` (see [Stories on the page](#stories-on-the-page)). |
| `?ui=<stylesheet>` | The page that frames or links to the viewer dresses its panels, cards, buttons and labels in its own look (see [A page's own look](#a-pages-own-look)). The stylesheet must be on the viewer's own origin. The **Full screen ↗** link keeps it. Works with or without `embed=1`. |
| `?reveal=1` | The map opens on the closed system and unfolds it a level at a time down to the deepest level, in about 3 s, while the camera flies in from straight above (view/reveal.ts). Each step's share of the time follows how many parts it adds, and a level that adds none goes with the one before. The first press, scroll or key ends it on the deepest level and leaves the camera where it is; anything else that changes the view (a story the page starts, the depth control) ends it there and then. Left out when the link already points somewhere (`open`, `sel`, `flow`, ...) or the reader asked for reduced motion. Works with or without `embed=1`. |
| `?site=<address>` | Reads `site.json` from that address (same origin only) instead of beside `index.html`, with the atlas, vocabulary and layout it names read relative to it. One copy of the viewer can then open many published atlases, each folder holding only its `site.json`, `vocab.json` and `atlas/`. |

In a frame under 600 px wide (a phone) the embed takes the small-frame choices in `viewer/src/ui/embedLook.ts` (`EMBED`, the `embed` knobs in `debug().knobs`). As picked (round 20): the depth control and the layout switch fold behind one **View ▾** button in the top-right corner, with the depth as − and + around the level's name; the filter chip is left out while the page around the frame tells the story; a story's place name goes to whichever side of the ring has room; and a part's details rise as a sheet from the frame's foot, opened from the card's **Details**, with no edge tab. On a touch screen, at any width, one finger scrolls the page and two fingers slide, zoom and turn the map; a one-finger drag on the map says "Use two fingers to move the map". `TODAY` keeps how an embed behaved before, and each knob has the other options the tuner page offered (a corner that hides while a story plays, controls drawn by the page, a "Tap to explore" cover, Details opening the full viewer).

The page around a frame can point it somewhere by changing the frame's hash: `#flow=<id>@0&play=1` opens a flow and plays it, `#sel=entity:<id>` selects a part. The viewer follows any hash change it did not make itself.

A `<name>.runtime.json` snapshot beside the atlas (or dropped with it) shows the live layer as it was, with no server.

The server only listens on localhost. It serves JSON files from the atlas's folder, writes only the sidecar file, and opens only files inside a `--root` you passed.

## What you see

The scene shows almost no text until you ask. Depth by depth:

| You | The viewer shows |
|---|---|
| Look | Shapes. A handful of the most important names. A small person (a walker) wherever a flow begins, so you know where to begin reading: someone who sets things off there. Click it to choose one of the stories and flows that start there. With many flows the three busiest starts have full-size walkers and the rest smaller ones. While a flow plays, only its own start's walker is full size. An atlas with no flows marks the few things that send work on but that nothing feeds. |
| Hover | A glowing outline around the part under the pointer, and its name in a small tag at the top of the screen. Over a link, port or mark the link's whole route lights up, with a ring at each end, and the tag says what it is and what it joins. The pointer is a hand only where a click does something new: on the part that is already selected, or on an opened part's own die, it stays an arrow. Nothing else pops up. |
| Click | Does what the thing does (select it, open a note, play a crate's flow, open a badge) and puts a card beside the pointer that says what it is: a station, a belt, a port, a crate, a note's pip, a hall floor, a badge, a walker. For a station it also says what its colour, height and base stand for, with the values, each with a small picture of how it is drawn. The card (part card study, round 17) has a head band with an icon for the kind of thing and its name, a left edge in that kind's colour, a status strip for warnings and how to fix them (with **Copy command**), the summary in two lines with **more**, numbers as tiles, then the other facts as rows, and a foot with **Details** first (filled, `d`) and the other buttons with their keys (`e` opens the editor, `g` goes to a link's far end). It stays beside the spot you clicked while you zoom, turn or slide the map, and goes away with ×, Esc, a click on the map or a press anywhere else. It never covers the **‹ Details** tab. How a kind looks is the `cardFamilies` registry and the pictures are `channelGlyphs` (ui/cardLook.ts); a describer can set `family` and `notices` on its card. |
| Click | The thing and what it connects to stay solid. Everything else turns to glass. The selection gets a solid outline, what it uses an amber outline and what uses it a teal one, with their links in the same colours. The card's **Details** button (first in its foot), the **‹ Details** tab on the right edge, a **Details** tab on an open container's name or `d` opens the detail panel; once open, the panel follows each new click until you close it (the same tab, `d`, or ×). Clicking the same thing again puts its card away, with a panel the card opened; a click on bare map only puts things away. |
| Read the panel | The name stays pinned at the top with the trail of what it sits in, the summary, its first why and the actions (Open inside, Centre, Trace, Copy link, X-ray). Under them, up to four tiles with a sparkline each (calls, failing, slowest 5% when live; commits, size, authors) and one line of flags (hotspot, no owner, a broken rule, dependency loops) that each open their tab. Click a live tile for a line per signal over the last 15 minutes, with its logs and errors. Then four tabs: **Overview** (who looks after it, notes, links), **Connections** (a bow-tie of what reaches it and what it reaches, the same as a list, health), **Work on it** (run it, where things go, code, files) and **Numbers** (size, activity, people and age, each with its rank among its kind). A tab with something that needs a look shows ⚑. A note shows its aspect, the sentence and its sources folded; one with no cited source is marked "inferred". Drag the panel's left edge to widen it (300 to 680 px, remembered in the browser). |
| Follow evidence | The hosted file from the source's `url_template`, or your editor with `--root`. |

Everything you can do is in one bar along the bottom of the screen, grouped by job, left to right: **Go** (back and forward, Find), **Depth**, **Look** (Colour, Show, Role), **Read** (Stories, Outline, Matrix, Map, Timeline), then Fit, Settings, `?`, and the validator's errors or warnings when there are any (its notes for the atlas's author are under Settings). Each button's tooltip ends with its key. A button with more choices opens a tray upward, one at a time; Esc or a click on the scene closes it. Whatever is narrowing the scene (a filter, a trace) shows as a chip just above the bar, with × to clear it. A playing flow shows its one caption line there too, unless the Stories dock is open, which shows it instead. The top left names the atlas and where the selection sits in it; each name there is a way back up.

| Control | Does |
|---|---|
| Right-drag | Turn the camera around the middle of the view, so what you are looking at stays put. Alt-drag does the same on a trackpad. (The Free camera turns where it stands; the Orbit camera swings around what you point at.) |
| Drag | Grab the board and slide it: the spot you took hold of stays under the pointer, and the camera's height does not change. It glides a moment after you let go. |
| Scroll | Zoom towards the middle of the view, eased over a few frames, 13% a notch. On a trackpad a two-finger swipe zooms; hold Space while scrolling or swiping to slide instead. |
| `W` `A` `S` `D`, `Q` `E` | Travel over the board at the camera's height, faster the higher you are; `Q` and `E` turn around the middle. Hold Shift to go faster. |
| `Home`, or the compass | Turn back to straight on (the direction Fit faces), where you are. The compass beside Fit points the way straight on is and brightens once you have turned. |
| Right-drag | Turn the camera. With the Free camera it turns where it stands. With the Orbit camera it swings around what you point at. Alt-drag does the same on a trackpad. |
| Drag | Slide the view. What was under the pointer stays under it. |
| Scroll | Zoom towards the pointer. |
| `W` `A` `S` `D`, `Q` `E` | Fly forward, left, back, right, down, up. Hold Shift to go faster. |
| Right-click | A short menu for the thing under the pointer, grouped as Look (open, X-ray, centre), Narrow (trace, isolate), Read (play a flow) and Share (copy a link), with each item's key beside it. The two traces fold under one Trace row and the flows under one Play a flow row, which open in place (‹ goes back). On empty space: frame the scene, copy a link. Up and Down walk the items, Right opens a folded row, Left goes back, Enter runs one, Esc closes it. |
| Hold `i` | Info mode. Every station is named, with the value its height stands for, and every mark is shown whatever the distance. With more than 600 parts on show, the 600 that matter most are named (`INFO_NAMES` in `view/compose.ts`). |
| `Alt` + `←` / `→` | Back and forward through the views you have been in. The same as the two arrows in the toolbar. |
| Double-click | Open a closed container and fly in until all of it fills the part of the view no bar or panel covers. On an open one it only flies there; closing is in the right-click menu and the panel. A station opens into its X-ray. On the circuit layout a part that opens carries a seam and a tab across its top; a part with nothing inside (a person, a part known only by name) has none, and a double-click shows its card, which says "Inside: nothing". A double-click acts on what its first click landed on, so a glass lid opens and nothing else. A container drawn long and thin (more than 6 to 1) lifts its parts into a tray instead of opening in place. If the entity links a child atlas, it is fetched and merged in. |
| Shift-drag | Move a shape. The position is saved to the sidecar. |
| `/` or `Ctrl` `K` | Puts you in the Find box in the bar, which lists parts, flows and stories, and actions with their keys. Enter or a click goes there or runs it. `kind:module`, `risks>0` and the like keep the matches solid and turn the rest to glass; a finished term (followed by a space) becomes a token with × beside the box, and Backspace on an empty box takes the last one off. |
| `?` | A sheet of everything the mouse and keys do. |
| `f` | Frame the whole map: as large as fits where no bar or panel covers it, centred there, facing its long side. |
| `x` | X-ray the selected station: pull it apart into its files and symbols. Again, or Esc, to put it back. |
| `d` | Open or close the details of what is selected. |
| `Esc` | Puts away what is on top, one thing per press: a card, a menu or the large mini-map first, then a tray (Find, Colour, Show, Settings, Help, a role, Live), then a panel beside the map (the Stories dock, the details panel, the outline, the matrix or the timeline; the one opened last goes first). Only when none of those is open does it step out of the map: an opened part, the selection, then the flow, the trace and the filter. In a text box the first Esc leaves the box (and closes the Find results with it); a dock stays until the next. A plugin's own overlays join in through `viewer.onEscape` (ui/escape.ts). |
| `,` `.` | Step the timeline back and forward while it is open. |
| Depth | A switch in the bar with one button per level, named by what that level shows (Repositories, Clusters, Packages…) with how many parts, or − and + with the level's name when there are five levels or more; `[` and `]` step it. Opens the system one level per step, from the closed system to every part. Links stay attached and are routed again at each level. It is the one depth control. |
| Show | A tray that opens on its views, as cards that apply a set of choices in one click (Default, Calm, Structure, Everything), and **Save**, which keeps the current choices under a name, per atlas, in this browser. Under them, folded sections each say what they hold ("7 kinds, all on"): Parts (each repository or board, ◉ shows only that one), Links (each kind and unproven links), Marks (each kind and the start pins), Overlays (history for the selection or for everything; always-on layers such as walkers and X-ray can be switched off too), Boundaries (group boundaries and container floors) and Names. Hiding never moves anything or re-routes a belt. |
| Stories | The Stories button in the bar opens the one place to step through behaviour: the atlas's stories and every single flow. See [Stories](#stories). |
| Outline, Matrix, Map | Switches in the bar (and `o`, `m`, `n`) for the tree of everything, the dependency grid and the overview map. The map is on from the start, small in the top right: click it to enlarge it, then click or drag in it to jump there. The matrix stands at the left beside the map, and hovering a name or cell outlines those parts on the map. |
| Settings | The ⚙ in the bar, grouped: Look (layout, theme, links), Speed (motion, sharpness, the frame-rate readout), This map (moved shapes, the sidecar file, opening another atlas, and the validator's notes) and Move (the camera). |

The camera never goes under the board, and it never looks flatter than 5° above the horizon there. Going somewhere (Find, Back, a click on the mini-map, double-click) flies up, across and down when the trip is long, so both ends are in sight on the way, and takes 0.5 to 1.6 seconds by distance; a story's beats keep their straight 0.8-second moves. How each camera moves is one `MoveStyle` in `viewer/src/scene/cameras.ts` (`MAP_STYLE` is the default, picked in the camera study, round 13), so another scheme is one more style and one `cameras.register` call. A map saved before the Map camera existed comes back with the Map camera; one chosen since is kept.

### Names

How many names are shown is a switch in Show. Two names never overlap. A name normally stands centred above its part. When a more important name is already there (the selection first, then parts, then containers), it leans right of its anchor, leans left, or stands one line higher, and is hidden only when all four places are taken. It keeps the place it found while the camera moves and goes back to the centre once that is free. The rule is `seat` in `viewer/src/scene/pinSlots.ts`, plain arithmetic on rectangles the scene has already measured; `SLOTS` there is the list of places, and adding one gives names another place to go. It runs a few times a second and once at rest, never on every frame.

### Links to an opened container

Some links are written at a whole container: "the proxy calls the frontend". Closed, the container is one shape and the link ends on it. Open, it has no body to end on, and a wire that stops at its outline reads as going nowhere. So the link runs on to the container's door: coming in, the part where work enters (a child that nothing else inside links to but which links onward; an interface wins among several); going out, the part where work leaves. If that part stands open too, the link goes on through its door. Tests, tooling and docs are never a door, and a container with no door keeps the link on its outline. This is a reading of the links inside the container, not a new fact: the link's record, evidence and details are unchanged. The rule is `throughDoor` in `viewer/src/view/doors.ts`; `DOORS.on = false` turns it off, and `DOORS.kinds` lists the kinds preferred as a door.

### Nothing drawn is decoration

Every object in the scene stands for something in the atlas and answers to the pointer. The few that do not (the selection outline, the hover outline, the backdrop) are named in a short exempt list in `src/scene/dataref.ts`. `tests/interactive.test.ts` builds every registered shape and fails if any mesh carries neither a data reference nor an exemption, so a new shape cannot add an inert part.

Marks add the atlas's detail to the picture:

| Mark | Stands for | Shown |
|---|---|---|
| Pip on a roof | One note, coloured by aspect (why, how, when, rule, risk, history) | When the camera is near |
| Train on a belt | One flow that crosses this link: one car per step of the flow (up to 6), so a long flow is visibly long, the lead car lit. Click it to play that flow from that step | Always |
| Boom barrier across a belt | A flow step that only happens on a condition. The arm lifts and drops | At middle distance |
| Port at a belt's end | Where a link leaves or enters a station | At middle distance |
| Hatch in a station's wall | The door a belt's goods come out of, where the belt leaves | At middle distance |
| Load on a railed belt | Live traffic on a pipe whose `flow` is set: how many loads and how fast is the call rate, and they travel the way requests go (both ways for `both`) | Middle distance |
| Spark on a belt | Something published across a boundary, on an arc with a `rate` | Always |
| See-through belt | A link the explorer inferred and could not cite: the same shape as a cited one, drawn as a ghost of itself | Always |
| Ring on top | There is more inside. The name tag says how many (▸ 32); click the count to open it | Always |

### Colour, height, filter, trace

- **Lenses** in the Colour tray (the Colour button in the bar): Kind, Hotspots, Ownership, Age, Live load and Health each set colour, height and base together in one click, and "As drawn" keeps what the atlas chose. **Choose each channel** unfolds Colour, Height and Base, which each take a facet: kind, technology, origin, notes, risks, rules, links in, links out, flows, evidence, children, or any metric the atlas carries. The legend stays on screen in the bottom left while a lens is on, so the tray can close.
- **The legend is a filter.** Click an entry or a stop to keep only those solid.
- **The Find box** takes `key:value` (contains), `key=value` (exactly), and `>`, `<`, `>=`, `<=` for numbers, for example `kind:service risks>0 tech:python`. Bare words match names. Text keys are `name`, `id`, `tag`, `tech`, `aspect`, `group`, `in`. Any facet name is a key too. Matches stay solid and the count is shown. A key the viewer does not know is flagged.
- **Trace** (from the right-click menu) keeps everything upstream or downstream of a thing solid. The chip in the toolbar says it in words ("Tracing what checkout feeds · all steps"), narrows it hop by hop or clears it. A filter's chip says it in words too ("Showing only services · 2").
- When more than one applies, a playing flow wins, then a trace, then the selection, then the filter.

Facets are a registry in `src/view/facets.ts`, and what each kind of drawn thing says and does on click, double-click and right-click is a registry in `src/ui/describe.ts`. Adding a facet or a new kind of mark is one entry, from the core or from a plugin (see [Extending](extending.md#a-facet)).

The address bar always holds the current view (what is open and so how far it is exploded, what is selected, the lens, the flow and step, the colour, height and base facets, the filter and the trace), so any view can be shared as a link.

## Structures from other diagrams

The map opens with no layers on; turn on what you want in the Show tray. The one exception is **Live**: when a live source or the simulator is connected it switches itself on and counts as part of the starting set, so picking a role or resetting the view keeps it. Switch it off in the Show tray and it stays off, and a link that names its layers opens exactly as shared. What you hide there (`hide`, `iso`) is in the address and kept in the atlas's sidecar.

Each of these is a layer in one registry (`src/view/layers.ts`), added by a file in `src/structures/`. The **Show** switches in the controls turn the optional ones on and off, the address bar remembers them, and a switch only appears when the atlas has something for it.

| Layer | Borrowed from | What is drawn | What each part means |
|---|---|---|---|
| Time | Sequence diagrams | While a flow is open, a thin pillar stands on every station that takes part, and each step is an arrow between two pillars, from the station the work left to the one it reached, one level higher than the step before. | Height is order. A bead marks a step that stays in one station. Amber is the current step, blue is done, pale is still to come, grey is the part shared with the flow this one forked from. A dashed amber stub is another way on from that step. Click a rung to go to that step, a stub to follow that branch. |
| Lamps (always) | State machines | A halo floating over the roof of the entity that keeps a lifecycle, cut into one segment per state, in the order the states are written, clockwise from the front. When the keeper is open, the lamps stand in a row along the front of its floor. | Green and thick is the initial state. While a flow plays, amber and thick is the state the flow has left the thing in. Pale is a final state. Click for the state and what leads out of it. |
| Forks (always) | Activity diagrams | A railway points lever at the back corner of the station where a flow can go more than one way. | One notch per way on. While a flow plays, the lever leans toward the way it took and that notch is amber. Click it to choose a way on. |
| Health | Dependency structure matrices, architecture linting | A railed belt's rails are recoloured; the belt, its loads and its trains keep their colours, so traffic and health read together. Belts without rails are recoloured whole. | Red carries a dependency loop or breaks a `constraint`. Amber runs against the direction most links between the atlas's ordered layers take. Everything else keeps its colour. The belt's card and panel say which finding and why. |
| Matrix | Dependency structure matrix | A grid beside the scene, one row and column per thing in view that has a link, in the floor's left-to-right order. | A filled cell means the row depends on the column, and the number is how many written links stand behind it. Cells take the health colours. Click a cell to select that belt, a name to go to that thing. With more than 36 things, zoom into a part to see its grid. On a map of 2,000 things or more the grid is of folders instead (`folderMatrix`): one row per child of the picked folder, or of the top of the map, each cell the count of every dependency from inside the row to inside the column, busiest first, with links to rails left out until **Count links to rails** is ticked. Pick a row to go down into it, **Up a level** to come back. Why: the links in view are merged to a budget on a big map, and a few headers everything uses would fill their column and hide how the rest hangs together. |
| History (needs an overlay file) | Code cities, change-coupling maps | An arc over the map between two things that change in the same commits. | Thickness is how often. Solid means the atlas also links them. Dashed red means nothing in the atlas links them, which is the pair worth looking at. Only the arcs of what is selected or in focus are drawn, unless **all** is chosen beside History in the Show tray. |
| X-ray (`x`, or X-ray on a station's panel) | Exploded views, cutaway drawings | The station lifts open into a stack of floors, one per file it owns. A station with one file shows the file as a plate with its classes, functions and methods as floors on it, methods narrower inside their class. Without measured files it stacks its children, else the files its evidence cites. | Thickness is lines of code (log scale). Colour runs calm to red with branches per 100 lines; test files take the "how" colour. The ticks along a floor's front edge are its symbols, the studs are TODOs, the pips are notes pinned by the lines they cite, and a riser climbs from each belt to the floor its evidence cites. Click a floor for its card, double-click to open it in the editor. Esc or `x` puts it back together. |
| Timeline (the switch in the bar, or ⏱ Back on the Live bar) | Version-control replay, time sliders | A strip above the bar: a row of activity bars (commits per step), a slider, ▶ play, ‹ › and Now. One strip drives every clock: **History** walks the git timeline, **Live** scrubs the last 15 minutes of live data. | On a history date every metric with a series takes its value then: heights, colour and gauges move, couplings appear when the pair first changed together, and things not written yet turn to glass ("N not written yet"). If colour is still the atlas's own, it switches to commits in the last 90 days so the change shows. `,` and `.` step. The date is in the link (`at=2026-02-01`). |
| Mini-map | Maps | The floor from above, beside the controls. | Squares are stations (amber for the current step, blue for the selection, faint for glass). The ring is where the camera looks and the tick points back toward it. Click or drag to look there. |

New kinds and facets that came with them: `actor` is drawn as a figure and `table` as a shelf inside its datastore. `verifies` is a dashed line from a test to what it checks. The facets **Dependency loop**, **Health findings**, **Tests**, **Lifecycle states**, **Inheritance depth** and **Change coupling** can drive colour, height, base and the filter like any other.

The detail panel gains four sections: the lifecycle of an entity, the health findings on a belt or inside an entity, what a step carries and where its flow can branch, and **Cited lines**, which shows the lines of code a note or link cites. Cited lines needs `--root` for that source, is read through the local server only, and never leaves the machine.

A clock is one entry in the `clocks` registry (`src/time/clock.ts`): a label, the stops it can show, what is shown now, and how to go to a stop. History and Live are the two in `src/time/index.ts`; anything with a timeline can add a third without touching the strip.

To add a structure: write a file that registers a layer, return `extras` (tubes and boxes), `marks` or belt colours from its `compose` (or give it a `mount` to draw beside the scene, as the matrix and the mini-map do), give every part a `DataRef`, register a describer for each part in `src/structures/describe.ts`, and import the file in `src/structures/index.ts`. `tests/structures.test.ts` fails if a part has no describer. A plugin adds a layer the same way through `viewer.layers` and `viewer.describers`; see [Extending](extending.md#a-layer-and-what-its-parts-say) and the `neon:glow` layer in `examples/plugin/`.

Health finds loops at every level of the tree, but a link to or from an outside service (an `external_service`, anything with `origin: external`, or a container holding nothing else) never closes one: two codebases that call the same service, or that the service calls back, do not need each other. `codeatlas health` and the viewer run the same cases from `tests/fixtures/health/`, so they agree.

## Stories

A flow is one straight path set off by one trigger. A story composes flows into what a person does from start to end. Both open on the same storyboard, and a flow that is in no story opens as a story of one beat, so there is one way to step through behaviour.

When the atlas draws its users (entities of kind `actor`, which the skill gathers in a People group), they are the one place reading starts and nothing is scattered over the map. Click a person to choose one of their user stories or the flows they start, where you clicked (stories first, marked ◆, then flows ▶, then About for the usual panel). A story goes to the person its actor names (whole name first, then a shared word, then whoever starts its first flow); a flow goes to whoever has a link into the place it begins. Right-click the People group for every story, including any matched to no one. Flows nobody starts (a timer, another service) are reached from the Stories dock.

An atlas that draws no people gets a walker wherever a flow begins, in place of a start marker. It is the same cut-out as an actor, standing on a disc cut into one segment per flow that begins there; the one playing now lights up. Click the walker to choose one of the stories and flows that begin there (stories first, marked ◆). Click a segment to play its flow. A walker takes the colour of the first story's actor that begins there, or the start green when no story does. While a story is open, the walkers it uses stay bright and the others fade.

The dock lists stories by the person who lives through them: a row per person with their stories as cards (each says how many chapters it has and about how long it plays), then **Runs by itself** for flows no person sets off, then the guides, then every single flow, folded, by the codebase it starts in. An atlas that draws no people groups its stories by the words of their actor. Searching opens the folded flows.

A story opens on its whole route. Every place it goes is framed to fill the part of the map the dock leaves free, the route draws itself in chapter by chapter in each chapter's colour (about five seconds), and a numbered pin stands where each chapter starts, raised on a short stem so it does not cover the names (click one to ride that chapter). The caption says what the story is, how many chapters it has and about how long it plays, with **▶ Start**. The side panel closes while a story is open, so the map has the width, and comes back as it was when the story closes.

A story is read a chapter at a time. A chapter is a flow, a moment, a decision, or a later pass of a loop: the first pass of a loop is shown in full and each pass after it is one chapter ("The same again, for each product"). Next (Right) rides the chapter: the marker goes from one key stop to the next, a key stop being a hop that moves to another part of the code, and the hops in between fold into the key they lead to ("(+3 inside checkout)"). Key stops in a row on one closed part are one stop, whose card says what comes next inside ("then cart, catalog, currency…"). Each key is held until the marker has landed. Back (Left) goes to where the chapter before ended. **Chapters** in the header (or Down) opens the chapter instead, so Next and Back step one key stop at a time; Up closes it again. A flow opened by itself is one chapter, so there Next and Back always go one step at a time.

| On the blueprint | Means | Click |
|---|---|---|
| Lane | The person at the top, then each part of the code the story reaches in the order it gets there (the top groups of one codebase, or each codebase when it passes through several), then everything outside. | Shows that part in the scene |
| Column | One chapter, left to right. The one being read is wide; the ones read are in their colour, the ones ahead are grey. | Rides that chapter |
| Dots in the wide column | Its key stops, joined by the route between them. A square is a moment outside the code, a diamond is a decision. | Opens the chapter on that stop |
| Dots in a narrow column | The lanes the chapter touches. ↻ marks a later pass of a loop. | |
| Dotted line | The line of the story through every chapter. | |

The caption names the chapter in large type, says where it is once ("Chapter 3 of 15 · stop 2 of 4"), then says in one sentence what happens at this stop. When the story moves on to a new place, a card at the top of the map says why it goes there (→ the place, then the step's `why` from the atlas, or, for a step without one, the link it takes, what it carries and when), from the moment it sets off until you have had time to read it; the dock shows the written why again above the caption. Play waits for the why to be read before moving on. There is one numbering: the marker in the scene carries no number, only the name of the place when that place is inside a closed box. A loop shows which pass this is (↻ per product · pass 1 of 3), with − and + to change how many passes there are. **Detail** (or D) adds more and is off until you turn it on; it is remembered. With it on a step also shows where it happens, how it arrives (the kind of link and its label), what it carries, the state it leaves something in, where the code is, its notes, and **Also through here**: the other flows that pass through the same place. Taking one that is not in the story leaves it, and a breadcrumb in the header brings you back to where you were. A decision always shows its avenues; picking one rides on down it.

On the map, the chapter being read is solid, the rest of the story is faint glass in its own colour, and everything else is plain glass. The chapter's whole route is drawn over the map from its start, solid in the chapter's colour where the story has been and dashed where it is going, and the chapter before it only very faintly, so you see where you came from and where it goes without the map filling with lines. Once the marker has landed, a card beside the place names it and the part of the code it is in; it is the only name the story puts on the map. A moment is said by the person: the card stands beside them on the People board with their name and what they do.

Play (Space) rides chapter after chapter. Every hop travels for 1.5 seconds and every stop is read for 2.2, wherever it is in the chapter, while a line fills across the top of the caption. The speed button (0.5×, 1×, 1.5×, 2×) changes the pace of everything that plays and is remembered. Play carries on through a choice down the avenue already picked. Anything done by hand pauses: a click on the blueprint, Left or Right, a branch, a step from the bar. ▾ folds the blueprint away and keeps the title row and the caption.

A new chapter shows its name over the map for a moment while its route draws itself in, dashed, from start to end. The camera takes one shot that holds every place the chapter goes, then comes in to one riding height and slides along with the marker for the rest of the chapter, with no pulling out and coming back in between stops. A later pass of a loop and a moment leave the camera where it is. Dragging the scene takes the camera back. The marker never gets smaller than a readable dot. Whatever is framed is centred in the part of the scene the dock does not cover. While a story is open the scene keeps only what the story touches solid, by filtering on a facet (`story1>=1`) that is also on offer under Colour as the order the story reaches things.

While a flow is being read it is the only thing that moves. The step travels as a comet along its link, in the link's colour; where it lands a ring opens once on the roof and fades, never wider than a small part, and one light stays on the roof while you read it. Where a link ends at the edge of a big part, the marker eases the rest of the way to its middle. Trains, pulses, live calls and the parts' own animations hold still until the flow is closed, and the flow being read has no train of its own.

Starting a flow anywhere else (a crate on a belt, a walker, the right-click menu, the panel) opens it in the dock: inside the open story when the flow is part of it, otherwise by itself.

### Stories on the page

An embed opened with `?embed=1&stories=page` leaves the Stories dock out and lets the page around the frame list and follow the stories in its own style (story/host.ts). The map plays a story exactly as here: the camera, the marker, the spotlight, the numbered pins and the pace. The two talk with `postMessage`; the frame only reads messages from the page that holds it, and sends only what the atlas shows anyone who opens it.

| From | Message | Means |
|---|---|---|
| Frame | `{source: "codeatlas", type: "stories", stories}` | Sent once the map is up. Each story is `{id, name, summary, actor}`. |
| Frame | `{source: "codeatlas", type: "story", story, chapters, chapter, stop, stops, caption, reason, fork, ask, playing, seconds}` | Sent after every change. `chapter` is -1 on the whole route; each chapter is `{label, kind, pass}`. `reason` is why the story came to this stop, `{to, from, text, written}`, or null. `fork`, at a decision, is `{ways, taken, waiting}`: each way `{when, what, why, chapters}`, the way taken, and whether playback stopped there for the reader to pick on the map. `ask`, while playback waits before a step that does not always happen, is `{to, why, when}`. Both are null otherwise. `story: null` when it closes. |
| Page | `{target: "codeatlas", type: "open", story, chapter?, play?}` | Open a story, optionally at a chapter (from 0), optionally playing. |
| Page | `{target: "codeatlas", type: "play" \| "pause" \| "next" \| "back" \| "close"}` | What the dock's buttons do. |
| Page | `{target: "codeatlas", type: "chapter", chapter}` | Ride one chapter; -1 goes back to the whole route. |
| Frame | `{source: "codeatlas", type: "view", levels, level, layouts, layout}` | Sent after the map opens or changes layout, for a page that draws the depth control and layout switch itself (`EMBED.corner` `"page"`). Each level is `{label, count}`, each layout `{name, label}`. |
| Page | `{target: "codeatlas", type: "depth", level}` / `{..., type: "layout", layout}` | Open the map to a level (from 0), or switch to a layout named in `view`. |

The order, the chapters and the blueprint are pure functions in `viewer/src/story/model.ts` (`sequence` with `fold`, `blueprint`, `componentOf`, `playSeconds`), and the dock is `viewer/src/story/dock.ts`. How a story moves is eleven knobs in `viewer/src/story/motion.ts` (`MOTION`, the `story` knobs in `debug().knobs`): the camera, what travels, the route, the landing, the names, the spotlight, stops inside a closed part, the beat, moments, chapter starts and the opening view. They play with `PICKED` (Chris's picks, story motion round 19); `TODAY` brings back how stories moved before, and each knob has the other options the tuner page offered. A story's place is not yet saved in the address bar.

## A page's own look

Every panel, card, button, tab and label reads a small set of **UI tokens**, declared at the top of ui/style.css; nothing in the UI reads the scene's colours directly. Unset, each token follows the atlas's theme, which is CodeAtlas's own look. A page that frames the viewer (or links to it full screen) can restyle all of it by naming its own stylesheet in the address, `?ui=/static/my-look.css` (ui/pageTheme.ts). The viewer adds that sheet after its own, marks `<html>` with `ui-page-theme`, and waits for it (at most 1.5 s) before drawing, so the first frame is already in the page's look. Only a page that asks gets it: a frame on any other site keeps the viewer's look. The sheet must be on the viewer's own origin, so a link cannot pull in a stranger's styles.

| Token | Set on | What it is | Default |
|---|---|---|---|
| `--ui-font` | `:root` | Body text | system UI face |
| `--ui-mono` | `:root` | Numbers, commands, code | system monospace |
| `--ui-display` | `:root` | A panel's or card's name | `--ui-font` |
| `--ui-label-font`, `--ui-label-case`, `--ui-label-spacing` | `:root` | Small labels: tab names, section heads, tile labels, note tags | body face, as written |
| `--ui-round` | `:root` | Every rounded corner is its size times this; `0` squares them all (dots stay round) | `1` |
| `--ui-shadow` | `:root` | The shadow under cards, panels and menus | soft dark shadow |
| `--ui-ink`, `--ui-muted` | `#app` | Text, quiet text | the theme's `ink`, `muted` |
| `--ui-panel`, `--ui-border` | `#app` | A surface's fill and edge | the theme's panel colours |
| `--ui-accent`, `--ui-accent-ink` | `#app` | Focus, the picked thing, links, filled buttons; text on the accent | the theme's `accent-1`; the background |
| `--ui-bg` | `#app` | Behind surfaces | the theme's background |

The colour tokens are set on `#app` because their defaults follow the atlas's theme, which the app writes there; write `html.ui-page-theme #app { ... }` in the page's sheet so it wins. A sheet may restyle anything else too (the viewer is a separate document inside a frame, so declare any web fonts in it again); prefix such rules with `html.ui-page-theme` so they outrank the viewer's own, and keep them few, since class names can change between versions. The scene itself (shapes, prints on boards, the backdrop) never reads the UI tokens.

## Team

When the atlas has `teams` (read from CODEOWNERS and `.codeatlas/team.toml`, see [team knowledge](team.md)), selecting a thing answers three questions before any detail:

- **Who looks after it**: each owning team, its share of the files when more than one team does, where that came from (CODEOWNERS, team file or proposed), the contact with a copy button, and the team's links. Clicking the team's name filters the scene to everything it owns. A thing with code and no owner says so and offers to show everything else with no owner.
- **Read more**: the thing's own links (docs, design files, dashboards, runbooks).
- **Run it**: on a repository, the tools it needs and its setup, build, test and run commands, each with a copy button.

**Colour → Team** colours the scene by the team that owns most of each thing, with a legend entry per team and one for `nobody`. The filter understands `owner=Notifications`, `owner:"API guild"` and `owner:nobody`.

- **Where things go**: the homes in a thing (see [homes](team.md#homes-where-a-new-thing-goes)): the pattern with a copy button, limits, an example, who to ask, a button that starts the recipe, and how many files follow it, with the ones that do not and why.
- **Why it is built this way**: the decision records that shaped it or what holds it, newest holding first, each with its status, date and the record itself. A replaced decision is struck through and links to what replaced it.
- **In the team's words**: the team's terms for it, with what they mean and how sure that is.

### Ask it

Type a question into **Find**: "Where does a new icon go?", "Who owns the mailer?", "What uses the store?", "How do I add an icon?", "How do I run it?", "What does Reminder mean?". The answer shows above the names that match, with a place, a person and a next step, and how sure it is (agreed by a person, read from the team's files, or proposed). A question never filters the scene. Enter goes to the place; **Show me** and **Follow the recipe** do the same from the card. It is the same grammar as `codeatlas ask`, so the command line and agents get the same answers.

### Roles

**Role** in the bar picks a lens: newcomer, programmer, lead, designer, artist, product, QA, ops, security, writer, data, support or contributor, plus any the team adds with `[[lens]]`. A lens sets a starting view (what colours the scene, which layers are on, a filter, how far it opens, plain or code labels, which panel sections come first) and lists the questions that role asks first, filled in from this atlas so a click gives a real answer. Nothing is hidden for good: every control still works. A first visit asks once, on a short card of six broad roles with **More roles** for the rest and **Just show me the map** as the main button, which skips it; the choice is kept in the browser and goes in a shared link as `role=`. In the Role tray, **Just looking** turns it off. Plain labels put the team's word on the map where exactly one agreed term names a thing.

### Layers and facets

- **Where things go** (Show tray): a lit slot on each place that is a home, green when its files follow it, amber when some do not, faint while only proposed.
- **Decisions**: a flag over each thing a decision record shaped, grey once it no longer holds. `decision="<id or title>"` in Find lights up what one decision shaped.
- **Colour → Stage** (experimental, production, deprecated) and **Colour → Sensitive data** (the most sensitive data a thing or anything inside it handles, from tags such as `pii` and `payment`). `term=Reminder` finds what a word names.
- **Asset sets** are shelves. An amber block on a shelf counts the files nothing names.

### Guides

Tours (CodeTour files) and recipes (`[[guide]]` in the team file) are listed under **Guides** in the Stories dock and stepped through like a story: each stop is a place to look, each edit a change to make, with the lines to read. A role's guides come first.

### Published sites

`codeatlas publish` writes the viewer with a `site.json` beside it. Opened from there, the viewer loads the published atlas, its vocabulary and the team's saved layout (until a reader moves things), uses the site's title, and when the code has moved on since the atlas was made says so in a line at the top.

`codeatlas publish --one-file` uses a second build of the viewer, `dist/one/index.html` (`vite.one.config.ts`), with every script, style and the route worker inlined, since a page opened from disk may not load files beside it. The site's files travel in the page as one JSON block, and `src/pack.ts` answers the viewer's fetches from it, so the rest of the viewer reads it exactly like a published folder.

Code: `viewer/src/team/` (model, knowledge, facet, panel sections, homes, decisions, terms, assets, ask and answer, lens, site, CSS), mounted by one import and one call in `app.ts`. Sections are placed with `Registry.registerAfter`. Two small hooks let it reach the bar without the bar knowing about it: `findAnswers` and `barTrays` in `ui/answers.ts`; `panelFirst` in `ui/panel.ts` orders sections for a role, and `sceneNames` in `view/compose.ts` supplies plain labels.

## Layouts

Layout is a setting with two choices, Circuit (the default) and Factory. Both are computed from the same data and can be switched live. A plugin can add more (see [extending](extending.md)).

- **Factory.** A plant on a floor. Work arrives at the gatehouses on the left, passes from machine to machine on roller belts and leaves on the trucks on the right. Round 16 (Chris's picks on the factory tuner page) gave it a part for every kind of thing, the way the circuit has one.

  | Plant | Atlas | Why |
  |---|---|---|
  | Yard, asphalt with a road round it | the system | What every building stands in. |
  | Building, cut away | a repository | A concrete slab, back and left walls standing so you see in from the front, a kerb on the open sides, a column grid, the walls banded in the building's own colour, its name painted along the front. |
  | Painted bay | an open package or cluster | The floor painted a dark shade of the area's colour, a tape line round it, yellow hatched corners, its name stencilled at the front left (the `+factory-signs` layer). |
  | Sawtooth shed | a closed package or cluster | Solid lower wall, clerestory glass, a sawtooth roof tinted in its colour, the name on the front fascia. Inside, a model of each part where it stands when the shed opens: the plan is held, so opening moves nothing. |
  | Machine | a module | Work drops into a hopper on its intake side (left, where belts arrive) and leaves down a chute on the far side; a panel in its colour across the front, a stack light lit by its gauge (`fill`), the name painted on a dark top guard. Height is size, kept under 1.5. |
  | Tank farm | a datastore | A bunded pad with one tank per table, a band in the store's colour at the level a bound gauge reads. A table on its own is one tank. |
  | Gatehouse | an interface | A booth with a window band in its colour and a yellow and black barrier arm per lane. Down the left edge, where work arrives. |
  | Truck | an outside service | A box trailer in its colour backed up to its bay, a yellow stripe per group of callers. Down the right edge, where work leaves. |
  | Filing cabinet | a document or config | One drawer front per page. |
  | Robot arm | a job (`beacon`) | Swings over, dips and swings back once per run (`pulse_rate`); still when the rate is unknown. |
  | Parts bin | a symbol (`pebble`) | Open-fronted, in the symbol's colour; public ones have a yellow label. |
  | Worker | a person (`figure`) | The cut-out every layout shares, in a yellow hard hat on a walkway ring. |
  | Round sorter | a hub | Trays run round a ring as fast as the hub dispatches (`speed`); a chute per connection. |
  | Utility main | something 4 or more others use | A pipe on stands with a drop valve per user and no belts to it; picking a user shows its own links again. |

  - Colour is kept for meaning, as on a high-performance control screen (ISA-101): bodies are steel tinted towards their colour; the colour itself is on panels, bay floors, tape and trucks.
  - Belts (`pipe`, `arc`) are slim roller conveyors: a dark bed between steel rails, wider only where they carry more (a bundle or a shared trunk), the link's colour on a short tag where it leaves and on the arrow where it arrives, chevrons along it the way the work goes. Messages run as a tote lane; a guess is dashed. One tote per flow rides each belt. Belts turn less, gather into trunks and stay out of buildings neither end stands in (`AISLES` in factory/index.ts).
  - The plan is held, as on a small circuit board: laid out once fully open, each outline kept, docks on the left, trucks on the right, tooling, tests and CI along the front.
  - X-ray on a factory lifts the part onto its own workshop floor, the way circuit lifts a breakout board, with the same refs, so every spot answers the same way in both layouts. The floor is a concrete slab with the part's die painted in its colour, a tape line round it and black and yellow hatching in the corners. It hangs from crane chains: four chains from its corners up to a yellow hook block and the cable on up, so nothing stands between it and the part. The name is on a raised steel plate in the back corner, with kind, technology and size under it. Each file is a station, a small machine as big as its lines, steel tinted by the part, the name painted on its dark guard and a stripe down its front in its branch density (tests in the test colour). Its functions and classes are a parts list on its top in line order: a square in the kind's colour, then the name, private ones dimmer. Each link is a pipe out over the floor's edge, a flange at the die and a band in the link's colour, named past its end: what uses the part on the left, what it uses on the right. A little conveyor runs from the pipe to the file its evidence cites, with a tote at the file. Notes are signs on posts in the note's colour. A container shows each child as the part it is on the map, on a painted pad, named, with its size and what is inside. A part with no measured files shows itself as drawn on the map, with the paths it cites, its summary and its notes, on a notice board framed in yellow. The front edge prints a key ("pipes: links · signs: notes · stations: files"), and a **× PUT BACK** tab sits in the back right corner. The look was picked on the round 18 tuner page. Every choice is a field of `XCARD` in `viewer/src/factory/xray.ts` (the `factory-xray` knobs): `XCARD_PICKED` is what it draws with, `XCARD_TODAY` is the old stack of floors, and each row's other options are there too (a blueprint or mezzanine deck card, a pole, scissor lift or hose, pallets or painted zones, valves, belt stubs or painted arrows, painted lanes or an overhead rail, stack lights or floor beacons, a stencilled name, crates, words only). The circuit and the factory share one card builder, `liftedCard` in `xray/card.ts`; a layout dresses it through a `Dress`.
  - Every choice is a knob in `viewer/src/factory/knobs.ts`: `PICKED` is what it draws with, `TODAY` draws the factory as it was before round 16 (glass plates and halls, coloured bars, a production line that folds back and forth, railed conveyors with trains of crates), and each knob's other options are there too (pallet racks, a dock door, a shipping container, a notice board, a time clock, a crate, a tote stack, an overhead track, fenced cells). A plugin reaches them through the `knobs` registry. Everything lives in `viewer/src/factory/` and is added through the registries (strategy, skin, shapes, a layer).
  - With `plan: "line"` the line arrangement decides: a relationship passes work from its `from` to its `to` and a flow from each step to the next; children get a stage as far left as their inputs allow, stations of one stage share a column ordered so links run straight, a loop's weakest link runs backwards, a station with no links is placed by what it does for the outside, and a long line folds back and forth across the hall.
  - With a lens on, a runtime boundary is a low ring wall (solid for a process, striped for a container, dashed for a network) and a layer stands on a terrace: the first layer in the order stands highest.
- **Circuit** (default). Electronics. An atlas can ask for another layout in `layout.strategy`, and the last layout you picked in Settings is remembered per atlas in its sidecar.

  | Electronics | Atlas | Why |
  |---|---|---|
  | Chassis | the system | It is what every board is mounted on. |
  | Board, on standoffs | a repository | Built, versioned and swapped as one unit. Each board has its own solder mask colour. |
  | Zone, a copper pour | an open package or cluster | Flush with the board: a darker fill in the zone's own colour with a bright outline, its name and how many parts it holds printed in the corner. On a board too big for names (2,000 parts and up) it is silkscreen brackets. |
  | Smoked glass lid | a closed package or cluster | The parts inside at reduced size, each where it stands when the lid opens, under tinted glass on four gold posts. The name and the part count are printed on the glass. Opening it changes nothing underneath, so the eye keeps its place. |
  | Marked package | a module | An opaque body in the module's colour with its name printed on top, and under it the language and size when there is room. A stripe down the left side is the gauge (`fill`), lit from the bottom in good-to-bad colour, with one tick per part inside (`floors`). More code is a bigger, taller package. It has legs only where links meet it. |
  | Part by package | a symbol (`pebble`) | Two-ended for a function, a square chip for a class, a banded diode for a type, a round part for a value. Public ones have gold ends and a lit dot. |
  | Daughterboard on pin headers | a closed repository or system | One chip on it per thing inside, so the count reads before you open it. |
  | LED on two legs | an entry point (`beacon`) | Flashes once per run (`pulse_rate`). |
  | Clock crystal on pads | a hub | A metal can on a base in the hub's colour, its name on the base, one light on top that beats at `speed`. Its links are ordinary traces that end on its pads, so nothing is drawn that is not a link. |
  | Memory carrier | a datastore | A small board with one memory chip per table, each printed with the table's name, and the store's name along the edge. When `monitored`, a clear capacitor at the end fills to `fill`. |
  | Shrouded socket with a ribbon, left edge | an interface | One wire per lane, the first red. The ribbon glows in time with incoming calls (`rate`, when monitored). It sits where work arrives. |
  | Ganged network ports facing up, right edge | an outside service | One port per endpoint you call, a plug pushed in from above per caller group, its cable bending back off the rear. The ports face up so the camera, which looks down on the board, sees every mouth, light and plug. Each port's activity light blinks at the call rate (`rate`, when monitored). Proportions are in `JACK` (circuit/parts.ts). |
  | Standee on a gold pad | someone who uses it (`figure`) | The factory's person shape, so people look the same in every layout. One ring on the pad per story they start (counted from stories whose `actor` names them). |
  | Chip with a window of pages | an artifact | Written once and shipped. One lit line per file (`pages`). |
  | Strip along the front edge | anything tagged `tests`, `tooling` or `ci` | Attached to the board, not part of the running circuit. |
  | Thin copper trace | a link inside one board | Lanes side by side are a bus: one lane per relationship in the bundle, up to five. The copper is plain; the link's colour is in its arrow and in the gold leg and foot where each lane meets a part. Bends are plain copper. A health layer recolours the copper. A link with no cited source is dashed copper. |
  | Ribbon cable, with a plug at each board edge | a link that leaves a board | One wire per relationship, the first red, as plain as a trace. A call between repositories is a network or process hop, and should not look like an in-board call. |
  | Shield can | a `process`, `container` or `network` lens | Things under one shield run together. Layers and hosts are a frame without walls. |

  - A board is a repository, not a running process. Shared code can run in two processes at once, and a chip cannot be soldered to two boards. Processes are lenses instead.
  - An atlas with no repositories still gets boards: whatever holds things at the top level is one.
  - A board is cut to what stands on it: empty bays of three grid squares or more are cut out of its edge, never a hole in the middle, and never where a trace runs. Knobs: `CUT` in `circuit/cut.ts`, and `SMALL.cut` switches it off. Boards of 2,000 parts and up stay whole.
  - Names are printed on the part (chips, hubs, datastores, glass lids, poured zones), so they stay attached at any angle and cost no page layout. A name that does not fit is squeezed, then cut with an ellipsis. Boards and symbols keep floating names. All prints share one mesh and one texture (`scene/prints.ts`); a layer adds one with an extra of kind `print`.
  - X-ray on a circuit lifts a small breakout board above the part, joined to it by a flex cable from the part's back edge. The board is the part's colour, darkened, with plated edges and a mounting hole in each corner; the name is printed in its back corner with kind, technology and size under it. Each file is a black chip sized by lines with its name on top (along its length when it is long and thin); its symbols are legs down its sides in line order, public ones long and gold, private ones short and tin, each with a dot in its kind's colour and its name beside it. An empty file is an unfitted footprint. A container shows each child as the part it is on the map, named, with its size and what is inside it. Notes are lit LEDs on the file their evidence cites. Every link is a gull-wing leg out of the board's side, named past its tip on a dark backing: what uses the part on the left, what it uses on the right, busiest first. A copper trace with 45° bends runs from the leg to the file its evidence cites. A part with no measured files (most atlases only cite paths) shows itself as drawn on the map, with the paths it cites, its summary and its notes printed under it, and a thing with nothing inside opens the same way. The die is drawn 1.5 times the part (at least `DECAP.smallest`, at most `DECAP.largest`) so names fit, and the sides are only as wide as the legs. The board stands clear of taller neighbours and name tags under it are hidden. Each spot that acts has a fine light rim, a link's whole row (lead, leg and name) answers for it, and the board's front edge prints a key ("legs: links · lights: notes · chips: files"); a **× PUT BACK** tab sits in the back right corner, with a **DETAILS · D** tab beside it that opens the part's details. The look was picked on the round 15 tuner page. While a part is open the pointer is a hand only where a click does something new, the spot under it is outlined and a chip says what the click does ("Click · the link to grafana"). A click inside shows that spot's card where you clicked and the part stays selected: a pad's card names both ends with **Go to …** (`g`) and **Show the link**, a note's card is the whole note with its sources and **Details**, a file plate's card says what cites it and how to measure it. Neighbours turn to glass; clicking one puts the part back first. Knobs: `DECAP` in `circuit/decap.ts`, `SEAM` in `circuit/seam.ts`, `OPEN_IN_PLACE` in `ui/describe.ts`. What a click will do comes from each describer's `verb` (`ui/affordance.ts`). A layout picks its x-ray by registering a style under its own name in `xrayStyles` (`xray/styles.ts`); without one it gets the stack of floors.
  - Fewer marks ride a trace than a belt: no port blocks, hatches or travelling loads, and no flow puts crates on it. Live calls still fly.
  - Under 2,000 parts every part is an obstacle to the bus router, so no link passes under a part (`FINE_BELOW` in `circuit/bus.ts`).
  - Traces leave a part by any side, each on a pin of its own, avoid each other, and turn at 45 degrees. A link between two parts of one board never leaves that board.
  - The mapping follows the shape the atlas's style rules chose, not the kind, so an atlas that draws something differently on purpose keeps its meaning. A shape from a plugin is left as it is.
  - Colour, height and base still mean what the atlas and the Colour, Height and Base controls say. A chip's body is a dark tint of its colour and its face is the colour itself.
  - It lives in `viewer/src/circuit/` and touches nothing else: a layout strategy, a skin, a router, its shapes, an x-ray style and a marking layer, all added through registries, and the arrangement its strategy passes to the layout engine. Three small hooks reach outside it: `Strategy.fit` lets a layout change looks once everything is placed and routed (the board cut), `ConnectorShape.drawsInferred` lets the trace dash a guessed link instead of the scene ghosting it, and marks ask whether a link is a trace. Chris picked each part's look in shape review rounds 6, 7 and 9.

  - **Small boards are placed by signal flow** (`viewer/src/circuit/small.ts`, maps under 2,000 parts). A small board is read, not surveyed, so it follows the rules of a hand-drawn schematic. Where: every container's parts stand in columns by how far along the work they are, left to right, each part level with what it talks to, so most links run straight. Parts with no link to their neighbours fill the short columns and take no column of their own. A strip that would be much wider than deep is broken into rows the way text is: every row reads left to right and the next starts below on the left. The channel between two columns widens only when links turn in it. Why: the line arrangement the factory uses folds a long line back like a snake, and on a real four-repository map 42% of links then ran right to left; with rows it is 19%. Every number is a field of `SMALL` in that file.
  - **Edge parts stand level with what they serve** (`viewer/src/circuit/arrange.ts`). Connectors down the left edge, sockets for outside services down the right and tooling along the front are ordered and placed beside the parts they are linked to, not centred in the order the atlas lists them.
  - **Rails on a small board.** Under 2,000 things the circuit layout makes a rail of anything at least 8 others link to (`Strategy.smallRails`; other layouts leave small maps without rails). The bus bar stands along the back edge of its container, as power runs along the top of a schematic. On the same four-repository map this takes 97 of 499 wires off the board and nearly halves the places where two cross.
  - **Small boards use buses too.** Links between two zones share one trunk in the channels (`circuit/bus.ts`), with corners cut like any trace. `SMALL.router = "trace"` gives every link a path of its own on the grid instead; then short links are routed first, a shared track is cheap, and a link prefers to leave a part on the right and arrive on the left.
  - **Boards stand where their cables are shortest** (`viewer/src/circuit/chassis.ts`). On the chassis nearly every board talks to nearly every other in both directions, so there is no line to follow. What: the boards that exchange the most stand side by side, people stand beside the boards they use, a shared outside service beside its heaviest user, and whoever starts the work is to the left of whoever is called. How: a candidate is an order of the boards and a chassis width; the boards are set down one after another, each as far back and then as far left as it fits, so boards of very different sizes close up. Its price is cable length, plus work that would run right to left, plus chassis size and shape. Up to six boards every order is tried; above that the search starts from a few orders and swaps boards while that helps. Every number is a field of `CHASSIS`. `SMALL.chassis = "flow"` places boards like parts instead. A placer is a named function in `PLACERS` (`circuit/small.ts`): the same contract as an arrangement, so another one is one line to add.
  - **A long row of edge parts is folded.** A row of connectors, sockets or tooling longer than the board's own parts stands in two or three lines side by side (`SMALL.fold`), so ten sockets do not make a board twice as deep as its circuit. A container that holds nothing but edge parts (a zone of outside services) folds too, from six parts up.
  - **Rows of about the same length.** When a board breaks into rows, the breaks are chosen so that the longest row is as short as it can be, which leaves no bare corner beside a short last row. `SMALL.pack` (off) also tries shallower columns for a board in rows and keeps the placement that covers the least floor; on the maps measured it saved floor and trace length but raised the number of crossings, so it is a knob and not the default.
  - **Feedback is tinned.** A small board reads left to right. A link whose target stands to the left of its source runs against that: something answering back, or a loop. Its copper is drawn tinned, a pale steel (`FEEDBACK` in `circuit/trace.ts`), so the few links that go back are told from the many that go forward. A health colour still wins, and a dashed link is still one nobody cited a source for. `SMALL.feedback = false` turns it off; big boards do not use it.
  - **Boards that stand close still have a channel between them** (`circuit/bus.ts`). The bus router draws its channels a fixed distance out from every zone. Two zones closer than that had no channel between them, and a link between them went round the outside of a whole board. Such a gap now gets its middle line.
  - **Opening a zone does not move a small board either** (`viewer/src/circuit/footprint.ts`). What: at every explode level each thing stands exactly where it stands when everything is open, so stepping the explode control reveals parts and moves none. How: a small map is cheap to lay out, so it is laid out once with everything open, and the size each container has there is the size it always has. Closed, it is a `package` that fills that outline, coloured as the chip it used to be (a board in its mask colour), with one gold band per level of containers inside. Open, it is never smaller than that outline (`LayoutNode.hold`, honoured by the engine), even when a filter or the detail level hides some of what is inside. Why it holds: a container's arrangement depends only on the sizes of its children and the links between them, and neither changes any more. The price: a closed map is as large as the open one, mostly lids. `SMALL.hold = false` gives the old behaviour, where a closed container is one chip and the board is laid out again at every level. A height or base facet that resizes parts can still make a container grow.
  - **Big boards are budgeted from the top down** (`viewer/src/circuit/floorplan.ts`). From 2,000 parts the placement by signal flow is replaced by a floorplan, the way a chip is planned: the whole board gets an outline big enough for every chip at a chosen density (chips cover 30% of it) plus a channel round every zone, and the outline is cut in two again and again, each side getting area for what it holds, with strongly linked zones kept side by side. Files of one folder stand in rows. Why: the line arrangement sizes each container from its children plus aisles, so the waste of every level multiplies. On the Linux kernel map (67,026 files) chips covered 0.09% of a board 6,348 by 16,562 units; the floorplan gives 717 by 448.
  - **Opening reveals and moves nothing.** A container's outline depends only on the whole tree, never on what is open. A closed folder is a `package` that fills its outline: a dark base with a cap in its zone's colour, one gold band per level of folders inside, taller the more it holds. Each top zone of the board has a colour and everything in it wears it.
  - **A backplane and card slots** (same file). When one top zone takes at least 60% of the links between zones and most zones link to it, it is laid as a backplane: a strip across the whole board with the other zones on both sides, so every zone has a short way to it. When the folders of one zone look alike (at least six, most sharing three or more folder names), they stand as cards in a row of slots, each laid out in the same order by name, so the same folder is in the same place on every card. In the kernel that is `include/` and the architectures under `arch/`. Why: both are structure a reader should see before reading a name, and a bisected plan hides them.
  - **Arrays of look-alike parts** (same plan; the `cell` shape in `viewer/src/circuit/parts.ts`). In each folder the files that end the same (`.c`, `.h`), when there are eight or more, stand together after the odd ones, the biggest family first, and each is drawn as a flat cell with no legs that nearly fills its place, with a gold stripe whose position says which family. Why: a real board puts a run of identical parts in one package, and a folder of two hundred source files drawn as two hundred chips with legs is noise; as a tiled block it reads as one thing, the odd files (a Makefile, a Kconfig) stand out before it, and every cell still answers to the pointer.
  - **A strip beside the product** (`viewer/src/view/aside.ts`, same plan). Top zones that are not product (tools, scripts, tests, samples, documentation) stand in a strip at the far end of the board's longer side, in name order, and the backplane crosses only the product. A zone is beside the product when it carries one of the tags `tests`, `tooling`, `ci`, `docs`, `samples`, `examples`, or, with no tag, when its name is one convention keeps for this; a plugin can add to both sets. When they would take more than 30% of the board there is no strip. Why: they are read by different people for different reasons, and mixed in among the product's zones they take the eye for nothing.
  - **Buses** (`viewer/src/circuit/bus.ts`). On a board too big for the trace grid, links run in the channels between zones: each leaves its zone through one port on the side facing where it goes, all links between the same two zones share that port and that path, and paths turn as seldom as they can. A bus is as wide as what it carries: wider by a step each time its links double, up to under half a channel, so the busy ones can be seen from far. Why: a grid fine enough for one chip is far too many cells for a board this size, and straight lines across packages say nothing; a few buses in the channels show which zones talk.
  - **Zoom opens zones** (`viewer/src/view/zoomOpen.ts`, planned circuit boards only). A closed folder opens once its shorter side is 70 pixels on screen, every level that is big enough at once, and one opened this way closes again below 40 pixels or out of view. The rule runs when the camera has come to rest, never under a moving view. The explode level is the floor: zooming only adds to it and gives back only what it added, and anything you open yourself stays open. Why: an explode level opens every zone of a depth whether or not you are looking at it, which on a big board is either too little where you look or too much everywhere else; and because a package fills the outline its parts stand in, opening by looking moves nothing. `?zoomopen=0` in the address turns it off. Nobody pressed for a zone that opens this way, so it is not worked out and drawn in one frame: its layout and links come first (`warm` in `view/compose.ts`), the rest of composing after the next frame, the scene after the one after that (`sceneSoon` in `app.ts`).
  - **Rails** (`viewer/src/view/rails.ts`, every layout). The thirty things most others link to, when at least 200 do, are rails: on a board the nets that reach everything are a plane, not wires. Links to a rail are not drawn and do not pull things together in a layout; the rail is drawn as a copper bus bar where it lives. Pick a part and its own links to rails come back. Pick a rail and the parts that use it stay solid while everything else goes to glass, so its reach shows without a wire. In the kernel the top thirty headers are a third of all links.

A layout can name a **skin** (`viewer/src/style/skins.ts`): a function from look to look that runs after the atlas's style rules and the facet controls, and swaps each shape for one in the layout's idiom. The circuit layout is the only one that has a skin today. A plugin registers a skin or a router the same way it registers a shape. Arrangements are not a registry: a plugin's own strategy can use the built-in ones from `viewer.layout.arrangements`, or pass functions of its own to `runLayout` (see [Extending](extending.md#a-layout)).

An entity's `layout.arrangement` keeps its meaning where it has one: `row` is a line in the listed order and `layers` is a run of sheets in `order`. In the factory, `ring`, `grid` and `free` say nothing about order, so the line decides.

## Speed

The scene is drawn only when something changes. A still scene costs nothing, and a scene whose only motion is a looping animation is drawn at half rate.

- **Sharpness** in Settings: Auto starts at full resolution and steps down if the picture moves slowly. Sharp never steps down. Fast always uses the lower resolution.
- **Frame rate** in Settings shows frames a second, script time per frame, draw calls, triangles and the resolution scale in the corner. Zero frames a second while nothing moves is correct.
- **Motion: Reduced** stops the looping animations, so nothing is drawn at all between your own actions.
- `node scripts/perf.mjs <atlas.json>` prints the same numbers from a headless browser, to compare one build with another.
- `node scripts/lag.mjs <atlas.json>` uses the map the way a person does (a real pointer and keys on every bar, tray, panel and menu, and on the map itself) and says where it stood still: each action is rated by its longest wait and its share of late frames. `--only <text>` runs some surfaces, `--profile` names the functions that filled each wait (and, for a move, the whole of it) (use a build made with `npx vite build --minify false --outDir <dir>` and `--viewer-dir <dir>`), `--url` attaches to a viewer that is already running, `--browser-dir <dir>` keeps the browser's own folder between runs (a new browser compiles each drawing program the first time it is needed and the page waits for it, so the first run with a folder is a first visit and the next ones are a returning reader), and anything after `--` goes to `codeatlas view` (`-- --sim`, `-- --otlp-port 4318`). `LAG_GPU=1` runs it in the installed Chrome in a window, on the real graphics card.
- A warning at the top says so when the browser draws without the graphics card (acceleration switched off, or a blocked driver), with the steps to turn it on for the browser in use. `?graphics-notice=off` hides it.

## The sidecar

`<name>.layout.json`, next to the atlas. It holds positions you dragged (per layout, keyed by entity id) and your settings. Nothing else.
Delete it at any time to go back to the computed layout. It is gitignored.
A sidecar saved before circuit became the default holds `factory` as its layout whether or not anyone picked it, because every save wrote all the settings; that value is read as the old default and the map opens in circuit. A layout picked since is saved with `layouts: 2` and kept.

## The shape gallery

`viewer/dist/gallery.html`, also linked as `/gallery.html` from a running `codeatlas view`.
Every registered shape with live controls for its params, in both themes and both layout modes (floating and grounded). Use it to judge a shape set or to develop a builder.

## Working on the viewer

```powershell
cd viewer
npm run dev            # hot reload at localhost:5173. Run `codeatlas view FILE --no-open --port 8765` beside it for the API.
npm test               # unit tests, no browser needed
npm run typecheck
npm run gen            # after changing the schema or the core pack
npm run gen:check      # fails if generated files are stale
npm run docs           # rewrites docs/viewer-reference.md from the registries (docs:check fails if stale)
node scripts/smoke.mjs # end-to-end checks in a real browser (needs Playwright)
node scripts/perf.mjs ../examples/tiny/tiny.atlas.json   # what a frame and each interaction cost
node scripts/lag.mjs ../examples/otel-demo/otel-demo.atlas.json -- --sim   # where real use stands still, surface by surface
```

How it is put together:

```
atlas.json, vocab.json, layout.json
   -> load     src/atlas/load.ts        schema check, repair dangling references
   -> world    src/atlas/world.ts       merged lookups over every loaded document
   -> looks    src/style/               the style cascade and bindings, to plain param values
   -> visible  src/view/visible.ts      what is open, and the tier cap
   -> edges    src/view/edges.ts        lift to visible ancestors, bundle
   -> layout   src/layout/              a 3D box for each visible thing, and a route for each link
   -> frame    src/view/compose.ts      focus, lenses, pins: exactly what is on screen
   -> scene    src/scene/SceneView.ts   the only file that draws (camera schemes are in src/scene/cameras.ts)
```

Everything before the scene is plain data and runs in tests without a browser.
The vocabulary, the atlas types and the style-cascade fixtures are generated from the Python package by `npm run gen`, and tests on both sides fail if they drift.
Everything the viewer registers (layouts, cameras, themes, skins, layers, facets, panel sections, settings, clocks, look feeds, Find answers, bar trays, shapes, describers) is listed in the generated [viewer reference](viewer-reference.md).

To add a shape, a layout or anything else, see [Extending](extending.md#the-viewer).
