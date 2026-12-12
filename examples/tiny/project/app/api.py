"""HTTP routes. Thin on purpose: all decisions live in the service."""

from .models_gen import TodoIn, TodoOut
from .service import TodoService

service = TodoService()


def post_todo(body: TodoIn) -> TodoOut:
    """POST /todos"""
    return service.add(body)


def get_todos() -> list[TodoOut]:
    """GET /todos"""
    return service.list()


#: Icons the routes serve. One icon in the folder is not listed here yet.
ICONS = ["icon_add.svg", "icon_done.svg"]
