# Field guide: Angular

Assumes Angular 14 to 20 with the CLI layout: `angular.json`, `src/main.ts`, `x.component.ts|html|scss`, standalone components (default from v17/v19) or NgModules. Written from memory, not checked against current docs. On when an `angular.json` exists or a `package.json` lists `@angular/core` (Nx workspaces). AngularJS 1.x and `.angular-cli.json` (v5 and older) are not covered.

## What the files mean

- **`angular.json` lists projects.** Each is an `angular-application` or `angular-library` unit; `detail` has `source_root`, `targets`, `builder`, `entry` (the `browser`/`main` file), `index`, `server_entry` and `ssr_entry` (server rendering), `file_replacements`, `locales`, `public_api`. In an Nx workspace the `nx` pack reports the projects and this pack adds no unit. A root project shares `.` with the `node-package`: one entity.
- **A component is three files**: the class (`@Component` with `selector`, `templateUrl`, `styleUrl(s)`), the template (`*.component.html`, language `angular-template`) and styles. `refs` links class to template and styles by path, and a template that writes `<app-user-card>` to the file declaring that selector (`basis: name`).
- **Composition is by `imports`.** Old style: `@NgModule({ declarations, imports, providers, exports })`, reported as `angular-module` units with `ng-import` dependencies. New style: `standalone` components list what their template uses in their own `imports: [...]`; those are plain TypeScript imports, already in `refs`.
- **Services** are `@Injectable` classes; `providedIn: 'root'` means one instance for the app with no registration anywhere. State: NgRx (`createAction`, `createReducer`, `createEffect`, `createSelector`; literals `ngrx-action`, `ngrx-feature`) or signals (`signal()`, `computed()`, `effect()`), which are local and not reported.
- **`environment*.ts`** hold build-time settings. `file_replacements` swap one for another per configuration: code imports `environment.ts`, production runs `environment.prod.ts`. Base URLs in them are `angular-api-base` or `route-prefix` literals.
- **Libraries** (`ng-package.json`) expose only what `public-api.ts` exports. `collection.json` (schematics) and `builders.json` extend the CLI: `angular-schematics`, `angular-builders` entries, `minor-entry` unless that is the product.

## Where execution starts

`index.html` holds `<app-root>` -> the unit's `entry` (`main.ts`) -> `spa-mount`: `bootstrapApplication(AppComponent, appConfig)` or `bootstrapModule(AppModule)`. `app.config.ts` providers (`provideRouter(routes)`, `provideHttpClient(withInterceptors([...]))`, `provideStore`) are the composition root. With SSR, `server.ts` (an Express app: see the `express` pack if on) serves pages rendered through `main.server.ts`. After that everything is the `router` candidates and events in templates.

## Links, and the ones a regex cannot see

- Seen: imports, lazy routes (`loadComponent` / `loadChildren: () => import('./x')` are dynamic imports in `refs`), guards and resolvers (`canActivate: [authGuard]`, imported by the route file), template and style files, selectors with a hyphen.
- Not seen: **dependency injection.** `constructor(private users: UserService)` and `inject(UserService)` hand over an instance Angular built; the import of the class is the only trace. Which implementation arrives is set by `providers` (`{ provide: X, useClass: Y }`, shown as `X: Y` on modules), `providedIn`, or a route's `providers`. Tokens (`InjectionToken`) have no import to the implementation at all.
- Not seen: interceptors act on every HttpClient call with no line at the call. Template bindings: `(click)="save()"`, `[input]`, `@Output` events, attribute directives (`[appHighlight]`), pipes (`| date`), `routerLink="/users"` and `router.navigate([...])` (search the `route` values). NgRx: `dispatch(action)` reaches reducers and effects only through the store, by action type.
- Not seen: full URLs. Route `path` values are segments (`users/:id`, no leading slash) and children join their parents'. HttpClient `route` literals after a `${base}` are only the tail.

## Story skeleton

Page load -> `index.html` -> `main.ts` bootstrap -> root component with `<router-outlet>` -> router matches the URL, runs guards and resolvers -> lazy chunk loads -> routed component and its template's child components -> injected service -> `HttpClient` call -> interceptors (auth header, errors) -> backend API (through the dev proxy under `ng serve`) -> observable or signal updates -> change detection re-renders. With NgRx: component dispatches action -> effect calls the service -> success action -> reducer -> selector -> component.

## Traps

- Component, service and module files are not entry points and not entities one by one. Group by feature folder or lazy route; name the root component, the route table and the few shared services.
- `ngOnInit`, `ngOnChanges` and other hooks are framework callbacks a flow passes through, as are `effect()` and `subscribe`.
- `*.spec.ts` build their own modules with `TestBed`. `angular-module` units skip them.
- `proxy.conf.json` (`proxy-prefix`, `proxy-target`) applies under `ng serve` only. Production routing is elsewhere.
- A `styleUrls` list over several lines, selectors without a hyphen and inline `template:` bindings are missed. `.angular/` is cache; the survey ignores it and says so.
