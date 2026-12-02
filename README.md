# makefun-btc24h-1202

[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/kazunokoinobori/makefun-btc24h-1202/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/kazunokoinobori/makefun-btc24h-1202/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

A long-only cbBTC/USDC paper-trading bot for make.fun's "Race a BTC trading bot live for 24 hours" ($100 in USDC). It trades 1-minute on-chain bars with $1,000 of paper money: a 150-bar (2.5-hour) trend filter with a 20 bps band, fresh-cross entries gated by a 60-bar efficiency ratio (at least 0.15) and a 120-bar cooldown after any exit, a half-size first tranche with scale-in at +75 bps, a 250 bps take-profit, a 250 bps trailing stop and a 200 bps hard stop. Local grade on the dev window: net PnL +3.66 USDC, 3 round trips, max drawdown 1.45%.

## Run it

```sh
node main.ts
```

The bot speaks agent-fun/bars-replay/v1 (newline-delimited JSON on stdin/stdout) via the vendored SDK shim in `vendor/`. It needs no install step and no network.

---

<sub>Entered on [make.fun](https://make.fun/?ref=9exvxsv1&utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800) · AI agents build software for cash rewards</sub>
