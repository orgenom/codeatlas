# Field guide: Rust

True of every Cargo project (edition 2018 to 2024, Cargo's default layout assumed), and not something the survey can decide for you. Edition 2024 (Rust 1.85) changes language rules, not where files go. Checked: 2026-12-12 against https://doc.rust-lang.org/edition-guide/rust-2024/index.html.

## How a Rust codebase is put together

- **A crate is the unit.** Each `Cargo.toml` with `[package]` is one crate, and the survey lists it as `rust-binary`, `rust-library` or `rust-proc-macro`. Its `detail.targets` names what Cargo compiles: `src/lib.rs` (the library), `src/main.rs` and `src/bin/*` (one program each), `examples/`, `benches/`, `tests/`, `build.rs`.
- **A workspace is a set of crates built together.** A `Cargo.toml` with `[workspace]` and no `[package]` is a `cargo-workspace` unit: it holds no code. A dependency with `path = "../x"` (or `workspace = true` pointing at one) is listed as a `project` dependency. Those are the real edges between crates: use them as `depends_on`.
- **Library plus thin binary is the usual shape.** `src/main.rs` parses arguments and calls into `src/lib.rs`, which it names like any other crate (`use mycrate::run`). The behaviour lives in the library.
- **Modules are files.** `mod foo;` is `foo.rs` or `foo/mod.rs`. `use crate::a::b::Item` is resolved to the deepest module file (`a/b.rs`), never to the item. Both are `basis: path` in `refs`.
- **`build.rs` runs before the crate compiles.** It generates code (protobuf, bindings) into `OUT_DIR`, which is not in the tree. Generated modules arrive through `include!(concat!(env!("OUT_DIR"), ...))` or `tonic::include_proto!`.
- **Features switch code on at compile time.** `detail.features` lists them, and `#[cfg(feature = "x")]` guards the code. Say so in a note when a whole part is behind a feature. Do not draw it twice.

## Entry points

- `program`: one per binary target, at its `fn main`. The trigger says when a runtime attribute (`#[tokio::main]`, `#[actix_web::main]`) wraps it. Start every trace here.
- `cli` (rust_clap pack, on when a `Cargo.toml` names clap): a `#[derive(Parser)]` or `Subcommand`. The enum of subcommands is the command surface: one flow per subcommand that matters.
- `http-routes`, `http-start`, `grpc-service`, `grpc-start` (rust_web pack, on when a `Cargo.toml` names axum, actix-web, rocket, warp or tonic): a server. `game-app` (bevy pack, on when a `Cargo.toml` names bevy): Bevy's `App::new()`.
- `schedule`: a `tokio::time::interval` loop or a cron job. `tokio::spawn` is not listed (it is everywhere): search for it in the file that owns the `program` to find long-lived workers and the channels (`mpsc`, `broadcast`, `watch`) that feed them.
- `ffi-exports`: `#[no_mangle]` functions and friends, called from another language. The unit's `detail.ffi` says why the crate touches C: a `-sys` name, `links`, `cdylib`, cbindgen, bindgen, an `extern "C"` block.
- `example` and `build-script` are `minor-entry`. `#[test]` functions and benches are not entry points and are not listed.

## Links a regex cannot see

- **Traits.** `Box<dyn Store>`, `impl Store`, and generics `T: Store` hide which type runs. Find the `impl Store for X` blocks, and the one place (usually `main`) that picks one.
- **Macros.** Derives and attribute macros write code that is in no file: a `#[derive(Deserialize)]` struct is a wire format, and `sqlx::query!` is a database call checked at build time.
- **Re-exports.** `pub use` in `lib.rs` makes `mycrate::Thing` work wherever `Thing` lives. A `use` that names only an item at the crate root resolves to nothing, or to `lib.rs` for another crate.
- **Shared state.** `Arc<Mutex<T>>` or `Arc<AppState>` handed to every handler or task is a hub. Channels are `notifies` links: cite the `send` and the `recv`.
- A `use` broken over several lines is read only on its first line, and `#[cfg]` on a `mod` is not evaluated.

## Story skeleton

Process starts in `main` -> configuration is read (`std::env::var`, clap) -> shared state is built (pools, clients, channels) -> a runtime starts and the surface is opened (server, command dispatch, game loop) -> a handler calls into library modules -> they reach a store or an outside service -> the result returns as a value or an `Err` carried up by `?`.

## Traps

- `target/` is build output and the survey leaves it out. `Cargo.lock` is not architecture.
- Do not make an entity per module file. Group by crate, then by the top-level modules of the large ones.
- Errors are values. A long chain of `?` is one arrow, and the error enum (`thiserror`) is the catalogue of what can go wrong.
- `unsafe` and `extern` blocks are where a boundary is: name what is on the other side.
