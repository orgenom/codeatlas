# Field guide: Firebase

Assumes `firebase.json` as the Firebase CLI writes it, Cloud Functions for Firebase 1st and 2nd gen (Node `firebase-functions`, Python `firebase_functions`). Written from knowledge of the SDKs, not checked against a live doc.

## What the files mean

- **`firebase.json` lists what the project deploys**: functions, Firestore rules and indexes, Storage rules, Hosting. The survey gives a `firebase-project` unit, a `firebase-functions` unit per codebase (the `package.json` in that folder is the same thing: one entity), `datastore` runtime rows for Firestore, Realtime Database and Storage, and a `static-hosting` row per site.
- **A function is an exported value whose wrapper is its trigger.** `onRequest` (HTTP), `onCall` (callable from the client SDK), `onDocumentWritten("orders/{id}")` (Firestore), `onSchedule("every day 03:00")`, `onMessagePublished("topic")`, `onObjectFinalized` (Storage), auth and task-queue triggers. First-gen spelling: `functions.firestore.document("x").onCreate`, `functions.pubsub.schedule(...)`. Python uses decorators (`@https_fn.on_request()`).
- **`firestore.rules`** is the access model: each `match /collection/{id}` block is a collection clients may touch directly (`collection` findings under `tables`, store `firestore`). **Hosting rewrites** send a URL to a function or to Cloud Run.
- **`.firebaserc`** maps aliases (`default`, `prod`) to projects: environments, in `detail.aliases`.

## Where execution starts

Three ways in. A browser or app talks to Firestore/Auth/Storage **directly** through the client SDK, guarded only by rules. A request reaches Hosting, which serves a file or rewrites to a function. An event (document write, schedule, message, upload, sign-up) calls a function. Candidates are one per file and kind: `http-routes`, `callable-functions` (request), `schedule` (timer), `message-listener`, `queue-worker`, `event-function` (event).

## Links, visible and not

- Visible: `firebase.json` to rules and index files; a hosting rewrite to the file exporting that function (`basis: name`); collection names in rules, indexes, triggers (`role: consumer`) and `collection("x")` calls: pair them to see which code writes the documents a trigger reacts to.
- Invisible: the client calling a callable by string (`httpsCallable(functions, "placeOrder")`: search the export name); a write to Firestore *causing* a trigger (no call exists, only the shared collection path); function groups re-exported through an index file (the name is then the group key plus the export); triggers whose path is on the next line (counted, no path).

## Story skeleton

App writes a document straight to Firestore (rules allow it) -> `onDocumentWritten` function fires -> it updates other documents, publishes to Pub/Sub or calls an outside API -> a second trigger may fire on that write -> the app sees the result through a snapshot listener. Request path: Hosting rewrite -> `onRequest` function -> Firestore -> response.

## Traps

- There may be no backend "server" at all: rules plus triggers are the backend. Model Firestore as a store that both clients and functions write.
- Triggers can cascade or loop (a function writing the document it listens to).
- `functions/lib/` is compiled output when `functions/src/` exists: it is skipped for triggers.
- The emulator config is development only.
