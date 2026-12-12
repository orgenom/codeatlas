"""Reminder e-mails, sent through an outside mail provider."""

import urllib.request

MAIL_API = "https://mail.example.invalid/send"


def render(todo) -> bytes:
    return f"Reminder: {todo.title} is due {todo.due}".encode()


def send_reminder(todo) -> None:
    urllib.request.urlopen(MAIL_API, data=render(todo))
