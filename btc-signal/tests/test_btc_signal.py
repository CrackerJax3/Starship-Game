import base64
import os
from dataclasses import replace
from datetime import datetime, timezone

import numpy as np
import pandas as pd
import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

from btc_signal.backtest import run_backtest
from btc_signal.brokers.base import Quote
from btc_signal.brokers.paper import PaperBroker
from btc_signal.brokers.robinhood_api import sign_request
from btc_signal.brokers.robinhood_mcp import _find, _num
from btc_signal.config import Config
from btc_signal.features import FEATURES, build_features
from btc_signal.model import AccuracyGate, decide, expected_value_bps
from btc_signal.risk import RiskManager, position_size_usd
from btc_signal.synthetic import make_bars


@pytest.fixture
def cfg(tmp_path):
    return replace(Config(), state_dir=str(tmp_path), train_bars=4000, min_train_bars=1500)


def test_features_are_causal():
    df = make_bars(3000)
    a = build_features(df.iloc[:2000])
    b = build_features(df)
    pd.testing.assert_frame_equal(a, b.iloc[:2000])  # appending the future changes nothing
    assert list(a.columns) == FEATURES
    assert a.iloc[200:].notna().all().all()


def test_pure_noise_gives_no_edge(cfg):
    """With no signal, out-of-sample accuracy must sit near 50% (no look-ahead leak)."""
    res = run_backtest(make_bars(20_000, seed=3, drift_scale=0.0), cfg, spread_bps_side=0)
    assert 46 < res.stats["model_accuracy_all_pct"] < 54


def test_learns_a_real_signal(cfg):
    df = make_bars(20_000, seed=11, drift_scale=0.0004, drift_persistence=0.998)
    res = run_backtest(df, cfg, spread_bps_side=1)
    assert res.stats["model_accuracy_all_pct"] > 56
    assert res.stats["trades"] > 0


def test_wide_spread_blocks_trading(cfg):
    df = make_bars(20_000, seed=11, drift_scale=0.0001)
    res = run_backtest(df, cfg, spread_bps_side=40)
    assert res.stats["trades"] == 0


def test_decide_rules(cfg):
    assert decide(0.60, 0.005, 0.0002, False, True, cfg).action == "enter"
    assert decide(0.60, 0.005, 0.0002, False, False, cfg).action == "flat"   # gate closed
    assert decide(0.60, 0.003, 0.0100, False, True, cfg).action == "flat"   # costs eat edge
    assert decide(0.50, 0.003, 0.0, False, True, cfg).action == "flat"
    assert decide(0.45, 0.003, 0.0, True, True, cfg).action == "exit"
    assert decide(0.52, 0.003, 0.0, True, True, cfg).action == "hold"
    assert expected_value_bps(0.5, 0.003, 0.001) == pytest.approx(-10)


def test_gate():
    g = AccuracyGate(window=20, min_accuracy=0.55, entry_prob=0.56)
    t = pd.Timestamp("2026-01-01", tz="UTC")
    for k in range(20):
        g.record(t, t + pd.Timedelta(minutes=k), 100.0, 0.6)
    g.resolve(t + pd.Timedelta(hours=1), lambda ts: 101.0)
    assert g.accuracy == 1.0 and g.ok
    g2 = AccuracyGate(window=20, min_accuracy=0.55, entry_prob=0.56)
    for k in range(20):
        g2.record(t, t + pd.Timedelta(minutes=k), 100.0, 0.6)
    g2.resolve(t + pd.Timedelta(hours=1), lambda ts: 99.0)
    assert not g2.ok


def test_sizing_caps(cfg):
    s = position_size_usd(10_000, 0.65, 0.002, 0.0002, cfg)
    assert 0 < s <= 10_000 * cfg.max_position_pct
    loss_at_stop = s * (cfg.stop_sigma_mult * 0.002 + 0.0004)
    assert loss_at_stop <= 10_000 * cfg.risk_per_trade_pct + 1e-6
    assert position_size_usd(10_000, 0.51, 0.002, 0.002, cfg) == 0.0  # no edge, no size


def test_risk_limits_and_persistence(cfg):
    rm = RiskManager(cfg, cfg.state_dir)
    d1 = datetime(2026, 1, 1, 10, tzinfo=timezone.utc)
    rm.on_equity(1000, d1)
    assert rm.can_enter(5, 10, 0)[0]
    assert not rm.can_enter(500, 10, 0)[0]           # stale
    assert not rm.can_enter(5, 500, 0)[0]            # wide spread
    assert not rm.can_enter(5, 10, 200)[0]           # venues disagree
    rm.on_equity(975, d1)                             # -2.5% on the day
    ok, why = rm.can_enter(5, 10, 0)
    assert not ok and "daily loss" in why
    rm.save()
    rm2 = RiskManager(cfg, cfg.state_dir)             # survives restart
    assert rm2.s.halted
    rm2.on_equity(975, datetime(2026, 1, 2, tzinfo=timezone.utc))
    assert rm2.can_enter(5, 10, 0)[0]                 # daily halt clears next day
    open(os.path.join(cfg.state_dir, "KILL"), "w").close()
    assert not rm2.can_enter(5, 10, 0)[0]


def test_drawdown_halt_needs_manual_reset(cfg):
    rm = RiskManager(cfg, None)
    rm.on_equity(1000, datetime(2026, 1, 1, tzinfo=timezone.utc))
    rm.on_equity(1000, datetime(2026, 1, 2, tzinfo=timezone.utc))
    rm.on_equity(910, datetime(2026, 1, 3, tzinfo=timezone.utc))
    rm.on_equity(910, datetime(2026, 1, 4, tzinfo=timezone.utc))
    assert "drawdown" in rm.s.halted


def test_paper_broker(cfg):
    b = PaperBroker(cfg, lambda: 50_000.0)
    q = b.quote()
    assert q.spread_bps == pytest.approx(2 * cfg.assumed_spread_bps, rel=1e-3)
    b.buy(0.01, q)
    assert b.btc_qty() == pytest.approx(0.01)
    b.sell(0.01, q)
    assert b.cash_usd() < cfg.paper_starting_cash  # paid the spread both ways
    assert PaperBroker(cfg, lambda: 1.0).cash_usd() == pytest.approx(b.cash_usd())  # persisted


def test_robinhood_signature_verifies():
    key = Ed25519PrivateKey.generate()
    seed = key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw,
                             serialization.NoEncryption())
    sig = sign_request(base64.b64encode(seed).decode(), "k", 1700000000,
                       "/api/v1/crypto/trading/orders/", "POST", '{"a":1}')
    key.public_key().verify(base64.b64decode(sig),
                            b'k1700000000/api/v1/crypto/trading/orders/POST{"a":1}')


def test_mcp_field_search():
    d = {"results": [{"symbol": "BTC-USD", "bid_inclusive_of_sell_spread": "99.5",
                      "ask_inclusive_of_buy_spread": "100.5"}]}
    assert _num(d, "bid_inclusive_of_sell_spread", "bid") == 99.5
    assert _find({"a": {"Buying_Power": "12"}}, "buying_power") == "12"


def test_live_step_paper(cfg, monkeypatch):
    """One full decision cycle against the paper broker with stubbed market data."""
    from btc_signal import feeds, live
    df = make_bars(6000, seed=11, drift_scale=0.0004, drift_persistence=0.998)
    cfg = replace(cfg, gate_min_accuracy=0.0, entry_prob=0.5, min_edge_bps=-1e9,
                  assumed_spread_bps=1.0)
    monkeypatch.setattr(feeds, "fetch_candles", lambda m: (df, "stub"))
    trader = live.LiveTrader(cfg)
    trader.df = df.iloc[:-1]
    last_decision = [t for t in trader.df.index if (t.minute + 1) % 15 == 0][-1]
    trader.df = trader.df.loc[:last_decision]
    now = (last_decision + pd.Timedelta(minutes=1, seconds=5)).to_pydatetime()
    price = float(trader.df["close"].iloc[-1])
    monkeypatch.setattr(feeds, "consensus_price", lambda v: (price, {"stub": price}))
    trader.last_candle_fetch = 1e18
    trader.engine.gate.results = [1] * 40
    assert trader.step(now) == "ok"
    assert trader.last_decided == last_decision
    assert os.path.exists(trader.decision_log)


def test_live_refuses_real_broker_without_flags(cfg):
    from btc_signal.live import LiveTrader
    with pytest.raises(SystemExit):
        LiveTrader(replace(cfg, broker="robinhood_api", live=True), live_flag=False)
