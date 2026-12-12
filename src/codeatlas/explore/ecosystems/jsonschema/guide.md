# Field guide: JSON Schema

Assumes JSON Schema draft-07 to 2020-12, in `.json` or block-style YAML.

## What the files mean

- **A schema file is a contract for data**, not for behaviour: a request body, a queue message, a config file, a database document. It says nothing about who sends or who checks.
- **`$id` is the schema's public name.** Other codebases name it by that id (a schema registry subject, a validator loading by URL). The survey lists it as a `jsonschema-id` literal.
- **`$ref` joins files.** A `$ref` to another file is an exact reference and shows up in `refs`. A `$ref` to `#/...` stays inside the file, and a `$ref` to a URL leaves the source: neither is listed.

## Where execution starts

Nowhere. A schema has no entry point. It enters a flow where code validates with it or was generated from it: "the worker reads a message, validates it against `order.schema.json`, then...".

## Links, and the ones a script cannot see

- Visible: `$ref` between files; the `jsonschema-id` literal.
- Invisible: code that loads a schema by a path built at run time, by id from a registry, or through a validator's own lookup (`ajv.getSchema`, `jsonschema.RefResolver`, `JsonSchema.FromFile`). Classes generated from a schema (quicktype, datamodel-code-generator, NJsonSchema) carry no link back unless a header comment says so. Search the code for the file name and the `$id`.

## Story skeleton

producer builds a payload -> (optional) validates against the schema -> sends or stores it -> consumer reads it -> validates against the same schema -> acts. The schema is the thing both ends cite.

## Traps

- Only files named `*.schema.json`, `*.schema.yaml`, `*.schema.yml` or `*.jsonschema` switch the pack on. A schema called `order.json` is not noticed unless another contract pack is present, and even then only its `$ref` lines are read.
- `package.json`, `tsconfig.json` and editor settings carry a `$schema` key: that names the schema of the file itself and is not a contract of the project.
- A folder of schemas is one entity ("message schemas"), not one per file, unless a few of them are the story.
- YAML is read by indentation. Flow style, anchors and merge keys are not understood.
