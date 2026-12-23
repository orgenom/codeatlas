# Phase 4: Entry points and flows

Goal: say where work starts and how it moves. This phase decides how good the picture is. The factory view orders everything by flows first and links second: an atlas with thin flows is a row of boxes, however good its entities are.

## Entry points

An entry point is where work enters. Start from the scaffold's flow starts: `<work>/scaffold.json` lists, under `starts`, the places work begins: browser pages and API routes, timers, topic consumers, and the start of every part that no other part's code calls (a service other code calls is a step in their flows, not a start). Each start is at the module of the file it is in, or at the part for a start script or a list of routes, and the scaffold already tags it `entry-point` with its `attrs.trigger`. Trace each one as a flow whose first step is at that place, or add a `why` note to the repository whose text starts with its id and says why it has none. Flows start only there: work that enters elsewhere (a collector receiving telemetry, a service called by another) is a step in a flow, and its entry is a `minor-entry`. `check` lists a flow that starts anywhere else, and it needs a `why` note that starts with its first step's id.

`attrs.trigger` takes one value. A file that both serves requests and runs a timer gets the trigger of the flow that starts there (the scaffold lists only one start per place): `timer` when its handlers are steps in other flows. `check` lists the starts with neither a flow nor a note.

Then go through the survey's other candidates. If the survey summarised them, print the full list for each folder you map with `{{cli}} survey <work> --source <id> --section entry_points --under <folder>`. Each real one (a request handler other parts call, a CI workflow, a contract others derive from) gets `minor-entry` and its `attrs.trigger` on the scaffold part or module that holds it. Make no new module or interface for it.

| Trigger | What to look for | Entry point is |
|---|---|---|
| A person acts | a window, a button handler, a command, a chat command | the code that receives it |
| A request arrives | a route, an RPC handler, a pipe or socket listener | the `interface`, or the handler |
| A timer fires | a scheduled job, a loop with a delay, a cron line | the code that the timer runs |
| Something outside changes | a file watcher, a webhook, a message on a queue, a process starting | the code that notices |
| A process starts | `main`, a host builder, a container command | the start-up code |
| A developer pushes | a CI workflow, a release tag, a migration | the workflow or script |
| A file is edited that others derive from | a contract, a schema | the artifact itself |

`attrs.trigger` is one of `person`, `request`, `timer`, `event`, `pipeline`, `lifecycle` on every `entry-point` and `minor-entry`, by the table's rows in order: a person acts is `person`, a request `request`, a timer `timer`, something outside changes `event`, a process starts `lifecycle`, and both a developer pushing and a file others derive from are `pipeline`. Add these to a fragment as `{"id": ..., "tags": ["minor-entry"], "attrs": {"trigger": "request"}}`. With no scaffold (it was skipped), make the file a flow starts in a `module` tagged `entry-point`, so the start is a visible thing.

Do not tag everything. Forty route handlers are one entry point: the API interface.

### Minor entries

Some starts are real and not worth a story: an editor add-on, a prototype you can run on its own, a one-off maintenance script. Leaving them untagged hides a fact. Tag them `minor-entry` instead. A minor entry needs no flow. It needs one `when` note saying what sets it off. If you find yourself writing a flow for one, it was an `entry-point` after all.

## Flows

Write one flow for each thing that can happen, as someone who uses or runs the system would name it ("An order is placed", "A game is recorded", "A member runs a command", "A release is cut"). Aim for every entry point to start at least one flow.

```json
{ "flows": [
  { "id": "todo/add-todo", "name": "A to-do is added",
    "trigger": "A client sends POST /todos.",
    "summary": "One request, top to bottom, with an optional reminder.",
    "steps": [
      { "at": "todo/http", "caption": "The request arrives." },
      { "at": "todo/api", "via": "todo/http-api", "caption": "The route decodes the body.",
        "why": "Route validated input to the handler.",
        "evidence": [ { "source": "todo", "path": "app/api.py", "lines": [9, 11] } ] },
      { "at": "todo/store", "via": "todo/api-store", "caption": "The row is written.",
        "why": "Persist the new to-do item.",
        "condition": "Only if validation passes." }
    ] }
] }
```

Rules, each of which the checker enforces or the viewer relies on:

- **The first step is at an entry point.** This is what gives the scene a visible start.
- **Each later step names `via` and `why`**: `via` is the `id` of the relationship the work arrives by, and `why` explains why the journey comes here next (up to 120 characters). That relationship must touch the step's entity, something containing it, or something inside it, at either end. So a link written between two precise modules can carry a step taken at their packages, and the other way round. If there is no such relationship, either you missed one in phase 3 (add it now, with evidence) or the step does not really follow.
- **A flow may travel along any kind of relationship**: a `depends_on` inside a process, a `calls` across a boundary, a `generates` in a build.
- **A step is one hop.** If a caption says "and then", it is two steps.
- **Captions say what happens here**, in the present tense, in at most 120 characters: "The clip is cut and written to the library."
- **`trigger`** is a sentence a person would recognise: who or what does what.
- **A branch is a second flow.** Steps are a straight line. Use `condition` for a step that only sometimes happens.
- **Follow the work to its end**: the store it lands in, the service it is sent to, the artifact it produces. A flow that stops at a service layer has not finished.
- **Cite the step** where the code makes the hop.
- Three to ten steps is typical. Two is usually a link, not a flow.
- **Aim for eight hops between parts or fewer.** Hops inside one service are cheap: playback folds them into a quick spark. What makes a flow long to watch is how many times it moves from one service, store or queue to another. Past eight, end the flow where the person has their answer and trace what happens afterwards (the queue's consumers, the nightly job) as its own flow. One request that truly fans out through many services is the exception, and stays whole. The `scenes` line of `check` lists the flows over the budget.

To write a flow, trace it in the code: open the entry point, follow the call, open that, follow again. Do not reconstruct a flow from names.

A flow may visit the same entity twice. A flow that leaves this codebase for another one in this atlas takes one last step at that codebase's repository entity and stops. Record where it goes: phase 7 joins the halves.

## Done when

Every entry point starts or appears in a flow, every flow starts at an entry point, and every step after the first has a `via`.
