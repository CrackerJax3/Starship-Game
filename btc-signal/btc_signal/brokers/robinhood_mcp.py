"""Talk to a Robinhood MCP server over stdio.

Different Robinhood MCP servers name their tools and fields differently, so tool names come
from config (`mcp_tools`) and responses are read with a tolerant field search. Run
`python -m btc_signal mcp-tools` first to list what your server offers, then set the mapping.
"""
from __future__ import annotations

import asyncio
import json
import threading
import time

from .base import Broker, Fill, Quote


def _find(obj, *names):
    """Depth-first search for the first key in `names` (case-insensitive)."""
    wanted = {n.lower() for n in names}
    stack = [obj]
    while stack:
        cur = stack.pop()
        if isinstance(cur, dict):
            for k, v in cur.items():
                if k.lower() in wanted and v not in (None, ""):
                    return v
            stack.extend(cur.values())
        elif isinstance(cur, list):
            stack.extend(cur)
    return None


def _num(obj, *names) -> float:
    v = _find(obj, *names)
    if v is None:
        raise KeyError(f"none of {names} in MCP response: {str(obj)[:300]}")
    return float(v)


def parse_tool_result(result) -> dict | list | str:
    sc = getattr(result, "structuredContent", None) or getattr(result, "structured_content", None)
    if sc:
        return sc
    texts = [c.text for c in getattr(result, "content", []) if getattr(c, "text", None)]
    joined = "\n".join(texts)
    try:
        return json.loads(joined)
    except (json.JSONDecodeError, TypeError):
        return joined


class MCPClient:
    """Keeps one stdio MCP session open on a background event loop."""

    def __init__(self, command: str, args: list[str]):
        from mcp import ClientSession, StdioServerParameters
        from mcp.client.stdio import stdio_client

        self._params = StdioServerParameters(command=command, args=list(args))
        self._stdio_client, self._ClientSession = stdio_client, ClientSession
        self.loop = asyncio.new_event_loop()
        self.ready = threading.Event()
        self.error: BaseException | None = None
        self.session = None
        self._stop: asyncio.Future | None = None
        threading.Thread(target=self.loop.run_forever, daemon=True).start()
        asyncio.run_coroutine_threadsafe(self._main(), self.loop)
        if not self.ready.wait(30):
            raise RuntimeError("MCP server did not start within 30s")
        if self.error:
            raise RuntimeError(f"MCP server failed: {self.error}")

    async def _main(self):
        try:
            async with self._stdio_client(self._params) as (r, w):
                async with self._ClientSession(r, w) as session:
                    await session.initialize()
                    self.session = session
                    self._stop = self.loop.create_future()
                    self.ready.set()
                    await self._stop
        except BaseException as e:  # surface startup errors to the caller
            self.error = e
            self.ready.set()

    def call(self, tool: str, args: dict | None = None, timeout: float = 20):
        fut = asyncio.run_coroutine_threadsafe(self.session.call_tool(tool, args or {}), self.loop)
        res = fut.result(timeout)
        if getattr(res, "isError", False) or getattr(res, "is_error", False):
            raise RuntimeError(f"MCP tool {tool} error: {parse_tool_result(res)}")
        return parse_tool_result(res)

    def list_tools(self):
        fut = asyncio.run_coroutine_threadsafe(self.session.list_tools(), self.loop)
        return fut.result(20).tools

    def close(self):
        if self._stop and not self._stop.done():
            self.loop.call_soon_threadsafe(self._stop.set_result, None)


class RobinhoodMCP(Broker):
    def __init__(self, cfg):
        if not cfg.mcp_command:
            raise RuntimeError("set mcp_command (and mcp_args) for --broker robinhood_mcp")
        self.cfg, self.t = cfg, cfg.mcp_tools
        self.client = MCPClient(cfg.mcp_command, cfg.mcp_args)

    def quote(self) -> Quote:
        d = self.client.call(self.t["quote"], {"symbol": self.cfg.symbol})
        bid = _num(d, "bid_inclusive_of_sell_spread", "bid_price", "bid")
        ask = _num(d, "ask_inclusive_of_buy_spread", "ask_price", "ask")
        return Quote(bid=bid, ask=ask, ts=time.time())

    def cash_usd(self) -> float:
        return _num(self.client.call(self.t["account"], {}),
                    "crypto_buying_power", "buying_power", "cash")

    def btc_qty(self) -> float:
        d = self.client.call(self.t["holdings"], {"asset_code": self.cfg.symbol.split("-")[0]})
        v = _find(d, "quantity_available_for_trading", "quantity", "total_quantity")
        return float(v) if v is not None else 0.0

    def _order(self, side: str, qty: float, quote: Quote) -> Fill:
        raw = self.client.call(self.t["order"], {
            "symbol": self.cfg.symbol, "side": side, "type": "market",
            "quantity": f"{qty:.8f}",
        })
        px = _find(raw, "average_price", "price")
        return Fill(side, qty, float(px) if px else (quote.ask if side == "buy" else quote.bid),
                    raw if isinstance(raw, dict) else {"raw": raw})

    def buy(self, qty: float, quote: Quote) -> Fill:
        return self._order("buy", qty, quote)

    def sell(self, qty: float, quote: Quote) -> Fill:
        return self._order("sell", qty, quote)

    def close(self):
        self.client.close()
