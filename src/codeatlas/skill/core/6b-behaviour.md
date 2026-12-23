# Phase 6b: Behaviour

Goal: record what the structure alone cannot show. Who starts things, which things change state over time, where a flow can go more than one way, what data moves, what the tests check, and which rules the code is meant to keep. The viewer draws each of these: a figure for an actor, lamps on the thing that keeps a lifecycle, a signal post where a flow forks, a shelf per table, and a red belt where a rule is broken.

Write `60-<source>.behaviour.json`. Every part below is optional. Add one only where the code shows it, and cite the lines. Skip the phase for a codebase with no state, no branching flows and no tests. `{{cli}} check` warns under its `behaviour` gate when the survey suggests otherwise.

## Actors

An `actor` is a person or outside system that starts a flow: a player, an admin, a cron service, a webhook sender. It has no code, so it has no `source`.

```json
{ "entities": [ { "id": "shop/customer", "kind": "actor", "name": "A customer", "parent": "shop",
    "summary": "Anyone buying through the web shop." } ],
  "relationships": [ { "id": "shop/customer-web", "kind": "calls", "from": "shop/customer", "to": "shop/web/checkout" } ] }
```

Give a flow's first step `via` that relationship, so the flow is seen to arrive from someone. One actor per role, not per person. Do not add an actor nothing in a flow or relationship touches.

Where actors go: under the repository with one codebase, under the system with several (a client that uses two codebases belongs to neither). When they would push a parent past 12 children, put them in a `cluster` beside the one that holds the external services (an "outside" cluster can hold both). `codeatlas check` does not ask an actor for a `source`.

## Tables

A `table` is a table, collection or bucket inside a `datastore`. A **topic, queue or stream** inside a message broker is a `table` too: the broker is the `datastore`, each topic the code publishes to or consumes from by name is a `table` under it, and `publishes` and `consumes` point at the topic. Put the broker's technology in the store's `tech` (`kafka`, `rabbitmq`), which is also how live data finds it. Add tables when two or more entities read or write different parts of one store, and point `reads` and `writes` at the table instead of the store. Skip them for a store with one table or one reader. A local store with no schema (a settings file, a folder of JSON or save files) gets no tables: one `datastore` is enough, unless the code names separate files with separate readers. The survey's `tables` section lists the tables and collections the code defines (`{{cli}} survey <work> --source <id> --section tables`, with `store` when it is known); a `table` or `collection` literal is a line that uses one by name.

## Lifecycles

When an entity keeps something that moves through named states (an order, a job, a connection, a match), put a `lifecycle` on the entity whose code decides the moves:

```json
{ "entities": [ { "id": "shop/api/orders", "lifecycle": {
    "of": "an order",
    "states": [
      { "id": "open", "name": "Open", "initial": true, "summary": "Items can still change." },
      { "id": "paid", "name": "Paid" },
      { "id": "shipped", "name": "Shipped", "final": true },
      { "id": "cancelled", "name": "Cancelled", "final": true } ],
    "transitions": [
      { "from": "open", "to": "paid", "trigger": "The payment provider confirms.",
        "evidence": [ { "source": "shop-api", "path": "orders/service.py", "lines": [88, 97] } ] },
      { "from": "open", "to": "cancelled", "trigger": "The customer cancels.", "guard": "Nothing has shipped." } ] } } ] }
```

- Look for an enum or status column, a `state` field, or a set of string constants compared in `if` chains. No such thing in the code means no lifecycle: do not invent one from the flow.
- Exactly one state is `initial`. A state nothing leaves is `final`.
- `trigger` says what causes the move, `guard` the condition that must also hold. Both are sentences the reader would say.
- Two to eight states. More usually means two lifecycles.

Then tie flows to it. A step that moves the thing names the state it leaves behind:

```json
{ "at": "shop/api/orders", "caption": "The order is marked paid.", "state": { "to": "paid" } }
```

`state.of` names the keeper when the step happens somewhere else. While a flow plays, the viewer lights that lamp.

## What a step carries

`carries` on a step names the data that moves, as a noun phrase of at most 40 characters: "the signed token", "OrderCreated event", "a page of results". Use it where the payload is the point. Leave it off steps where nothing notable moves.

## Why a step goes where it goes

`why` on a step says why the journey comes here next, in one sentence of at most 120 characters. Playback shows it while the camera travels to the step, so the reader learns the reason before they arrive. The caption says what happens here; the why says what the step before needs from this place: "to ask the daemon to start recording", "because only the payments service holds the card key", "the token must be checked before anything is stored". Write it from the code you read, as the purpose of the call, not its mechanics (`via` already says it is a call). Give every step after the first a why; leave the first step without one, since the trigger says why the flow starts.

## What a step asks and what it gives

The viewer plays a story as a few short scenes, and in a scene each stop that matters is a question and an answer: a card at the part says what it is asked for, then flips to what it gives back. `asks` and `gives` on a step are those two lines, each a noun phrase of at most 40 characters.

- `asks` is the thing wanted from this place, said so that a question mark fits after it: "the product list", "the card charged", "a shipping cost".
- `gives` is what comes back or is left done: "every product", "transaction id", "saved for 60 minutes".

Write them on the steps where something is asked of a part and it answers: a service called, a store read or written, a message taken from a queue. Three to six in a flow is typical. Leave both off a step that only passes the work along (a proxy, a gateway, a router, a handler that forwards): playback draws those thin and fast, which is what tells the reader they are plumbing. A flow with no `asks` or `gives` at all is played from its captions, and nothing in it reads as more important than anything else.

Write them from the code you traced, like the caption. `asks` and `why` are not the same line: `why` is a sentence on the reason for the hop, `asks` is the two or three words a person would use for what they want.

## Forks

A flow is one straight path. When the code can go another way after a step, write the other way as its own flow that forks from the first:

```json
{ "id": "shop/checkout-declined", "name": "A payment is declined", "trigger": "The provider refuses the card.",
  "forks": { "flow": "shop/checkout", "after": 3, "when": "The card is refused." },
  "steps": [ { "at": "shop/api/orders", "caption": "The order stays open.", "state": { "to": "open" } } ] }
```

- `after` is the last step of the parent that both share. The fork's own steps start after it and are not repeated.
- Add `rejoins: { "flow": "shop/checkout", "at": 6 }` when the branch returns to the parent and carries on from that step.
- Fork on outcomes that change what the system does: refused, not found, retried, timed out, a different provider. Do not fork for every `if`.
- A fork goes in a story as a `choice` with one branch per way on (phase 7b).

## Tests

`verifies` runs from a test module to the thing it checks. Add it for the test files you read, at module level: one link per test module and subject. Tag the test package `tests`. The viewer's "Tests" facet then shows what nothing verifies.

## Rules the code keeps

When the code, its docs or its lint config state a rule about what may depend on what, record it as a constraint so `{{cli}} health <atlas file>` can check it on every run:

```json
{ "constraints": [ { "id": "shop/sql-only-in-store", "text": "Routes never touch the database themselves.",
    "forbid_from": { "group": "layer/routes" }, "forbid_to": { "kind": "datastore" },
    "kinds": ["reads", "writes"] } ] }
```

A selector matches an entity or anything inside it, by `entity`, `group`, `kind` or `tag`. Write a rule only when someone stated it: an architecture doc, an import linter config, a comment. A rule you inferred from what the links happen to look like is not a rule. Cite where it is stated in the constraint's `evidence`. When the same source names exceptions ("except the save button", an allow-list in the linter config), write each as an `except` entry: `{ "relationship": "<link id>", "why": "...", "evidence": [...] }`, or `from` and `to` selectors for a whole family of links. An exception you only wish were there is not one: leave the breach and say so in a `risk` note on the link. Run `{{cli}} health <atlas file>` after assembling and report what it finds in your summary: do not hide a broken rule by deleting the link.
