# Field guide: AsyncAPI

Assumes AsyncAPI 2.x and 3.x documents in JSON or block-style YAML.

## What the files mean

- **One document describes one application's side of messaging**: the channels (topics, queues, subjects) it uses, the messages on them, and the servers (brokers) it connects to. It is the event twin of an OpenAPI document.
- **The channel address is the shared name.** The survey lists each as a `channel` literal. The same string appears in the producer's and the consumer's code or config: that pair is the link between two codebases.
- **Direction is written from the application's view, and 2.x is easy to misread.** In 2.x, `publish` under a channel means *others publish and this application receives*; `subscribe` means this application sends. In 3.x, `operations.<id>.action` is `send` or `receive` and means what it says. The unit's detail carries the counts in the document's own words.
- **Servers with a broker protocol** (kafka, amqp, mqtt, nats...) are listed as `message-broker` runtime: a file proves that the store exists.

## Where execution starts

The document starts nothing. Each channel the application *receives* on is an entry point of that application, trigger kind `event`: find the handler in code by searching for the address. The survey gives one `message-channels` candidate per document, with the channel count.

## Links, and the ones a script cannot see

- Visible: `$ref` to other files (shared message schemas); the channel and `operation-id` literals; the broker.
- Invisible: which code subscribes or produces. Addresses are often built from config or environment (`${ENV}.orders.created`), carry parameters (`orders/{id}`), or are bound by a framework annotation or a binding file. Generated handlers (AsyncAPI Generator templates, Modelina models) carry no fixed marker the survey checks.

## Story skeleton

something happens in the producer -> it sends a message to a channel on the broker -> the broker delivers -> the consumer's handler receives it -> validates the payload -> acts (writes a store, sends another message). Write the producer-to-consumer link as `notifies` with the channel address as label, and make the broker an entity only if the story needs it.

## Traps

- The pack is on when a YAML or JSON file has a top-level `asyncapi:` version key, whatever the file is called.
- A document checked into the consumer's repository may describe the *producer*: read `info` and the direction words before deciding whose it is.
- A channel address with `{parameters}` will not match the concrete string in code.
- YAML is read by indentation: flow style, anchors and merge keys are not understood, and files over 512 KB are not read.
