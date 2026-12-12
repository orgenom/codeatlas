"""The JavaScript monorepo packs: js_workspaces, node_bin, tsconfig, turborepo and nx."""

from __future__ import annotations

from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import TRIGGER_KINDS, survey_source

PACKS = ("js_workspaces", "node_bin", "tsconfig", "turborepo", "nx")


def _tree(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _units(result: dict[str, Any], *kinds: str) -> dict[str, dict[str, Any]]:
    """Units of the given kinds, by path. A workspace member, a ts project or an Nx project
    is the Node package in its folder: there the kind is under ``detail.also``."""
    return {
        u["path"]: u
        for u in result["units"]
        if set(kinds) & {u["kind"], *u["detail"].get("also", [])}
    }


def _deps(result: dict[str, Any], *kinds: str) -> set[tuple[str, str, str]]:
    return {(d["unit"], d["on"], d["kind"]) for d in result["dependencies"] if d["kind"] in kinds}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(r[0], r[1]): r[3] for r in result["references"]}


def _entries(result: dict[str, Any], what: str) -> list[dict[str, Any]]:
    return [e for e in result["entry_points"] if e["what"] == what]


# A pnpm workspace with Turborepo on top: two apps, a UI library, a config package,
# one member nothing proves a role for, and one folder the globs exclude.
MONOREPO = {
    "package.json": (
        '{\n  "name": "acme",\n  "private": true,\n  "packageManager": "pnpm@9.1.0",\n'
        '  "scripts": {"build": "turbo run build"}\n}\n'
    ),
    "pnpm-workspace.yaml": (
        'packages:\n  - "apps/*"\n  - packages/*   # libraries\n  - "!packages/legacy"\n\n'
        "catalog:\n  react: ^18.3.0\n"
    ),
    "turbo.json": (
        "{\n"
        "  // inputs every task shares\n"
        '  "globalEnv": ["NODE_ENV"],\n'
        '  "tasks": {\n'
        '    "build": {"dependsOn": ["^build"], "env": ["DATABASE_URL", "!SECRET_*"],},\n'
        '    "web#build": {"dependsOn": ["api#codegen", "^build"], '
        '"passThroughEnv": ["SENTRY_AUTH_TOKEN"]},\n'
        '    "dev": {"persistent": true, "cache": false}\n'
        "  }\n"
        "}\n"
    ),
    ".turbo/cache/1f2e-meta.json": "{}\n",
    "tools/release.mjs": "#!/usr/bin/env node\nconsole.log('release')\n",
    "apps/web/package.json": (
        '{\n  "name": "web",\n  "private": true,\n  "dependencies": {\n'
        '    "@acme/ui": "workspace:*",\n    "react": "^18.3.0"\n  },\n'
        '  "devDependencies": {\n    "@acme/tsconfig": "workspace:*"\n  }\n}\n'
    ),
    "apps/web/next.config.mjs": "export default {};\n",
    "apps/web/tsconfig.json": (
        "{\n"
        "  // the app\n"
        '  "extends": "@acme/tsconfig/base.json",\n'
        '  "compilerOptions": {"paths": {"@/*": ["./src/*"]},},\n'
        '  "references": [{"path": "../../packages/ui"}]\n'
        "}\n"
    ),
    "apps/web/src/app.tsx": (
        'import { Button } from "@acme/ui";\n'
        'import { cn } from "@acme/ui/utils";\n'
        'import { db } from "@/lib/db";\n'
        'import React from "react";\n'
        'import fs from "node:fs";\n'
        'const lazy = () => import("@/lib/db");\n'
    ),
    "apps/web/src/lib/db.ts": "export const db = 1;\n",
    "apps/api/package.json": (
        '{\n  "name": "api",\n  "bin": {"acme-api": "./dist/cli.js"},\n'
        '  "scripts": {"start": "node dist/server.js"},\n'
        '  "dependencies": {"@acme/ui": "^1.0.0", "express": "^4"}\n}\n'
    ),
    "apps/api/src/cli.ts": "#!/usr/bin/env node\nimport './server';\n",
    "apps/api/src/server.ts": "export {};\n",
    "packages/ui/package.json": (
        '{\n  "name": "@acme/ui",\n  "main": "./dist/index.js",\n'
        '  "exports": {\n    ".": {"types": "./dist/index.d.ts", "import": "./dist/index.js"},\n'
        '    "./*": "./dist/*.js"\n  }\n}\n'
    ),
    "packages/ui/src/index.ts": 'export * from "./utils";\n',
    "packages/ui/src/utils.ts": "export const cn = 1;\n",
    "packages/ui/tsconfig.json": '{"compilerOptions": {"composite": true, "outDir": "dist"}}\n',
    "packages/ui/tsconfig.tsbuildinfo": "{}\n",
    "packages/tsconfig/package.json": '{"name": "@acme/tsconfig"}\n',
    "packages/tsconfig/base.json": '{"compilerOptions": {"strict": true}}\n',
    "packages/misc/package.json": '{"name": "misc"}\n',
    "packages/legacy/package.json": '{"name": "legacy", "dependencies": {"@acme/ui": "*"}}\n',
}  # fmt: skip


def test_the_packs_load_with_a_guide_and_build_on_node() -> None:
    packs = ecosystems()
    for name in PACKS:
        pack = packs[name]
        assert pack.name == name and "node" in pack.requires and pack.guide is not None
        assert pack.markers or pack.evidence
        assert len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 45
        assert all(e.trigger and e.trigger_kind in TRIGGER_KINDS for e in pack.entries)
    assert "js_workspaces" in packs["turborepo"].requires
    # Presence: a declared workspace, a `bin` or a shebang. Not any package.json.
    spaces, binary = packs["js_workspaces"], packs["node_bin"]
    assert not spaces.markers and {r.file for r in spaces.evidence} == {
        "package.json", "pnpm-workspace.yaml", "lerna.json",
    }  # fmt: skip
    assert packs["js_workspaces"].requires == ["node", "tsconfig"]
    assert not binary.markers and "package.json" in {r.file for r in binary.evidence}


def test_a_single_package_switches_on_only_what_it_has(tmp_path: Path) -> None:
    result = survey_source(
        "one",
        _tree(tmp_path, {
            "package.json": '{"name": "one", "scripts": {"build": "tsc"}}\n',
            "src/a.ts": 'import x from "react";\nimport { b } from "./b";\n',
            "src/b.ts": "export const b = 1;\n",
        }),
    )  # fmt: skip
    names = _names(result)
    assert names == {"node"}, "no bin, no shebang, no workspace, no tsconfig"
    assert [u["kind"] for u in result["units"]] == ["node-package"]
    assert not _entries(result, "cli") and not _entries(result, "task-pipeline")
    assert set(_refs(result)) == {("src/a.ts", "src/b.ts")}


def test_a_tree_without_javascript_switches_on_none_of_them(tmp_path: Path) -> None:
    result = survey_source(
        "py", _tree(tmp_path, {"pyproject.toml": '[project]\nname = "x"\n', "x.py": "print(1)\n"})
    )
    assert not _names(result) & set(PACKS)


def test_two_packages_that_declare_no_workspace_are_not_a_workspace(tmp_path: Path) -> None:
    """A nested package.json is not a workspace: the pack is off, and nothing is claimed."""
    result = survey_source(
        "pair",
        _tree(tmp_path, {
            "frontend/package.json": '{"name": "frontend", "dependencies": {"backend": "1"}}\n',
            "frontend/src/a.ts": 'import x from "backend";\n',
            "backend/package.json": '{"name": "backend", "main": "index.js"}\n',
            "backend/index.js": "module.exports = 1;\n",
        }),
    )  # fmt: skip
    assert "js_workspaces" not in _names(result)
    assert {u["kind"] for u in result["units"]} == {"node-package"}
    assert not any("also" in u["detail"] for u in result["units"])
    assert not _deps(result, "project", "project-dev")
    assert result["references"] == []


def test_pnpm_workspace_members_roles_and_links(tmp_path: Path) -> None:
    result = survey_source("acme", _tree(tmp_path, MONOREPO))
    assert set(PACKS) - {"nx"} <= _names(result) and "nx" not in _names(result)

    root = _units(result, "js-workspace")["."]
    # One entity: the workspace is the root package, and says which file lists the members.
    assert (root["kind"], root["name"]) == ("node-package", "acme")
    assert root["detail"]["also"] == ["js-workspace"]
    assert root["detail"]["declared_in"] == "pnpm-workspace.yaml"
    assert root["tech"] == ["javascript", "pnpm"]
    assert root["detail"]["patterns"] == ["apps/*", "packages/*", "!packages/legacy"]
    assert root["detail"]["members"] == [
        "apps/api", "apps/web", "packages/misc", "packages/tsconfig", "packages/ui",
    ]  # fmt: skip
    assert root["detail"]["unclassified"] == ["packages/misc"]

    apps = _units(result, "workspace-app")
    assert set(apps) == {"apps/api", "apps/web"}
    assert apps["apps/web"]["detail"]["proof"] == ["next.config.mjs"]
    assert apps["apps/api"]["detail"]["proof"] == ["scripts.start: node dist/server.js"]
    libraries = _units(result, "workspace-library")
    assert set(libraries) == {"packages/ui", "packages/tsconfig"}
    assert libraries["packages/ui"]["name"] == "@acme/ui"
    assert libraries["packages/ui"]["detail"]["proof"] == [
        "package.json `exports`", "used by api, web",
    ]  # fmt: skip
    assert libraries["packages/tsconfig"]["detail"]["proof"] == ["used by web"]

    # The excluded folder is still a package, and is not a member: no link from it.
    assert _deps(result, "project", "project-dev") >= {
        ("web", "@acme/ui", "project"),
        ("api", "@acme/ui", "project"),
        ("web", "@acme/tsconfig", "project-dev"),
    }
    assert not any(unit == "legacy" for unit, _, _ in _deps(result, "project", "project-dev"))
    link = next(d for d in result["dependencies"] if d["kind"] == "project" and d["unit"] == "web")
    assert (link["path"], link["line"]) == ("apps/web/package.json", 5)


def test_bare_imports_of_a_member_resolve_to_its_source(tmp_path: Path) -> None:
    refs = _refs(survey_source("acme", _tree(tmp_path, MONOREPO)))
    # `exports` points at dist/, which is not in the source: the survey lands on src/.
    assert refs[("apps/web/src/app.tsx", "packages/ui/src/index.ts")] == "name"
    assert refs[("apps/web/src/app.tsx", "packages/ui/src/utils.ts")] == "name"
    # `react` and `node:fs` are not members, and nothing is invented for them.
    assert {to for (origin, to) in refs if origin == "apps/web/src/app.tsx"} == {
        "packages/ui/src/index.ts", "packages/ui/src/utils.ts", "apps/web/src/lib/db.ts",
    }  # fmt: skip


def test_a_member_behind_a_tsconfig_alias_is_counted_once(tmp_path: Path) -> None:
    """`@acme/ui` is a workspace member and a `paths` alias. The tsconfig pack answers, alone."""
    result = survey_source(
        "both",
        _tree(tmp_path, {
            "package.json": '{"name": "both", "workspaces": ["packages/*"]}\n',
            "tsconfig.json": (
                '{"compilerOptions": {"paths": {"@acme/ui": ["./packages/ui/src/index.ts"]}}}\n'
            ),
            "packages/ui/package.json": '{"name": "@acme/ui", "main": "dist/index.js"}\n',
            "packages/ui/src/index.ts": "export {};\n",
            "packages/core/package.json": '{"name": "@acme/core"}\n',
            "packages/core/src/index.ts": "export {};\n",
            "packages/app/package.json": '{"name": "app"}\n',
            "packages/app/main.ts": 'import "@acme/ui";\nimport "@acme/core";\n',
        }),
    )  # fmt: skip
    assert {(r[0], r[1]): (r[3], r[4]) for r in result["references"]} == {
        ("packages/app/main.ts", "packages/ui/src/index.ts"): ("path", 1),
        ("packages/app/main.ts", "packages/core/src/index.ts"): ("name", 1),
    }


def test_a_shebang_alone_switches_node_bin_on(tmp_path: Path) -> None:
    result = survey_source(
        "tool",
        _tree(tmp_path, {
            "package.json": '{"name": "tool"}\n',
            "scripts/sync.ts": "#!/usr/bin/env -S npx tsx\nconsole.log(1)\n",
            "src/doc.js": "// run with:\n#!/usr/bin/env node\n",
        }),
    )  # fmt: skip
    assert "node_bin" in _names(result)
    assert [(e["what"], e["path"]) for e in result["entry_points"]] == [
        ("script", "scripts/sync.ts")
    ]


def test_npm_yarn_and_lerna_declarations(tmp_path: Path) -> None:
    npm = survey_source(
        "npm",
        _tree(tmp_path / "npm", {
            "package.json": '{"name": "mono", "workspaces": ["packages/*", "./site/"]}\n',
            "packages/core/package.json": '{"name": "core", "publishConfig": {"access": "x"}}\n',
            "packages/core/index.js": "module.exports = 1;\n",
            "site/package.json": '{"name": "site", "dependencies": {"core": "*"}}\n',
            "site/Dockerfile": "FROM node:22\n",
            "site/server.js": 'const core = require("core");\n',
        }),
    )  # fmt: skip
    root = _units(npm, "js-workspace")["."]
    assert root["tech"] == ["javascript", "npm"] and root["detail"]["declared_in"] == "package.json"
    assert root["detail"]["members"] == ["packages/core", "site"]
    assert set(_units(npm, "workspace-app")) == {"site"}
    assert _units(npm, "workspace-library")["packages/core"]["detail"]["proof"] == [
        "package.json `publishConfig`", "used by site",
    ]  # fmt: skip
    assert _refs(npm) == {("site/server.js", "packages/core/index.js"): "name"}

    yarn = survey_source(
        "yarn",
        _tree(tmp_path / "yarn", {
            "package.json": '{"name": "y", "workspaces": {"packages": ["modules/**"]}}\n',
            "yarn.lock": "# yarn lockfile v1\n",
            "lerna.json": '{"version": "independent"}\n',
            "modules/a/package.json": '{"name": "a"}\n',
            "modules/group/b/package.json": '{"name": "b"}\n',
            ".yarn/cache/left-pad.zip.json": "{}\n",
            ".pnp.cjs": "module.exports = {};\n",
        }),
    )  # fmt: skip
    root = _units(yarn, "js-workspace")["."]
    assert root["tech"] == ["javascript", "yarn", "lerna"]
    assert root["detail"]["members"] == ["modules/a", "modules/group/b"]
    assert not any(f.startswith(".yarn") or f == ".pnp.cjs" for f in yarn["files"])
    assert "js_workspaces pack" in {d["rule"] for d in yarn["ignored"]}

    lerna = survey_source(
        "lerna",
        _tree(tmp_path / "lerna", {
            "lerna.json": '{"version": "1.0.0"}\n',
            "package.json": '{"name": "old"}\n',
            "packages/x/package.json": '{"name": "x"}\n',
            "examples/demo/package.json": '{"name": "demo"}\n',
        }),
    )  # fmt: skip
    root = _units(lerna, "js-workspace")["."]
    assert root["tech"] == ["javascript", "lerna"] and root["detail"]["declared_in"] == "lerna.json"
    assert root["detail"]["members"] == ["packages/x"]


def test_bin_commands_and_shebang_scripts(tmp_path: Path) -> None:
    result = survey_source("acme", _tree(tmp_path, MONOREPO))
    commands = _entries(result, "cli")
    assert [(e["name"], e["path"], e["line"]) for e in commands] == [
        ("acme-api (apps/api/src/cli.ts)", "apps/api/package.json", 3)
    ]
    assert commands[0]["trigger_kind"] == "person" and "`acme-api`" in commands[0]["trigger"]
    # The bin target has a shebang too and is said once. The loose tool file is a script.
    shebangs = [e for e in _entries(result, "script") if e["line"] == 1 and e["path"] == e["name"]]
    assert [e["path"] for e in shebangs] == ["tools/release.mjs"]
    assert shebangs[0]["trigger_kind"] == "person"

    single = survey_source(
        "tool",
        _tree(tmp_path / "tool", {
            "package.json": '{"name": "@scope/tool", "bin": "./cli.js"}\n',
            "cli.js": "#!/usr/bin/env node\n",
        }),
    )  # fmt: skip
    assert [(e["what"], e["name"]) for e in single["entry_points"]] == [("cli", "tool (cli.js)")]


def test_tsconfig_aliases_extends_and_project_references(tmp_path: Path) -> None:
    result = survey_source("acme", _tree(tmp_path, MONOREPO))
    refs = _refs(result)
    # `@/lib/db` through `paths`, read from a config with comments and a trailing comma.
    assert refs[("apps/web/src/app.tsx", "apps/web/src/lib/db.ts")] == "path"
    counted = next(r for r in result["references"] if r[1] == "apps/web/src/lib/db.ts")
    assert counted[2] == 3 and counted[4] == 2  # the import line, and the dynamic import
    # `extends` names a package of this repository; `references` names a folder.
    assert refs[("apps/web/tsconfig.json", "packages/tsconfig/base.json")] == "path"
    assert refs[("apps/web/tsconfig.json", "packages/ui/tsconfig.json")] == "path"

    projects = _units(result, "ts-project")
    assert set(projects) == {"apps/web", "packages/ui"}
    ui = projects["packages/ui"]
    assert (ui["kind"], ui["detail"]["also"]) == (
        "node-package",
        ["workspace-library", "ts-project"],
    )
    assert (ui["detail"]["composite"], ui["detail"]["out_dir"]) == (True, "dist")
    assert ("apps/web", "packages/ui", "project") in _deps(result, "project")
    assert "packages/ui/tsconfig.tsbuildinfo" not in result["files"]
    assert "tsconfig pack" in {d["rule"] for d in result["ignored"]}


def test_tsconfig_inherited_paths_base_url_and_sibling_configs(tmp_path: Path) -> None:
    result = survey_source(
        "ts",
        _tree(tmp_path, {
            "package.json": '{"name": "ts"}\n',
            "tsconfig.base.json": (
                '{"compilerOptions": {"baseUrl": ".", "paths": {\n'
                '  "@core": ["libs/core/src/index.ts"],\n'
                '  "@core/*": ["libs/core/src/*"],\n'
                '  "@core/testing/*": ["libs/core/testing/*"]\n}}}\n'
            ),
            "libs/core/src/index.ts": "export {};\n",
            "libs/core/src/money.ts": "export {};\n",
            "libs/core/testing/fakes.ts": "export {};\n",
            # tsconfig.json is only a list; the aliases are in a sibling that extends the base.
            "app/tsconfig.json": '{"files": [], "references": [{"path": "./tsconfig.app.json"}]}\n',
            "app/tsconfig.app.json": (
                '{"extends": "../tsconfig.base.json", "compilerOptions": {"composite": true}}\n'
            ),
            "app/src/main.ts": (
                'import "@core";\nimport { m } from "@core/money";\n'
                'import { f } from "@core/testing/fakes";\nimport y from "libs/core/src/money";\n'
                'import z from "lodash";\nexport * from "@core/missing";\n'
            ),
            # A folder with its own config and no aliases: the root table does not apply.
            "scripts/tsconfig.json": '{"compilerOptions": {"strict": true}}\n',
            "scripts/run.ts": 'import { m } from "@core/money";\n',
            # Not a tsconfig: the same keys in another JSON file mean nothing.
            "data/other.json": '{"extends": "../tsconfig.base.json", "path": "../app"}\n',
        }),
    )  # fmt: skip
    refs = _refs(result)
    assert {to for (origin, to) in refs if origin == "app/src/main.ts"} == {
        "libs/core/src/index.ts", "libs/core/src/money.ts", "libs/core/testing/fakes.ts",
    }  # fmt: skip
    assert not any(origin in ("scripts/run.ts", "data/other.json") for origin, _ in refs)
    assert refs[("app/tsconfig.app.json", "tsconfig.base.json")] == "path"
    # Two configs in one folder are two projects, told apart by name.
    projects = {u["name"]: u for u in result["units"] if u["kind"] == "ts-project"}
    assert set(projects) == {"app", "app/tsconfig.app.json"}
    assert projects["app"]["detail"] == {"solution": True}
    assert projects["app/tsconfig.app.json"]["detail"] == {"composite": True}
    assert ("app", "app/tsconfig.app.json", "project") in _deps(result, "project")
    assert "js_workspaces" not in _names(result)


def test_turborepo_pipeline_task_links_env_and_cache(tmp_path: Path) -> None:
    result = survey_source("acme", _tree(tmp_path, MONOREPO))
    (pipeline,) = _entries(result, "task-pipeline")
    assert pipeline["name"] == "build, web#build, dev" and pipeline["count"] == 3
    assert (pipeline["path"], pipeline["line"]) == ("turbo.json", 4)
    assert pipeline["trigger_kind"] == "pipeline" and "turbo run" in pipeline["trigger"]
    # Only `pkg#task` waiting on `other#task` names two packages.
    assert _deps(result, "task") == {("web", "api", "task")}
    env = {(x["value"], x["path"], x["line"]) for x in result["literals"] if x["kind"] == "env"}
    assert env == {
        ("NODE_ENV", "turbo.json", 3),
        ("DATABASE_URL", "turbo.json", 5),
        ("SENTRY_AUTH_TOKEN", "turbo.json", 6),
    }
    assert not any(f.startswith(".turbo/") for f in result["files"])
    assert "turborepo pack" in {d["rule"] for d in result["ignored"]}

    old = survey_source(
        "v1",
        _tree(tmp_path / "v1", {
            "package.json": '{"name": "v1", "workspaces": ["apps/*"]}\n',
            "turbo.json": (
                '{"pipeline": {"build": {"dependsOn": ["^build", "$API_URL"]}, "lint": {}}}\n'
            ),
            "apps/a/package.json": '{"name": "a"}\n',
        }),
    )  # fmt: skip
    assert {"turborepo", "js_workspaces"} <= _names(old)
    assert [e["name"] for e in _entries(old, "task-pipeline")] == ["build, lint"]
    assert [x["value"] for x in old["literals"]] == ["API_URL"]


NX = {
    "nx.json": '{\n  // defaults\n  "targetDefaults": {"build": {"dependsOn": ["^build"]}}\n}\n',
    "package.json": '{"name": "shop", "devDependencies": {"nx": "20.0.0", "typescript": "5"}}\n',
    "tsconfig.base.json": (
        '{"compilerOptions": {"baseUrl": ".", "paths": {\n'
        '  "@shop/orders": ["libs/orders/src/index.ts"],\n'
        '  "@shop/ui/*": ["libs/ui/src/lib/*"]\n}}}\n'
    ),
    ".nx/workspace-data/project-graph.json": "{}\n",
    "apps/store/project.json": (
        '{\n  "name": "store",\n  "projectType": "application",\n'
        '  "sourceRoot": "apps/store/src",\n'
        '  "tags": ["scope:store", "type:app"],\n  "targets": {\n'
        '    "build": {"executor": "@nx/next:build",\n'
        '      "dependsOn": [{"projects": ["orders"], "target": "codegen"}]},\n'
        '    "serve": {"executor": "@nx/next:server"}\n  }\n}\n'
    ),
    "apps/store/tsconfig.json": '{"extends": "../../tsconfig.base.json"}\n',
    "apps/store/src/main.ts": (
        'import { list } from "@shop/orders";\nimport { Button } from "@shop/ui/button";\n'
    ),
    "apps/store-e2e/project.json": (
        '{\n  "name": "store-e2e",\n  "projectType": "application",\n'
        '  "implicitDependencies": [\n    "store",\n    "!orders"\n  ],\n'
        '  "targets": {"e2e": {"executor": "@nx/cypress:cypress"}}\n}\n'
    ),
    "libs/orders/project.json": (
        '{"projectType": "library", "tags": ["scope:orders"],\n'
        ' "targets": {"build": {"executor": "@nx/js:tsc"}, "test": {"command": "vitest run"}}}\n'
    ),
    "libs/orders/src/index.ts": "export const list = [];\n",
    "libs/ui/package.json": (
        '{"name": "@shop/ui", "nx": {"projectType": "library", "tags": ["type:ui"]}}\n'
    ),
    "libs/ui/src/lib/button.tsx": "export const Button = 1;\n",
    "tools/gen/package.json": '{"name": "gen", "nx": {}}\n',
}  # fmt: skip


def test_nx_projects_types_targets_and_links(tmp_path: Path) -> None:
    result = survey_source("shop", _tree(tmp_path, NX))
    assert {"nx", "tsconfig", "node"} <= _names(result) and "turborepo" not in _names(result)

    apps = _units(result, "nx-application")
    assert set(apps) == {"apps/store", "apps/store-e2e"}
    store = apps["apps/store"]
    assert store["name"] == "store" and store["manifest"] == "apps/store/project.json"
    assert store["tech"] == ["nx", "next"]
    assert store["detail"] == {
        "tags": ["scope:store", "type:app"],
        "source_root": "apps/store/src",
        "targets": ["build", "serve"],
    }
    libraries = _units(result, "nx-library")
    assert {(path, u["name"]) for path, u in libraries.items()} == {
        ("libs/orders", "orders"), ("libs/ui", "@shop/ui"),
    }  # fmt: skip
    assert libraries["libs/ui"]["manifest"] == "libs/ui/package.json"
    # An empty `nx` field says nothing, and no workspace is declared for the other pack.
    assert not _units(result, "nx-project") and not _units(result, "js-workspace")

    assert _deps(result, "implicit", "task") == {
        ("store-e2e", "store", "implicit"),
        ("store", "orders", "task"),
    }
    implicit = next(d for d in result["dependencies"] if d["kind"] == "implicit")
    assert (implicit["path"], implicit["line"]) == ("apps/store-e2e/project.json", 5)

    (pipeline,) = _entries(result, "task-pipeline")
    assert pipeline["name"] == "build x2, serve x1, e2e x1, test x1" and pipeline["count"] == 5
    assert pipeline["path"] == "nx.json" and pipeline["trigger_kind"] == "pipeline"

    # Projects import each other through tsconfig.base.json, which the tsconfig pack reads.
    refs = _refs(result)
    assert refs[("apps/store/src/main.ts", "libs/orders/src/index.ts")] == "path"
    assert refs[("apps/store/src/main.ts", "libs/ui/src/lib/button.tsx")] == "path"
    assert not any(f.startswith(".nx/") for f in result["files"])
    assert "nx pack" in {d["rule"] for d in result["ignored"]}


def test_nx_without_written_targets_names_the_defaults(tmp_path: Path) -> None:
    result = survey_source(
        "inferred",
        _tree(tmp_path, {
            "nx.json": '{"targetDefaults": {"build": {"cache": true}, "test": {}}}\n',
            "package.json": '{"name": "inferred"}\n',
            "libs/a/project.json": '{"name": "a", "projectType": "library"}\n',
        }),
    )  # fmt: skip
    assert [e["name"] for e in _entries(result, "task-pipeline")] == ["targetDefaults: build, test"]
    assert _units(result, "nx-library")["libs/a"]["detail"] == {}
