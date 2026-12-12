# Field guide: GraphQL

Assumes the October 2021 GraphQL spec, SDL in `.graphql`/`.graphqls`/`.gql`, and the config formats of GraphQL Code Generator, graphql-config, Apollo, Relay and gqlgen.

## What the files mean

- **A schema file (SDL) is the contract**: types, inputs, enums, and the three root types. Every field of `Query`, `Mutation` and `Subscription` is an operation a client may call. The survey lists each as a `graphql-field` literal (`Query.orders`) and makes each folder of schema files a `graphql-schema` unit with field counts.
- **An operation document is a consumer.** A `.graphql` file (or a `gql` template in code) holding `query Name { ... }` is a client's request. Its name is a `graphql-operation` literal. The root fields it selects are the link to the schema.
- **One endpoint, many operations.** There is a single HTTP route (usually `POST /graphql`), so route literals say nothing here. The field names are the routes.
- **Who generates is in a config**: `codegen.*`, `.graphqlrc*`, `graphql.config.*`, `apollo.config.*`, `relay.config.*`, `gqlgen.yml`. Each gives a `codegen:<tool>` dependency on the schema (a file, a glob or a URL; a URL means the schema's owner is another codebase), a `graphql-documents` dependency on the operations it scans, and a `generated-code` unit for what it writes. Tag those `generated`.

## Where execution starts

At a root field's resolver, on the server. The survey gives one `graphql-operations` candidate per schema file (trigger kind `request`) and one `graphql-subscriptions` (kind `event`), each with a field count. The resolver is in code and is found by the field's name.

## Links, and the ones a script cannot see

- Visible: `#import` between files; a config's schema path; a type declared in one schema file and used in another file (by name: open one before relying on it).
- Invisible: **field to resolver.** Binding is by naming convention or reflection (a resolver map key, a method named like the field, `@Resolver`/`@Query` decorators, gqlgen's generated interface). Code-first schemas (Nexus, Pothos, TypeGraphQL, Strawberry, Graphene, Hot Chocolate) have no SDL file unless one is exported. Federation composes subgraph schemas at a gateway in another deployment. Persisted queries hide the operation text behind a hash.

## Story skeleton

component calls a generated hook -> the client sends the named operation to the endpoint -> server parses and validates against the schema -> root field resolver runs -> nested field resolvers and data loaders -> stores or other services -> response in the query's shape -> the client cache updates the component. For a subscription: subscribe once, then each server event pushes a payload.

## Traps

- A schema file in a client repository is usually a downloaded copy (introspection output). Whoever implements the resolvers is the publisher.
- `extend type Query` in many files is one root type: count fields, not files.
- Do not make an entity per type. Group by domain, and name the few root fields that carry the story.
- Read line by line: a root type whose `{` is on the next line, and anonymous operations, are missed. Renamed roots are followed only through a `schema { query: X }` block.
