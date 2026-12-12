# Field guide: Sequelize

On where a `package.json` lists `sequelize` (or `sequelize-cli`, `sequelize-typescript`), or a `.sequelizerc` exists; without the rc file the CLI's default paths beside that `package.json` are read. Assumes Sequelize 6. See `codeatlas guide datastore`.

## What the files mean

- **`.sequelizerc`** tells the CLI where things are: `config`, `models-path`, `migrations-path`, `seeders-path`. Defaults are `config/config.json`, `models`, `migrations`, `seeders`.
- **The config** has one block per environment. `dialect` proves the engine (`postgres`, `mysql`, `mariadb`, `sqlite`, `mssql`): one `datastore` row per engine with `proof: sequelize dialect`. `use_env_variable: "DATABASE_URL"` names the variable that carries the URL (a `datastore-env` literal).
- **Migrations** are scripts named `<timestamp>-<name>.js` exporting `up` and `down`, which call `queryInterface.createTable("Users", ...)`. The folder is a unit of kind `sequelize-migrations` and one `migration` entry candidate. Table names there are `tables` findings.
- **Models** are `sequelize.define("User", {...}, { tableName: "users" })` or `class User extends Model` with `User.init({...}, { sequelize, tableName: "users" })`. `tableName` is a `tables` finding.
- **`models/index.js`** (generated once by the CLI) reads every file in the folder and calls `associate` on each.

## Where execution starts

`sequelize-cli db:migrate` from an npm script or deploy step. Or `sequelize.sync()` at start-up, which creates tables from the models with no migrations: if it is there, say so on the store.

## Links

- Visible: `require("../models")`, the config path, table names.
- Invisible: `models/index.js` loads models by listing the folder (`fs.readdirSync`), so no import names them. Other code reaches them as `db.User` or `sequelize.models.User`. Associations (`hasMany`, `belongsTo`) are set in `associate` functions and add foreign keys that no migration line shows by name.
- Without `tableName` the table is the plural of the model name (`User` -> `Users`), or the model name itself with `freezeTableName`. Not collected: compare with the migration that creates it.

## Story skeleton

request -> handler -> `db.User.findAll({ include: ... })` -> Sequelize builds SQL -> driver (`pg`, `mysql2`, `sqlite3`, `tedious`) -> store -> model instances -> response.

## Traps

- What ran is recorded in the `SequelizeMeta` table. That table is Sequelize's.
- Different dialects per environment (`sqlite` for tests, `postgres` in production) give two `datastore` rows. Production is the store to draw.
- Seeders are development data, not schema.
- A project with the default layout and no `.sequelizerc` is not recognised by the survey. Its `migrations` folder is then silent, because the scripts are JavaScript, not SQL.
