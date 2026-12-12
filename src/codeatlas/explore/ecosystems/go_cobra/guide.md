# Field guide: Cobra command-line programs

On when `go.mod` requires `github.com/spf13/cobra`. Assumes `github.com/spf13/cobra` 1.x and the layout `cobra-cli` generates, often with `spf13/viper` and `spf13/pflag`. Written from knowledge of those versions, not checked against current docs.

## What the files mean

- **`main.go` is one line**: it calls `cmd.Execute()`. All behaviour is in the `cmd` package.
- **`cmd/root.go`** declares the root command (`rootCmd = &cobra.Command{Use: "tool"}`), global flags and config loading. **Every other file in `cmd/`** usually declares one sub-command.
- **A command is a struct literal**: `Use` (name and argument pattern), `Short`, `Args`, and the function that does the work: `RunE` or `Run`. `PersistentPreRunE` on a parent runs before every child.
- **The tree is built by calls**, most often inside `func init()`: `rootCmd.AddCommand(serveCmd)`. The parent is whoever calls `AddCommand`, not the folder.

## Entry points

- The `program` entry is `main`. `cli-start` is the `Execute()` call that hands over to cobra.
- Each `cobra.Command` with a `Run`/`RunE` is something a person can start: this pack lists them as `cli`, one line per file or per folder. The `cobra-command` literals are the words typed, and `cobra-flag` the flags.
- A long-running command (`serve`, `run`, `worker`, `daemon`) is the real start of a server. Trace its `RunE` as you would a `main`. Its routes and timers are separate candidates.
- Commands with only children and no `Run` are groups, not entries.

## Links, and the ones a pattern cannot see

- **Command to parent is `AddCommand`**, executed in `init()`. Here `init()` matters: it is how the tree exists. The survey does not resolve it. Read the `AddCommand` lines to name a command's full path (`tool db migrate`).
- **Command to logic** is an ordinary call from `RunE` into `internal/...` packages. Imports show it.
- **Flags to variables** are bound by pointer (`Flags().StringVar(&port, "port", ...)`) or read by name (`cmd.Flags().GetString("port")`).
- **Viper joins flags, config files and environment by key.** `viper.BindPFlag("port", ...)`, `viper.SetEnvPrefix("APP")` plus `viper.AutomaticEnv()` mean `viper.GetString("port")` may come from `--port`, `APP_PORT` or `config.yaml`. No `os.Getenv` appears. The `env-prefix` literal is the hint.
- Commands made by a function (`func newServeCmd() *cobra.Command`) are wired in `main` or a `NewRootCmd()`, with no `init()` and no package variables.

## Story skeleton

Shell -> `main` -> `cmd.Execute()` -> cobra parses arguments and finds the command -> `PersistentPreRun` of each parent (config, logging) -> `Args` validation -> the command's `RunE` -> internal packages -> output on stdout, error to a non-zero exit code.

## Traps

- Do not make an entity per command file. Group commands by what they operate on and name the few that start something long-lived.
- Help, completion and version commands are added by cobra itself or are trivial: tag them `minor-entry` or leave them out.
- Plugins and "external sub-commands" (`tool-foo` binaries found on `PATH`, as git and kubectl do) are invisible here.
- `urfave/cli` and `alecthomas/kong` programs are not cobra: the go pack lists `urfave/cli` commands as `cli`, and this guide does not describe them.
