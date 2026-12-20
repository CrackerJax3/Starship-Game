"""Walk-forward backtest: retrains only on the past, pays the spread both ways, stops intrabar."""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from .model import decide
from .risk import RiskManager, position_size_usd
from .strategy import SignalEngine, is_decision_bar


@dataclass
class BacktestResult:
    trades: pd.DataFrame
    equity: pd.Series
    stats: dict = field(default_factory=dict)


def run_backtest(df: pd.DataFrame, cfg, spread_bps_side: float | None = None,
                 start_cash: float = 10_000.0) -> BacktestResult:
    H = cfg.horizon_min
    c = (spread_bps_side if spread_bps_side is not None else cfg.assumed_spread_bps) / 1e4
    eng = SignalEngine(cfg)
    risk = RiskManager(cfg, state_dir=None)
    F, Y, S = eng.prepare(df, H)
    o, h, l, cl = (df[k].to_numpy() for k in ("open", "high", "low", "close"))
    idx = df.index
    close_s = df["close"]
    price_at = lambda ts: float(close_s.loc[ts]) if ts in close_s.index else None

    cash, qty = start_cash, 0.0
    trades, eq = [], np.full(len(df), np.nan)
    preds = []  # (prob, outcome)
    entry = None

    def close_pos(i, px, why):
        nonlocal cash, qty, entry
        cash += qty * px
        pnl = risk.on_close(px)
        trades.append({**entry, "exit_time": idx[i], "exit": px, "reason": why, "pnl": pnl,
                       "ret_bps": (px / entry["entry"] - 1) * 1e4})
        qty, entry = 0.0, None

    for i in range(len(df)):
        if qty > 0:  # intrabar stop / take-profit; assume the stop is hit first if both
            pos = risk.s.position
            if l[i] <= pos["stop"]:
                close_pos(i, min(pos["stop"], o[i]) * (1 - c), "stop")
            elif h[i] >= pos["take_profit"]:
                close_pos(i, max(pos["take_profit"], o[i]) * (1 - c), "take_profit")

        equity = cash + qty * cl[i] * (1 - c)
        eq[i] = equity
        risk.on_equity(equity, idx[i].to_pydatetime())

        if not is_decision_bar(idx[i], H):
            continue
        eng.gate.resolve(idx[i], price_at)
        if not eng.maybe_fit(F, Y, i):
            continue
        p = eng.prob(F, i)
        if p is None or np.isnan(S[i]):
            continue
        if i + H < len(df):
            eng.gate.record(idx[i], idx[i + H], cl[i], p)
            if not np.isnan(Y[i]):
                preds.append((p, Y[i]))
        risk.tick_decision()

        d = decide(p, S[i], 2 * c, qty > 0, eng.gate.ok, cfg)
        if d.action == "exit":
            close_pos(i, cl[i] * (1 - c), "signal")
        elif d.action == "enter":
            ok, _ = risk.can_enter(0.0, 2 * c * 1e4, 0.0)
            usd = position_size_usd(equity, p, S[i], c, cfg) if ok else 0.0
            if usd > 0:
                px = cl[i] * (1 + c)
                qty = usd / px
                cash -= qty * px
                risk.on_open(px, qty, S[i], idx[i].to_pydatetime())
                entry = {"entry_time": idx[i], "entry": px, "qty": qty, "prob": p, "ev_bps": d.ev_bps}

    if qty > 0:
        close_pos(len(df) - 1, cl[-1] * (1 - c), "end")
        eq[-1] = cash

    equity = pd.Series(eq, index=idx).ffill().fillna(start_cash)
    tdf = pd.DataFrame(trades)
    return BacktestResult(tdf, equity, _stats(tdf, equity, preds, df, cfg, start_cash, c))


def _stats(tdf, equity, preds, df, cfg, start_cash, c) -> dict:
    peak = equity.cummax()
    s = {
        "bars": len(df),
        "days": round((df.index[-1] - df.index[0]).total_seconds() / 86400, 1),
        "spread_bps_per_side": c * 1e4,
        "final_equity": round(float(equity.iloc[-1]), 2),
        "total_return_pct": round((equity.iloc[-1] / start_cash - 1) * 100, 3),
        "buy_hold_return_pct": round((df["close"].iloc[-1] / df["close"].iloc[0] - 1) * 100, 3),
        "max_drawdown_pct": round(float(((equity - peak) / peak).min()) * 100, 3),
        "trades": int(len(tdf)),
    }
    if len(tdf):
        s.update({
            "win_rate_pct": round(float((tdf["pnl"] > 0).mean()) * 100, 1),
            "avg_trade_bps": round(float(tdf["ret_bps"].mean()), 2),
            "exits": tdf["reason"].value_counts().to_dict(),
        })
    if preds:
        p, y = np.array(preds).T
        s["model_accuracy_all_pct"] = round(float(((p > 0.5) == (y > 0.5)).mean()) * 100, 2)
        conf = p >= cfg.entry_prob
        if conf.any():
            s["model_hit_rate_when_bullish_pct"] = round(float(y[conf].mean()) * 100, 2)
            s["bullish_calls"] = int(conf.sum())
    r15 = np.log(df["close"]).diff(cfg.horizon_min).abs().median()
    s["median_abs_15m_move_bps"] = round(float(r15) * 1e4, 2)
    s["roundtrip_cost_bps"] = round(2 * c * 1e4, 2)
    return s
