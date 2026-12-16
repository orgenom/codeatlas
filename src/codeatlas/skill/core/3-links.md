# Phase 3: Links

Goal: the relationships inside one codebase, and from it to the outside, each with the line that proves it.

## Kinds and direction

`from` is the one that acts. In the factory view, work travels from `from` to `to`.

{{vocab.relationship_kinds}}

| Kind | `from` | `to` |
|---|---|---|
| `calls` | the caller | what it calls |
| `reads`, `writes` | the code | the datastore |
| `publishes` | the producer | the artifact |
| `consumes` | the user of it | the artifact |
| `generates` | the tool | the generated code |
| `notifies` | the one that raises the event | the one that subscribed |
| `depends_on` | the dependant | what it needs |
| `implements`, `extends` | the specific | the general |

`notifies` is for signals, events and callbacks: the source raises something and does not know who listens. Often a third file does the wiring. Put the signal or event name in `label`, and cite two lines: where it is raised and where it is wired, each with a `note`. Where a pack knows the signal syntax (Godot), `{{cli}} refs` proposes these as `notifies` candidates. When the channel is a real named thing (a topic, a queue), make that an entity and link to it with the other kinds.

Inside one process, a package that uses another `depends_on` it. `calls` is for crossing a boundary: another process, the network, an outside service. An `interface` `calls` the code that serves it, so flows read from the outside in.

## Where to find them

0. **The scaffold's links.** `05-<source>.scaffold.json` already holds the links a script can prove: compose `depends_on`, `calls` wherever a service, its code or its config names another service's address or host, imports folded onto the parts, and code generated from a contract. Each has its evidence and an `x-prov` naming the rule. Keep them, unless the evidence line does not show one calling the other: then delete the link from that file and add a `why` note to the repository naming both ends and why. To re-kind one, change its `kind` in that file, with the same kind of note. Then add what a script cannot see (calls through a client library, reads and writes behind an ORM), from the most precise scaffold part that holds the calling code. A link always ends at the part the scaffold names for the service it reaches (`shop/src/cart/src`, not a module inside it). Never draw a scaffold link again from a finer start: when the scaffold already links a part that holds the calling code to the same end (`frontend -> cart`, `checkout -> pb`), that link is the one, and `frontend/gateways -> cart` or `checkout/genproto -> pb` is a second copy. A finer end is new (`accounting -> postgresql` from the scaffold, `accounting/consumer -> postgresql/accounting.order` from you). Never link a part to a part it holds: nesting already says so. Code made from a contract has its `generates` link in the scaffold. `check` lists each of these in the `scaffold` gate. The scaffold's own links all stay, even where two of them reach the same end (`frontend -> cart` and `frontend/gateways -> cart`): the rule is about the links you add.
1. **The survey's dependencies.** Project references and imports between units are `depends_on`, with the manifest line as evidence. These are free: write them first. Third-party packages get no links: name the important ones in `tech`.
1. **References between your entities.** Run `{{cli}} refs <work> --source <id>`. It reads every import, include and load, lifts them onto the entities you made in phase 2, and prints candidate `depends_on` links with a `weight` count and evidence lines, ready to paste. Keep each candidate's `weight` when you include it so the viewer and downstream checks know how strong the link is. `x-basis` says how far to trust each: `path` means the line spells the target out, `name` means it was matched by a declared name, so open one before you keep it. A file belongs to the entity whose `source` names it most precisely (a file before its folder, a folder before its parent folder), wherever the entities sit in the tree. A `source` with `lines` is a citation and owns nothing, and neither does a repository's `.`. A candidate with `x-check` landed on a datastore or other stand-in because it names that whole file as its own: read the reason it gives. Keep, drop or re-kind each one. A reference is not always a dependency worth drawing, and one that crosses a process is a `calls`. Names inside strings and comments are not counted. It also lists referenced files that no entity accounts for: usually a missing entity. Each candidate's `id` is `<from>-uses-<to>` and stays the same from run to run; `--include-linked` also prints the candidates your fragments already have, marked `x-linked`, so you can regenerate a links fragment from it without holding your links back.
2. **Runtime calls.** Search with {{tools.search}} for HTTP clients, base addresses, pipe and socket names, queue names, environment variables holding addresses. Each is a `calls` from the code that makes the call to an `interface` or `external_service`.
3. **Data.** Search for connection strings, ORM sessions, file paths that are written. `reads` and `writes` to a `datastore`. Files that another program owns and this one only reads are an `external_service`, and `reads` to it is fine. If something both reads and writes, write both.
4. **Contracts and generation.** A generator script, a `*.g.cs` or `_gen` file, an OpenAPI or schema file. The owner `publishes` the artifact, users `consumes` it, the tool `generates` the output.
5. **Things that cross the edge of this codebase.** Note every one, with file and line. If the other end is another codebase in this atlas, do not invent an entity for it. Link to that codebase's **repository entity** (its id is in `05-system.json`), give the link an `id`, and record it in your notes: phase 7 repoints it at the precise thing on the other side.

## Rules

- **Write each relationship once, at the most precise level you know.** If `routes/users.py` calls the service, link those, not their repositories. The viewer lifts links to whatever is visible.
- **Give every relationship `evidence`**: the file and lines where the call, import or reference is. Lines only go with a single file.
- **Give it an `id`** if a flow will travel along it. When in doubt, give one: `<source>/<from-short>-<verb>-<to-short>`. `assemble` rewrites link ids as `<from>-<kind>-<to>`, so they match from run to run; flows that travel along a link follow the new id.
- **`label`** is optional and short: `HTTP`, `named pipe`, `SQL`. Use it when the channel matters.
- **Links a person or a browser follows** (a download link, a redirect, an invite) are `calls`, with a `label` such as `link` or `redirect`.
- **A script or workflow that builds, copies or packages something** `generates` it.
- No link from a thing to itself. No link that only restates containment.
- Every entity should end up connected to something. An entity with no links is either unfinished or not worth an entity. The `connected` gate checks this. If something truly stands alone (a prototype, a demo that nothing uses), tag it `standalone` and say why in a `why` note.

Write `20-<source>.links.json`:

```json
{ "relationships": [
  { "id": "api/routes-uses-services", "kind": "depends_on", "from": "api/routes", "to": "api/services",
    "evidence": [ { "source": "api", "path": "src/app/routes/users.py", "lines": [14, 19] } ] }
] }
```

## Check against the repository's own map

Many systems keep their own picture of who talks to whom, written by people who know: a test that lists the expected service edges, an architecture diagram in the docs (Mermaid, PlantUML, a table), `depends_on` in a compose file, a service mesh or network policy. Search for one with {{tools.search}} (`edges`, `depends_on`, `graph TD`, `-->`, `architecture`) before you call the links done.

If there is one, write its pairs to `<work>/tmp/<source>/edges.txt`, one `from -> to` per line with the names the map uses, and a `#` comment saying which file they came from. Then run:

```
{{cli}} edges <work> --expect <work>/tmp/<source>/edges.txt
```

It matches each name to an entity (by runtime service name, the last part of the id, or the name) and prints three lists. **In the map, not in the atlas**: find the call and add the link, or note why the map is wrong. **In the atlas, not in the map**: open the evidence again; if it holds, the map is out of date, which is worth a `risk` note on the map's file. **No entity answers to**: a thing the map names that you did not make. Start-up order (`depends_on` in compose) is weaker than a call: a missing pair there needs a link only if the code really talks to the other side.

## Done when

Every package has at least one link, every datastore and external service is reached by one, each has evidence, and if the repository keeps a map of its own, `{{cli}} edges` reports no pair missing that you have not explained.
