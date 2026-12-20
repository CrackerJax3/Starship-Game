"""Robinhood Crypto Trading API (official, key-based).

Create a key pair and register the public key at robinhood.com -> Account -> Crypto ->
API Trading. Then set:
    RH_API_KEY          the API key Robinhood shows you
    RH_PRIVATE_KEY_B64  your base64 Ed25519 private key (32-byte seed)

Every request is signed: Ed25519 over f"{api_key}{timestamp}{path}{method}{body}".
Check paths and fields against Robinhood's current API docs before going live.
"""
from __future__ import annotations

import base64
import json
import os
import time
import urllib.error
import urllib.request
import uuid

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from .base import Broker, Fill, Quote

BASE = "https://trading.robinhood.com"


def sign_request(private_key_b64: str, api_key: str, timestamp: int,
                 path: str, method: str, body: str) -> str:
    seed = base64.b64decode(private_key_b64)
    key = Ed25519PrivateKey.from_private_bytes(seed[:32])
    msg = f"{api_key}{timestamp}{path}{method}{body}".encode()
    return base64.b64encode(key.sign(msg)).decode()


class RobinhoodCryptoAPI(Broker):
    def __init__(self, cfg):
        self.cfg = cfg
        self.api_key = os.environ.get("RH_API_KEY", "")
        self.private_key = os.environ.get("RH_PRIVATE_KEY_B64", "")
        if not self.api_key or not self.private_key:
            raise RuntimeError("set RH_API_KEY and RH_PRIVATE_KEY_B64 for --broker robinhood_api")
        self.symbol = cfg.symbol
        self.asset = cfg.symbol.split("-")[0]

    def _req(self, method: str, path: str, body: dict | None = None) -> dict:
        body_s = json.dumps(body) if body else ""
        ts = int(time.time())
        headers = {
            "x-api-key": self.api_key,
            "x-timestamp": str(ts),
            "x-signature": sign_request(self.private_key, self.api_key, ts, path, method, body_s),
            "Content-Type": "application/json",
        }
        req = urllib.request.Request(BASE + path, method=method, headers=headers,
                                     data=body_s.encode() if body_s else None)
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return json.loads(r.read().decode() or "{}")
        except urllib.error.HTTPError as e:
            raise RuntimeError(f"Robinhood {method} {path} -> {e.code}: {e.read().decode()[:500]}")

    def quote(self) -> Quote:
        d = self._req("GET", f"/api/v1/crypto/marketdata/best_bid_ask/?symbol={self.symbol}")
        r = d["results"][0]
        return Quote(bid=float(r["bid_inclusive_of_sell_spread"]),
                     ask=float(r["ask_inclusive_of_buy_spread"]), ts=time.time())

    def cash_usd(self) -> float:
        d = self._req("GET", "/api/v1/crypto/trading/accounts/")
        return float(d["buying_power"])

    def btc_qty(self) -> float:
        d = self._req("GET", f"/api/v1/crypto/trading/holdings/?asset_code={self.asset}")
        res = d.get("results", [])
        return float(res[0]["quantity_available_for_trading"]) if res else 0.0

    def _market(self, side: str, qty: float, quote: Quote) -> Fill:
        body = {
            "client_order_id": str(uuid.uuid4()),
            "side": side,
            "type": "market",
            "symbol": self.symbol,
            "market_order_config": {"asset_quantity": f"{qty:.8f}"},
        }
        raw = self._req("POST", "/api/v1/crypto/trading/orders/", body)
        px = float(raw.get("average_price") or (quote.ask if side == "buy" else quote.bid))
        return Fill(side, qty, px, raw)

    def buy(self, qty: float, quote: Quote) -> Fill:
        return self._market("buy", qty, quote)

    def sell(self, qty: float, quote: Quote) -> Fill:
        return self._market("sell", qty, quote)
