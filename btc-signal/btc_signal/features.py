"""Causal features on 1-minute OHLCV bars. Row t uses only data up to the close of bar t."""
from __future__ import annotations

import numpy as np
import pandas as pd

FEATURES = [
    "ret_1", "ret_5", "ret_15", "ret_30", "ret_60",   # momentum at several scales
    "ema_gap", "ema21_slope",                         # trend / trajectory
    "traj_slope", "traj_r2", "traj_signed",           # 15-bar regression: direction and quality
    "rsi", "boll_z", "vwap_dev", "range_pos",         # mean-reversion / stretch
    "vol_ratio", "volume_z",                          # regime / participation
    "tod_sin", "tod_cos", "weekend",                  # timing
]


def _ema(s: pd.Series, n: int) -> pd.Series:
    return s.ewm(span=n, adjust=False).mean()


def _rolling_linreg(y: np.ndarray, n: int) -> tuple[np.ndarray, np.ndarray]:
    """Slope and R^2 of y on 0..n-1 over each trailing window of n values."""
    slope = np.full(len(y), np.nan)
    r2 = np.full(len(y), np.nan)
    if len(y) < n:
        return slope, r2
    w = np.lib.stride_tricks.sliding_window_view(y, n)
    x = np.arange(n, dtype=float)
    xc = x - x.mean()
    yc = w - w.mean(axis=1, keepdims=True)
    sxy = yc @ xc
    sxx = (xc ** 2).sum()
    syy = (yc ** 2).sum(axis=1)
    b = sxy / sxx
    with np.errstate(invalid="ignore", divide="ignore"):
        rr = np.where(syy > 0, (sxy ** 2) / (sxx * syy), 0.0)
    slope[n - 1:] = b
    r2[n - 1:] = rr
    return slope, r2


def build_features(df: pd.DataFrame) -> pd.DataFrame:
    """df: UTC DatetimeIndex, columns open/high/low/close/volume, 1-minute bars."""
    c, h, l, v = df["close"], df["high"], df["low"], df["volume"]
    lc = np.log(c)
    r1 = lc.diff()
    vol60 = r1.rolling(60).std()
    vol15 = r1.rolling(15).std()

    f = pd.DataFrame(index=df.index)
    for n in (1, 5, 15, 30, 60):
        f[f"ret_{n}"] = (lc - lc.shift(n)) / (vol60 * np.sqrt(n))

    f["ema_gap"] = ((_ema(c, 9) - _ema(c, 21)) / c) / vol60
    e21 = np.log(_ema(c, 21))
    f["ema21_slope"] = (e21 - e21.shift(5)) / (vol60 * np.sqrt(5))

    slope, r2 = _rolling_linreg(lc.to_numpy(), 15)
    f["traj_slope"] = slope * 15 / (vol60.to_numpy() * np.sqrt(15))
    f["traj_r2"] = r2
    f["traj_signed"] = np.sign(slope) * r2

    d = c.diff()
    up = d.clip(lower=0).ewm(alpha=1 / 14, adjust=False).mean()
    dn = (-d.clip(upper=0)).ewm(alpha=1 / 14, adjust=False).mean()
    rsi = 100 - 100 / (1 + up / dn.replace(0, np.nan))
    f["rsi"] = (rsi.fillna(50) - 50) / 50

    f["boll_z"] = (c - c.rolling(20).mean()) / c.rolling(20).std()
    vwap = (c * v).rolling(60).sum() / v.rolling(60).sum()
    f["vwap_dev"] = np.log(c / vwap) / vol60
    hh, ll = h.rolling(5).max(), l.rolling(5).min()
    f["range_pos"] = ((c - ll) / (hh - ll)).fillna(0.5) * 2 - 1

    f["vol_ratio"] = np.log(vol15 / vol60)
    lv = np.log1p(v)
    f["volume_z"] = (lv - lv.rolling(60).mean()) / lv.rolling(60).std()

    idx = df.index
    hours = idx.hour + idx.minute / 60.0
    f["tod_sin"] = np.sin(2 * np.pi * hours / 24)
    f["tod_cos"] = np.cos(2 * np.pi * hours / 24)
    f["weekend"] = (idx.dayofweek >= 5).astype(float)

    f = f.replace([np.inf, -np.inf], np.nan).clip(-6, 6)
    return f[FEATURES]


def sigma_horizon(df: pd.DataFrame, horizon: int, lookback: int = 240) -> pd.Series:
    """Std-dev of log return over `horizon` minutes, as a fraction (0.002 = 20 bps)."""
    r1 = np.log(df["close"]).diff()
    return r1.rolling(lookback, min_periods=60).std() * np.sqrt(horizon)


def forward_up(df: pd.DataFrame, horizon: int) -> pd.Series:
    """1 if close[t+h] > close[t], NaN where the future is unknown."""
    lc = np.log(df["close"])
    fwd = lc.shift(-horizon) - lc
    return (fwd > 0).astype(float).where(fwd.notna())
