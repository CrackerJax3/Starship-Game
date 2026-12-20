"""Configuration: defaults < JSON file < environment variables (BTCSIG_<FIELD>)."""
from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field, fields


@dataclass
class Config:
    symbol: str = "BTC-USD"
    horizon_min: int = 15            # prediction horizon and decision cadence
    poll_seconds: float = 5.0        # how often stops / data / kill switch are checked

    # --- model ---
    train_bars: int = 10080          # 7 days of 1m bars in the rolling training window
    min_train_bars: int = 2000
    l2: float = 5.0                  # ridge penalty; noisy data -> keep it strong
    retrain_every: int = 4           # retrain every N decisions (4 x 15m = hourly)

    # --- decision ---
    entry_prob: float = 0.56         # min P(up) to open a long
    exit_prob: float = 0.47          # close a long when P(up) falls to this
    min_edge_bps: float = 3.0        # expected value after costs must beat this
    gate_window: int = 40            # recent confident calls used to judge the model
    gate_min_accuracy: float = 0.53  # stand down if recent hit rate is below this

    # --- costs ---
    assumed_spread_bps: float = 25.0  # per side; used for paper/backtest or if no quote
    max_spread_bps: float = 60.0      # no entries when the live spread is wider

    # --- risk ---
    max_position_pct: float = 0.20    # max fraction of equity in BTC
    risk_per_trade_pct: float = 0.005  # equity lost if the stop is hit
    kelly_fraction: float = 0.25
    stop_sigma_mult: float = 1.5       # stop  = entry - k * sigma_15m
    take_profit_sigma_mult: float = 2.5
    daily_loss_limit_pct: float = 0.02
    max_drawdown_pct: float = 0.08     # from peak; requires manual reset
    max_trades_per_day: int = 16
    cooldown_decisions_after_loss: int = 1
    max_data_age_s: float = 90.0
    max_divergence_bps: float = 50.0   # Robinhood vs reference consensus
    min_order_usd: float = 5.0
    max_capital_usd: float = 0.0       # >0 caps how much of the account the bot may use

    # --- infrastructure ---
    broker: str = "paper"             # paper | robinhood_api | robinhood_mcp
    live: bool = False                # must be true (and --live passed) to send real orders
    paper_starting_cash: float = 1000.0
    state_dir: str = "state"
    reference_venues: list = field(default_factory=lambda: ["coinbase", "kraken", "bitstamp"])

    # --- Robinhood MCP adapter (tool names depend on which MCP server you run) ---
    mcp_command: str = ""
    mcp_args: list = field(default_factory=list)
    mcp_tools: dict = field(default_factory=lambda: {
        "quote": "get_crypto_quote",
        "account": "get_crypto_account",
        "holdings": "get_crypto_holdings",
        "order": "place_crypto_order",
    })

    @classmethod
    def load(cls, path: str | None = None) -> "Config":
        cfg = cls()
        if path and os.path.exists(path):
            with open(path) as fh:
                data = json.load(fh)
            for k, v in data.items():
                if not hasattr(cfg, k):
                    raise ValueError(f"unknown config key: {k}")
                setattr(cfg, k, v)
        for f in fields(cls):
            env = os.environ.get(f"BTCSIG_{f.name.upper()}")
            if env is None:
                continue
            cur = getattr(cfg, f.name)
            if isinstance(cur, bool):
                setattr(cfg, f.name, env.lower() in ("1", "true", "yes"))
            elif isinstance(cur, (int, float)):
                setattr(cfg, f.name, type(cur)(env))
            elif isinstance(cur, (list, dict)):
                setattr(cfg, f.name, json.loads(env))
            else:
                setattr(cfg, f.name, env)
        return cfg

    def to_dict(self) -> dict:
        return asdict(self)
