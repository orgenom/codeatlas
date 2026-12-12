# Field guide: clap command lines

On when a `Cargo.toml` names `clap` (4.x derive API assumed) or the older `structopt`. Written from knowledge of those versions, not checked against current docs. Read `codeatlas guide rust` first.

## What the files mean

- **The command line is a type.** `#[derive(Parser)] struct Cli { ... }` is the whole surface: each field is a flag, option or positional argument, and the doc comment on it is the help text.
- **Subcommands are an enum.** `#[derive(Subcommand)] enum Command { Serve { port: u16 }, Migrate, ... }`, held by the parser in a `#[command(subcommand)]` field. Nested enums are nested commands.
- **`Args` structs are shared groups of options**, pulled into a command with `#[command(flatten)]`.
- **The builder API** (`Command::new("tool").arg(Arg::new("port"))`) does the same without derives. The survey does not list it.

## Entry points

- `cli`: one candidate per file that derives `Parser` or `Subcommand`, with a count. Only in crates that depend on clap, because pest also derives `Parser`.
- The process starts in `main` (`program`, from the rust pack), which calls `Cli::parse()` and then matches on the command. That `match` is the dispatch table: one arm per subcommand, each a flow of its own when it matters.

## Links, and the ones a pattern cannot see

- **Visible:** `env` literals for arguments that fall back to the environment (`#[arg(env = "API_TOKEN")]`), and the `use` of the module each `match` arm calls into.
- **Invisible:** which function a subcommand runs (it is a `match` arm, not a registration), defaults computed by `default_value_t`, value parsers and validators, and commands added at run time or by a plugin crate.
- The command and flag names a person types are derived from field and variant names (`kebab-case`) unless `#[arg(long = "...")]` or `#[command(name = "...")]` says otherwise. They are not collected.

## Story skeleton

Person runs `tool serve --port 8080` -> `main` -> `Cli::parse()` (clap reads argv and the environment, prints help or an error and exits by itself) -> `match cli.command` -> the arm builds what it needs -> library code does the work -> exit code.

## Traps

- A binary with a server and a CLI is common: `serve` starts the server (see `codeatlas guide rust_web`), other subcommands are one-shot tools on the same code.
- Do not make an entity per subcommand. The CLI is one interface; name the few commands that matter as flows.
- `xtask` crates are developer tooling run with `cargo xtask`, not the product.
