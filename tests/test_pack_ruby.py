"""The Ruby packs: ruby, rails, sidekiq, sinatra, grape and hanami.

The fixtures are small trees written inline, as in the other pack tests.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest

from codeatlas.explore.ecosystems.rails.detect import camel, parse_routes, plural, singular, snake
from codeatlas.explore.ecosystems.ruby.detect import gemfile_gems, rake_tasks
from codeatlas.explore.survey import survey_source

RUBY_PACKS = {"ruby", "rails", "sidekiq", "sinatra", "grape", "hanami"}


def _survey(root: Path, files: dict[str, str]) -> dict[str, Any]:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return survey_source("s", root)


def _packs(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]} & RUBY_PACKS


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str, int]]:
    return {(x["value"], x["path"], x["line"]) for x in _rows(result, kind)}


def _rows(result: dict[str, Any], kind: str) -> list[dict[str, Any]]:
    """Literals of a kind. Tables and collections a file defines are ``tables`` findings."""
    tables = [{**t, "value": t["name"]} for t in result.get("tables", []) if t["kind"] == kind]
    return [x for x in result["literals"] if x["kind"] == kind] + tables


def _values(result: dict[str, Any], kind: str) -> list[str]:
    return sorted(x["value"] for x in result["literals"] if x["kind"] == kind)


def _units(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {u["path"]: u for u in result["units"] if u["kind"] == kind}


def _entries(result: dict[str, Any]) -> set[tuple[str, str, str]]:
    return {(e["what"], e["path"], e["trigger_kind"]) for e in result["entry_points"]}


def _entry(result: dict[str, Any], what: str, path: str) -> dict[str, Any]:
    found = [e for e in result["entry_points"] if e["what"] == what and e["path"] == path]
    assert len(found) == 1, [(e["what"], e["path"]) for e in result["entry_points"]]
    return found[0]


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], tuple[str, int]]:
    return {(r[0], r[1]): (r[3], r[4]) for r in result["references"]}


def _deps(result: dict[str, Any]) -> dict[tuple[str, str], tuple[str, str | None]]:
    return {(d["unit"], d["on"]): (d["kind"], d["detail"]) for d in result["dependencies"]}


# -- ruby ------------------------------------------------------------------------------------

GEM = {
    "Gemfile": (
        'source "https://rubygems.org"\n'
        "gemspec\n"
        'gem "rake"\n'
        "group :development, :test do\n"
        '  gem "rspec", "~> 3"\n'
        "end\n"
        'gem "pry", group: :development\n'
        'gem "parcel", path: "parcel"\n'
    ),
    "Gemfile.lock": "GEM\n  specs:\n    rake (13.0.6)\n",
    "courier.gemspec": (
        'require_relative "lib/courier/version"\n'
        "Gem::Specification.new do |spec|\n"
        '  spec.name = "courier"\n'
        '  spec.bindir = "exe"\n'
        "  spec.executables = spec.files.grep(%r{\\Aexe/}) { |f| File.basename(f) }\n"
        '  spec.add_dependency "thor"\n'
        '  spec.add_development_dependency "minitest"\n'
        "end\n"
    ),
    "parcel/parcel.gemspec": 'Gem::Specification.new { |s| s.name = "parcel" }\n',
    "parcel/lib/parcel.rb": "module Parcel; end\n",
    "exe/courier": '#!/usr/bin/env ruby\nrequire "courier"\nCourier::CLI.start(ARGV)\n',
    "exe/notes.txt": "not a program\n",
    "lib/courier.rb": (
        'require "courier/version"\n'
        'require "parcel"\n'
        'require "json"\n'
        'autoload :CLI, "courier/cli"\n'
        'require File.expand_path("courier/client", __dir__)\n'
        'KEY = ENV.fetch("COURIER_KEY")\n'
        'HOST = ENV["COURIER_HOST"] || "localhost"\n'
    ),
    "lib/courier/version.rb": 'module Courier; VERSION = "1.0"; end\n',
    "lib/courier/cli.rb": "module Courier\n  class CLI < Thor\n  end\nend\n",
    "lib/courier/client.rb": 'require_relative "version"\nmodule Courier; class Client; end; end\n',
    "spec/spec_helper.rb": 'require "courier"\n',
    "spec/client_spec.rb": 'require "spec_helper"\n',
    "tools/report.rb": "if __FILE__ == $0\n  puts 1\nend\n",
    "Rakefile": (
        "namespace :db do\n"
        '  desc "seed"\n'
        "  task seed: :environment do\n"
        "  end\n"
        "  namespace :demo do\n"
        "    task :load\n"
        "  end\n"
        "end\n"
        "task default: :spec\n"
    ),
    "config/schedule.rb": 'every 1.day, at: "4:30 am" do\n  rake "db:seed"\nend\nevery :hour do\nend\n',
    "config.ru": 'require_relative "lib/courier"\nuse Rack::Deflater\nrun Courier::Web\n',
    "views/index.erb": "<p>hi</p>\n",
    "vendor/bundle/ruby/gems/x/lib/x.rb": "module X; end\n",
    "tmp/cache/a.rb": "x = 1\n",
    "coverage/index.html": "<html></html>\n",
    ".bundle/config": "---\n",
}

#: Ruby files with no manifest. The base pack counts them and no Ruby pack switches on.
BARE = {
    "script.rb": 'require "json"\nputs ENV["HOME"]\nget "/x" do\nend\n',
    "config/application.rb": "module Demo\n  class Application < Rails::Application\n  end\nend\n",
    "package.json": '{"name": "web", "dependencies": {"rails": "1.0.0"}}',
}


def test_no_ruby_pack_without_a_manifest(tmp_path: Path) -> None:
    result = _survey(tmp_path, BARE)
    assert _packs(result) == set()
    assert not [x for x in result["literals"] if x["path"] == "script.rb"]
    assert not [e for e in result["entry_points"] if e["path"].endswith(".rb")]


def test_ruby_units_and_dependencies(tmp_path: Path) -> None:
    result = _survey(tmp_path, GEM)
    assert _packs(result) == {"ruby"}
    gems = _units(result, "gem")
    assert set(gems) == {".", "parcel"}
    assert gems["."]["name"] == "courier"
    assert gems["."]["manifest"] == "courier.gemspec"
    assert gems["."]["detail"]["executables"] == ["courier", "notes.txt"]
    assert _units(result, "ruby-app") == {}, "a Gemfile beside a gemspec is not a second unit"
    deps = _deps(result)
    assert deps[("courier", "thor")] == ("package", None)
    assert deps[("courier", "minitest")] == ("package", "group: development")
    assert deps[("courier", "rspec")] == ("package", "group: development, test")
    assert deps[("courier", "pry")] == ("package", "group: development")
    assert deps[("courier", "parcel")] == ("project", None)


def test_ruby_entries_references_literals_and_ignores(tmp_path: Path) -> None:
    result = _survey(tmp_path, GEM)
    entries = _entries(result)
    assert ("cli", "exe/courier", "person") in entries
    assert ("cli", "lib/courier/cli.rb", "person") in entries
    assert ("script", "tools/report.rb", "person") in entries
    assert ("http-app", "config.ru", "lifecycle") in entries
    assert ("http-middleware", "config.ru", "request") in entries
    assert _entry(result, "cli", "exe/courier")["count"] == 1, "notes.txt is not Ruby"
    assert _entry(result, "task-pipeline", "Rakefile")["count"] == 3
    assert _entry(result, "task-pipeline", "Rakefile")["trigger_kind"] == "person"
    schedule = _entry(result, "schedule", "config/schedule.rb")
    assert (schedule["count"], schedule["trigger_kind"]) == (2, "timer")

    refs = _refs(result)
    assert refs[("courier.gemspec", "lib/courier/version.rb")] == ("path", 1)
    assert refs[("lib/courier.rb", "lib/courier/version.rb")] == ("path", 1)
    assert refs[("lib/courier.rb", "lib/courier/cli.rb")] == ("path", 1)
    assert refs[("lib/courier.rb", "lib/courier/client.rb")] == ("path", 1)
    assert refs[("lib/courier.rb", "parcel/lib/parcel.rb")] == ("path", 1)
    assert refs[("lib/courier/client.rb", "lib/courier/version.rb")] == ("path", 1)
    assert refs[("spec/client_spec.rb", "spec/spec_helper.rb")] == ("path", 1)
    assert refs[("spec/spec_helper.rb", "lib/courier.rb")] == ("path", 1)
    assert refs[("config.ru", "lib/courier.rb")] == ("path", 1)
    assert not [pair for pair in refs if "json" in pair[1]], "the standard library is no file"

    assert _literals(result, "env") == {
        ("COURIER_KEY", "lib/courier.rb", 6),
        ("COURIER_HOST", "lib/courier.rb", 7),
    }
    assert _literals(result, "task-name") == {
        ("db:seed", "Rakefile", 3),
        ("db:demo:load", "Rakefile", 6),
        ("default", "Rakefile", 9),
    }
    ignored = {d["path"] for d in result["ignored"] if d["rule"] == "ruby pack"}
    assert {"**/vendor/bundle", "tmp", "coverage", ".bundle"} <= ignored
    assert not [f for f in result["files"] if f.startswith(("vendor/", "tmp/", "coverage/"))]
    languages = {row["language"]: row["role"] for row in result["languages"]}
    assert languages["ruby"] == "code"
    assert languages["gemspec"] == languages["gemfile"] == "config"
    assert languages["gemfile-lock"] == "data"
    assert languages["erb"] == "markup"
    assert result["files"].keys() >= {"Rakefile", "config.ru"}


def test_a_gemfile_alone_is_an_application(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "Gemfile": 'ruby "3.3.0"\ngem "puma"\ngroup :test do\n  gem "rspec"\nend\n',
            "app.rb": "puts 1\n",
        },
    )
    unit = _units(result, "ruby-app")["."]
    assert unit["manifest"] == "Gemfile"
    assert unit["detail"] == {"gems": 2, "groups": {"test": 1}, "ruby": "3.3.0"}
    assert _deps(result)[(unit["name"], "rspec")] == ("package", "group: test")


@pytest.mark.skipif(shutil.which("git") is None, reason="needs git")
def test_bin_folder_in_a_git_checkout(tmp_path: Path) -> None:
    # Without git the survey's fallback ignore list drops every `bin` folder.
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    result = _survey(
        tmp_path,
        {
            "Gemfile": 'gem "rake"\n',
            "bin/console": "#!/usr/bin/env ruby\nrequire 'irb'\n",
            "bin/setup": "#!/usr/bin/env ruby\nsystem 'bundle'\n",
            "bin/deploy": "#!/bin/sh\necho hi\n",
        },
    )
    entry = _entry(result, "cli", "bin/console")
    assert (entry["count"], entry["name"]) == (2, "2 executables in bin")


def test_gemfile_and_rake_parsers() -> None:
    lines = [
        'source "https://rubygems.org" do',
        '  gem "a"',
        "end",
        "group :test do",
        '  gem "b", groups: [:ci, :lint], require: false',
        "end",
        '# gem "c"',
        'gem "d", path: "../d"',
    ]
    assert gemfile_gems(lines) == [
        ("a", 2, [], None),
        ("b", 5, ["test", "ci", "lint"], None),
        ("d", 8, [], "../d"),
    ]
    assert rake_tasks(["namespace :a do", "  task :b do", "  end", "end", 'task "c"']) == [
        ("a:b", 2),
        ("c", 5),
    ]


# -- rails -----------------------------------------------------------------------------------

RAILS = {
    "Gemfile": (
        'source "https://rubygems.org"\n'
        'gem "rails", "~> 7.1"\n'
        'gem "pg"\n'
        'gem "turbo-rails"\n'
        'gem "stimulus-rails"\n'
        'gem "importmap-rails"\n'
        'gem "blog", path: "engines/blog"\n'
    ),
    "config.ru": 'require_relative "config/environment"\nrun Rails.application\n',
    "config/environment.rb": 'require_relative "application"\nRails.application.initialize!\n',
    "config/boot.rb": 'ENV["BUNDLE_GEMFILE"] ||= File.expand_path("../Gemfile", __dir__)\n',
    "config/application.rb": (
        'require_relative "boot"\n'
        'require "rails/all"\n'
        "module Shop\n"
        "  class Application < Rails::Application\n"
        "    config.load_defaults 7.1\n"
        "    config.autoload_lib(ignore: %w[assets tasks])\n"
        "    config.middleware.use RateLimiter\n"
        "    config.active_job.queue_adapter = :sidekiq\n"
        "  end\n"
        "end\n"
    ),
    "config/routes.rb": (
        "Rails.application.routes.draw do\n"
        '  root "home#index"\n'
        '  get "/health", to: "status#show"\n'
        "  resources :orders, only: [:index, :show] do\n"
        "    member do\n"
        "      post :cancel\n"
        "    end\n"
        "    get :recent, on: :collection\n"
        "    resources :items\n"
        "  end\n"
        "  resource :profile\n"
        "  namespace :admin do\n"
        "    resources :users\n"
        '    get "reports/daily"\n'
        "  end\n"
        '  scope "/api", module: "api" do\n'
        '    get "ping" => "pings#show"\n'
        "  end\n"
        '  mount Blog::Engine => "/blog"\n'
        "  draw :legacy\n"
        "end\n"
    ),
    "config/routes/legacy.rb": 'get "/old", to: "orders#index"\n',
    "config/database.yml": (
        "default: &default\n"
        "  adapter: postgresql\n"
        '  password: <%= ENV["DB_PASSWORD"] %>\n'
        "production:\n"
        "  <<: *default\n"
    ),
    "config/cable.yml": 'production:\n  adapter: redis\n  url: <%= ENV.fetch("CABLE_HOST") %>\n',
    "config/recurring.yml": (
        "production:\n  nightly:\n    class: CancelOrderJob\n    schedule: every day at 2am\n"
    ),
    "config/master.key": "0123456789abcdef\n",
    "config/credentials.yml.enc": "c2VjcmV0\n",
    "config/initializers/cors.rb": "Rails.application.config.middleware.insert_before 0, Rack::Cors\n",
    "app/controllers/application_controller.rb": (
        "class ApplicationController < ActionController::Base\n  before_action :authenticate!\nend\n"
    ),
    "app/controllers/orders_controller.rb": (
        "class OrdersController < ApplicationController\n"
        '  layout "shop"\n'
        "  def index\n"
        "    @orders = Order.all\n"
        "  end\n"
        "  def show; end\n"
        "  def cancel\n"
        "    CancelOrderJob.perform_later(params[:id])\n"
        "    PriceCalculator.new.call\n"
        "    APIClient.ping\n"
        "  end\n"
        "end\n"
    ),
    "app/controllers/home_controller.rb": "class HomeController < ApplicationController\nend\n",
    "app/controllers/profiles_controller.rb": "class ProfilesController < ApplicationController\nend\n",
    "app/controllers/users_controller.rb": "class UsersController < ApplicationController\nend\n",
    "app/controllers/admin/users_controller.rb": (
        "class Admin::UsersController < ApplicationController\nend\n"
    ),
    "app/controllers/api/pings_controller.rb": (
        "module Api\n  class PingsController < ApplicationController\n  end\nend\n"
    ),
    "app/models/application_record.rb": "class ApplicationRecord < ActiveRecord::Base\nend\n",
    "app/models/order.rb": (
        "class Order < ApplicationRecord\n"
        '  self.table_name = "shop_orders"\n'
        "  include Trackable\n"
        "  belongs_to :customer\n"
        "  has_many :line_items\n"
        "  has_many :notes, as: :notable, polymorphic: true\n"
        "end\n"
    ),
    "app/models/customer.rb": "class Customer < ApplicationRecord\n  has_many :orders\nend\n",
    "app/models/line_item.rb": "class LineItem < ApplicationRecord\nend\n",
    "app/models/concerns/trackable.rb": "module Trackable\nend\n",
    "app/services/price_calculator.rb": "class PriceCalculator\nend\n",
    "app/jobs/cancel_order_job.rb": (
        "class CancelOrderJob < ApplicationJob\n"
        "  queue_as :billing\n"
        "  def perform(id)\n"
        "    OrderMailer.cancelled(id).deliver_later\n"
        '    ActionCable.server.broadcast("orders", id: id)\n'
        "  end\n"
        "end\n"
    ),
    "app/mailers/order_mailer.rb": (
        "class OrderMailer < ApplicationMailer\n  def cancelled(id)\n  end\nend\n"
    ),
    "app/channels/orders_channel.rb": (
        "class OrdersChannel < ApplicationCable::Channel\n"
        "  def subscribed\n"
        '    stream_from "orders"\n'
        "  end\n"
        "end\n"
    ),
    "app/views/layouts/shop.html.erb": "<%= yield %>\n",
    "app/views/orders/index.html.erb": (
        '<div data-controller="cart admin--menu">\n'
        '<%= render "shared/row" %>\n'
        '<%= render partial: "summary" %>\n'
        "</div>\n"
    ),
    "app/views/orders/index.json.jbuilder": "json.array! @orders\n",
    "app/views/orders/show.html.erb": "<p><%= @order.id %></p>\n",
    "app/views/orders/_summary.html.erb": "<p>sum</p>\n",
    "app/views/shared/_row.html.erb": "<p>row</p>\n",
    "app/views/order_mailer/cancelled.text.erb": "Cancelled.\n",
    "app/javascript/controllers/cart_controller.js": "export default class {}\n",
    "app/javascript/controllers/admin/menu_controller.js": "export default class {}\n",
    "app/javascript/channels/orders.js": 'consumer.subscriptions.create("OrdersChannel", {})\n',
    "db/schema.rb": (
        "ActiveRecord::Schema[7.1].define(version: 2024_02_01_000000) do\n"
        '  create_table "shop_orders", force: :cascade do |t|\n'
        "  end\n"
        '  create_table "customers" do |t|\n'
        "  end\n"
        "end\n"
    ),
    "db/migrate/20240101000000_create_orders.rb": (
        "class CreateOrders < ActiveRecord::Migration[7.1]\n  def change\n    create_table :shop_orders\n  end\nend\n"
    ),
    "db/migrate/20240201000000_create_customers.rb": (
        "class CreateCustomers < ActiveRecord::Migration[7.1]\nend\n"
    ),
    "db/structure.sql": "CREATE TABLE public.audits (id bigint);\n",
    "lib/rate_limiter.rb": "class RateLimiter\nend\n",
    "lib/api_client.rb": "class APIClient\nend\n",
    "lib/tasks/orders.rake": "namespace :orders do\n  task purge: :environment do\n    Order.delete_all\n  end\nend\n",
    "public/assets/application-abc.js": "console.log(1)\n",
    "engines/blog/blog.gemspec": (
        'Gem::Specification.new do |s|\n  s.name = "blog"\n  s.add_dependency "rails"\nend\n'
    ),
    "engines/blog/lib/blog/engine.rb": (
        "module Blog\n  class Engine < ::Rails::Engine\n    isolate_namespace Blog\n  end\nend\n"
    ),
    "engines/blog/config/routes.rb": "Blog::Engine.routes.draw do\n  resources :posts\nend\n",
    "engines/blog/app/controllers/blog/posts_controller.rb": (
        "module Blog\n  class PostsController < ApplicationController\n  end\nend\n"
    ),
    "engines/blog/app/models/blog/post.rb": (
        "module Blog\n  class Post < ApplicationRecord\n  end\nend\n"
    ),
}


def test_rails_needs_the_gem_and_the_boot_file(tmp_path: Path) -> None:
    without_gem = {**RAILS, "Gemfile": 'gem "rake"\n'}
    del without_gem["engines/blog/blog.gemspec"]
    assert _packs(_survey(tmp_path / "a", without_gem)) == {"ruby"}
    without_boot = {k: v for k, v in RAILS.items() if k != "config/application.rb"}
    assert "rails" not in _packs(_survey(tmp_path / "b", without_boot))
    locked = {
        "Gemfile": "eval_gemfile 'gems.rb'\n",
        "Gemfile.lock": "GEM\n  specs:\n    railties (7.1.3)\n",
        "config/application.rb": RAILS["config/application.rb"],
    }
    assert _packs(_survey(tmp_path / "c", locked)) == {"ruby", "rails"}


def test_rails_units_stores_and_ignores(tmp_path: Path) -> None:
    result = _survey(tmp_path, RAILS)
    assert _packs(result) == {"ruby", "rails"}
    app = _units(result, "rails-app")["."]
    assert app["manifest"] == "config/application.rb"
    detail = app["detail"]
    assert detail["module"] == "Shop"
    assert detail["api_only"] is False
    assert detail["app"]["models"] == 5
    assert detail["app"]["controllers"] == 7
    assert detail["frontend"] == ["importmap-rails", "turbo-rails", "stimulus-rails"]
    assert detail["stimulus_controllers"] == 2
    assert detail["queue_adapter"] == "sidekiq"
    assert detail["credentials"] == "encrypted file present, not read"
    engine = _units(result, "rails-engine")["engines/blog"]
    assert engine["name"] == "blog"
    assert engine["manifest"] == "engines/blog/lib/blog/engine.rb"
    assert engine["detail"] == {"isolate_namespace": "Blog"}
    migrations = _units(result, "rails-migrations")["db/migrate"]
    assert migrations["manifest"] == "db/schema.rb"
    assert migrations["detail"]["files"] == 2
    assert migrations["detail"]["ordering"] == "timestamp"
    assert _deps(result)[(app["name"], "blog")] == ("project", None)

    stores = {
        (r["name"], r["path"], r["detail"]["proof"])
        for r in result["runtime"]
        if r["kind"] == "datastore"
    }
    assert stores == {
        ("postgresql", "config/database.yml", "database.yml adapter"),
        ("redis", "config/cable.yml", "cable.yml adapter"),
    }
    ignored = {d["path"] for d in result["ignored"] if d["rule"] == "rails pack"}
    assert {"master.key", "**/public/assets"} <= ignored
    assert "config/master.key" not in result["files"]
    assert "0123456789abcdef" not in str(result)
    assert "c2VjcmV0" not in str(result)


def test_rails_entry_points(tmp_path: Path) -> None:
    result = _survey(tmp_path, RAILS)
    entries = _entries(result)
    assert {
        ("program", "config/application.rb", "lifecycle"),
        ("http-app", "config.ru", "lifecycle"),
        ("http-middleware", "config/application.rb", "request"),
        ("http-middleware", "config/initializers/cors.rb", "request"),
        ("http-routes", "config/routes.rb", "request"),
        ("http-routes", "engines/blog/config/routes.rb", "request"),
        ("controller-filters", "app/controllers/application_controller.rb", "request"),
        ("queue-worker", "app/jobs/cancel_order_job.rb", "event"),
        ("socket-messages", "app/channels/orders_channel.rb", "event"),
        ("schedule", "config/recurring.yml", "timer"),
        ("migration", "db/migrate/20240101000000_create_orders.rb", "pipeline"),
        ("task-pipeline", "lib/tasks/orders.rake", "person"),
    } <= entries
    routes = _entry(result, "http-routes", "config/routes.rb")
    assert routes["count"] == 12, "one candidate for routes.rb and config/routes/*.rb together"
    assert _entry(result, "migration", "db/migrate/20240101000000_create_orders.rb")["count"] == 2
    assert not [e for e in result["entry_points"] if e["path"].startswith("app/controllers/orders")]


def test_rails_routes_are_full_paths_and_point_at_controllers(tmp_path: Path) -> None:
    result = _survey(tmp_path, RAILS)
    main = sorted(v for v, path, _ in _literals(result, "route") if path == "config/routes.rb")
    assert main == [
        "/",
        "/admin/reports/daily",
        "/admin/users",
        "/admin/users/:id",
        "/api/ping",
        "/health",
        "/orders",
        "/orders/:id",
        "/orders/:id/cancel",
        "/orders/:order_id/items",
        "/orders/:order_id/items/:id",
        "/orders/recent",
        "/profile",
    ]
    assert ("/old", "config/routes/legacy.rb", 1) in _literals(result, "route")
    assert ("/posts/:id", "engines/blog/config/routes.rb", 2) in _literals(result, "route")
    assert _literals(result, "route-prefix") == {("/blog", "config/routes.rb", 19)}
    cancel = next(x for x in result["literals"] if x["value"] == "/orders/:id/cancel")
    assert (cancel["detail"], cancel["role"]) == ({"method": "post"}, "producer")

    refs = _refs(result)
    assert refs[("config/routes.rb", "app/controllers/home_controller.rb")][0] == "path"
    assert refs[("config/routes.rb", "app/controllers/orders_controller.rb")] == ("path", 3)
    assert ("config/routes.rb", "app/controllers/profiles_controller.rb") in refs
    assert ("config/routes.rb", "app/controllers/admin/users_controller.rb") in refs
    assert ("config/routes.rb", "app/controllers/users_controller.rb") not in refs
    assert ("config/routes.rb", "app/controllers/api/pings_controller.rb") in refs
    assert refs[("config/routes.rb", "engines/blog/lib/blog/engine.rb")] == ("path", 1)
    assert ("config/routes.rb", "config/routes/legacy.rb") in refs
    assert ("config/routes/legacy.rb", "app/controllers/orders_controller.rb") in refs
    assert (
        "engines/blog/config/routes.rb",
        "engines/blog/app/controllers/blog/posts_controller.rb",
    ) in refs


def test_rails_constants_resolve_by_file_path_without_a_require(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path, RAILS))
    controller = "app/controllers/orders_controller.rb"
    assert refs[(controller, "app/models/order.rb")] == ("name", 1)
    assert refs[(controller, "app/jobs/cancel_order_job.rb")] == ("name", 1)
    assert refs[(controller, "app/services/price_calculator.rb")] == ("name", 1)
    assert refs[(controller, "lib/api_client.rb")] == ("name", 1), "lib/ is autoloaded here"
    assert refs[(controller, "app/controllers/application_controller.rb")] == ("name", 1)
    assert refs[("app/models/order.rb", "app/models/concerns/trackable.rb")] == ("name", 1)
    assert refs[("app/jobs/cancel_order_job.rb", "app/mailers/order_mailer.rb")] == ("name", 1)
    assert refs[("config/application.rb", "lib/rate_limiter.rb")] == ("name", 1)
    assert refs[("lib/tasks/orders.rake", "app/models/order.rb")] == ("name", 1)
    assert refs[("config/recurring.yml", "app/jobs/cancel_order_job.rb")] == ("name", 1)
    # Two controllers share the last segment `UsersController`: neither is declared.
    assert not [
        pair for pair in refs if pair[1].endswith("users_controller.rb") and "routes" not in pair[0]
    ]


def test_rails_conventions_between_models_views_and_scripts(tmp_path: Path) -> None:
    refs = _refs(_survey(tmp_path, RAILS))
    assert refs[("app/models/order.rb", "app/models/customer.rb")] == ("name", 1)
    assert refs[("app/models/order.rb", "app/models/line_item.rb")] == ("name", 1)
    assert refs[("app/models/customer.rb", "app/models/order.rb")] == ("name", 1)
    controller = "app/controllers/orders_controller.rb"
    assert refs[(controller, "app/views/orders/index.html.erb")] == ("name", 1)
    assert refs[(controller, "app/views/orders/index.json.jbuilder")] == ("name", 1)
    assert refs[(controller, "app/views/orders/show.html.erb")] == ("name", 1)
    assert refs[(controller, "app/views/layouts/shop.html.erb")] == ("path", 1)
    assert ("app/mailers/order_mailer.rb", "app/views/order_mailer/cancelled.text.erb") in refs
    view = "app/views/orders/index.html.erb"
    assert refs[(view, "app/views/shared/_row.html.erb")] == ("path", 1)
    assert refs[(view, "app/views/orders/_summary.html.erb")] == ("path", 1)
    assert refs[(view, "app/javascript/controllers/cart_controller.js")] == ("name", 1)
    assert refs[(view, "app/javascript/controllers/admin/menu_controller.js")] == ("name", 1)
    assert refs[("config/application.rb", "config/boot.rb")] == ("path", 1)


def test_rails_literals(tmp_path: Path) -> None:
    result = _survey(tmp_path, RAILS)
    assert _literals(result, "table") == {
        ("shop_orders", "db/schema.rb", 2),
        ("customers", "db/schema.rb", 4),
        ("shop_orders", "app/models/order.rb", 2),
        ("audits", "db/structure.sql", 1),
    }, "migrations are not read for table names"
    assert _literals(result, "queue") == {("billing", "app/jobs/cancel_order_job.rb", 2)}
    channels = {
        (x["value"], x["path"], x["role"]) for x in result["literals"] if x["kind"] == "channel"
    }
    assert channels == {
        ("orders", "app/channels/orders_channel.rb", "consumer"),
        ("orders", "app/jobs/cancel_order_job.rb", "producer"),
        ("OrdersChannel", "app/channels/orders_channel.rb", "producer"),
        ("OrdersChannel", "app/javascript/channels/orders.js", "consumer"),
    }
    assert _literals(result, "env") == {
        ("BUNDLE_GEMFILE", "config/boot.rb", 1),
        ("DB_PASSWORD", "config/database.yml", 3),
        ("CABLE_HOST", "config/cable.yml", 3),
    }
    assert ("orders:purge", "lib/tasks/orders.rake", 2) in _literals(result, "task-name")


def test_route_parser_and_inflections() -> None:
    lines = [
        "Rails.application.routes.draw do",
        '  scope ":locale" do',
        '    resources :people, path: "team", only: :index',
        "  end",
        '  namespace :api, path: "v1" do',
        "    resources :boxes, except: [:destroy, :update, :show, :edit]",
        '    match "search", to: "search#run", via: [:get, :post]',
        "  end",
        '  mount Sidekiq::Web, at: "/jobs"',
        "end",
    ]
    routes = {r.line: r for r in parse_routes(lines)}
    assert routes[3].paths == [("/:locale/team", "resources")]
    assert routes[3].controllers == ["people"]
    assert routes[6].paths == [("/v1/boxes", "resources")]
    assert routes[6].controllers == ["api/boxes"]
    assert routes[7].paths == [("/v1/search", "match")]
    assert routes[7].controllers == ["api/search"]
    assert routes[9].mount == ("Sidekiq::Web", "/jobs")
    assert [singular(w) for w in ("orders", "categories", "boxes", "people", "address", "status")] == [
        "order", "category", "box", "person", "address", "status",
    ]  # fmt: skip
    assert [plural(w) for w in ("profile", "category", "box", "person")] == [
        "profiles", "categories", "boxes", "people",
    ]  # fmt: skip
    assert camel("order_item") == "OrderItem"
    assert snake("Admin::APIClient") == "admin/api_client"


# -- sidekiq ---------------------------------------------------------------------------------


def test_sidekiq(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "Gemfile": 'gem "sidekiq", "~> 7"\ngem "sidekiq-cron"\n',
            "app/workers/export_worker.rb": (
                "class ExportWorker\n"
                "  include Sidekiq::Job\n"
                "  sidekiq_options queue: :exports, retry: 3\n"
                "  def perform(id); end\n"
                "end\n"
            ),
            "spec/workers/fake_worker.rb": "class FakeWorker\n  include Sidekiq::Job\nend\n",
            "config/sidekiq.yml": (
                ":concurrency: 5\n:queues:\n  - critical\n  - [exports, 2]\n:timeout: 25\n"
            ),
            "config/schedule.yml": 'nightly:\n  cron: "0 2 * * *"\n  class: ExportWorker\n',
        },
    )
    assert _packs(result) == {"ruby", "sidekiq"}
    assert ("queue-worker", "app/workers/export_worker.rb", "event") in _entries(result)
    assert not [e for e in result["entry_points"] if e["path"].startswith("spec/")]
    assert ("schedule", "config/schedule.yml", "timer") in _entries(result)
    assert _literals(result, "queue") == {
        ("exports", "app/workers/export_worker.rb", 3),
        ("critical", "config/sidekiq.yml", 3),
        ("exports", "config/sidekiq.yml", 4),
    }
    process = next(r for r in result["runtime"] if r["kind"] == "process")
    assert process["name"] == "sidekiq"
    assert process["detail"] == {
        "role": "worker",
        "queues": ["critical", "exports"],
        "concurrency": 5,
    }


# -- sinatra, grape, hanami ------------------------------------------------------------------


def test_sinatra(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "Gemfile": 'gem "sinatra"\ngem "puma"\n',
            "config.ru": 'require_relative "app"\nrun Shop\n',
            "app.rb": (
                'require "sinatra/base"\n'
                "class Shop < Sinatra::Base\n"
                '  get "/orders" do\n'
                "    json []\n"
                "  end\n"
                "  post '/orders/:id/cancel' do\n"
                "  end\n"
                "  get %r{/legacy/(\\d+)} do\n"
                "  end\n"
                "end\n"
            ),
        },
    )
    assert _packs(result) == {"ruby", "sinatra"}
    assert {("http-app", "app.rb", "lifecycle"), ("http-routes", "app.rb", "request")} <= _entries(
        result
    )
    assert _entry(result, "http-routes", "app.rb")["count"] == 3
    assert _literals(result, "route") == {
        ("/orders", "app.rb", 3),
        ("/orders/:id/cancel", "app.rb", 6),
    }
    route = next(x for x in result["literals"] if x["value"] == "/orders/:id/cancel")
    assert (route["detail"], route["role"]) == ({"method": "post"}, "producer")
    assert _refs(result)[("config.ru", "app.rb")] == ("path", 1)


def test_grape(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "Gemfile.lock": "GEM\n  specs:\n    grape (2.0.0)\n",
            "Gemfile": "gemspec\n",
            "api/orders.rb": (
                "module Shop\n"
                "  class Orders < Grape::API\n"
                "    prefix :api\n"
                "    resource :orders do\n"
                "      get do\n"
                "      end\n"
                "      get :recent do\n"
                "      end\n"
                '      post ":id/cancel" do\n'
                "      end\n"
                "    end\n"
                "  end\n"
                "end\n"
            ),
        },
    )
    assert _packs(result) == {"ruby", "grape"}
    assert ("http-routes", "api/orders.rb", "request") in _entries(result)
    assert _values(result, "route") == [":id/cancel", "recent"]
    assert _values(result, "route-prefix") == ["api", "orders"]


def test_hanami(tmp_path: Path) -> None:
    result = _survey(
        tmp_path,
        {
            "Gemfile": 'gem "hanami", "~> 2.1"\n',
            "config/app.rb": 'require "hanami"\nmodule Bookshelf\n  class App < Hanami::App\n  end\nend\n',
            "config/routes.rb": (
                "module Bookshelf\n"
                "  class Routes < Hanami::Routes\n"
                '    root to: "home.index"\n'
                '    get "/books/:id", to: "books.show"\n'
                '    slice :admin, at: "/admin" do\n'
                '      get "/users", to: "users.index"\n'
                "    end\n"
                "  end\n"
                "end\n"
            ),
            "app/actions/home/index.rb": "module Bookshelf; end\n",
            "app/actions/books/show.rb": "module Bookshelf; end\n",
            "slices/admin/actions/users/index.rb": "module Admin; end\n",
        },
    )
    assert _packs(result) == {"ruby", "hanami"}
    assert {
        ("program", "config/app.rb", "lifecycle"),
        ("http-routes", "config/routes.rb", "request"),
    } <= _entries(result)
    refs = _refs(result)
    assert refs[("config/routes.rb", "app/actions/books/show.rb")] == ("name", 1)
    assert refs[("config/routes.rb", "app/actions/home/index.rb")] == ("name", 1)
    assert refs[("config/routes.rb", "slices/admin/actions/users/index.rb")] == ("name", 1)
    assert _values(result, "route") == ["/books/:id", "/users"]
    assert _values(result, "route-prefix") == ["/admin"]


def test_framework_packs_stay_off_in_a_plain_gem(tmp_path: Path) -> None:
    assert _packs(_survey(tmp_path, GEM)) == {"ruby"}
