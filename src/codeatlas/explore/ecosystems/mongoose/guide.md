# Mongoose (MongoDB object modelling for Node)

Assumed: Mongoose 8 or 9.

Checked: 2026-12-12 against https://mongoosejs.com/docs/models.html and https://mongoosejs.com/docs/guide.html (Mongoose 9.13).

- **Files.** A model file builds a `Schema` and registers it: `mongoose.model("User", userSchema)`. Each model is one collection: Mongoose lower-cases and pluralises the name (`User` -> `users`) unless the schema's `collection` option says otherwise. The survey lists each model as a `collection` table.
- **Where it starts.** `mongoose.connect(process.env.MONGODB_URL)` at process start, usually in `index.js`/`server.js` or a `config/` module; the store row comes from that URL or the `.env.example` (the datastore pack).
- **Links a regex sees.** Imports of the model file (`require("../models/user.model")`), the model name in `ref: "User"` of another schema (a relation), `populate("author")`.
- **Links it does not see.** Plugins (`schema.plugin(paginate)`) add statics to every model; middleware (`schema.pre("save", ...)`) runs on every save, invisible at the call site; discriminators share one collection.
- **Story skeleton.** request -> route -> controller -> service -> `Model.find/create` -> MongoDB -> response.
- **Traps.** A `models/index.js` re-exporting every model makes every service look like it uses every model. Several models can point at one collection. `model("User")` with one argument is a lookup, not a definition.
