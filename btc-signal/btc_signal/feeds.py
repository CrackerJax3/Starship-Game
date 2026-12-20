"""Reference market data, pulled in parallel from deep USD spot venues.

Candles come from Coinbase Exchange (falling back to Kraken). The live price is the median of
every venue that answered, so one bad print or a lagging venue cannot steer a decision.
"""
from __future__ import annotations

import json
import statistics
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import pandas as pd

UA = {"User-Agent": "btc-signal/0.1", "Accept": "application/json"}


def _get(url: str, timeout: float = 5.0):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


# ---------- live prices ----------

def price_coinbase() -> float:
    return float(_get("https://api.exchange.coinbase.com/products/BTC-USD/ticker")["price"])


def price_kraken() -> float:
    res = _get("https://api.kraken.com/0/public/Ticker?pair=XBTUSD")["result"]
    return float(next(iter(res.values()))["c"][0])


def price_bitstamp() -> float:
    return float(_get("https://www.bitstamp.net/api/v2/ticker/btcusd/")["last"])


VENUES = {"coinbase": price_coinbase, "kraken": price_kraken, "bitstamp": price_bitstamp}


def consensus_price(venues: list[str]) -> tuple[float | None, dict]:
    """Median of venues that answered, plus each venue's quote (or error)."""
    quotes: dict = {}
    with ThreadPoolExecutor(max_workers=len(venues)) as ex:
        futs = {v: ex.submit(VENUES[v]) for v in venues}
        for v, fut in futs.items():
            try:
                quotes[v] = fut.result(timeout=6)
            except Exception as e:  # one venue failing is normal; all failing is not
                quotes[v] = f"error: {e}"
    good = [q for q in quotes.values() if isinstance(q, float)]
    return (statistics.median(good) if good else None), quotes


# ---------- 1-minute candles ----------

def _coinbase_candles(start: datetime, end: datetime) -> list[list]:
    url = ("https://api.exchange.coinbase.com/products/BTC-USD/candles?granularity=60"
           f"&start={start.isoformat()}&end={end.isoformat()}")
    return _get(url, timeout=10)  # [time, low, high, open, close, volume], newest first


def fetch_candles_coinbase(minutes: int, end: datetime | None = None) -> pd.DataFrame:
    end = end or datetime.now(timezone.utc)
    start = end - timedelta(minutes=minutes)
    rows, cur = [], start
    while cur < end:
        nxt = min(cur + timedelta(minutes=300), end)   # 300 candles per request max
        for attempt in range(4):
            try:
                rows.extend(_coinbase_candles(cur, nxt))
                break
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(1.5 * (attempt + 1))
        cur = nxt
        time.sleep(0.12)  # stay under the public rate limit
    df = pd.DataFrame(rows, columns=["time", "low", "high", "open", "close", "volume"])
    return _finish(df)


def fetch_candles_kraken(minutes: int) -> pd.DataFrame:
    # Kraken serves at most the last 720 one-minute candles.
    since = int(time.time()) - minutes * 60
    res = _get(f"https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1&since={since}")["result"]
    data = next(v for k, v in res.items() if k != "last")
    df = pd.DataFrame(data, columns=["time", "open", "high", "low", "close", "vwap", "volume", "count"])
    return _finish(df.drop(columns=["vwap", "count"]))


def _finish(df: pd.DataFrame) -> pd.DataFrame:
    df = df.astype({c: float for c in ["open", "high", "low", "close", "volume"]})
    df.index = pd.to_datetime(df.pop("time").astype(int), unit="s", utc=True)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    return df[["open", "high", "low", "close", "volume"]]


def fetch_candles(minutes: int) -> tuple[pd.DataFrame, str]:
    try:
        return fetch_candles_coinbase(minutes), "coinbase"
    except Exception:
        return fetch_candles_kraken(min(minutes, 720)), "kraken"


def drop_open_bar(df: pd.DataFrame, now: datetime | None = None) -> pd.DataFrame:
    """Keep only fully closed 1m bars (the current minute is still forming)."""
    now = now or datetime.now(timezone.utc)
    cutoff = pd.Timestamp(now).floor("1min")
    return df[df.index < cutoff]


def load_csv(path: str) -> pd.DataFrame:
    df = pd.read_csv(path, index_col=0, parse_dates=True)
    if df.index.tz is None:
        df.index = df.index.tz_localize("UTC")
    return df[["open", "high", "low", "close", "volume"]].astype(float)
