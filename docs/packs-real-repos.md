# Packs on real repositories

Fixtures in `tests/` are small trees written for one rule. This page records the other check:
public repositories, one per release family, cloned at depth 1 at a pinned commit and surveyed
with

```sh
uv run codeatlas survey --root x=<clone> --format json
```

"Before" is the survey at tag `base-1157`; "after" is the survey with the pack changes of
the `work/packs` branch. Each "after" fact is asserted by `tests/test_real_repos.py`, which is
opt-in because it needs the network:

```sh
uv run pytest --realrepo -m realrepo              # or CODEATLAS_REALREPO=1
CODEATLAS_REALREPO_CACHE=~/.cache/codeatlas-realrepos uv run pytest --realrepo -m realrepo
```

Without `--realrepo` the tests are skipped. When a clone fails (offline, GitHub unreachable),
its test is skipped. With `CODEATLAS_REALREPO_CACHE` set, clones are kept and reused.

Surveyed in December 2026.

| Family | Repository | Commit | Before | After |
|---|---|---|---|---|
| Go CLI (cobra) | [charmbracelet/glow](https://github.com/charmbracelet/glow) | `6ede681` | Two image rows for one Dockerfile (`image` from the dockerfile pack, `container-image` from the docker pack). | One `image` row. |
| Rust CLI (clap) | [sharkdp/hyperfine](https://github.com/sharkdp/hyperfine) | `c516152` | Seven console scripts in one `pyproject.toml` were named `7 files in .`. | Named `7 in pyproject.toml`. |
| ASP.NET Core minimal API, Blazor, EF Core | [davidfowl/TodoApi](https://github.com/davidfowl/TodoApi) | `307a1ea` | Tables were 9 `table` literals. A test project's `Database.Migrate()` was a `migrate-on-start` entry. Vendored Bootstrap under `wwwroot` counted as 17 CSS and 6 JS source files. | 9 `tables` findings, no entry from `Todo.Api.Tests`, vendored files under `css-generated` / `javascript-generated` (role `generated`) and their 22 source maps under `generated`. |
| Next.js app router, Prisma | [shadcn-ui/taxonomy](https://github.com/shadcn-ui/taxonomy) | `298a885` | Prisma tables named after the models (`User`, `Account`), although every model has `@@map(name: "users")`. | Tables `users`, `accounts`, `sessions`, `posts`, `verification_tokens`, matching `migration.sql`. (`.mdx` content stays `docs`: an intermediate loader change lost it, and this repo caught it.) |
| Express, Mongoose | [hagopj13/node-express-boilerplate](https://github.com/hagopj13/node-express-boilerplate) | `179ae84` | `user.route.js` had no route candidate: Prettier puts `.route('/')` on its own line. No Mongoose pack, so no collections. | `user.route.js` routes (2 chains). New `mongoose` pack: collections `Token` and `User`. |
| Turborepo, Next.js, TanStack Start, Expo, Drizzle | [t3-oss/create-t3-turbo](https://github.com/t3-oss/create-t3-turbo) | `8f945b7` | 27 `script` candidates: one per `package.json` script (`clean`, `format`, `lint`, ...), and a package with more than five named `9 files in apps/expo` though they are lines of one file. TanStack Router's `routeTree.gen.ts` counted as source. | 12 `script` candidates, one per `package.json`, named by its scripts. `routeTree.gen.ts` is `typescript-generated`. |
| Spring Boot, Maven and Gradle, Kubernetes | [spring-projects/spring-petclinic](https://github.com/spring-projects/spring-petclinic) | `1a87d29` | 5 entry candidates from `src/test`: `main` methods in `MysqlTestApplication` and two integration tests, its `@Bean` wiring, and a `@SpringBootApplication` class nested in an integration test. | None from test source sets. Workloads: 2 compose, 2 kubernetes, each with its `platform`. |
| FastAPI, SQLModel, Alembic, React + Vite, Compose | [fastapi/full-stack-fastapi-template](https://github.com/fastapi/full-stack-fastapi-template) | `a79cf1c` | No tables: SQLModel `table=True` classes have no `__tablename__`, and the migration writes `op.create_table(` with the name on the next line. 14 workload rows for 6 services (base, override and deploy files listed apart). React's and Vite's packs gave two `router` candidates for `main.tsx`. | Tables `user` and `item` from `models.py` and the migration. 6 workloads, each with its `files`. One `router` candidate for `main.tsx`. |
| OpenAPI contract, Jetty WAR (swagger-inflector) | [swagger-api/swagger-petstore](https://github.com/swagger-api/swagger-petstore) | `5cb909f` | No Java entry: the WAR has no `main`; `WEB-INF/web.xml` declares the servlet. | `http-app` candidate `org.glassfish.jersey.servlet.ServletContainer` in `web.xml`. The 19 operations and 13 routes from `openapi.yaml` were already right. |
| Unity (URP, VFX Graph) | [keijiro/Smrvfx](https://github.com/keijiro/Smrvfx) | `1a6f214` | The three VFX Graph files (`.vfx`, `.vfxoperator`) were not listed. | `vfx-graph`, role `data`, 3 files. The first build scene is still the one entry. |
| NestJS (framework monorepo) | [nestjs/nest](https://github.com/nestjs/nest) | `bfebc75` | 558 `nest-module` units, 13 of them false: `that` (twice) from an error message in `packages/core/errors`, and `MetaType`, `token`, `is`, `CatService` from test strings. | 545 `nestjs-module` units, none of those. |

## Noted, not changed

- **glow**: `main.go` is a `cli`, a `program` and a `cli-start` candidate. Three views of one
  start; each pack is right on its own.
- **hyperfine**: clap's builder API (`Command::new`) gives no `cli` candidate; the `program`
  candidate on `src/main.rs` covers it.
- **TodoApi**: the EF Core model snapshot repeats every table (`TodoDbContextModelSnapshot.cs`).
  C# `using` lines give few file references: a namespace is not a file.
- **taxonomy**: two `datastore` rows for one database (`.env.example` and `schema.prisma`), one
  per kind of proof.
- **create-t3-turbo**: no Expo or tRPC pack yet.
- **full-stack-fastapi-template**: TanStack Router's pathless `_layout` route ids appear as
  routes. The `ci-deploy-job` heuristic also matches release jobs that publish packages.
- **swagger-petstore**: swagger-inflector maps operations to controllers through
  `x-swagger-router-controller` in `openapi.yaml`; no pack reads it. An unnamed second
  Dockerfile stage is named `1`, as `COPY --from=1` would name it.
- **Smrvfx**: the `dotnet` pack is on for a Unity project with no C# file (the unity pack
  requires it), and the unit's `tech` says `csharp`.
