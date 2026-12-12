"""Persistence. The only module that knows SQL."""

import sqlite3

from .models_gen import TodoIn, TodoOut


class Store:
    def insert(self, todo: TodoIn) -> TodoOut:
        raise NotImplementedError

    def all(self) -> list[TodoOut]:
        raise NotImplementedError


class SqliteStore(Store):
    def __init__(self, path: str) -> None:
        self.db = sqlite3.connect(path)
        self.db.execute(
            "CREATE TABLE IF NOT EXISTS todo (id INTEGER PRIMARY KEY, title TEXT, due TEXT)"
        )

    def insert(self, todo: TodoIn) -> TodoOut:
        cursor = self.db.execute(
            "INSERT INTO todo (title, due) VALUES (?, ?)", (todo.title, todo.due)
        )
        self.db.commit()
        return TodoOut(id=cursor.lastrowid, title=todo.title, due=todo.due)

    def all(self) -> list[TodoOut]:
        rows = self.db.execute("SELECT id, title, due FROM todo").fetchall()
        return [TodoOut(id=r[0], title=r[1], due=r[2]) for r in rows]
