from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass
class Quote:
    bid: float
    ask: float
    ts: float  # unix seconds

    @property
    def mid(self) -> float:
        return (self.bid + self.ask) / 2

    @property
    def spread_bps(self) -> float:
        return (self.ask - self.bid) / self.mid * 1e4


@dataclass
class Fill:
    side: str
    qty: float
    price: float
    raw: dict | None = None


class Broker(ABC):
    """Long-only spot BTC. Robinhood crypto cannot be shorted, so 'down' means 'be flat'."""

    @abstractmethod
    def quote(self) -> Quote: ...

    @abstractmethod
    def cash_usd(self) -> float: ...

    @abstractmethod
    def btc_qty(self) -> float: ...

    @abstractmethod
    def buy(self, qty: float, quote: Quote) -> Fill: ...

    @abstractmethod
    def sell(self, qty: float, quote: Quote) -> Fill: ...

    def equity(self, quote: Quote) -> float:
        return self.cash_usd() + self.btc_qty() * quote.bid

    def close(self):
        pass
