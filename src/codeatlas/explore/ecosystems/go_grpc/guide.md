# Field guide: gRPC in Go

On when `go.mod` requires `google.golang.org/grpc`. The `.proto` contract is the protobuf pack's (`codeatlas guide protobuf`). Assumes `google.golang.org/grpc` 1.5x+ with stubs from `protoc-gen-go-grpc` 1.3+ (or `buf generate`). Written from knowledge of those versions, not checked against current docs.

## What the files mean

- **`.proto` is the contract.** `service X { rpc M(Req) returns (Resp) }` is the source of truth. If it is in the repository, cite it for the interface, not the generated Go.
- **`x.pb.go`** holds the messages. **`x_grpc.pb.go`** holds, per service: a client (`NewXClient`), the server interface (`XServer`), `UnimplementedXServer`, `RegisterXServer`, and the method names on the wire (`X_M_FullMethodName = "/pkg.X/M"`). Both are generated: never an entity of their own, at most the `interface` of the service that owns them.
- **The implementation** is a hand-written struct that embeds `pb.UnimplementedXServer` and has one method per rpc. The survey lists it as `grpc-handlers`.

## Entry points

- `grpc-start`: `grpc.NewServer(...)`, then `pb.RegisterXServer(s, impl)` (`grpc-service`), then `s.Serve(listener)`. This is in or near `main`.
- Each rpc method on the implementing struct is where a request enters, like an HTTP handler. Unary: `M(ctx, *Req) (*Resp, error)`. Streaming: `M(*Req, pb.X_MServer) error` or `M(pb.X_MServer) error`.
- A grpc-gateway (`RegisterXHandlerFromEndpoint`) is a second, HTTP door onto the same methods.

## Links, and the ones a pattern cannot see

- **Client to server is by method name, across processes.** `pb.NewXClient(conn).M(ctx, req)` in one program reaches the struct registered for `X` in another. The `grpc-method` and `grpc-service` literals are those names. Write the link as `calls` with the label `gRPC` and cite the client call and the method.
- **Which server a client reaches is in the dial target**, usually from configuration or service discovery. A literal target is listed as `grpc-target`. Otherwise read the config and deployment files.
- **Interceptors** (`grpc.UnaryInterceptor`, `grpc.ChainUnaryInterceptor`) wrap every call: auth, logging, tracing, recovery. They are the middleware and are passed as options to `grpc.NewServer` or the dial.
- **Reflection and health services** (`reflection.Register`, `grpc_health_v1.RegisterHealthServer`) are registered the same way and are infrastructure, not features.
- A method not overridden falls through to `Unimplemented...` and answers `codes.Unimplemented`: the contract can be wider than the code.

## Story skeleton

Client stub call -> client interceptors -> HTTP/2 to the target -> server interceptors -> the implementing struct's method -> service or store -> response message, or `status.Error(codes.X, ...)`. Deadlines and metadata travel in `context.Context`.

## Traps

- Stubs imported from another module (a shared `proto` or `gen` repository) leave no `*_grpc.pb.go` here: registrations and handlers are still listed, but the method names must be read from that module.
- An implementation in the same package as its generated code embeds `UnimplementedXServer` with no qualifier and is not listed as `grpc-handlers`.
- One struct may implement several services. One process may serve gRPC and HTTP on different ports, or on one with `cmux` or an `h2c` handler.
- Connect (`connectrpc.com/connect`) and Twirp use the same `.proto` files with different generated code (`*.connect.go`, `*.twirp.go`) and plain `net/http` handlers. This pack does not cover them.
