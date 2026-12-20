"""CLI: python -m btc_signal <command>"""
from __future__ import annotations

import argparse
import json
import logging
import os
import sys

from .config import Config


def main(argv=None):
    ap = argparse.ArgumentParser(prog="btc_signal")
    ap.add_argument("--config", default=os.environ.get("BTCSIG_CONFIG", "config.local.json"))
    sub = ap.add_subparsers(dest="cmd", required=True)

    d = sub.add_parser("download", help="save 1m reference candles to CSV")
    d.add_argument("--days", type=float, default=30)
    d.add_argument("--out", default="data/btc_1m.csv")

    b = sub.add_parser("backtest", help="walk-forward backtest")
    src = b.add_mutually_exclusive_group(required=True)
    src.add_argument("--csv")
    src.add_argument("--synthetic", action="store_true", help="synthetic data (plumbing check only)")
    b.add_argument("--spread-bps", type=float, nargs="+", help="per-side cost(s) to test")
    b.add_argument("--trades-out")

    r = sub.add_parser("run", help="run the trader (paper unless configured AND --live)")
    r.add_argument("--live", action="store_true")

    sub.add_parser("quote", help="compare Robinhood quote with the reference consensus")
    sub.add_parser("mcp-tools", help="list tools exposed by the configured Robinhood MCP server")
    sub.add_parser("reset-halt", help="clear a drawdown halt after you have reviewed it")
    sub.add_parser("show-config")

    a = ap.parse_args(argv)
    cfg = Config.load(a.config)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                        handlers=[logging.StreamHandler(sys.stdout)])

    if a.cmd == "show-config":
        print(json.dumps(cfg.to_dict(), indent=2))

    elif a.cmd == "download":
        from .feeds import fetch_candles_coinbase
        df = fetch_candles_coinbase(int(a.days * 1440))
        os.makedirs(os.path.dirname(a.out) or ".", exist_ok=True)
        df.to_csv(a.out)
        print(f"saved {len(df)} bars {df.index[0]} -> {df.index[-1]} to {a.out}")

    elif a.cmd == "backtest":
        from .backtest import run_backtest
        if a.synthetic:
            from .synthetic import make_bars
            df = make_bars(30_000)
            print("NOTE: synthetic data with a planted drift; results say nothing about real BTC.")
        else:
            from .feeds import load_csv
            df = load_csv(a.csv)
        for spread in (a.spread_bps or [cfg.assumed_spread_bps]):
            res = run_backtest(df, cfg, spread_bps_side=spread)
            print(json.dumps(res.stats, indent=2, default=str))
            if a.trades_out and len(res.trades):
                res.trades.to_csv(a.trades_out)

    elif a.cmd == "run":
        from .live import LiveTrader
        if cfg.state_dir:
            os.makedirs(cfg.state_dir, exist_ok=True)
            fh = logging.FileHandler(os.path.join(cfg.state_dir, "trader.log"))
            fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
            logging.getLogger().addHandler(fh)
        LiveTrader(cfg, live_flag=a.live).run()

    elif a.cmd == "quote":
        import numpy as np
        from . import feeds
        from .brokers import make_broker
        ref, venues = feeds.consensus_price(cfg.reference_venues)
        print("reference venues:", json.dumps(venues, indent=2))
        print(f"consensus: {ref}")
        broker = make_broker(cfg, reference_price_fn=lambda: ref)
        q = broker.quote()
        print(f"{cfg.broker}: bid {q.bid:.2f} ask {q.ask:.2f} spread {q.spread_bps:.1f}bps "
              f"divergence {(q.mid - ref) / ref * 1e4:+.1f}bps")
        df, _ = feeds.fetch_candles(1440)
        move = float(np.log(df['close']).diff(cfg.horizon_min).abs().median() * 1e4)
        print(f"median |15m move| over last day: {move:.1f}bps vs round-trip cost {q.spread_bps:.1f}bps")
        if q.spread_bps >= move:
            print("=> the spread is larger than a typical 15m move: expect the bot to mostly stay flat.")
        broker.close()

    elif a.cmd == "mcp-tools":
        from .brokers.robinhood_mcp import MCPClient
        if not cfg.mcp_command:
            sys.exit("set mcp_command / mcp_args in your config first")
        cl = MCPClient(cfg.mcp_command, cfg.mcp_args)
        for t in cl.list_tools():
            print(f"- {t.name}: {(t.description or '').strip()[:120]}")
            print(f"    input: {json.dumps(t.inputSchema.get('properties', {}))[:300]}")
        cl.close()

    elif a.cmd == "reset-halt":
        from .risk import RiskManager
        rm = RiskManager(cfg, cfg.state_dir)
        print(f"clearing halt: {rm.s.halted or '(none)'}")
        rm.reset_halt()
        rm.s.peak_equity = 0.0  # re-anchor drawdown to current equity
        rm.save()


if __name__ == "__main__":
    main()
