# Field guide: Flask

Assumes Flask 2.2 or later (3.x conventions), served by a WSGI server (gunicorn, uWSGI, waitress) or `flask run` in development.

## How a Flask application is put together

- **The app object is the root.** `app = Flask(__name__)` at module level, or inside a `create_app()` factory that configures it, registers extensions and blueprints, and returns it. Each is a `flask-app` unit. Where a `pyproject.toml` or a requirements file is beside or above it, the app is folded into that python project unit (`detail.also`, `detail.object`): one entity. The server is pointed at it from outside Python (`gunicorn "pkg:create_app()"`, `FLASK_APP` in `.flaskenv`).
- **Blueprints are the modules.** `bp = Blueprint("auth", __name__, url_prefix="/auth")`, handlers decorated on `bp`, and `app.register_blueprint(bp)` in the factory. A blueprint nobody registers serves nothing.
- **A route's path is `url_prefix` + the decorator's rule.** The survey lists both (`route-prefix`, `route`). `url_for("auth.login")` builds links by endpoint name (blueprint name + function name), not by path.
- **Extensions hold shared state.** `db = SQLAlchemy()`, `login_manager = LoginManager()` in an `extensions.py`, bound later with `init_app(app)`. They are the hubs most handlers import.
- **Templates and static files** live in `templates/` and `static/` beside the app or blueprint and are named by string in `render_template(...)`.

## Entry points

- `http-app` and `http-routes` (python pack): the app and each file of handlers.
- `http-middleware`: `before_request`, `after_request` and teardown hooks. They run for every request of the app, or of one blueprint.
- `cli`: `@app.cli.command()` and `AppGroup` commands, run as `flask <name>`. Migrations (`flask db upgrade`) come from Flask-Migrate and have no line in the code.

## Links a regex cannot see

- `current_app`, `g`, `request` and `session` are context-local proxies: a module using them depends on whichever app is handling the request, with no import of it.
- Extensions wired by `init_app`, handlers registered through `add_url_rule` with a view class, `url_for` and `render_template` by string, signals from blinker.
- Configuration from `app.config.from_object/from_envvar/from_prefixed_env`: environment names with no `os.getenv` on the line.

## Story skeleton

Client request -> WSGI server -> `before_request` hooks (session, auth) -> URL map picks the view -> view reads `request`, calls a service or the ORM -> database -> `render_template` or `jsonify` -> `after_request` hooks -> teardown closes the session.

## Traps

- With a factory there is no module-level `app`: do not look for one, trace `create_app`.
- Importing the routes module at the bottom of `__init__.py` (the circular-import idiom) is how handlers get registered: that import is a real link.
- The python pack reports `@app.cli.command(` as `bot-commands`. It is a command-line command.
- Do not make an entity per route. Group by blueprint.
