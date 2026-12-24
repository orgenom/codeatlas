# Changelog

What is different for someone using CodeAtlas, one line each. The atlas format has its own version, `atlas_version`, now 0.2.1: see [its rules](docs/atlas-format.md#versioning).
The long version of every entry up to 0.5.0, with measurements and causes, is in [the changelog as it was](https://github.com/orgenom/codeatlas/blob/eef21aa58baceeaf4129009e38cbc84ab56d85dfa6b81febf4488b72372307c1/CHANGELOG.md).

## Unreleased

- **A plugin can redraw one part.** The look of an agent, a queue or a chip from afar is a design in a registry (`viewer.designs`), and an opened part can be dressed piece by piece. Designs that were tried and not picked no longer ship, so the viewer downloads less. [How](docs/extending.md#a-parts-design).
- **See what a branch or a pull request touches, on the map.** **Changes** in the viewer, or `codeatlas changes FILE --pr 43`, colours the parts it changes and the parts that use or test them, and lists the files. [How](docs/changes.md).
- **The viewer says when the code has moved on** since the map was made, by how many commits, and shows where.
- **Story scenes are easier to read.** Requests run along the wires on the board, cards and answers no longer cover each other or the names of parts, and the camera fills more of the space above the dock.
- **A map from a newer CodeAtlas still opens** from this release on. What the older version does not know is left out, and it says so. A map it cannot read says only to update. 0.5.0 and older still refuse newer maps. [The rule](docs/atlas-format.md#versioning).
- **The maps that come with CodeAtlas are up to date.** `codeatlas demo` shows this version, with a story about the first minute and links to the code on GitHub. The OpenTelemetry map follows the demo of 22 December 2026 and says why each step happens.
- **`codeatlas check` asks every map to say what the system is**, in a sentence or two beside its title. Coding agents read it first.
- **Parts get their role from the last word of their name**, so a queue worker is drawn as a worker and a telemetry schema as a schema.
- **Coding agents can ask the map**: `codeatlas mcp` tells an agent what a part does, what a change reaches and how something happens, with the files to open. [Set it up](docs/agents.md).
- **The map answers more questions**, in Find and `codeatlas ask`: how something works, what breaks if it goes down or changes, where to start, what is untested, where sensitive data is. Each line goes to what it names.
- **"What uses X" counts what is inside X**, so it no longer misses links to a part's files.
- **A map in seconds, without AI**: `codeatlas map .` draws any repository and opens it. Parts, links and a sentence on each part come from the code itself, and an agent can carry on from there.
- **Libraries and packages kept in one folder are split into parts**, instead of drawn as a single chip, and regions are named after what is in them.
- **`codeatlas score` counts what a map explains**: one with no notes, flows or stories scores at most 50%, and `check` no longer passes it.
- **Large repositories are read about twice as fast**, and committed `node_modules` folders are left out.
- **The circuit fills its board.** Areas and parts are packed in columns and parts are a third larger. On the OpenTelemetry demo they cover 18% of the window at Fit, up from 4%.
- **What matters stands out.** Agents, models, gateways and other special parts are large and bright; ordinary code is grey, and the taller it is, the more lines it has.
- **Wires say what they do.** Calls, reads, writes, messages, checks and dependencies each have a colour and a pattern, with a large arrowhead. The shape key in the Colour tray explains them. Links nobody cited a source for are faint, no longer dashed.
- **Closed areas show what is in them**: small models on the circuit, a glass roof in the factory. The first level is coloured areas with their names.
- **An opened part lists its files**, longest first, and turns to face you. Generated files fold into one line. Putting it back returns the camera to where it was.
- **Selecting a part takes the board back too**, so what it touches is the brightest thing on screen. Boards are graphite under every map.
- **Panels no longer hide what you are reading.** When Details, the Outline or the Matrix opens, the map moves clear of it, and back when it closes. The card a click brings up stands beside its part, not on it.
- **Parts have names as you zoom in**, also inside closed areas; click one to go there. Names no longer sit on printed names, under panels or cut off at the edge of the window.
- **On a phone held upright the board is upright too**, so the map takes about half of the screen's height, up from a quarter.
- **`Enter` opens and closes the details.** It was `D`, which also moved the camera. `W` `A` `S` `D` now only travel, in a story's list of steps too.
- **Opening a link no longer changes your saved view.** `?layout=` counts for that visit; the layout is saved when you pick one yourself.
- **The layout is in the bar.** Circuit and Factory are under **Layout**, no longer in Settings.
- **Health colours show what is wrong**: dependency loops, wrong-way links and broken rules, no longer the number of risk notes.
- **Viewpoints keep the camera still, and each shows its own answer.** Build colours by links in, Design by screens and assets, Data by what reads and writes each store.
- **Ownership works where one team owns nearly everything.** It shows the number of authors instead, and says so.
- **The dependency matrix is readable**: names on one line, upright column names, both in place while you scroll, and a key to the colours.
- **The timeline shows dates under its bars.**
- **Plainer words on the map.** Kinds and story filters read as words, the warnings badge says what it is about, and Live says "No live data yet" until something arrives.
- **Tidier trays.** The search box in Stories and the name box for views match the rest, and the viewpoint hint no longer covers an open tray or panel.
- **Stories play as a handful of animated scenes** instead of a long list of stops. Each scene shows what is asked at a part and what comes back, then waits for Next. **All N steps** opens the full list, and **Step through** walks a story stop by stop as before.
- **A step can say what it asks and what it gives** (atlas format 0.2.1, optional). Scenes show the two as a question and an answer, the skill writes them, and `codeatlas check` points out stories and flows that are too long to follow.
- **Installs in one line** from the README, which now names a version that exists. The docs are shorter: one page of [commands](docs/commands.md), live data in a guide and a reference, a viewer guide with pages on [layouts](docs/layouts.md) and [embedding](docs/embed.md), and this changelog.
- **Phones draw a lighter map**, so stories play smoothly. `?look=full` or `?look=lite` overrides it.
- **The "Which way?" card holds still** while you point at its choices, and fits a short frame.
- **A story starts by uncovering the map**, and keeps its camera when you change the depth.
- **An embed whose page tells the story** no longer repeats the chapter's name over the map.
- **A map whose box changes size** keeps its picture instead of going blank.
- **Stories keep the order they were written in.**
- **A part's notes stand on the board** instead of floating above short parts.
- **A viewer built on Windows** carries its licence notices again.

## 0.5.0, 2026-12-16

- **Seven viewpoints, one question each**: Start here, Build, Design, Test, Run, Secure and Data. Each changes the picture, and one the map cannot answer says why. Old role links still work.
- **Panels are readable over the map**: nearly opaque, text of 12 px or more, and larger buttons. The bar folds to fit laptops and phones.
- **A shape key** lists the shapes on screen, and the details panel says why a part looks as it does.
- **New models** for agents, chat bots, AI models, queues, gateways, plugins and sign-in, with five or more designs for each.
- **Tilting the camera never changes a part's design**; only zooming does.
- **Notes, levers and lamps** keep clear of a part's front.
- **The same code gives the same atlas**: ids come from paths, and `scaffold` settles parts, links, regions and starts by rule. `codeatlas repeat` measures how alike two runs are.
- **Region names are yours**: set them with `codeatlas regions --name`, and later runs keep them.
- **At a distance every part is one of six simple families**; what it is for shows as you zoom in. Outside services stand on the right, people and ways in on the left.
- **Special shapes and roles** come from a part's own name and facts, not from its folder.
- **Play resumes where Pause stopped**, and no longer skips a chapter.
- **Fixed**: proposed parts failed validation (E100), and the survey invented a folder from a script variable.

0.4.1 was never published. Its changes are part of 0.5.0.

## 0.4.0, 2026-12-15

- **The first view is readable**: landmarks and regions carry names at normal size, and small print waits until you zoom in.
- **Viewpoints start from a question**, offered as a small chip rather than a tray over the map.
- **Parts show what they are for**: agents, models, chat bots, queues, gateways, plugins and sign-in have shapes of their own.
- **A layout keeps its shape from one run to the next.**
- **`propose`, `enrich` and `score`** fill in facts without a model, and say how much an atlas tells.
- **Nothing moves without a reason**: with no live data, a still map stands still.
- **No colouring or filtering by a person.**
- **Colours mean what the legend says**: Team and Sensitive data colour every level, and Tests and Notes no longer paint the best-covered parts as trouble.
- **A shared link keeps its selection and filter**, whatever role you picked before.
- **A browser without 3D graphics is told so**, instead of being told the file is broken.

## 0.3.0, 2026-12-15

The first published release.

**The map**

- **Two layouts**: Circuit, the default, and Factory. Constellation and Districts are gone.
- **Modules draw as what they are for**, in both layouts. Closed areas show what is inside, under glass.
- **Light, metal, shadow and outlines**, and a warning when the browser is not using the graphics card.
- **A new camera**: drag moves the board, right-drag turns it, the wheel zooms to the pointer, and Fit fills the space around the panels.
- **Huge maps move smoothly**, the Linux kernel's 72,000 parts included.
- **Names move aside** before they hide.

**Reading it**

- **Click for a card, hover for a name.** Double-click opens a part, and what a click will do shows before you click.
- **The details panel has tabs**, with the reason for a part under its name.
- **Esc closes the topmost thing**, one press at a time.
- **Stories read by chapter**, say why they go where they go, and ask which way at a branch.

**Live data**

- **Every call is drawn once**, when it happens: it lands, is worked on, and replies, red if it failed. The made-up loops are gone while Live is on.
- **Memory, jacks and headers** move with traffic too. An empty Real mode says it is waiting.
- **A call to a database or queue** lands on the store it names, with no rule to write.

**On another site**

- **`?embed=1`** shows the map alone, on phones too. The page around it can dress it (`?ui=`), draw its controls (`corner=page`) and play its stories (`stories=page`). `?reveal=1` opens with a fly-in.

**Making a map**

- **`codeatlas lazy`** maps codebases too big to read end to end, on a token budget.
- **`codeatlas ecosystem new`** starts a pack for a stack, with no install needed. `codeatlas plugins` lists everything that can be extended.
- **The survey says which code it cannot name**, and finds more routes, loggers and spans.
- **`codeatlas edges`** compares the links with a map the repository keeps itself.

**Security**

- **The viewer's server answers only its own names**, so another web page cannot read your source through it. `--allow-host` adds a name.
- **Licence notices** travel with every copy of the viewer.

## 0.2.0, 2026-12-12 (never published; part of 0.3.0)

- **Format 0.2.0**, which only adds to 0.1: stories, constraints, lifecycles, flow forks and rejoins, team knowledge, runtime hints, metric definitions, and the kinds `actor`, `table`, `verifies` and `notifies`. Any 0.1 atlas is still valid. `layout.explode.by` is no longer read.
- **Overlay files** hold what is measured beside the atlas: history, code metrics and live snapshots.
- **New commands**: `health`, `history`, `metrics`, `export`, `team`, `live` and `demo`.
- **The viewer** gained live data, simulated traffic, a timeline, filters, colour by team, stories and the Circuit layout. Everything drawn can be picked and explained.
- **The validator** says when an atlas declares an older format than it needs (W102), and checks owners and team knowledge.
- **The skill** gained 129 ecosystem packs, a behaviour phase, and re-runs that keep their ids.
- **Installs without Node**, with one-step starters for Windows, macOS and Linux.

## 0.1.0, 2026-12-11

The atlas format and its JSON Schema, the core vocabulary, the validator, `codeatlas coverage`, the viewer, and the exploration skill for Claude Code and other agents.
