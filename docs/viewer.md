# The viewer

The viewer draws an atlas as a 3D map in the browser. This page is for reading a map. To know what each shape stands for, see [Layouts](layouts.md). To put a map on a web page, see [Embed a map](embed.md). To change the viewer, see [Viewer internals](viewer-internals.md).

## Run it

```shell
codeatlas demo                  # the example map, with made-up traffic
codeatlas view my.atlas.json    # your own
```

The installed package holds the built viewer, so you do not need Node.

| Option | Does |
|---|---|
| `--root ID=PATH` | Says where a source lives on this machine, so evidence links open the file at the line in your editor. Repeatable. |
| `--editor "code -g {path}:{line}"` | The command that opens the file. The default is VS Code. |
| `--live` | Shows live data from the sources in `<name>.live.json`, or OpenTelemetry on port 4318 when there is none. See [Live data](live.md). |
| `--demo` | Live mode with made-up traffic. |
| `--live-config FILE`, `--otlp-port N` | Another live file, and another OpenTelemetry port (0 for none). |
| `--pack DIR` | Loads an extra vocabulary pack, as for `validate`. |
| `--plugin FILE.js` | Loads a viewer plugin: shapes, a layout, a theme. Repeatable. |
| `--port N`, `--no-open` | A fixed port, and do not open a browser. |
| `--allow-host NAME` | Another name the page may be opened by, such as a forwarded port's host. Repeatable. |
| `--viewer-dir DIR` | Where the built viewer is, if not in the package or `viewer/dist`. |

The server only listens on localhost. It serves JSON files from the atlas's folder, writes only the sidecar file, and opens only files inside a `--root` you passed.
It answers only requests addressed to `127.0.0.1`, `localhost` or a name given with `--allow-host`, so another web page cannot read your source through it. OpenTelemetry data sent to `/v1/` is the exception, because programs in containers address your machine by other names.

Without the server, `viewer/dist` is a plain static site. Host it anywhere, then drop an atlas on the page or open it with `?atlas=<address>`. Drop a parent atlas and its children together. A `<name>.runtime.json` snapshot beside the atlas shows live data as it was.

## Read the map

The first view keeps text to a minimum: the title and counts at the top left, the names of the main areas, and up to eight landmarks (ways in, stores, outside services and the most connected parts). Come closer, or hover, for more names. Parts inside a closed area are named too, and a click on such a name opens the area.

A small person stands wherever something begins. Click one to choose a story or flow that starts there.

1. **Hover** over anything to light it up and see its name. Hovering over a link lights its whole route and both ends.
2. **Click** it for a card that says what it is and what its colour, height and base stand for. What it uses is outlined in amber, what uses it in teal, and the rest turns to glass.
3. Press **Enter**, or **Details** on the card, for the full panel: an overview, its connections, how to work on it, and its numbers.
4. **Double-click** a container to open it and fly in. Double-click a part to see its files.

A note marked "inferred" has no cited source. A see-through belt or faint wire is a link that was guessed and not cited.

The bar along the bottom holds everything else, left to right: Back, Forward and Find; Depth; Layout, Colour, Show and Viewpoint; Stories, Outline, Matrix, Map and Timeline; Fit, Settings and help. When a filter or trace narrows the map, a chip above the bar says so, with × to clear it.

When a panel opens, the map moves clear of it, so what you picked stays in sight. It moves back when the panel closes, unless you have moved the map yourself.

The address bar always holds the current view, so you can share any view as a link.

## Controls

| Control | Does |
|---|---|
| Drag | Slides the map. |
| Right-drag | Turns the camera around the middle of the view. Alt-drag does the same on a trackpad. |
| Scroll | Zooms. On a trackpad, two fingers zoom, and holding Space slides instead. |
| `W` `A` `S` `D`, `Q` `E` | Travel over the map, and turn. Shift goes faster. |
| `f` | Fits the whole map into the space the panels leave free. |
| `Home`, or the compass | Turns back to straight on. |
| Double-click | Opens a container and flies in, or opens a part into its files. |
| Right-click | A menu for the thing under the pointer: open, X-ray, trace, isolate, play a flow, copy a link. |
| `Enter` | Opens or closes the details of what is selected. |
| `Esc` | Puts away what is on top, one thing per press, then steps out of the map. |
| `/` or `Ctrl` `K` | Finds parts, flows, stories and actions. See [Find and filter](#find-and-filter). |
| `[` `]`, or Depth | Shows one level less or more, from the closed system to every part. |
| `x` | X-ray: lifts the selected part open into its files and symbols. Again to put it back. |
| Hold `i` | Names every part, with the value its height stands for. |
| `o`, `m`, `n` | The outline, the dependency matrix and the overview map. |
| `Alt` + `←` / `→` | Back and forward through the views you have been in. |
| `,` `.` | Step the timeline while it is open. |
| Shift-drag | Moves a part. The position is saved in [the sidecar](#the-sidecar). |
| `?` | Lists every mouse action and key. |

The Free and Orbit cameras in Settings turn and zoom around the pointer instead.

## Colour

**Colour** sets what colour, height and base stand for, in one click: Kind, Hotspots, Ownership, Age, Health, Live load or Live errors. **As drawn** goes back to what the atlas chose, and **Choose each channel** sets them one by one from any number the atlas carries.

- The legend stays at the bottom left. Click an entry to keep only those parts solid.
- **Shape key**, under it, lists every shape on the map and what it stands for.
- Health counts what `codeatlas health` finds: dependency loops, links that run the wrong way and broken rules.
- When nine parts in ten would get the same colour, a preset uses its next measure and says so.

## Find and filter

Type a name to find it, or a question to get an answer: "Where does a new icon go?", "Who owns the mailer?", "What uses the store?", "How does checkout work?", "What breaks if the database goes down?", "What is untested?". The answer says how sure it is, and each line goes to the part or flow it names. "What breaks" is worked out from links and flows, not tested. `codeatlas ask` gives the same answers on the command line, and [coding agents](agents.md) can ask too.

Filters keep the matches solid and turn the rest to glass:

| Type | Keeps |
|---|---|
| `kind:service` | Values that contain the word. `=` matches exactly. |
| `risks>0` | Numbers. Also `<`, `>=` and `<=`. |
| `tech:python kind:module` | Parts that match both. |
| `owner:nobody` | Parts no team looks after. |

The keys are `name`, `id`, `tag`, `tech`, `aspect`, `group`, `in`, and any measure in the [viewer reference](viewer-reference.md#facets).

**Trace**, in the right-click menu, keeps everything upstream or downstream of a part. When several apply, a playing flow wins, then a trace, then the selection, then the filter.

## Show more

The map opens with these off. Turn them on in **Show** or the bar. A switch appears only when the atlas has something for it. Hiding or showing never moves anything.

| Turn on | You see |
|---|---|
| Time | While a flow is open, its steps as rungs between pillars, first at the bottom. Click a rung to go to that step. |
| Health | Links in red when they form a loop or break a rule, and in amber when they run against the layers. |
| History | Arcs between parts that change in the same commits. Dashed red means nothing in the atlas links them. Needs a [history overlay](atlas-format.md). |
| Matrix | A grid of what depends on what. A filled cell means the row depends on the column, and the number counts the links. |
| Timeline | The map as it was at a date in its git history, or live data over the last 15 minutes. |
| Boundaries | What runs together: processes, containers and networks. |
| Changes, in the bar | The parts a branch or a pull request touches, and what uses or tests them. See [Maps for changes](changes.md). |
| Where things go, Decisions | The place each new kind of file belongs, and a flag on what a decision shaped. See [Team knowledge](team.md). |

Some marks are always there: a halo over a part that keeps a lifecycle, with one segment per state, and a lever where a flow can go more than one way. Click either for its details.

**Save** in Show keeps your choices under a name, in this browser.

## Stories

A flow is one path through the system, set off by one thing. A story joins flows into what a person does from start to end. **Stories** lists both, by the person who lives through them. **Runs by itself** holds the flows no person sets off.

A story plays as a few short scenes. After each one it waits: **Next scene** (Right) goes on, Left goes back, Space pauses.

| In a scene | Means |
|---|---|
| A white card that flips to green | What a part is asked for, then what it gives back. A line leads to the part when the card has to stand away from it. |
| A bright dot along a thick line | A request, following the wire between the two parts where the map draws one. A dot coming back along a thin line is its answer. |
| A thin, fast line | A step that only passes the work along. |
| A ring closing over a part, or opening from it | A write to a store, or a read. |
| "↻ 2 of 3" under a part | A loop. Its first pass plays in full and the rest are quick echoes. |
| Two requests setting off half a second apart | Things that happen side by side. |
| A dashed red road with a chip | The way not taken. Click the chip to play it. |

**All N steps** lists every step. **Step through** walks the story stop by stop, with a chapter map to jump around in and **Detail** for the code behind each stop. A flow you start from the map opens this way.

Guides are walked the same way: tours of the code, and recipes for making a change.

## Viewpoints

A viewpoint sets up the map for one question. It never changes a part's size or place.

| Viewpoint | Asks |
|---|---|
| Start here | What is this, and where do I start? |
| Build | Where does code go, and what depends on it? |
| Design | Where do screens and assets live? |
| Test | What is untested, and what could break? |
| Run | What runs, and what talks to what? |
| Secure | Where is sensitive data, and where does it enter? |
| Data | Which stores are there, and who reads and writes them? |

A team can [add its own](team.md). One this map cannot answer is greyed, with the reason. **Just looking** goes back to the view you had before. The choice is kept in the browser and goes in a shared link.

## Team

When the atlas has [team knowledge](team.md), the details panel starts with who looks after a part, how to reach them, and its docs and dashboards. A repository shows its setup, build, test and run commands with a copy button. Further down are where new files go, which decisions shaped the part, and the team's words for it.

**Colour → Team** colours the map by owner.

## The sidecar

`<name>.layout.json`, next to the atlas, holds the positions you dragged and your settings, and nothing else. Delete it at any time to go back to the computed layout. Without the server they stay in the browser, and Settings downloads them.

## When it is slow

A still map draws nothing and costs nothing, so 0 frames a second at rest is correct.

- **A warning at the top** means the browser draws without the graphics card. It says how to turn that on.
- **Sharpness** in Settings: Auto lowers the resolution when the picture moves slowly. Fast always does.
- **Motion: Reduced** stops the looping animations.
- **Frame rate** shows what each frame costs. `?stats=1` in the address shows it from the start, which helps on a phone.
- `?look=lite` uses the lighter look that phones get, and `?look=full` the full one.

When the browser cannot draw in 3D at all, the page says so and lists what to try.
