"""Live / paper loop: poll every few seconds, decide on each 15-minute boundary."""
from __future__ import annotations

import csv
import logging
import os
import time
from datetime import datetime, timedelta, timezone

import pandas as pd

from . import feeds
from .brokers import make_broker
from .model import decide
from .risk import RiskManager, position_size_usd
from .strategy import SignalEngine, is_decision_bar

log = logging.getLogger("btc_signal")


class LiveTrader:
    def __init__(self, cfg, live_flag: bool = False):
        if cfg.broker != "paper" and not (cfg.live and live_flag):
            raise SystemExit(
                f"Refusing to start broker {cfg.broker!r} without BOTH config live=true and --live. "
                "Run paper mode first.")
        self.cfg = cfg
        os.makedirs(cfg.state_dir, exist_ok=True)
        self.ref_price: float | None = None
        self.broker = make_broker(cfg, reference_price_fn=lambda: self.ref_price)
        self.risk = RiskManager(cfg, cfg.state_dir)
        self.engine = SignalEngine(cfg)
        self.df: pd.DataFrame | None = None
        self.last_candle_fetch = 0.0
        self.last_decided: pd.Timestamp | None = None
        self._cash = (None, 0.0)
        self.trade_log = os.path.join(cfg.state_dir, "trades.csv")
        self.decision_log = os.path.join(cfg.state_dir, "decisions.csv")

    # ---------- data ----------

    def bootstrap(self):
        minutes = self.cfg.train_bars + 600
        log.info("loading %d minutes of reference candles...", minutes)
        df, src = feeds.fetch_candles(minutes)
        self.df = feeds.drop_open_bar(df)
        log.info("loaded %d bars from %s (last %s)", len(self.df), src, self.df.index[-1])
        self.engine.seed_gate(self.df)
        log.info("accuracy gate seeded: %s over %d calls (gate %s)", self.engine.gate.accuracy,
                 len(self.engine.gate.results), "OPEN" if self.engine.gate.ok else "CLOSED")

    def refresh_candles(self, now: datetime):
        expected_last = pd.Timestamp(now).floor("1min") - pd.Timedelta(minutes=1)
        behind = self.df.index[-1] < expected_last
        if not behind and time.time() - self.last_candle_fetch < 30:
            return
        if behind and time.time() - self.last_candle_fetch < 3:
            return
        self.last_candle_fetch = time.time()
        try:
            new, _ = feeds.fetch_candles(30)
        except Exception as e:
            log.warning("candle refresh failed: %s", e)
            return
        new = feeds.drop_open_bar(new, now)
        df = pd.concat([self.df, new])
        df = df[~df.index.duplicated(keep="last")].sort_index()
        self.df = df.iloc[-(self.cfg.train_bars + 600):]

    # ---------- helpers ----------

    def _cash_usd(self) -> float:
        val, ts = self._cash
        if val is None or time.time() - ts > 30:
            val = self.broker.cash_usd()
            self._cash = (val, time.time())
        return val

    def _bot_equity(self, bid: float) -> float:
        """Cash plus only the BTC this bot bought; other BTC in the account is never counted or sold."""
        pos = self.risk.s.position
        eq = self._cash_usd() + (pos["qty"] * bid if pos else 0.0)
        if self.cfg.max_capital_usd > 0:
            eq = min(eq, self.cfg.max_capital_usd + (pos["qty"] * bid if pos else 0.0))
        return eq

    def _append(self, path: str, row: dict):
        new = not os.path.exists(path)
        with open(path, "a", newline="") as fh:
            w = csv.DictWriter(fh, fieldnames=list(row))
            if new:
                w.writeheader()
            w.writerow(row)

    def _sell_position(self, q, why: str, now: datetime):
        pos = self.risk.s.position
        qty = min(pos["qty"], self.broker.btc_qty())
        if qty <= 0:
            log.warning("position recorded but no BTC available; clearing record")
            self.risk.s.position = {}
            return
        fill = self.broker.sell(qty, q)
        self._cash = (None, 0.0)
        entry = pos["entry_price"]
        pnl = self.risk.on_close(fill.price)
        log.info("SELL %.8f @ %.2f (%s) pnl $%.2f", qty, fill.price, why, pnl)
        self._append(self.trade_log, {
            "time": now.isoformat(), "side": "sell", "qty": qty, "price": fill.price,
            "reason": why, "pnl": round(pnl, 4), "ret_bps": round((fill.price / entry - 1) * 1e4, 2)})

    # ---------- main step ----------

    def step(self, now: datetime | None = None):
        now = now or datetime.now(timezone.utc)
        c = self.cfg

        if self.risk.killed:
            if self.risk.s.position:
                log.warning("KILL file present: flattening")
                self.ref_price, _ = feeds.consensus_price(c.reference_venues)
                self._sell_position(self.broker.quote(), "kill_switch", now)
                self.risk.save()
            return "killed"

        self.refresh_candles(now)
        ref, venues = feeds.consensus_price(c.reference_venues)
        if ref is None:
            log.warning("no reference venue answered: %s", venues)
            return "no_data"
        self.ref_price = ref
        q = self.broker.quote()
        divergence_bps = (q.mid - ref) / ref * 1e4

        equity = self._bot_equity(q.bid)
        self.risk.on_equity(equity, now)

        # protective exits run on every poll, not just at decision time
        pos = self.risk.s.position
        if pos:
            if q.bid <= pos["stop"]:
                self._sell_position(q, "stop", now)
            elif q.bid >= pos["take_profit"]:
                self._sell_position(q, "take_profit", now)

        last = self.df.index[-1]
        data_age = (now - (last + pd.Timedelta(minutes=1)).to_pydatetime()).total_seconds()
        if is_decision_bar(last, c.horizon_min) and last != self.last_decided and data_age < c.max_data_age_s:
            self.last_decided = last
            self._decide(now, q, ref, divergence_bps, data_age, equity)

        self.risk.save()
        return "ok"

    def _decide(self, now, q, ref, divergence_bps, data_age, equity):
        c, eng = self.cfg, self.engine
        H = c.horizon_min
        F, Y, S = eng.prepare(self.df, H)
        i = len(self.df) - 1
        close = self.df["close"]
        eng.gate.resolve(self.df.index[i], lambda ts: float(close.loc[ts]) if ts in close.index else None)
        if not eng.maybe_fit(F, Y, i):
            log.info("not enough training data yet")
            return
        p = eng.prob(F, i)
        if p is None:
            log.info("features incomplete; skipping")
            return
        ts = self.df.index[i]
        eng.gate.record(ts, ts + pd.Timedelta(minutes=H), float(close.iloc[i]), p)
        self.risk.tick_decision()

        cost_side = max(q.spread_bps / 2, 0.0) / 1e4
        sigma = float(S[i])
        in_pos = bool(self.risk.s.position)
        d = decide(p, sigma, 2 * cost_side, in_pos, eng.gate.ok, c)
        outcome = d.action

        if d.action == "exit":
            self._sell_position(q, "signal", now)
        elif d.action == "enter":
            ok, why = self.risk.can_enter(data_age, q.spread_bps, divergence_bps)
            usd = position_size_usd(equity, p, sigma, cost_side, c) if ok else 0.0
            usd = min(usd, self._cash_usd() * 0.99)
            if not ok:
                outcome = f"vetoed: {why}"
            elif usd < c.min_order_usd:
                outcome = "vetoed: size below minimum"
            else:
                qty = round(usd / q.ask, 8)
                fill = self.broker.buy(qty, q)
                self._cash = (None, 0.0)
                self.risk.on_open(fill.price, qty, sigma, now)
                log.info("BUY %.8f @ %.2f ($%.2f) %s", qty, fill.price, qty * fill.price, d.reason)
                self._append(self.trade_log, {
                    "time": now.isoformat(), "side": "buy", "qty": qty, "price": fill.price,
                    "reason": d.reason, "pnl": "", "ret_bps": ""})

        log.info("decision %s | P(up)=%.3f EV=%.1fbps sigma15=%.1fbps spread=%.1fbps div=%.1fbps "
                 "gate=%s -> %s", ts, p, d.ev_bps, sigma * 1e4, q.spread_bps, divergence_bps,
                 eng.gate.accuracy, outcome)
        self._append(self.decision_log, {
            "time": now.isoformat(), "bar": ts.isoformat(), "ref": round(ref, 2),
            "bid": q.bid, "ask": q.ask, "prob_up": round(p, 4), "ev_bps": round(d.ev_bps, 2),
            "sigma15_bps": round(sigma * 1e4, 2), "spread_bps": round(q.spread_bps, 2),
            "divergence_bps": round(divergence_bps, 2), "gate_acc": eng.gate.accuracy,
            "equity": round(equity, 2), "action": outcome, "reason": d.reason})

    def run(self):
        self.bootstrap()
        log.info("running: broker=%s live=%s horizon=%dm", self.cfg.broker, self.cfg.live,
                 self.cfg.horizon_min)
        try:
            while True:
                t0 = time.time()
                try:
                    if self.step() == "killed" and not self.risk.s.position:
                        log.warning("kill switch active; exiting")
                        return
                except Exception as e:  # keep running; one bad poll must not kill risk monitoring
                    log.exception("step failed: %s", e)
                time.sleep(max(0.5, self.cfg.poll_seconds - (time.time() - t0)))
        finally:
            self.risk.save()
            self.broker.close()
