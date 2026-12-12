"""The Rust packs: crates and workspaces, targets, module references, and framework surfaces."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest

from codeatlas.explore.ecosystems import ecosystems, present
from codeatlas.explore.ecosystems.rust.detect import use_paths
from codeatlas.explore.survey import survey_source


def _tree(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["path"]): e for e in result["entry_points"]}


def _units(result: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {u["name"]: u for u in result["units"]}


def _literals(result: dict[str, Any], kind: str) -> set[str]:
    return {x["value"] for x in result["literals"] if x["kind"] == kind}


def tmp_name(result: dict[str, Any]) -> str:
    """The virtual workspace is named after its folder, which pytest chooses."""
    return next(u["name"] for u in result["units"] if u["kind"] == "cargo-workspace")


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(r[0], r[1]): r[3] for r in result["references"]}


WORKSPACE = {
    "Cargo.toml": (
        '[workspace]\nresolver = "2"\nmembers = ["crates/*", "tools/xtask"]\n'
        'exclude = ["crates/scratch"]\n\n[workspace.dependencies]\n'
        'shop-core = { path = "crates/core" }\ntokio = { version = "1", features = ["full"] }\n'
    ),
    "crates/core/Cargo.toml": (
        '[package]\nname = "shop-core"\nversion = "0.1.0"\nedition = "2021"\n\n'
        '[features]\ndefault = ["sqlite"]\nsqlite = []\n\n[dependencies]\nserde = "1"\n'
    ),
    "crates/core/src/lib.rs": "pub mod orders;\npub mod store;\nmod util;\nmod target;\n",
    "crates/core/src/orders.rs": (
        "use crate::store::{self, pg::Pool};\nuse super::util::slug;\n\n"
        "pub struct Order;\n\n#[test]\nfn totals() {}\n"
    ),
    "crates/core/src/store/mod.rs": (
        'pub mod pg;\nconst SCHEMA: &str = include_str!("schema.sql");\n'
        'pub fn url() -> String { std::env::var("DATABASE_URL").unwrap() }\n'
        'const V: &str = env!("CARGO_PKG_VERSION");\n'
    ),
    "crates/core/src/store/pg.rs": "pub struct Pool;\nfn f() { crate::util::slug(); }\n",
    "crates/core/src/store/schema.sql": "create table orders (id integer);\n",
    "crates/core/src/util.rs": "pub fn slug() {}\n// see crate::orders::Order\n",
    "crates/core/src/target/mod.rs": "pub struct Triple;\n",
    "crates/api/Cargo.toml": (
        '[package]\nname = "shop-api"\nversion = "0.1.0"\n\n[dependencies]\naxum = "0.8"\n'
        'clap = { version = "4", features = ["derive", "env"] }\n'
        "tokio = { workspace = true }\nshop-core = { workspace = true }\n\n"
        '[build-dependencies]\ntonic-build = "0.12"\n'
    ),
    "crates/api/src/main.rs": (
        "mod cli;\nmod routes;\n\nuse shop_core::orders::Order;\nuse shop_core::Thing;\n"
        "use std::net::SocketAddr;\n\n#[tokio::main]\nasync fn main() {\n"
        '    let listener = tokio::net::TcpListener::bind("0.0.0.0:8080").await.unwrap();\n'
        "    tokio::spawn(async {});\n"
        "    axum::serve(listener, routes::router()).await.unwrap();\n}\n"
    ),
    "crates/api/src/routes.rs": (
        "use axum::{routing::get, Router};\n\npub fn router() -> Router {\n"
        '    Router::new()\n        .route("/orders", get(list))\n'
        '        .route("/orders/{id}", get(one).delete(remove))\n'
        '        .nest("/admin", admin())\n}\n'
        "fn port() -> u16 { crate::cli::Args::parse().port }\n"
    ),
    "crates/api/src/cli.rs": (
        "use clap::{Parser, Subcommand};\n\n#[derive(Parser, Debug)]\npub struct Args {\n"
        '    #[arg(long, env = "SHOP_PORT")]\n    pub port: u16,\n}\n\n'
        "#[derive(Subcommand)]\npub enum Cmd { Serve, Migrate }\n"
    ),
    "crates/api/build.rs": (
        'fn main() {\n    tonic_build::compile_protos("proto/shop.proto").unwrap();\n}\n'
    ),
    "crates/api/proto/shop.proto": 'syntax = "proto3";\npackage shop;\n',
    "crates/api/examples/client.rs": "fn main() {}\n",
    "crates/api/examples/load.rs": "fn main() {}\n",
    "crates/api/tests/smoke.rs": "#[tokio::test]\nasync fn it_works() {}\n",
    "crates/ffi/Cargo.toml": (
        '[package]\nname = "shop-ffi"\nversion = "0.1.0"\nlinks = "shop"\n\n'
        '[lib]\ncrate-type = ["cdylib", "rlib"]\n\n'
        '[dependencies.core]\npackage = "shop-core"\npath = "../core"\n\n'
        '[build-dependencies]\ncbindgen = "0.26"\n'
    ),
    "crates/ffi/src/lib.rs": (
        "use core::orders::Order;\n\n#[no_mangle]\n"
        'pub extern "C" fn shop_total() -> u32 { 0 }\n\n#[no_mangle]\n'
        'pub extern "C" fn shop_free() {}\n\nextern "C" {\n    fn puts(s: *const u8);\n}\n'
    ),
    "crates/macros/Cargo.toml": '[package]\nname = "shop-macros"\n\n[lib]\nproc-macro = true\n',
    "crates/macros/src/lib.rs": "use proc_macro::TokenStream;\n",
    "crates/scratch/Cargo.toml": '[package]\nname = "scratch"\n',
    "crates/scratch/src/lib.rs": "",
    "tools/xtask/Cargo.toml": (
        '[package]\nname = "xtask"\n\n[[bin]]\nname = "xt"\npath = "src/tool.rs"\n\n'
        '[dev-dependencies]\nshop-core = { path = "../../crates/core" }\n'
    ),
    "tools/xtask/src/tool.rs": "mod steps;\nuse steps::run;\nfn main() { run() }\n",
    "tools/xtask/src/steps.rs": "pub fn run() {}\n",
    "target/debug/deps/gen.rs": "fn main() {}\n",
    "target/.rustc_info.json": "{}\n",
}  # fmt: skip


@pytest.fixture
def shop(tmp_path: Path) -> dict[str, Any]:
    return survey_source("shop", _tree(tmp_path, WORKSPACE))


def test_cargo_toml_switches_the_pack_on_and_nothing_else_does(tmp_path: Path) -> None:
    assert "rust" in [p.name for p in present(["Cargo.toml", "src/main.rs"])]
    assert "rust" not in [p.name for p in present(["pyproject.toml", "app/main.py", "notes.rs"])]
    plain = survey_source("p", _tree(tmp_path, {"app.py": "print(1)\n", "README.md": "# x\n"}))
    assert "rust" not in [e["name"] for e in plain["ecosystems"]]


def test_framework_guides_exist_but_are_not_switched_on_by_a_plain_crate(shop: dict) -> None:
    packs = ecosystems()
    for name in ("rust_web", "rust_clap", "bevy"):
        assert packs[name].requires == ["rust"] and not packs[name].markers
    for name in ("rust", "rust_web", "rust_clap", "bevy"):
        guide = packs[name].guide
        assert guide and len(guide.read_text(encoding="utf-8").splitlines()) <= 40
    # The workspace uses axum and clap, and no crate in it uses bevy.
    names = [e["name"] for e in shop["ecosystems"]]
    assert {"rust", "rust_web", "rust_clap"} <= set(names) and "bevy" not in names


@pytest.mark.parametrize(
    ("line", "pack"),
    [
        ('axum = "0.8"', "rust_web"),
        ('actix-web = { version = "4" }', "rust_web"),
        ("tonic.workspace = true", "rust_web"),
        ('clap = { version = "4", features = ["derive"] }', "rust_clap"),
        ('bevy = "0.15"', "bevy"),
    ],
)
def test_a_dependency_line_switches_the_framework_pack_on(
    tmp_path: Path, line: str, pack: str
) -> None:
    manifest = f'[package]\nname = "x"\n\n[dependencies]\nserde = "1"\n{line}\n'
    on = survey_source("x", _tree(tmp_path / "on", {"Cargo.toml": manifest, "src/main.rs": ""}))
    assert {"rust", pack} == {e["name"] for e in on["ecosystems"]}
    # The same crate name in a comment, a feature list or another crate's name is not a use.
    other = (
        '[package]\nname = "axum-bevy-clap"\n\n[features]\nextra = ["tonic", "rocket"]\n\n'
        '[dependencies]\n# axum = "0.8"\nbevy_math = "0.15"\nclap_lex = "0.7"\naxum-core = "0.5"\n'
    )
    off = survey_source("x", _tree(tmp_path / "off", {"Cargo.toml": other, "src/main.rs": ""}))
    assert [e["name"] for e in off["ecosystems"]] == ["rust"]


def test_a_table_form_dependency_also_counts(tmp_path: Path) -> None:
    manifest = '[package]\nname = "x"\n\n[dependencies.rocket]\nversion = "0.5"\n'
    result = survey_source("x", _tree(tmp_path, {"Cargo.toml": manifest, "src/main.rs": ""}))
    assert {"rust", "rust_web"} == {e["name"] for e in result["ecosystems"]}


def test_framework_rows_are_silent_without_the_dependency(tmp_path: Path) -> None:
    """A plain crate with look-alike lines gets no route, command line or game candidate."""
    files = {
        "Cargo.toml": '[package]\nname = "plain"\n\n[dependencies]\npest = "2"\n',
        "src/main.rs": (
            "fn main() {\n    let t = Table::new()\n"
            '        .route("/not-http", 1);\n    App::new().run();\n}\n'
            '#[derive(Parser)]\n#[grammar = "g.pest"]\nstruct P;\n'
        ),
    }
    result = survey_source("p", _tree(tmp_path, files))
    assert [e["name"] for e in result["ecosystems"]] == ["rust"]
    assert {e["what"] for e in result["entry_points"]} == {"program"}
    assert not result["literals"]


def test_each_crate_is_a_unit_with_its_targets(shop: dict) -> None:
    units = _units(shop)
    # The .proto file's package is the protobuf pack's unit, not a crate.
    assert units.pop("shop")["kind"] == "proto-package"
    assert {n: u["kind"] for n, u in units.items()} == {
        tmp_name(shop): "cargo-workspace",
        "shop-core": "rust-library",
        "shop-api": "rust-binary",
        "shop-ffi": "rust-library",
        "shop-macros": "rust-proc-macro",
        "scratch": "rust-library",
        "xtask": "rust-binary",
    }
    # `crates/*` is a glob, `exclude` wins over it, and the workspace itself holds no code.
    workspace = units[tmp_name(shop)]
    assert workspace["path"] == "." and workspace["detail"]["members"] == [
        "shop-api", "shop-core", "shop-ffi", "shop-macros", "xtask",
    ]  # fmt: skip
    api = units["shop-api"]
    assert api["path"] == "crates/api" and api["manifest"] == "crates/api/Cargo.toml"
    assert api["tech"] == ["rust", "axum", "clap", "tokio"]
    assert api["detail"]["targets"] == {
        "bins": ["shop-api"], "examples": 2, "tests": 1, "build": "crates/api/build.rs",
    }  # fmt: skip
    core = units["shop-core"]
    assert core["detail"]["targets"] == {"lib": "crates/core/src/lib.rs"}
    assert core["detail"]["features"] == ["default", "sqlite"] and core["tech"] == ["rust"]
    assert units["shop-macros"]["detail"]["proc_macro"] is True
    # A `[[bin]]` with its own path and name replaces the conventional one.
    assert units["xtask"]["detail"]["targets"] == {"bins": ["xt"]}


def test_path_dependencies_are_links_between_crates(shop: dict) -> None:
    deps = {(d["unit"], d["on"]): d for d in shop["dependencies"]}
    # Inherited from `[workspace.dependencies]`, where the path is written.
    assert deps[("shop-api", "shop-core")]["kind"] == "project"
    assert deps[("shop-api", "shop-core")]["line"] == 9
    # Renamed with `package =`, in a `[dependencies.x]` table: the real crate name is used.
    assert deps[("shop-ffi", "shop-core")]["kind"] == "project"
    assert deps[("shop-ffi", "shop-core")]["line"] == 9
    assert deps[("xtask", "shop-core")]["kind"] == "project"  # a dev-dependency
    assert deps[("shop-api", "axum")]["kind"] == "package"
    assert deps[("shop-api", "tokio")]["kind"] == "package"
    assert deps[("shop-api", "tonic-build")]["kind"] == "package"
    assert deps[("shop-core", "serde")]["path"] == "crates/core/Cargo.toml"


def test_programs_start_at_main_and_tests_are_not_entries(shop: dict) -> None:
    entries = _entries(shop)
    main = entries[("program", "crates/api/src/main.rs")]
    assert (main["name"], main["line"], main["trigger_kind"]) == ("shop-api", 9, "lifecycle")
    assert "#[tokio::main]" in main["trigger"]
    tool = entries[("program", "tools/xtask/src/tool.rs")]
    assert (tool["name"], tool["line"]) == ("xt", 3) and "runtime" not in tool["trigger"]
    examples = entries[("example", "crates/api/examples/client.rs")]
    assert (examples["count"], examples["trigger_kind"]) == (2, "person")
    build = entries[("build-script", "crates/api/build.rs")]
    assert build["trigger_kind"] == "pipeline"
    # `#[test]` and `#[tokio::test]` are deliberately nothing, and neither is `tokio::spawn`.
    paths = {path for _, path in entries}
    assert "crates/api/tests/smoke.rs" not in paths and "crates/core/src/orders.rs" not in paths
    assert all(e["trigger"] and e["trigger_kind"] for e in shop["entry_points"])


def test_axum_and_clap_are_one_candidate_per_surface(shop: dict) -> None:
    entries = _entries(shop)
    routes = entries[("http-routes", "crates/api/src/routes.rs")]
    assert (routes["count"], routes["line"], routes["trigger_kind"]) == (2, 5, "request")
    assert entries[("http-start", "crates/api/src/main.rs")]["trigger_kind"] == "lifecycle"
    cli = entries[("cli", "crates/api/src/cli.rs")]
    assert (cli["count"], cli["line"], cli["trigger_kind"]) == (2, 3, "person")
    assert _literals(shop, "route") == {"/orders", "/orders/{id}"}
    assert _literals(shop, "route-prefix") == {"/admin"}
    assert _literals(shop, "port") == {"8080"}


def test_env_literals_leave_out_cargos_own(shop: dict) -> None:
    assert _literals(shop, "env") == {"DATABASE_URL", "SHOP_PORT"}
    where = {x["value"]: (x["path"], x["line"]) for x in shop["literals"] if x["kind"] == "env"}
    assert where["DATABASE_URL"] == ("crates/core/src/store/mod.rs", 3)
    assert where["SHOP_PORT"] == ("crates/api/src/cli.rs", 5)


def test_ffi_is_noted_on_the_unit_and_exports_are_an_entry(shop: dict) -> None:
    ffi = _units(shop)["shop-ffi"]
    assert ffi["detail"]["ffi"] == ["links=shop", "cdylib", "cbindgen", 'extern "C" block']
    exports = _entries(shop)[("ffi-exports", "crates/ffi/src/lib.rs")]
    assert (exports["count"], exports["line"], exports["trigger_kind"]) == (2, 3, "request")
    assert "ffi" not in _units(shop)["shop-core"]["detail"]


def test_mod_and_use_resolve_to_module_files(shop: dict) -> None:
    refs = _refs(shop)
    assert all(basis == "path" for basis in refs.values())
    core = "crates/core/src"
    # `mod foo;` is foo.rs or foo/mod.rs.
    assert (f"{core}/lib.rs", f"{core}/orders.rs") in refs
    assert (f"{core}/lib.rs", f"{core}/store/mod.rs") in refs
    assert (f"{core}/store/mod.rs", f"{core}/store/pg.rs") in refs
    # `use crate::store::{self, pg::Pool}` names two module files, `use super::util::slug` one.
    assert (f"{core}/orders.rs", f"{core}/store/mod.rs") in refs
    assert (f"{core}/orders.rs", f"{core}/store/pg.rs") in refs
    assert (f"{core}/orders.rs", f"{core}/util.rs") in refs
    # A `crate::` path in an expression counts. One in a comment does not.
    assert (f"{core}/store/pg.rs", f"{core}/util.rs") in refs
    assert ("crates/api/src/routes.rs", "crates/api/src/cli.rs") in refs
    assert (f"{core}/util.rs", f"{core}/orders.rs") not in refs
    # Another crate of the workspace, by the name its dependency is written under.
    assert ("crates/api/src/main.rs", f"{core}/orders.rs") in refs
    assert ("crates/api/src/main.rs", f"{core}/lib.rs") in refs  # an item at the crate root
    assert ("crates/ffi/src/lib.rs", f"{core}/orders.rs") in refs  # renamed to `core`
    # A crate root that is not main.rs keeps its modules beside it.
    assert ("tools/xtask/src/tool.rs", "tools/xtask/src/steps.rs") in refs
    # Files compiled in, and the contract a build script compiles.
    assert (f"{core}/store/mod.rs", f"{core}/store/schema.sql") in refs
    assert ("crates/api/build.rs", "crates/api/proto/shop.proto") in refs
    # `std`, `axum`, `clap` and `proc_macro` are not in this source.
    assert not [pair for pair in refs if pair[0] == "crates/macros/src/lib.rs"]


def test_use_trees_are_expanded() -> None:
    assert use_paths("crate::a::{b::X, c::{self, Y as Z}, d::*}") == [
        ["crate", "a", "b", "X"], ["crate", "a", "c"],
        ["crate", "a", "c", "Y"], ["crate", "a", "d"],
    ]  # fmt: skip
    assert use_paths("super::super::x as y") == [["super", "super", "x"]]
    assert use_paths("crate::a::{b,") == [["crate", "a", "b"]]  # broken over lines: first line only


def test_a_sibling_file_is_not_mistaken_for_a_published_crate(tmp_path: Path) -> None:
    result = survey_source("s", _tree(tmp_path, {
        "Cargo.toml": '[package]\nname = "svc"\n\n[dependencies]\nconfig = "0.14"\n',
        "src/main.rs": "mod config;\nmod worker;\nuse config::Settings;\nfn main() {}\n",
        "src/config.rs": "pub struct Settings;\n",
        "src/worker.rs": "use config::Config;\nuse self::inner::run;\nmod inner;\n",
        "src/worker/inner.rs": "use super::super::config::Settings;\n",
    }))  # fmt: skip
    refs = _refs(result)
    assert ("src/main.rs", "src/config.rs") in refs  # in the crate root, `config` is the module
    assert ("src/worker.rs", "src/config.rs") not in refs  # elsewhere it is the `config` crate
    assert ("src/worker.rs", "src/worker/inner.rs") in refs
    assert ("src/worker/inner.rs", "src/config.rs") in refs


def test_build_output_is_left_out_and_a_target_module_is_kept(shop: dict) -> None:
    assert not any(f.startswith("target/") for f in shop["files"])
    assert "crates/core/src/target/mod.rs" in shop["files"]
    # Only the `target` beside a Cargo.toml is build output.
    assert {(d["rule"], d["path"]) for d in shop["ignored"] if d["rule"].startswith("rust")} == {
        ("rust pack, beside Cargo.toml", "/target"),
    }
    languages = {x["language"]: x for x in shop["languages"]}
    assert languages["rust"]["code"] and languages["cargo-manifest"]["role"] == "config"


SINGLE = {
    "Cargo.toml": (
        '[package]\nname = "zlib-sys"\nbuild = "build/main.rs"\n\n[build-dependencies]\ncc = "1"\n'
    ),
    "src/lib.rs": 'extern "C" {\n    pub fn deflate();\n}\n',
    "src/main.rs": "fn main() {}\n",
    "build/main.rs": "fn main() {}\n",
    "src/bin/migrate.rs": "fn main() {}\n",
    "src/bin/seed/main.rs": "mod plan;\nuse plan::rows;\nfn main() {}\n",
    "src/bin/seed/plan.rs": "pub fn rows() {}\n",
    "benches/speed.rs": "fn main() {}\n",
}


def test_outside_git_every_binary_is_still_a_program(tmp_path: Path) -> None:
    unit = survey_source("z", _tree(tmp_path, SINGLE))["units"][0]
    assert unit["name"] == "zlib-sys" and unit["path"] == "."
    assert unit["detail"]["ffi"] == ["sys-crate", "cc", 'extern "C" block']
    # Not a git checkout: `src/bin` and a `build` folder of source are still listed.
    assert unit["detail"]["targets"]["bins"] == ["migrate", "seed", "zlib-sys"]
    assert unit["detail"]["targets"]["build"] == "build/main.rs" and "note" not in unit["detail"]


@pytest.mark.skipif(shutil.which("git") is None, reason="needs git")
def test_in_a_git_checkout_every_binary_is_a_program(tmp_path: Path) -> None:
    _tree(tmp_path, {**SINGLE, ".gitignore": "/target\n", "target/debug/zlib-sys": "x\n"})
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    result = survey_source("z", tmp_path)
    assert result["listing"] == "git"
    unit = result["units"][0]
    assert unit["kind"] == "rust-binary" and "note" not in unit["detail"]
    assert unit["detail"]["targets"] == {
        "lib": "src/lib.rs", "bins": ["migrate", "seed", "zlib-sys"], "benches": 1,
        "build": "build/main.rs",
    }  # fmt: skip
    programs = {(e["name"], e["path"]) for e in result["entry_points"] if e["what"] == "program"}
    assert programs == {
        ("zlib-sys", "src/main.rs"),
        ("migrate", "src/bin/migrate.rs"),
        ("seed", "src/bin/seed/main.rs"),
    }
    # `build = "build/main.rs"` is honoured. A bench is a target and not an entry.
    assert _entries(result)[("build-script", "build/main.rs")]["trigger_kind"] == "pipeline"
    assert not any(e["path"].startswith("benches/") for e in result["entry_points"])
    assert _refs(result)[("src/bin/seed/main.rs", "src/bin/seed/plan.rs")] == "path"
    assert not any(f.startswith("target/") for f in result["files"])


SERVERS = {
    "Cargo.toml": '[workspace]\nmembers = ["actix", "rocket", "grpc"]\n',
    "actix/Cargo.toml": '[package]\nname = "actix-svc"\n\n[dependencies]\nactix-web = "4"\n',
    "actix/src/main.rs": (
        "use actix_web::{get, post, web, App, HttpServer};\n\n"
        '#[get("/users/{id}")]\nasync fn user() {}\n\n#[post("/users")]\nasync fn create() {}\n\n'
        "#[actix_web::main]\nasync fn main() -> std::io::Result<()> {\n"
        "    HttpServer::new(|| {\n        App::new()\n            .service(user)\n"
        '            .service(web::scope("/api").route("/health", web::get().to(health)))\n'
        '    })\n    .bind(("127.0.0.1", 8080))?\n    .run()\n    .await\n}\n'
    ),
    "rocket/Cargo.toml": '[package]\nname = "rocket-svc"\n\n[dependencies]\nrocket = "0.5"\n',
    "rocket/Rocket.toml": "[default]\nport = 8000\n",
    "rocket/src/main.rs": (
        '#[macro_use]\nextern crate rocket;\n\n#[get("/hello/<name>")]\nfn hello() {}\n\n'
        '#[launch]\nfn rocket() -> _ {\n    rocket::build().mount("/v1", routes![hello])\n}\n'
    ),
    "grpc/Cargo.toml": (
        '[package]\nname = "grpc-svc"\n\n[dependencies]\ntonic = "0.12"\ntokio = "1"\n\n'
        '[build-dependencies]\ntonic-build = "0.12"\n'
    ),
    "grpc/build.rs": (
        'fn main() {\n    tonic_build::compile_protos("../proto/hello.proto").unwrap();\n}\n'
    ),
    "proto/hello.proto": 'syntax = "proto3";\npackage hello;\n',
    "grpc/src/main.rs": (
        'pub mod pb {\n    tonic::include_proto!("hello");\n}\nmod svc;\n\n'
        "#[tokio::main]\nasync fn main() {\n"
        "    let mut tick = tokio::time::interval(std::time::Duration::from_secs(5));\n"
        "    Server::builder()\n"
        "        .add_service(pb::greeter_server::GreeterServer::new(svc::G))\n"
        '        .serve("[::1]:50051".parse().unwrap())\n        .await\n        .unwrap();\n}\n'
    ),
    "grpc/src/svc.rs": (
        "use crate::pb::greeter_server::Greeter;\npub struct G;\n\n"
        "#[tonic::async_trait]\nimpl Greeter for G {}\n"
    ),
}  # fmt: skip


def test_actix_rocket_and_tonic_surfaces(tmp_path: Path) -> None:
    result = survey_source("s", _tree(tmp_path, SERVERS))
    assert [e["name"] for e in result["ecosystems"]] == ["protobuf", "rust", "rust_web"]
    units = _units(result)
    assert units["actix-svc"]["tech"] == ["rust", "actix-web"]
    assert units["rocket-svc"]["tech"] == ["rust", "rocket"]
    assert units["grpc-svc"]["tech"] == ["rust", "tonic", "tokio"]
    entries = _entries(result)
    actix = entries[("http-routes", "actix/src/main.rs")]
    assert (actix["count"], actix["line"], actix["trigger_kind"]) == (3, 3, "request")
    assert ("http-start", "actix/src/main.rs") in entries
    assert "#[actix_web::main]" in entries[("program", "actix/src/main.rs")]["trigger"]
    # actix-web's `App::new()` is not a game, and this crate does not depend on bevy.
    assert "game-app" not in {what for what, _ in entries}
    # Rocket has no `fn main`: `#[launch]` is the start.
    rocket = entries[("program", "rocket/src/main.rs")]
    assert rocket["line"] == 8 and "#[launch]" in rocket["trigger"]
    assert entries[("http-routes", "rocket/src/main.rs")]["count"] == 1
    assert entries[("http-start", "rocket/src/main.rs")]["line"] == 7
    service = entries[("grpc-service", "grpc/src/svc.rs")]
    assert (service["line"], service["trigger_kind"]) == (4, "request")
    server = entries[("grpc-start", "grpc/src/main.rs")]
    assert (server["name"], server["trigger_kind"]) == ("GreeterServer", "lifecycle")
    assert entries[("schedule", "grpc/src/main.rs")]["trigger_kind"] == "timer"
    assert _literals(result, "route") == {"/users/{id}", "/users", "/health", "/hello/<name>"}
    assert _literals(result, "route-prefix") == {"/api", "/v1"}
    methods = {
        x["value"]: x["detail"].get("method") for x in result["literals"] if x["kind"] == "route"
    }
    assert methods == {
        "/users/{id}": "get",
        "/users": "post",
        "/health": None,
        "/hello/<name>": "get",
    }
    # The package name the .proto declares and the one `include_proto!` asks for are one kind.
    package = {(x["path"], x["value"]) for x in result["literals"] if x["kind"] == "proto-package"}
    assert package == {("proto/hello.proto", "hello"), ("grpc/src/main.rs", "hello")}
    assert _refs(result)[("grpc/build.rs", "proto/hello.proto")] == "path"
    assert ("grpc/src/main.rs", "grpc/src/svc.rs") in _refs(result)


GAME = {
    "Cargo.toml": (
        '[package]\nname = "asteroids"\n\n'
        '[dependencies]\nbevy = "0.15"\npest = "2"\npest_derive = "2"\n'
    ),
    "src/main.rs": (
        "use bevy::prelude::*;\nmod player;\nmod script;\n\nfn main() {\n    App::new()\n"
        "        .add_plugins(DefaultPlugins)\n        .add_plugins(player::PlayerPlugin)\n"
        "        .add_systems(Startup, setup)\n        .run();\n}\n"
    ),
    "src/player.rs": (
        "use bevy::prelude::*;\n\npub struct PlayerPlugin;\n\nimpl Plugin for PlayerPlugin {\n"
        "    fn build(&self, app: &mut App) {\n        app.add_systems(Update, steer);\n    }\n}\n"
    ),
    "src/script.rs": '#[derive(Parser)]\n#[grammar = "script.pest"]\npub struct ScriptParser;\n',
}  # fmt: skip


def test_bevy_app_is_the_one_composition_root(tmp_path: Path) -> None:
    result = survey_source("g", _tree(tmp_path, GAME))
    # One unit: the crate, with what the bevy pack knows folded in.
    (unit,) = result["units"]
    assert (unit["kind"], unit["detail"]["also"]) == ("rust-binary", ["bevy-game"])
    assert unit["tech"] == ["rust", "bevy"] and unit["detail"]["bevy_plugins"] == ["PlayerPlugin"]
    entries = _entries(result)
    app = entries[("game-app", "src/main.rs")]
    assert (app["line"], app["count"], app["trigger_kind"]) == (6, 1, "lifecycle")
    assert ("program", "src/main.rs") in entries
    # A plugin's `build` is composition, not a start: one candidate, in the file with the App.
    assert [path for what, path in entries if what == "game-app"] == ["src/main.rs"]
    # pest's `#[derive(Parser)]` is not a command line: this crate does not depend on clap.
    assert "cli" not in {what for what, _ in entries}
    assert [e["name"] for e in result["ecosystems"]] == ["bevy", "rust"]
