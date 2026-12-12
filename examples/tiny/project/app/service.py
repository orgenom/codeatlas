"""Business rules for to-dos."""

from .mailer import send_reminder
from .models_gen import TodoIn, TodoOut
from .store import SqliteStore, Store


class TodoService:
    def __init__(self, store: Store | None = None) -> None:
        self.store = store or SqliteStore("todo.db")

    def add(self, todo: TodoIn) -> TodoOut:
        if not todo.title.strip():
            raise ValueError("a to-do needs a title")
        saved = self.store.insert(todo)
        if saved.due is not None:
            send_reminder(saved)
        for listener in on_added:
            listener(saved)
        return saved

    def list(self) -> list[TodoOut]:
        return self.store.all()


#: Called with every saved to-do. Listeners add themselves here.
#: This module knows none of them.
on_added: list = []
