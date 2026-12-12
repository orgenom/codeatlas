# Field guide: Django

Assumes Django 4.2 to 5.x and, where present, Django REST Framework 3.14+. The survey proposes; open the lines before relying on them.

## How a Django project is put together

- **`manage.py` and the settings module are the root.** `manage.py`, `asgi.py` and `wsgi.py` all name the settings (`DJANGO_SETTINGS_MODULE`). Settings may be one file or a package (`settings/base.py`, `production.py`): the deployed one is chosen by environment, outside the code.
- **`INSTALLED_APPS` is the list of parts.** Each entry that is a folder here is a `django-app` unit, with its model names. Entries from elsewhere (`django.contrib.*`, `rest_framework`) are listed as dependencies of kind `django-app`. An app folder that is not installed is dead code.
- **An app is a folder of conventions.** `models.py` (tables), `views.py` (handlers), `urls.py` (routes), `admin.py`, `apps.py` (`AppConfig.ready()` runs at start), `signals.py`, `migrations/`, `management/commands/`, `templates/`, `serializers.py` (DRF). Django finds most of these by name, not by import.
- **URLs form a tree.** `ROOT_URLCONF` names the top `urls.py`; `include("app.urls")` hangs each app under a prefix. The survey resolves these strings as references and lists every `path(...)` segment as a `route` literal. A full URL is the chain of segments.
- **DRF** maps `router.register("orders", OrderViewSet)` to a set of routes; the viewset's `queryset`, `serializer_class` and `permission_classes` say what it serves.

## Entry points

- `http-app`: `asgi.py` / `wsgi.py`, what gunicorn, uvicorn or daphne imports. `http-routes`: one per URLconf. `api-views`: files of DRF viewsets.
- `cli`: management commands, often run by cron or a scheduler, so check deployment files before calling one manual.
- `signal-handlers` (event): `@receiver(post_save, ...)`. Only connected if the module is imported, usually from `AppConfig.ready()`.
- `migration` and `admin-site`: one line each for the whole project. The admin is a real user interface for staff: draw it if staff rely on it.

## Links a regex cannot see

- The ORM: `Order.objects.filter(...)`, reverse relations (`customer.order_set`) and string model names (`ForeignKey("shop.Order")`, `AUTH_USER_MODEL`).
- `MIDDLEWARE`, `TEMPLATES`, `AUTHENTICATION_BACKENDS`, `DEFAULT_PERMISSION_CLASSES` and `DATABASES`/`CACHES` in settings: dotted strings and dictionaries that decide what runs on every request and which stores exist. Read the settings before drawing stores.
- Signals (sender and receiver never import each other), `reverse("name")` / `{% url %}`, template names, and class-based view mixins.

## Story skeleton

Request -> WSGI/ASGI server -> middleware in `MIDDLEWARE` order (security, session, auth, CSRF) -> root URLconf -> `include` -> view or viewset -> permission and serializer or form validation -> ORM query -> database -> template or serializer renders -> middleware in reverse -> response. Side paths: `post_save` signal -> receiver; `transaction.on_commit` -> queued task.

## Traps

- Fat models are common: business rules live in model methods and managers, not in views.
- Do not make an entity per model or per migration. Group by app; name the few central models.
- `settings.py` is configuration, yet it is the best single map of the system. Cite it.
