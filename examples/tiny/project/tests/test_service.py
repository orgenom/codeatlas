"""Tests for the business rules, with a fake store."""

import pytest

from app.models_gen import TodoIn
from app.service import TodoService


class FakeStore:
    def __init__(self) -> None:
        self.rows = []

    def insert(self, todo):
        self.rows.append(todo)
        return todo


def test_blank_title_is_refused():
    with pytest.raises(ValueError):
        TodoService(FakeStore()).add(TodoIn(title="  ", due=None))
