"""Ridge-regularised logistic regression (IRLS) plus the edge/decision maths."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np

E_ABS_NORMAL = 0.7979  # E|Z| for a standard normal


def _sigmoid(z):
    return 1.0 / (1.0 + np.exp(-np.clip(z, -30, 30)))


class LogisticModel:
    def __init__(self, l2: float = 5.0):
        self.l2 = l2
        self.w: np.ndarray | None = None
        self.mu = self.sd = None

    def fit(self, X: np.ndarray, y: np.ndarray, iters: int = 30) -> "LogisticModel":
        self.mu = X.mean(axis=0)
        self.sd = X.std(axis=0) + 1e-9
        Z = np.c_[np.ones(len(X)), (X - self.mu) / self.sd]
        reg = np.full(Z.shape[1], self.l2)
        reg[0] = 0.0  # do not shrink the intercept
        w = np.zeros(Z.shape[1])
        for _ in range(iters):
            p = _sigmoid(Z @ w)
            g = Z.T @ (p - y) + reg * w
            H = (Z * (p * (1 - p))[:, None]).T @ Z + np.diag(reg) + 1e-8 * np.eye(len(w))
            step = np.linalg.solve(H, g)
            w -= step
            if np.abs(step).max() < 1e-7:
                break
        self.w = w
        return self

    def predict_proba(self, X: np.ndarray) -> np.ndarray:
        if self.w is None:
            raise RuntimeError("model not fitted")
        Z = np.c_[np.ones(len(X)), (X - self.mu) / self.sd]
        return _sigmoid(Z @ self.w)


@dataclass
class Decision:
    action: str          # enter | exit | hold | flat
    prob_up: float
    ev_bps: float        # expected value of a new long after round-trip costs
    reason: str


def expected_value_bps(prob_up: float, sigma_frac: float, roundtrip_cost_frac: float) -> float:
    """EV of a 1-horizon long, assuming symmetric move sizes: (2p-1)*E|move| - costs."""
    move = E_ABS_NORMAL * sigma_frac
    return ((2 * prob_up - 1) * move - roundtrip_cost_frac) * 1e4


def decide(prob_up: float, sigma_frac: float, roundtrip_cost_frac: float,
           in_position: bool, gate_ok: bool, cfg) -> Decision:
    ev = expected_value_bps(prob_up, sigma_frac, roundtrip_cost_frac)
    if in_position:
        if prob_up <= cfg.exit_prob:
            return Decision("exit", prob_up, ev, f"P(up) {prob_up:.3f} <= exit {cfg.exit_prob}")
        return Decision("hold", prob_up, ev, "signal still supportive")
    if not gate_ok:
        return Decision("flat", prob_up, ev, "model gate closed (recent accuracy too low)")
    if prob_up < cfg.entry_prob:
        return Decision("flat", prob_up, ev, f"P(up) {prob_up:.3f} < entry {cfg.entry_prob}")
    if ev < cfg.min_edge_bps:
        return Decision("flat", prob_up, ev, f"EV {ev:.1f}bps < {cfg.min_edge_bps}bps after costs")
    return Decision("enter", prob_up, ev, f"P(up) {prob_up:.3f}, EV {ev:.1f}bps")


class AccuracyGate:
    """Tracks out-of-sample confident calls; trading is allowed only while they keep working."""

    def __init__(self, window: int, min_accuracy: float, entry_prob: float):
        self.window, self.min_acc, self.entry_prob = window, min_accuracy, entry_prob
        self.pending: list[tuple] = []   # (resolve_time, price_at_call, prob)
        self.results: list[int] = []

    def record(self, t, resolve_t, price: float, prob: float):
        if prob >= self.entry_prob or prob <= 1 - self.entry_prob:
            self.pending.append((resolve_t, price, prob))

    def resolve(self, now, price_at):
        """price_at(ts) -> close price at that timestamp, or None if not yet available."""
        keep = []
        for rt, p0, prob in self.pending:
            if rt <= now:
                p1 = price_at(rt)
                if p1 is not None:
                    self.results.append(int((p1 > p0) == (prob > 0.5)))
                    continue
            keep.append((rt, p0, prob))
        self.pending = keep
        self.results = self.results[-self.window:]

    @property
    def accuracy(self) -> float | None:
        if len(self.results) < max(10, self.window // 2):
            return None
        return float(np.mean(self.results))

    @property
    def ok(self) -> bool:
        acc = self.accuracy
        return acc is not None and acc >= self.min_acc
