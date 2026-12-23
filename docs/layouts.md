# Layouts

A layout decides where things stand and what they are drawn as. There are two, and **Layout** in the bar switches between them: **Circuit**, the default, and **Factory**. Both draw the same facts, so nothing is lost by switching. The pick is remembered per atlas, an atlas can ask for one in `layout.strategy`, and a plugin can [add one](extending.md#a-layout).

In both, opening a container shows what is inside and moves nothing else.

## Circuit

Each repository is a board, and work runs from left to right. From afar, parts are drawn as simpler stand-ins: a drum is a datastore, and a dark plate with green arrows is a way in. Come closer to see the parts below.

What matters most is large and in colour. Ordinary code is a grey chip, and the taller it is, the more lines it has.

| You see | It is |
|---|---|
| Board | A repository. |
| Coloured area | An open package or cluster. |
| Glass lid | A closed one, with a small model of each thing inside. |
| Chip | A module. The stripe on its left side is its gauge, when the atlas gives it one. |
| Small part | A function (two ends), class (square), type (banded) or value (round). Public ones have gold ends. |
| Board of memory chips | A datastore, one chip per table. |
| Ribbon socket, left edge | An interface: a way in, one wire per lane. |
| Network ports, right edge | An outside service, one port per endpoint you call. |
| Push button, switch or sensor | An entry point started by a person, always on, or woken by an event or timer. |
| Metal can | A hub. |
| Figure on a gold pad | A person. One ring per story they start. |
| Strip along the front edge | Tests, tools and CI. |
| Ribbon cable | A link to another board, one wire per relationship. |
| Metal frame round several parts | Things that run together: a process, container or network. |

A module that says what it is for is drawn as that part:

| Role | Part |
|---|---|
| Agent, chat bot | A robot, with a speech bubble for a bot |
| AI model | A brain |
| Gateway | A turnstile |
| Tests, tooling | Test probes, a debug pod |
| Settings | A row of switches, one per setting |
| Screens | A display, one screen per child |
| Client, schema, scheduler, telemetry | An isolator, an array of small parts, a relay, a bar meter |
| Core, library, driver, storage | A chip under a heat spreader, a socketed memory, a finned power part, a card in its socket |
| Sensitive | A secure chip with a guard ring |
| Generated, vendored | A see-through package, a socketed chip with its version |
| Hot spot | A heatsink |

## What a wire says

Colour and pattern say what a link does, and the arrowhead says which way. In the factory, a belt keeps the link's own colour, and reads, writes, messages and checks add the colour below as an accent.

| Group | Relationships | Wire |
|---|---|---|
| Calls | `calls` | Orange, solid |
| Reads | `reads`, `loads` | Blue, long dashes |
| Writes | `writes` | Pink, two lines |
| Sends out | `publishes`, `notifies` | Purple, dots |
| Checks or builds | `verifies`, `generates` | Green, short dashes |
| Is built on | Every other kind | Grey, thin |

Wires side by side are a bundle, with one lane per relationship, up to five. A faint wire has no cited source. The Health switch recolours the wires it has something to say about.

Something that many others use is drawn as a **rail**, a bar where it lives, with no wires. Select it to see everything that uses it.

## Factory

Work arrives at the gatehouses on the left, passes from machine to machine on belts, and leaves on the trucks on the right.

| You see | It is |
|---|---|
| Building, cut away | A repository. |
| Painted bay | An open package or cluster. |
| Shed | A closed one, with a model of what is inside. |
| Machine | A module. Work enters on its left and leaves on the right. |
| Tank farm | A datastore, one tank per table. |
| Gatehouse, left edge | An interface: a way in. |
| Truck, right edge | An outside service. |
| Filing cabinet | A document or config, one drawer per page. |
| Robot arm | A job. It swings once per run. |
| Parts bin | A symbol. Public ones have a yellow label. |
| Worker | A person. |
| Round sorter | A hub. |
| Pipe on stands | Something four or more others use. |
| Belt | A link, with one tote for each flow that uses it. |
| Low wall round several parts | Things that run together. |

Modules with a role have a machine of their own here too, such as a control panel for settings or a strong room for sensitive code.

## Inside a part

`x`, or a double-click, lifts a part open. Its files are listed longest first, with a bar for size and the names each is known for. Links leave at the sides: what uses the part on the left, what it uses on the right. Lights (signs in the factory) are notes. Click any spot for its card, and press Esc to put the part back. A container shows each child as the part it is on the map.

A part whose files were not measured shows the paths it cites. `codeatlas metrics` [measures them](commands.md).

## Very large maps

From 2,000 parts, Circuit plans the board as a whole, so that parts stay close together:

- Folders open by themselves as you zoom in, and close again as you leave.
- Links run in shared channels between areas, and a wider channel carries more.
- Files of the same kind stand together as one block.
- Tests, tools and samples stand in a strip at the side.
