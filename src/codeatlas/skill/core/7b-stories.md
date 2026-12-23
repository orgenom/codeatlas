# Phase 7b: Stories

Goal: say what a person lives through, end to end. A flow is one straight path set off by one trigger. A story is the afternoon: someone signs in, plays three games, and each game sets off a recording, a report and sometimes a share.

The viewer plays a story as **scenes**: one short animation per top-level beat, with the moments before a beat folded into its scene. A loop is one scene that plays once and then echoes, things that happen together share a scene, and a choice is one scene with the other way drawn as a dashed road. So the top level of `beats` is the story's outline, and it should read like one: six to eight scenes at most.

Do this phase with one codebase too. Skip it only if the atlas has fewer than three flows.

Run `{{cli}} outline <work>` and read the flows. Use their ids. A story never restates a flow's steps: it points at flows.

## Finding the stories

Ask who uses or runs the system, and for each of them what a whole session looks like from their first action to the last thing the system does because of it.

- One story per actor and goal: "A player signs in and records games", "A developer ships a release", "A member plays an inhouse match", "An order is fulfilled end to end".
- Three to six stories is typical. Every important flow should be in at least one. Timers and start-up flows belong in the story they serve. Keep working regions balanced around 3 to 7 areas so stories map cleanly onto the scene.
- A good story crosses codebases. If every beat stays in one, look for what it sets off elsewhere.
- If a story needs a flow that does not exist, go back to phase 4 or 7 and write that flow first.

## Beats

A story is a list of beats, in the order they happen. A beat is one of five kinds:

```json
{ "stories": [
  { "id": "todo/user-adds-todos", "name": "A user plans their week",
    "actor": "a user",
    "summary": "From opening the app to the reminders that follow.",
    "beats": [
      { "kind": "flow", "flow": "todo/sign-in" },
      { "kind": "repeat", "label": "once per to-do", "times": 3, "beats": [
        { "kind": "moment", "caption": "The user types a to-do and a due date." },
        { "kind": "flow", "flow": "todo/add-todo", "caption": "The to-do is saved." },
        { "kind": "choice", "branches": [
          { "when": "it has a due date", "beats": [ { "kind": "flow", "flow": "todo/reminder-sent" } ] },
          { "when": "otherwise", "beats": [] }
        ] }
      ] },
      { "kind": "together", "tracks": [
        { "label": "the user", "beats": [ { "kind": "moment", "caption": "The user closes the app." } ] },
        { "label": "the server", "beats": [ { "kind": "flow", "flow": "todo/nightly-digest" } ] }
      ] }
    ] }
] }
```

| Kind | Use it when |
|---|---|
| `flow` | A flow plays, start to end. Add a `caption` when its place in the story is not obvious from its name. |
| `moment` | Something happens that is not code: the person plays the game, waits, reads a message, decides. Without moments a story reads as machinery with no one in it. Give `at` when it happens in front of a particular entity. |
| `repeat` | The same beats happen again: per game, per item, every hour. `label` says what one pass is. Give `times` only when a typical count exists. |
| `choice` | What happens next depends on a condition. One branch is taken. Write `when` as the reader would say it: "if the match is Deadlock". Use an empty branch for "otherwise nothing more". |
| `together` | Things run at the same time: a daemon records while the person plays. Each track is a list of beats with a `label` saying who runs it. |

Rules, each of which the checker enforces or the viewer relies on:

- **Every `flow` names a flow in this atlas.** The id is checked.
- **A story plays at least two different flows.** One flow alone is that flow.
- **Order is time.** Put a beat after the beat that causes it. If flow B only starts because flow A wrote something, A comes first.
- **Read the code for loops and branches.** A `repeat` or `choice` is a claim. Put a `how` or `when` note with evidence on it when the code shows the loop or the condition: the timer interval, the `if`, the queue.
- **Nest, but shallowly.** A repeat holding a choice is normal. Three levels deep is hard to read: split the story.
- **Names are what the person would say**, with the actor as the subject. Captions are present tense, at most 120 characters.
- **Eight scenes or fewer.** Count the top-level beats that are not moments. Over eight, group: flows that happen for each item go in one `repeat`, flows that run at the same time in one `together`, alternatives in one `choice`. If it is still over, it is two stories. The `scenes` line of `check` lists the stories over the budget.
- **One sentence per scene.** A top-level `repeat`, `together` or `choice` has no name of its own, so give it a `caption` that says what the scene shows: "For each product they look at: its page, recommendations beside it, and maybe into the cart." A top-level `flow` uses its flow's summary unless you give it a caption.

Write `85-system.stories.json`. Ids start with the system's id, or the source id when there is one codebase.

## Done when

Every actor has a story, each story plays at least two flows in eight scenes or fewer, and reading only the scenes' sentences tells someone what happens from start to end.
