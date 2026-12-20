"""Simulated fills at the reference price +/- the assumed Robinhood spread."""
from __future__ import annotations

import json
import os
import time

from .base import Broker, Fill, Quote


class PaperBroker(Broker):
    def __init__(self, cfg, reference_price_fn=None):
        self.cfg = cfg
        self.ref = reference_price_fn
        self.path = os.path.join(cfg.state_dir, "paper_account.json") if cfg.state_dir else None
        self.cash, self.qty = cfg.paper_starting_cash, 0.0
        if self.path and os.path.exists(self.path):
            with open(self.path) as fh:
                d = json.load(fh)
            self.cash, self.qty = d["cash"], d["qty"]

    def _save(self):
        if self.path:
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            with open(self.path, "w") as fh:
                json.dump({"cash": self.cash, "qty": self.qty}, fh)

    def quote(self) -> Quote:
        mid = self.ref()
        if mid is None:
            raise RuntimeError("no reference price for paper quote")
        half = self.cfg.assumed_spread_bps / 1e4
        return Quote(bid=mid * (1 - half), ask=mid * (1 + half), ts=time.time())

    def cash_usd(self) -> float:
        return self.cash

    def btc_qty(self) -> float:
        return self.qty

    def buy(self, qty: float, quote: Quote) -> Fill:
        cost = qty * quote.ask
        if cost > self.cash + 1e-9:
            raise RuntimeError("insufficient paper cash")
        self.cash -= cost
        self.qty += qty
        self._save()
        return Fill("buy", qty, quote.ask)

    def sell(self, qty: float, quote: Quote) -> Fill:
        qty = min(qty, self.qty)
        self.cash += qty * quote.bid
        self.qty -= qty
        self._save()
        return Fill("sell", qty, quote.bid)
