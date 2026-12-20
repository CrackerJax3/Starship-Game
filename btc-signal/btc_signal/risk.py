"""Position sizing and the hard limits that can veto any trade. State survives restarts."""
from __future__ import annotations

import json
import os
from dataclasses import asdict, dataclass, field
from datetime import datetime

from .model import E_ABS_NORMAL


def position_size_usd(equity: float, prob_up: float, sigma_frac: float,
                      cost_frac_side: float, cfg) -> float:
    """Smallest of: fixed-risk-to-stop, fractional Kelly, and the hard cap."""
    if equity <= 0 or sigma_frac <= 0:
        return 0.0
    stop_frac = cfg.stop_sigma_mult * sigma_frac + 2 * cost_frac_side
    by_risk = equity * cfg.risk_per_trade_pct / stop_frac
    edge = (2 * prob_up - 1) * E_ABS_NORMAL * sigma_frac - 2 * cost_frac_side
    by_kelly = equity * cfg.kelly_fraction * max(0.0, edge) / (sigma_frac ** 2)
    by_cap = equity * cfg.max_position_pct
    size = min(by_risk, by_kelly, by_cap)
    return size if size >= cfg.min_order_usd else 0.0


@dataclass
class RiskState:
    day: str = ""
    day_start_equity: float = 0.0
    peak_equity: float = 0.0
    trades_today: int = 0
    cooldown: int = 0                    # decisions left to sit out
    halted: str = ""                     # non-empty = no new entries until reset
    halted_day: str = ""                 # daily halts clear on a new day
    position: dict = field(default_factory=dict)  # entry_price, qty, stop, take_profit, opened


class RiskManager:
    def __init__(self, cfg, state_dir: str | None = None):
        self.cfg = cfg
        self.path = os.path.join(state_dir, "risk_state.json") if state_dir else None
        self.kill_path = os.path.join(state_dir, "KILL") if state_dir else None
        self.s = RiskState()
        if self.path and os.path.exists(self.path):
            with open(self.path) as fh:
                self.s = RiskState(**json.load(fh))

    def save(self):
        if not self.path:
            return
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        tmp = self.path + ".tmp"
        with open(tmp, "w") as fh:
            json.dump(asdict(self.s), fh, indent=2)
        os.replace(tmp, self.path)

    @property
    def killed(self) -> bool:
        return bool(self.kill_path and os.path.exists(self.kill_path))

    def on_equity(self, equity: float, now: datetime):
        day = now.strftime("%Y-%m-%d")
        if day != self.s.day:
            self.s.day, self.s.day_start_equity, self.s.trades_today = day, equity, 0
            if self.s.halted and self.s.halted_day:   # daily halts expire
                self.s.halted = self.s.halted_day = ""
        self.s.peak_equity = max(self.s.peak_equity, equity)
        if self.s.day_start_equity > 0:
            day_ret = equity / self.s.day_start_equity - 1
            if day_ret <= -self.cfg.daily_loss_limit_pct and not self.s.halted:
                self.s.halted, self.s.halted_day = f"daily loss {day_ret:.2%}", day
        if self.s.peak_equity > 0:
            dd = 1 - equity / self.s.peak_equity
            if dd >= self.cfg.max_drawdown_pct:
                self.s.halted, self.s.halted_day = f"drawdown {dd:.2%} from peak (manual reset)", ""

    def can_enter(self, data_age_s: float, spread_bps: float, divergence_bps: float) -> tuple[bool, str]:
        c = self.cfg
        checks = [
            (self.killed, "kill switch file present"),
            (bool(self.s.halted), f"halted: {self.s.halted}"),
            (self.s.trades_today >= c.max_trades_per_day, "max trades for today"),
            (self.s.cooldown > 0, f"cooldown ({self.s.cooldown} decisions)"),
            (data_age_s > c.max_data_age_s, f"stale data ({data_age_s:.0f}s)"),
            (spread_bps > c.max_spread_bps, f"spread {spread_bps:.1f}bps too wide"),
            (abs(divergence_bps) > c.max_divergence_bps,
             f"Robinhood vs reference divergence {divergence_bps:.1f}bps"),
        ]
        for bad, why in checks:
            if bad:
                return False, why
        return True, "ok"

    def tick_decision(self):
        if self.s.cooldown > 0:
            self.s.cooldown -= 1

    def on_open(self, entry_price: float, qty: float, sigma_frac: float, now: datetime):
        c = self.cfg
        self.s.trades_today += 1
        self.s.position = {
            "entry_price": entry_price, "qty": qty, "opened": now.isoformat(),
            "stop": entry_price * (1 - c.stop_sigma_mult * sigma_frac),
            "take_profit": entry_price * (1 + c.take_profit_sigma_mult * sigma_frac),
        }

    def on_close(self, exit_price: float) -> float:
        pos = self.s.position
        pnl = (exit_price - pos["entry_price"]) * pos["qty"] if pos else 0.0
        if pnl < 0:
            self.s.cooldown = self.cfg.cooldown_decisions_after_loss
        self.s.position = {}
        return pnl

    def reset_halt(self):
        self.s.halted = self.s.halted_day = ""
