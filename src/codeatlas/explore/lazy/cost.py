"""Tokens into money: the price table, what a run cost, what a plan will cost.

Prices live in ``prices.toml`` beside this file so they can be corrected without
touching code. Nothing here calls a provider.
"""

from __future__ import annotations

import tomllib
from dataclasses import dataclass
from pathlib import Path

from .plan import ANSWER_TOKENS, Plan
from .store import Usage

PRICES = Path(__file__).with_name("prices.toml")


@dataclass
class Price:
    model: str
    input: float
    output: float
    cache_read: float
    cache_write: float


@dataclass
class PriceTable:
    as_of: str
    source: str
    batch: float
    models: dict[str, Price]

    @classmethod
    def load(cls, file: Path | None = None) -> PriceTable:
        data = tomllib.loads((file or PRICES).read_text(encoding="utf-8"))
        models = {
            name: Price(name, row["input"], row["output"],
                        row.get("cache_read", row["input"]), row.get("cache_write", row["input"]))
            for name, row in data.get("models", {}).items()
        }  # fmt: skip
        return cls(data.get("as_of", "?"), data.get("source", ""), data.get("batch", 1.0), models)

    def dollars(self, model: str, tokens_in: float, tokens_out: float, batch: bool = False,
                cache_read: float = 0, cache_write: float = 0) -> float:  # fmt: skip
        """What a number of tokens costs. ``tokens_in`` excludes the cached ones."""
        price = self.models[model]
        fresh = tokens_in * price.input + tokens_out * price.output
        cached = cache_read * price.cache_read + cache_write * price.cache_write
        total = (fresh + cached) / 1e6
        return total * (self.batch if batch else 1.0)


@dataclass
class Measured:
    """What the ledger says about calls already made."""

    calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    estimated_tokens: int = 0

    @property
    def calibration(self) -> float:
        """Real input tokens per estimated token. 1.0 until something has been measured."""
        return self.input_tokens / self.estimated_tokens if self.estimated_tokens else 1.0

    @property
    def answer_tokens(self) -> float:
        return self.output_tokens / self.calls if self.calls else float(ANSWER_TOKENS)


def measure(ledger: list[Usage]) -> Measured:
    m = Measured()
    for use in ledger:
        m.calls += 1
        m.input_tokens += use.input_tokens + use.cache_read_tokens + use.cache_write_tokens
        m.output_tokens += use.output_tokens
        m.estimated_tokens += use.estimated_tokens
    return m


def spent(ledger: list[Usage], prices: PriceTable) -> float:
    """Dollars the recorded calls cost, for the models the price table knows."""
    return sum(
        prices.dollars(u.model, u.input_tokens, u.output_tokens, u.batch,
                       u.cache_read_tokens, u.cache_write_tokens)
        for u in ledger if u.model in prices.models
    )  # fmt: skip


def plan_cost(plan: Plan, prices: PriceTable, measured: Measured | None = None,
              batch: bool = True) -> dict[str, dict[str, float]]:  # fmt: skip
    """Per model: tokens in and out for the whole plan, and dollars, corrected by what
    earlier calls measured."""
    m = measured or Measured()
    packets = [s for s in plan.stops if s.mode != "skeleton"]
    tokens_in = sum(s.tokens for s in packets) * m.calibration
    tokens_out = len(packets) * m.answer_tokens
    return {
        name: {"input_tokens": round(tokens_in), "output_tokens": round(tokens_out),
               "dollars": round(prices.dollars(name, tokens_in, tokens_out, batch), 4)}
        for name in prices.models
    }  # fmt: skip
