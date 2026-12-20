# btc-signal: 15-minute BTC decisions with hard risk limits

A bot that predicts whether BTC will be higher 15 minutes from now, and only buys
when the expected gain beats Robinhood's spread **and** its recent track record proves the model is
working. It trades **Robinhood crypto** through either the official Crypto Trading API or a
Robinhood MCP server. It reads its **reference chart** in parallel from Coinbase, Kraken and
Bitstamp.

> **Read this first.** Nothing here guarantees profit. Short-horizon BTC direction is close to a coin
> flip, and Robinhood's spread is often **larger than a typical 15-minute move**. On many days the
> correct, risk-reducing decision is to do nothing, and the bot is built to do exactly that.
> Run it in paper mode, backtest it on real data at your real spread, and only risk money you can lose.

## How a decision is made

Every 5 s the bot polls prices, checks stops, data freshness and the kill switch. On each
:00 / :15 / :30 / :45 boundary it makes one decision:

1. **Features** (from 1-minute reference candles, strictly causal):
   - momentum over 1/5/15/30/60 min
   - EMA gap and slope, plus the 15-bar regression slope and R² for trajectory and trend quality
   - RSI, Bollinger z-score, VWAP deviation, position in the recent range
   - volatility regime, volume surprise
   - time of day and weekend flag
2. **Model**: ridge logistic regression giving P(price up in 15 min). It retrains hourly on a
   rolling 7-day window, using only outcomes that were already known at decision time.
3. **Edge after costs**: EV = (2p − 1) · 0.8σ₁₅ − round-trip spread. The spread is the **live
   Robinhood bid/ask**, not an assumption.
4. **Accuracy gate**: the model's last 40 confident calls, scored out-of-sample. If their hit rate
   drops below 53%, the bot stops opening trades until it recovers. On startup the gate is
   seeded by replaying recent history.
5. **Enter** only if p ≥ 0.56, EV ≥ 3 bps, the gate is open and every risk check passes.
   **Exit** on stop (−1.5σ), take-profit (+2.5σ), or when p falls to 0.47.

Robinhood crypto can't be shorted, so a bearish call means *stay in cash*.

## Risk controls

| Control | Default |
|---|---|
| Position size | min of (0.5% equity at risk to the stop, ¼-Kelly, 20% of equity) |
| `max_capital_usd` | caps how much of the account the bot may use |
| Daily loss limit | −2%: no new entries until the next UTC day |
| Max drawdown | −8% from peak: halts until you run `reset-halt` |
| Trades per day | 16 |
| Cooldown | sits out 1 decision after a losing trade |
| Stale data | no entries if the last candle is older than 90 s |
| Spread | no entries if the Robinhood spread is wider than 60 bps |
| Venue divergence | no entries if Robinhood's mid is more than 50 bps from the reference consensus |
| Kill switch | `touch state/KILL`: sells the bot's position and exits |
| Your other BTC | never counted or sold; the bot only sells what it bought |

Risk state, positions and logs are kept in `state/`, so a restart doesn't reset the limits.

## Setup

```bash
cd btc-signal
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
cp config.example.json config.local.json      # edit as needed
python -m pytest -q tests
```

### 1. Measure your real cost, then backtest

```bash
python -m btc_signal download --days 60                 # Coinbase 1m candles -> data/btc_1m.csv
python -m btc_signal backtest --csv data/btc_1m.csv --spread-bps 5 15 25 40
```

Compare `avg_trade_bps`, `win_rate_pct`, `max_drawdown_pct` and `model_hit_rate_when_bullish_pct`
across spreads. If the results only look good at a spread smaller than Robinhood's, there is no
edge at Robinhood.

### 2. Paper trade (default)

```bash
python -m btc_signal run
```

Every decision goes to `state/decisions.csv` (P(up), EV, σ, spread, divergence, gate, action, reason),
trades go to `state/trades.csv`, and the log goes to `state/trader.log`. Let it run for at least a
couple of weeks.

### 3. Connect Robinhood

**Option A: official Robinhood Crypto Trading API (recommended).** Generate an Ed25519 key pair,
register the public key in Robinhood (Account → Crypto → API Trading), then put these in `.env`:

```
RH_API_KEY=...
RH_PRIVATE_KEY_B64=...      # base64 32-byte private key seed
```

Set `"broker": "robinhood_api"`. Check that it works without trading:
`python -m btc_signal quote`. This compares Robinhood's bid/ask with the reference consensus and
tells you whether the spread leaves any room for an edge.

**Option B: a Robinhood MCP server.** Set `mcp_command` / `mcp_args` to launch it, then run
`python -m btc_signal mcp-tools` to see its tool names. Map them in `mcp_tools`, and set
`"broker": "robinhood_mcp"`. Responses are parsed by searching for common field names
(`bid`, `ask`, `buying_power`, `quantity`, …). Run `quote` before anything else.

### 4. Live (only after the above)

Live orders need **both** `"live": true` in the config **and** the `--live` flag:

```bash
python -m btc_signal run --live
```

Start with a small `max_capital_usd`. To run it 24/7 on your server, use `btc-signal.service`.

## About "fastest internet / most accurate chart"

At a 15-minute horizon, being milliseconds faster doesn't create an edge. That race belongs to
co-located market makers. What matters here is **clean, consensus data** and **not paying more in
spread than you can expect to win**. The bot gets this by taking the median price across three
deep USD venues fetched in parallel, rejecting stale data, and refusing to trade when Robinhood's
price drifts away from the market. A VPS close to the exchanges (for example, US-East) is plenty.

## Layout

```
btc_signal/
  features.py   causal indicators          model.py     logistic model, EV, accuracy gate
  strategy.py   shared signal engine        risk.py      sizing + limits (persisted)
  backtest.py   walk-forward simulator      live.py      polling / decision loop
  feeds.py      parallel venue data         synthetic.py test data (not market data)
  brokers/      paper, robinhood_api (signed REST), robinhood_mcp (stdio MCP client)
```
