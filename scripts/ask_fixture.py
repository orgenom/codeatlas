"""Prints what `codeatlas ask` answers to a set of questions, for the viewer's parity test.

`npm run gen` (in viewer/) writes it to viewer/tests/fixtures/ask.json, and
viewer/tests/ask-parity.test.ts checks that the Find box answers the same.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from codeatlas.team.ask import answer
from codeatlas.team.grammar import examples

REPO = Path(__file__).resolve().parent.parent

QUESTIONS: dict[str, list[str]] = {
    "examples/tiny/tiny.atlas.json": [
        *examples(),
        "What uses the store?",
        "What uses SqliteStore?",
        "What does the mailer use?",
        "What has no tests?",
        "What is this codebase?",
        "How does the mailer work?",
        "How is a to-do added?",
        "What breaks if I change app/store.py?",
        "What breaks if todo.db goes down?",
        "What is the impact of the contract?",
        "Where does a new icon go?",
        "Where does a new endpoint go?",
        "Where does a new spaceship go?",
        "Where does the mailer live?",
    ],
    "examples/otel-demo/otel-demo.atlas.json": [
        *examples(),
        "What uses genproto?",
        "What uses main.go?",
        "What uses the collector?",
        "What does the frontend use?",
        "How does payment work?",
        "How does the checkout service work?",
        "How are ads shown?",
        "How do I place an order?",
        "What happens when a payment is declined?",
        "What happens when an order is placed?",
        "What breaks if Postgres goes down?",
        "What breaks if postgresql goes down?",
        "What breaks if the database goes down?",
        "What breaks if checkout goes down?",
        "What stops when kafka is down?",
        "What breaks if I remove flagd?",
        "What breaks if I change src/currency/main.cpp?",
        "What breaks if I change the proto?",
        "Can I change the cart safely?",
        "blast radius of recommendation",
        "Where does a new service go?",
        "Where does a new test go?",
        "Where does a new API route go?",
        "Where should I put a new failure flag?",
        "What does feature flag mean?",
        "What is valkey?",
        "Where is src/quote?",
        "checkout",
    ],
}


def main() -> int:
    out = []
    for atlas, questions in QUESTIONS.items():
        doc = json.loads((REPO / atlas).read_text(encoding="utf-8"))
        answers = [answer(doc, q).to_dict() for q in questions]
        out.append({"atlas": atlas, "answers": answers})
    # ASCII and a fixed newline, so the file is the same whatever machine writes it.
    sys.stdout.write(json.dumps(out, indent=1) + "\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
