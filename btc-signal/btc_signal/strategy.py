"""Signal engine shared by the backtester and the live loop."""
from __future__ import annotations

import numpy as np
import pandas as pd

from .features import build_features, forward_up, sigma_horizon
from .model import AccuracyGate, LogisticModel


def is_decision_bar(ts: pd.Timestamp, horizon: int) -> bool:
    """True for the 1m bar that closes on a horizon boundary (:00 :15 :30 :45 for 15m)."""
    return (ts.minute + 1) % horizon == 0


class SignalEngine:
    def __init__(self, cfg):
        self.cfg = cfg
        self.model: LogisticModel | None = None
        self.since_fit = 10 ** 9
        self.gate = AccuracyGate(cfg.gate_window, cfg.gate_min_accuracy, cfg.entry_prob)

    @staticmethod
    def prepare(df: pd.DataFrame, horizon: int):
        F = build_features(df).to_numpy()
        Y = forward_up(df, horizon).to_numpy()
        S = sigma_horizon(df, horizon).to_numpy()
        return F, Y, S

    def maybe_fit(self, F: np.ndarray, Y: np.ndarray, i: int) -> bool:
        """Fit on rows whose 15m outcome was already known at bar i (no look-ahead)."""
        c = self.cfg
        if self.model is not None and self.since_fit < c.retrain_every:
            self.since_fit += 1
            return True
        hi = i - c.horizon_min + 1
        lo = max(0, hi - c.train_bars)
        if hi <= lo:
            return self.model is not None
        X, y = F[lo:hi], Y[lo:hi]
        m = ~np.isnan(X).any(axis=1) & ~np.isnan(y)
        if m.sum() < c.min_train_bars:
            return self.model is not None
        self.model = LogisticModel(c.l2).fit(X[m], y[m])
        self.since_fit = 1
        return True

    def prob(self, F: np.ndarray, i: int) -> float | None:
        x = F[i]
        if self.model is None or np.isnan(x).any():
            return None
        return float(self.model.predict_proba(x[None, :])[0])

    def seed_gate(self, df: pd.DataFrame, lookback_decisions: int = 200):
        """Replay recent history out-of-sample so the accuracy gate starts with real evidence."""
        H = self.cfg.horizon_min
        F, Y, _ = self.prepare(df, H)
        close = df["close"]
        idx = df.index
        dec = [i for i in range(len(df) - H) if is_decision_bar(idx[i], H)]
        for i in dec[-lookback_decisions:]:
            if not self.maybe_fit(F, Y, i):
                continue
            p = self.prob(F, i)
            if p is None:
                continue
            self.gate.record(idx[i], idx[i + H], float(close.iloc[i]), p)
        self.gate.resolve(idx[-1], lambda ts: float(close.loc[ts]) if ts in close.index else None)
        self.since_fit = 10 ** 9  # force a fresh fit on the newest data
