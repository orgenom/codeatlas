"""The angular pack: CLI projects, bootstrap, NgModules, templates, routes, HttpClient, NgRx."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from codeatlas.explore.ecosystems import ecosystems
from codeatlas.explore.survey import survey_source


def _tree(root: Path, files: dict[str, str]) -> Path:
    for name, text in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _names(result: dict[str, Any]) -> set[str]:
    return {e["name"] for e in result["ecosystems"]}


def _entries(result: dict[str, Any]) -> dict[tuple[str, str], dict[str, Any]]:
    return {(e["what"], e["path"]): e for e in result["entry_points"]}


def _literals(result: dict[str, Any], kind: str) -> set[tuple[str, str]]:
    return {(x["value"], x["path"]) for x in result["literals"] if x["kind"] == kind}


def _refs(result: dict[str, Any]) -> dict[tuple[str, str], str]:
    return {(r[0], r[1]): r[3] for r in result["references"]}


def _units(result: dict[str, Any], kind: str) -> dict[str, dict[str, Any]]:
    return {u["name"]: u for u in result["units"] if u["kind"] == kind}


ANGULAR_JSON = {
    "version": 1,
    "projects": {
        "shop": {
            "projectType": "application",
            "root": "",
            "sourceRoot": "src",
            "prefix": "app",
            "i18n": {"sourceLocale": "en-US", "locales": {"fr": "src/locale/messages.fr.xlf"}},
            "architect": {
                "build": {
                    "builder": "@angular-devkit/build-angular:application",
                    "options": {
                        "outputPath": "dist/shop",
                        "index": "src/index.html",
                        "browser": "src/main.ts",
                        "server": "src/main.server.ts",
                        "ssr": {"entry": "src/server.ts"},
                        "tsConfig": "tsconfig.app.json",
                    },
                    "configurations": {
                        "production": {
                            "fileReplacements": [
                                {
                                    "replace": "src/environments/environment.ts",
                                    "with": "src/environments/environment.prod.ts",
                                }
                            ]
                        }
                    },
                },
                "serve": {
                    "builder": "@angular-devkit/build-angular:dev-server",
                    "options": {"proxyConfig": "proxy.conf.json"},
                },
            },
        },
        "ui": {
            "projectType": "library",
            "root": "projects/ui",
            "sourceRoot": "projects/ui/src",
            "prefix": "ui",
            "architect": {"build": {"builder": "@angular-devkit/build-angular:ng-packagr"}},
        },
    },
}

APP = {
    "angular.json": json.dumps(ANGULAR_JSON, indent=2),
    "package.json": '{"name": "shop", "scripts": {"start": "ng serve"}, "dependencies": {"@angular/core": "^19.0.0", "@ngrx/store": "^19.0.0"}}',
    "tsconfig.json": '{"compilerOptions": {"paths": {"@acme/ui": ["projects/ui/src/public-api.ts"]}}}',
    "tsconfig.app.json": '{"extends": "./tsconfig.json"}',
    "proxy.conf.json": '{\n  "/api": {\n    "target": "http://localhost:3000",\n    "secure": false\n  }\n}\n',
    ".angular/cache/19.0.0/shop/.tsbuildinfo.ts": "export const cached = 1;\n",
    "src/index.html": "<html><body>\n<app-root></app-root>\n</body></html>\n",
    "src/main.ts": "import { bootstrapApplication } from '@angular/platform-browser';\nimport { AppComponent } from './app/app.component';\nimport { appConfig } from './app/app.config';\n\nbootstrapApplication(AppComponent, appConfig).catch(console.error);\n",
    "src/main.server.ts": "import { bootstrapApplication } from '@angular/platform-browser';\nimport { AppComponent } from './app/app.component';\nconst bootstrap = () => bootstrapApplication(AppComponent, {});\nexport default bootstrap;\n",
    "src/server.ts": "export const handler = 1;\n",
    "src/locale/messages.fr.xlf": "<xliff></xliff>\n",
    "src/environments/environment.ts": "export const environment = {\n  production: false,\n  apiUrl: '/api',\n  name: 'dev',\n};\n",
    "src/environments/environment.prod.ts": "export const environment = {\n  production: true,\n  apiUrl: 'https://api.shop.example/v1',\n};\n",
    "src/app/app.config.ts": "import { provideRouter } from '@angular/router';\nimport { provideHttpClient, withInterceptors } from '@angular/common/http';\nimport { routes } from './app.routes';\nimport { authInterceptor } from './core/auth.interceptor';\n\nexport const appConfig = {\n  providers: [provideRouter(routes), provideHttpClient(withInterceptors([authInterceptor]))],\n};\n",
    "src/app/app.routes.ts": "import { Routes } from '@angular/router';\nimport { HomeComponent } from './home/home.component';\nimport { authGuard } from './core/auth.guard';\n\nexport const routes: Routes = [\n  { path: '', component: HomeComponent },\n  {\n    path: 'users/:id',\n    canActivate: [authGuard],\n    loadComponent: () => import('./users/user-page.component').then((m) => m.UserPageComponent),\n  },\n  { path: 'admin', loadChildren: () => import('./admin/admin.module').then((m) => m.AdminModule) },\n  { path: '**', redirectTo: '' },\n];\n",
    "src/app/app.component.ts": "import { Component } from '@angular/core';\nimport { RouterOutlet } from '@angular/router';\n\n@Component({\n  selector: 'app-root',\n  standalone: true,\n  imports: [RouterOutlet],\n  template: '<router-outlet />',\n})\nexport class AppComponent {}\n",
    "src/app/core/auth.guard.ts": "import { CanActivateFn } from '@angular/router';\nexport const authGuard: CanActivateFn = () => true;\n",
    "src/app/core/auth.interceptor.ts": "import { HttpInterceptorFn } from '@angular/common/http';\n\nexport const authInterceptor: HttpInterceptorFn = (req, next) => next(req);\n",
    "src/app/core/legacy.interceptor.ts": "import { Injectable } from '@angular/core';\nimport { HttpInterceptor } from '@angular/common/http';\n\n@Injectable()\nexport class LegacyInterceptor implements HttpInterceptor {\n  intercept(req: any, next: any) { return next.handle(req); }\n}\n",
    "src/app/home/home.component.ts": "import { Component } from '@angular/core';\n\n@Component({\n  selector: 'app-home',\n  templateUrl: './home.component.html',\n  styleUrls: ['./home.component.scss', './home.theme.scss'],\n})\nexport class HomeComponent {}\n",
    "src/app/home/home.component.html": '<h1 i18n>Welcome</h1>\n<app-user-card [user]="me"></app-user-card>\n<ui-button>Go</ui-button>\n<unknown-thing></unknown-thing>\n',
    "src/app/home/home.component.scss": "h1 { color: red; }\n",
    "src/app/home/home.theme.scss": "h1 { margin: 0; }\n",
    "src/app/users/user-card.component.ts": "import { Component } from '@angular/core';\n\n@Component({\n  selector: 'app-user-card',\n  standalone: true,\n  templateUrl: './user-card.component.html',\n  styleUrl: './user-card.component.css',\n})\nexport class UserCardComponent {}\n",
    "src/app/users/user-card.component.html": "<p>card</p>\n",
    "src/app/users/user-card.component.css": "p { margin: 0; }\n",
    "src/app/users/user-page.component.ts": "import { Component, inject } from '@angular/core';\nimport { UserService } from './user.service';\nimport { UserCardComponent } from './user-card.component';\n\n@Component({\n  selector: 'app-user-page',\n  standalone: true,\n  imports: [UserCardComponent],\n  template: `<app-user-card [user]=\"user\" />`,\n})\nexport class UserPageComponent {\n  private users = inject(UserService);\n}\n",
    "src/app/users/user.service.spec.ts": "it('calls', () => { http.get('/fake/url'); const routes: Routes = [{ path: 'fake' }]; });\n",
    "src/app/users/user.service.ts": "import { Injectable } from '@angular/core';\nimport { HttpClient } from '@angular/common/http';\nimport { environment } from '../../environments/environment';\n\n@Injectable({ providedIn: 'root' })\nexport class UserService {\n  constructor(private http: HttpClient) {}\n  list() { return this.http.get<User[]>('/api/users'); }\n  one(id: string) { return this.http.get<User>(`${environment.apiUrl}/users/${id}`); }\n  save(u: User) { return this.http.post('/api/users/', u); }\n  search(q: string) { return this.http.get(`/api/search?q=${q}`); }\n  path() { return { path: '/not-a-route' }; }\n}\n",
    "src/app/admin/admin.module.ts": "import { NgModule } from '@angular/core';\nimport { CommonModule } from '@angular/common';\nimport { RouterModule } from '@angular/router';\nimport { AdminComponent } from './admin.component';\nimport { AuditService } from './audit.service';\n\n@NgModule({\n  declarations: [AdminComponent],\n  imports: [\n    CommonModule,\n    // the child table\n    RouterModule.forChild([{ path: 'audit', component: AdminComponent }]),\n  ],\n  providers: [AuditService, { provide: HTTP_INTERCEPTORS, useClass: LegacyInterceptor, multi: true }],\n  exports: [AdminComponent],\n})\nexport class AdminModule {}\n",
    "src/app/admin/admin.component.ts": "import { Component } from '@angular/core';\n\n@Component({ selector: 'app-admin', template: '<p>admin</p>' })\nexport class AdminComponent {}\n",
    "src/app/admin/audit.service.ts": "import { Injectable } from '@angular/core';\n@Injectable()\nexport class AuditService {}\n",
    "src/app/state/users.actions.ts": "import { createAction } from '@ngrx/store';\nexport const loadUsers = createAction('[Users] Load');\nexport const loaded = createAction('[Users] Loaded');\n",
    "src/app/state/users.effects.ts": "import { createEffect } from '@ngrx/effects';\nexport class UsersEffects {\n  load$ = createEffect(() => this.actions$);\n  save$ = createEffect(() => this.actions$);\n}\n",
    "src/app/state/users.reducer.ts": "import { createFeature } from '@ngrx/store';\nexport const usersFeature = createFeature({ name: 'users', reducer });\n",
    "projects/ui/ng-package.json": '{"lib": {"entryFile": "src/public-api.ts"}}',
    "projects/ui/package.json": '{"name": "@acme/ui", "peerDependencies": {"@angular/core": "^19.0.0"}, "schematics": "./schematics/collection.json"}',
    "projects/ui/src/public-api.ts": "export * from './lib/button.component';\n",
    "projects/ui/src/lib/button.component.ts": "import { Component } from '@angular/core';\n\n@Component({ selector: 'ui-button, button[uiButton]', template: '<ng-content />' })\nexport class ButtonComponent {}\n",
    "projects/ui/testing/ng-package.json": '{"lib": {"entryFile": "index.ts"}}',
    "projects/ui/testing/index.ts": "export const harness = 1;\n",
    "projects/ui/schematics/collection.json": '{\n  "schematics": {\n    "ng-add": {"factory": "./ng-add/index#ngAdd", "schema": "./ng-add/schema.json"},\n    "button": {"factory": "./button/index#button"}\n  }\n}\n',
    "projects/ui/schematics/ng-add/index.ts": "export function ngAdd() {}\n",
    "projects/ui/schematics/ng-add/schema.json": "{}\n",
    "projects/ui/schematics/button/index.ts": "export function button() {}\n",
}

PLAIN_NODE = {
    "package.json": '{"name": "tool", "dependencies": {"react": "18"}}',
    "project.json": '{"name": "tool", "targets": {"build": {"options": {"main": "src/index.ts"}}}}',
    "src/index.ts": "import { a } from './a';\nconst routes = [{ path: 'users' }];\nhttp.get('/api/x');\nbootstrapApplication(App);\n",
    "src/a.ts": "export const a = 1;\n",
    "src/x.component.html": "<app-root></app-root>\n",
}


def test_pack_is_off_without_angular(tmp_path: Path) -> None:
    result = survey_source("n", _tree(tmp_path, PLAIN_NODE))
    assert "angular" not in _names(result)
    assert not result["literals"]
    assert not {"spa-mount", "router"} & {e["what"] for e in result["entry_points"]}
    assert not any(u["kind"].startswith("angular") for u in result["units"])


def test_pack_shape() -> None:
    pack = ecosystems()["angular"]
    assert pack.requires == ["node", "tsconfig"] and pack.guide is not None
    assert not pack.markers and not pack.always
    assert all(rule.trigger and rule.trigger_kind for rule in pack.entries)
    assert len(pack.guide.read_text(encoding="utf-8").splitlines()) <= 42
    # Either row is enough; each is proven by the file's text, never by its name alone.
    assert pack.present(["web/angular.json"], lambda path: '{"projects": {}}')
    assert pack.present(["package.json"], lambda path: '{"dependencies": {"@angular/core": "19"}}')
    assert not pack.present(["package.json"], lambda path: '{"name": "x"}')
    assert not pack.present(["src/main.ts", "tsconfig.json"])


def test_present_by_dependency_only(tmp_path: Path) -> None:
    """An Nx-style workspace: no angular.json, the framework is a line in package.json."""
    files = {
        "nx.json": "{}",
        "package.json": '{"name": "ws", "dependencies": {"@angular/core": "^19.0.0"}}',
        "apps/web/project.json": '{"name": "web", "projectType": "application", "sourceRoot": "apps/web/src", "targets": {"build": {"executor": "@angular-devkit/build-angular:application", "options": {"browser": "apps/web/src/main.ts", "index": "apps/web/src/index.html"}}}}',
        "apps/web/src/main.ts": "bootstrapApplication(AppComponent);\n",
        "apps/web/src/index.html": "<app-root></app-root>\n",
        "apps/web/src/app.component.ts": "@Component({ selector: 'app-root', template: '' })\nexport class AppComponent {}\n",
        "apps/api/project.json": '{"name": "api", "targets": {"build": {"executor": "@nx/node:build", "options": {"main": "apps/api/src/main.ts"}}}}',
        "apps/api/src/main.ts": "export {};\n",
        "libs/ui/project.json": '{"name": "ui", "projectType": "library"}',
        "libs/ui/ng-package.json": '{"lib": {"entryFile": "src/index.ts"}}',
        "libs/ui/src/index.ts": "export {};\n",
    }
    result = survey_source("n", _tree(tmp_path, files))
    assert {"angular", "nx", "node", "tsconfig"} <= _names(result)
    # Nx already reports each project: this pack adds no unit beside it.
    assert not any(u["kind"].startswith("angular") for u in result["units"])
    assert {u["name"] for u in result["units"] if u["kind"].startswith("nx-")} == {
        "web",
        "api",
        "ui",
    }
    refs = _refs(result)
    assert refs[("apps/web/project.json", "apps/web/src/main.ts")] == "path"
    assert ("apps/web/project.json", "apps/web/src/index.html") in refs
    assert ("apps/api/project.json", "apps/api/src/main.ts") not in refs  # not an Angular executor
    assert refs[("libs/ui/ng-package.json", "libs/ui/src/index.ts")] == "path"
    assert refs[("apps/web/src/index.html", "apps/web/src/app.component.ts")] == "name"
    assert _entries(result)[("spa-mount", "apps/web/src/main.ts")]["trigger_kind"] == "lifecycle"


def test_no_package_dependency_no_pack(tmp_path: Path) -> None:
    files = {
        "package.json": '{"name": "x", "dependencies": {"@angular-eslint/x": "1"}}',
        "a.ts": "export {};\n",
    }
    assert "angular" not in _names(survey_source("n", _tree(tmp_path, files)))


def test_projects_are_units_with_their_entry_files(tmp_path: Path) -> None:
    result = survey_source("a", _tree(tmp_path, APP))
    assert {"angular", "node", "tsconfig"} <= _names(result)
    app = _units(result, "angular-application")["shop"]
    assert app["path"] == "." and app["manifest"] == "angular.json"
    assert app["tech"] == ["typescript", "angular", "ssr"]
    detail = app["detail"]
    assert detail["source_root"] == "src" and detail["prefix"] == "app"
    assert detail["targets"] == ["build", "serve"]
    assert detail["builder"] == "@angular-devkit/build-angular:application"
    assert detail["entry"] == "src/main.ts" and detail["index"] == "src/index.html"
    assert detail["server_entry"] == "src/main.server.ts" and detail["ssr_entry"] == "src/server.ts"
    assert detail["file_replacements"] == [
        {
            "configuration": "production",
            "replace": "src/environments/environment.ts",
            "with": "src/environments/environment.prod.ts",
        }
    ]
    assert detail["locales"] == ["en-US", "fr"]
    libraries = _units(result, "angular-library")
    assert set(libraries) == {"ui"}  # one unit: ng-package.json adds detail, not a second unit
    assert libraries["ui"]["path"] == "projects/ui"
    assert libraries["ui"]["detail"]["public_api"] == "projects/ui/src/public-api.ts"


def test_legacy_project_and_bare_library(tmp_path: Path) -> None:
    files = {
        "web/angular.json": '{\n  // comments are allowed\n  "projects": {"old": {"projectType": "application", "root": "", "sourceRoot": "src", "architect": {"build": {"builder": "@angular-devkit/build-angular:browser", "options": {"main": "src/main.ts"}}, "server": {"options": {"main": "src/main.server.ts"}}}}}\n}\n',
        "web/src/main.ts": "platformBrowserDynamic().bootstrapModule(AppModule);\n",
        "web/src/app/app.module.ts": "@NgModule({\n  declarations: [AppComponent],\n  imports: [BrowserModule, RouterModule.forRoot(routes), ...EXTRA],\n  bootstrap: [AppComponent],\n})\nexport class AppModule {}\n",
        "kit/ng-package.json": '{"lib": {}}',
        "kit/package.json": '{"name": "@acme/kit", "peerDependencies": {"@angular/core": ">=17"}}',
        "kit/src/public-api.ts": "export {};\n",
    }
    result = survey_source("a", _tree(tmp_path, files))
    old = _units(result, "angular-application")["old"]
    assert old["path"] == "web" and old["manifest"] == "web/angular.json"
    assert old["detail"]["entry"] == "web/src/main.ts"
    assert old["detail"]["server_entry"] == "web/src/main.server.ts"
    kit = _units(result, "angular-library")["@acme/kit"]
    assert kit["path"] == "kit" and kit["detail"] == {"public_api": "kit/src/public-api.ts"}
    module = _units(result, "angular-module")["AppModule"]
    assert module["detail"] == {"declarations": ["AppComponent"], "bootstrap": ["AppComponent"]}
    needs = {(d["unit"], d["on"]) for d in result["dependencies"] if d["kind"] == "ng-import"}
    assert needs == {("AppModule", "BrowserModule"), ("AppModule", "RouterModule")}
    entries = _entries(result)
    assert ("spa-mount", "web/src/main.ts") in entries
    assert entries[("router", "web/src/app/app.module.ts")]["trigger_kind"] == "person"
    assert ("web/angular.json", "web/src/main.ts") in _refs(result)


def test_entries(tmp_path: Path) -> None:
    result = survey_source("a", _tree(tmp_path, APP))
    entries = _entries(result)
    assert entries[("spa-mount", "src/main.ts")]["trigger_kind"] == "lifecycle"
    assert entries[("spa-mount", "src/main.ts")]["line"] == 5
    assert ("spa-mount", "src/main.server.ts") in entries
    assert entries[("router", "src/app/app.routes.ts")]["trigger_kind"] == "person"
    assert ("router", "src/app/app.config.ts") in entries
    assert ("router", "src/app/admin/admin.module.ts") in entries
    assert (
        entries[("http-middleware", "src/app/core/auth.interceptor.ts")]["trigger_kind"]
        == "request"
    )
    assert ("http-middleware", "src/app/core/legacy.interceptor.ts") in entries
    effects = entries[("ngrx-effects", "src/app/state/users.effects.ts")]
    assert effects["count"] == 2 and effects["trigger_kind"] == "event"
    schematics = entries[("angular-schematics", "projects/ui/schematics/collection.json")]
    assert schematics["name"] == "ng-add, button" and schematics["trigger_kind"] == "person"
    # Components, services and modules are in every file: none of them is an entry.
    whats = {e["what"] for e in result["entry_points"]}
    assert whats == {
        "script",
        "spa-mount",
        "router",
        "http-middleware",
        "ngrx-effects",
        "angular-schematics",
    }
    assert not any(
        "component" in e["path"] or "service" in e["path"] for e in result["entry_points"]
    )


def test_module_graph(tmp_path: Path) -> None:
    result = survey_source("a", _tree(tmp_path, APP))
    modules = _units(result, "angular-module")
    assert set(modules) == {"AdminModule"}
    admin = modules["AdminModule"]
    assert admin["path"] == "src/app/admin" and admin["manifest"] == "src/app/admin/admin.module.ts"
    assert admin["detail"] == {
        "declarations": ["AdminComponent"],
        "providers": ["AuditService", "HTTP_INTERCEPTORS: LegacyInterceptor"],
        "exports": ["AdminComponent"],
    }
    needs = {(d["unit"], d["on"]) for d in result["dependencies"] if d["kind"] == "ng-import"}
    assert needs == {("AdminModule", "CommonModule"), ("AdminModule", "RouterModule")}


def test_references(tmp_path: Path) -> None:
    refs = _refs(survey_source("a", _tree(tmp_path, APP)))
    home = "src/app/home/home.component"
    assert refs[(f"{home}.ts", f"{home}.html")] == "path"
    assert refs[(f"{home}.ts", f"{home}.scss")] == "path"
    assert refs[(f"{home}.ts", "src/app/home/home.theme.scss")] == "path"
    card = "src/app/users/user-card.component"
    assert refs[(f"{card}.ts", f"{card}.html")] == "path"
    assert refs[(f"{card}.ts", f"{card}.css")] == "path"
    # A selector in a template, by name, to the file that declares it.
    assert refs[(f"{home}.html", f"{card}.ts")] == "name"
    assert refs[(f"{home}.html", "projects/ui/src/lib/button.component.ts")] == "name"
    assert refs[("src/index.html", "src/app/app.component.ts")] == "name"
    assert not any(a == f"{home}.html" and "unknown" in b for a, b in refs)
    # The inline template's use sits beside the import of the same file: one pair.
    assert ("src/app/users/user-page.component.ts", f"{card}.ts") in refs
    # Lazy routes are the node pack's dynamic imports: present once, by path.
    assert refs[("src/app/app.routes.ts", "src/app/users/user-page.component.ts")] == "path"
    assert refs[("src/app/app.routes.ts", "src/app/admin/admin.module.ts")] == "path"
    for target in ("src/main.ts", "src/main.server.ts", "src/server.ts", "src/index.html", "tsconfig.app.json",
                   "src/environments/environment.ts", "src/environments/environment.prod.ts",
                   "proxy.conf.json", "src/locale/messages.fr.xlf"):  # fmt: skip
        assert refs[("angular.json", target)] == "path", target
    assert refs[("projects/ui/ng-package.json", "projects/ui/src/public-api.ts")] == "path"
    assert refs[("projects/ui/testing/ng-package.json", "projects/ui/testing/index.ts")] == "path"
    collection = "projects/ui/schematics/collection.json"
    assert refs[(collection, "projects/ui/schematics/ng-add/index.ts")] == "path"
    assert refs[(collection, "projects/ui/schematics/ng-add/schema.json")] == "path"
    assert refs[(collection, "projects/ui/schematics/button/index.ts")] == "path"


def test_references_are_counted_once(tmp_path: Path) -> None:
    result = survey_source("a", _tree(tmp_path, APP))
    counts = {(r[0], r[1]): r[4] for r in result["references"]}
    assert counts[("src/app/app.routes.ts", "src/app/users/user-page.component.ts")] == 1
    assert counts[("angular.json", "src/main.ts")] == 1
    assert counts[("angular.json", "src/locale/messages.fr.xlf")] == 1
    assert counts[("src/app/home/home.component.ts", "src/app/home/home.component.html")] == 1


def test_literals(tmp_path: Path) -> None:
    result = survey_source("a", _tree(tmp_path, APP))
    routes = _literals(result, "route")
    table = {value for value, path in routes if path == "src/app/app.routes.ts"}
    assert table == {"users/:id", "admin", "**"}
    assert ("audit", "src/app/admin/admin.module.ts") in routes
    service = "src/app/users/user.service.ts"
    assert {value for value, path in routes if path == service} == {
        "/api/users",
        "/users",
        "/api/users/",
        "/api/search",
    }
    assert all(result["literals"].count(x) == 1 for x in result["literals"])
    # The dev-server proxy forwards `/api`: a route prefix, the consuming end.
    assert _literals(result, "route-prefix") == {
        ("/api", "src/environments/environment.ts"),
        ("/api", "proxy.conf.json"),
    }
    assert _literals(result, "angular-api-base") == {
        ("https://api.shop.example/v1", "src/environments/environment.prod.ts")
    }
    assert _literals(result, "http-call") == {("http://localhost:3000", "proxy.conf.json")}
    assert _literals(result, "ngrx-action") == {
        ("[Users] Load", "src/app/state/users.actions.ts"),
        ("[Users] Loaded", "src/app/state/users.actions.ts"),
    }
    assert _literals(result, "ngrx-feature") == {("users", "src/app/state/users.reducer.ts")}
    assert not _literals(result, "env")
    calls = {x["value"]: x for x in result["literals"] if x["path"] == service}
    assert calls["/api/users"]["role"] == "consumer" and calls["/api/users"]["detail"] == {
        "method": "get"
    }
    assert calls["/api/users/"]["detail"] == {"method": "post"}
    line = next(x["line"] for x in result["literals"] if x["value"] == "users/:id")
    assert line == 8


def test_languages_and_ignores(tmp_path: Path) -> None:
    result = survey_source("a", _tree(tmp_path, APP))
    languages = {row["language"]: row for row in result["languages"]}
    assert (
        languages["angular-template"]["files"] == 2
        and languages["angular-template"]["role"] == "markup"
    )
    assert languages["html"]["files"] == 1  # index.html is a page, not a component's template
    assert languages["xliff"]["role"] == "data"
    assert not any(path.startswith(".angular/") for path in result["files"])
    assert {"path": ".angular", "rule": "angular pack", "files": 1} in result["ignored"]
