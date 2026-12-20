"""Synthetic 1m BTC-like bars for tests and offline demos. NOT market data."""
from __future__ import annotations

import numpy as np
import pandas as pd


def make_bars(n: int = 20_000, seed: int = 7, drift_persistence: float = 0.995,
              drift_scale: float = 0.00004, vol: float = 0.0007,
              start: str = "2026-01-01") -> pd.DataFrame:
    """Random walk plus a slowly wandering hidden drift (drift_scale=0 gives pure noise)."""
    rng = np.random.default_rng(seed)
    mu = np.zeros(n)
    shocks = rng.normal(0, drift_scale * np.sqrt(1 - drift_persistence ** 2), n)
    for t in range(1, n):
        mu[t] = drift_persistence * mu[t - 1] + shocks[t]
    r = mu + rng.normal(0, vol, n)
    close = 60_000 * np.exp(np.cumsum(r))
    open_ = np.r_[close[0], close[:-1]]
    wig = np.abs(rng.normal(0, vol * 0.6, (2, n)))
    high = np.maximum(open_, close) * (1 + wig[0])
    low = np.minimum(open_, close) * (1 - wig[1])
    volume = rng.lognormal(1.5, 0.6, n)
    idx = pd.date_range(start, periods=n, freq="1min", tz="UTC")
    return pd.DataFrame({"open": open_, "high": high, "low": low, "close": close,
                         "volume": volume}, index=idx)
