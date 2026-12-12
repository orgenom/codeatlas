# Field guide: Ruby

Assumes Ruby 3.x with Bundler 2 and the standard gem layout. Written from memory of the conventions, not checked against current docs. The survey proposes; open the lines before relying on them.

## How a Ruby project is put together

- **A `*.gemspec` is a gem** (unit `gem`): a library, often with executables. `lib/<name>.rb` is its front door and usually requires the rest; `lib/<name>/` holds the code; `exe/` or `bin/` holds programs.
- **A `Gemfile` with no gemspec beside it is an application** (unit `ruby-app`). Its `gem` lines are the dependencies; each carries its groups in `detail` (`group: development, test`), so test tools can be told from what runs in production. `Gemfile.lock` pins versions and is data.
- **`gem "x", path: "..."` is a link between two units of this source** (dependency kind `project`). In a monorepo these are the real architecture.
- **Rake is the task runner.** `Rakefile` and `*.rake` hold `task :name` inside `namespace` blocks. Each file is one `task-pipeline` candidate; every task is a `task-name` literal with its namespace (`db:seed`).
- **`config.ru` is a Rack app** (`http-app`): the file puma or unicorn loads. `use X` lines are middleware in order (`http-middleware`), `run App` names the app.

## Entry points

- `cli`: one candidate per `bin/` or `exe/` folder (Ruby files only), plus Thor, dry-cli and OptionParser classes. A gem's `detail.executables` says which programs it installs.
- `script`: `if __FILE__ == $0`. `task-pipeline`: Rake files. `schedule`: `config/schedule.rb` of the whenever gem, which becomes crontab lines at deploy.
- `http-app`: `config.ru`. Framework packs (rails, sinatra, grape, hanami, sidekiq) add the rest.

## Links between files

- `require_relative "x"` is exact (`basis: path`). `require "foo/bar"` is looked up below every `lib/`, `spec/` and `test/` folder; of several matches the nearest wins. Gems and the standard library resolve to nothing, which is right.
- `autoload :Const, "path"` and `require File.expand_path("../x", __dir__)` resolve the same way. `ENV["X"]`, `ENV.fetch("X")` are `env` literals, also inside ERB-in-YAML config files.

## Links a regex cannot see

- **Constants.** After the first `require`, every constant is global: `Foo::Bar.call` names no file. Outside Rails the survey has no declarations for Ruby, so follow `lib/<name>.rb` and its requires.
- `Dir[...].each { |f| require f }`, `Bundler.require` (loads every gem in the Gemfile), Zeitwerk in a gem (`Zeitwerk::Loader.for_gem`), `send` / `public_send` / `const_get`, `method_missing`, and DSLs that build methods at load time.
- Mixins: `include Mod` and `extend Mod` change what a class can do without any call site. Monkey patches reopen a class in another file.
- Executables with no file extension are entry candidates, but their `require` lines are not scanned.

## Story skeleton

Command: shell -> `exe/tool` -> `require "tool"` -> `Tool::CLI.start(ARGV)` -> command class -> library objects -> files / network -> exit code.
Rack: request -> web server -> `config.ru` -> `use` middleware in order -> `run App` -> `call(env)` -> `[status, headers, body]`.

## Traps

- One unit, not two: a gem's `Gemfile` holds only development tools, and the gemspec is the unit.
- `bin/` in an app is mostly generated binstubs (`bin/rails`, `bin/rake`, `bin/setup`). Tag them `minor-entry`.
- `vendor/bundle`, `.bundle`, `coverage`, `tmp`, `*.log` and built `*.gem` files are ignored and reported. `spec/` and `test/` mirror the code: do not draw them as parts.
