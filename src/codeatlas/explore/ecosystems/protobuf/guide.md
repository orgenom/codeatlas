# Field guide: Protocol Buffers and gRPC

Assumes proto2/proto3 syntax, buf v1 and v2 config files, and the file names protoc's standard plugins write.

## What the files mean

- **A `.proto` file is the contract**: `package` is its namespace, `message` is data, `service` with `rpc` lines is a callable API. Messages alone are also contracts for queues, files and storage.
- **The wire name of a call is `/<package>.<Service>/<Method>`.** The survey lists it as a `grpc-method` literal, with `grpc-service` and `proto-package`. Those strings appear in proxies, gateways, auth rules and logs.
- **`option go_package`, `java_package`, `csharp_namespace`** say where generated code lands in each language (literals). Code imports that name, not the `.proto`.
- **buf**: `buf.yaml` makes a `buf-module` unit, and its `deps` are other modules (often another team's contract on a registry). `buf.gen.yaml` lists plugins and output folders.
- **Generated stubs** (`*_pb2.py`, `*_pb.js`, `*.pb.cc`...) are left out of the counts and reported under "left out". Go stubs (`*.pb.go`) stay listed, because Go imports resolve into them. Folders that hold them, or that a config says will hold them, are `generated-code` units (detail: `by`, `from`, `files`, or `absent` when not checked in). Tag those `generated`.

## Where execution starts

At the server's implementation of a service. The survey gives one `grpc-service` candidate per service (trigger kind `request`, count = RPCs). The implementation is a class or struct in code that extends or registers the generated base (`XServicer`, `RegisterXServer`, `X.XBase`, `XImplBase`): search for the service name.

## Links, and the ones a script cannot see

- Visible: `import` between `.proto` files; Python, JS/TS and C++ code naming a stub, resolved to the `.proto` of the same file name (`basis: name`); `<Protobuf Include>` in a `.csproj`, as a `grpc-server`, `grpc-client` or `grpc-both` dependency; `protoc` command lines and buf inputs as `codegen:` dependencies.
- Invisible: which process serves and which calls. Both sides import the same stubs: the server registers an implementation, the client builds a channel to an address that comes from configuration. Go, Java and C# import by package, so no reference is found for them. Reflection, gRPC-Gateway and transcoding (`google.api.http` options) add HTTP routes no route scan sees. Imports are resolved against guessed include roots.

## Story skeleton

caller builds a request message -> client stub method -> channel (address from config) -> server interceptors -> service implementation method -> stores or other services -> response message (or a stream of them) -> caller. Label the link `gRPC` and cite the `rpc` line plus the implementing method.

## Traps

- A copy of another team's `.proto` (vendored, a git submodule, `third_party/`) makes this codebase a consumer. `google/protobuf/*.proto` and `google/api/*.proto` are library imports, not parts.
- Two files with the same name in one source defeat the stub matching: neither is linked.
- A streaming RPC is one entry, not one per message. A service in a `.proto` with no implementation in this source is a dependency on someone else.
