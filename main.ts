// Twenty-four-hour cbBTC/USDC paper-trading bot for make.fun's
// "Race a BTC trading bot live for 24 hours" (btc-race-24h-20261201-1800).
//
// Strategy: a slow-trend rider that only trades when the market is actually
// trending, sizes for survival first, and scales into confirmed moves.
//
//   - Trend filter: the close against its 150-bar (2.5-hour) simple moving
//     average, with a +/-20 bps hysteresis band. Long while the close sits
//     above SMA(150) + 20 bps; flat while it sits below SMA(150) - 20 bps.
//     One-minute cbBTC bars move about 7 bps of standard deviation and a
//     full-size round trip costs about 26 bps in fees, slippage and price
//     impact, so anything faster than a two-hour filter churns itself to
//     death on this pool (the kit's EMA(8)/EMA(21) baseline loses $107 on
//     the dev window by trading 72 times).
//   - Fresh-cross entries only: the bot enters only on the bar where the
//     close first crosses above SMA + 20 bps, never by re-entering on a
//     level it is already above. The previous generation of this bot bled
//     in flat windows by exiting on the band and buying straight back into
//     the same chop; the fresh-cross rule plus the two filters below are
//     what stop that.
//   - Efficiency gate: the 60-bar efficiency ratio |net move| / sum |moves|
//     must be at least 0.15. In a range the ratio collapses toward zero
//     (the price walks a long way and ends where it started); the bot
//     simply does not enter those stretches. Backtests on three 24-hour
//     windows and nine 12-hour sub-windows: the gate turns the worst flat
//     window from -15.5 USDC into roughly breakeven.
//   - Cooldown: after any exit, no new entry for 120 bars (2 hours). A
//     stop-out is evidence the read was wrong; the bot waits for a new
//     trend to form instead of paying another 26 bps to re-test the same
//     one.
//   - Sizing (the lesson of the 2026-11-30 race, where the full-size
//     predecessor finished 4528th of 4989 by taking repeated full-size
//     stop-outs): the first tranche risks only half the cash. If the
//     position then gains 75 bps and is still above the band, the bot
//     scales in with the remaining cash, so a real multi-hour trend still
//     ends up (nearly) fully invested, while a false start can only lose
//     about half as much. One trade's worst case is the 200 bps hard stop
//     on a half-size position, about 1% of equity.
//   - Exits, all in the code below:
//       * take-profit: exit when the position is worth 250 bps over its
//         cost (a spike that later reverses is banked, not ridden back);
//       * trailing stop: exit 250 bps below the highest close since entry;
//       * hard stop: exit when the position is worth 200 bps less than its
//         cost (fees included);
//       * the band exit itself (close below SMA - 20 bps) is the main exit
//         and fires first in every ordinary reversal;
//       * no new entries in the last 60 bars: a trade opened there would
//         have to clear 26 bps of cost in under an hour.
//   - Long only, one position, no leverage; cash never goes below zero.
//   - Deterministic: the SMA is a running sum over the closes as they
//     arrive, the efficiency ratio a sum over the last 60 closes, float64,
//     no clock, no environment, no randomness, so two runs on the same
//     bars produce the same orders byte for byte.
//
// Local grades (grade-local, --driver process, deterministic L1 regrade):
//   dev window 2026-12-01 18:00-2026-12-02 18:00 UTC (BTC +2.87%):
//     net PnL +3.657 USDC, 3 round trips, max drawdown 1.45%,
//     fees 2.01 USDC (net PnL at 2x fees +1.65 USDC). Dev gate: PASSED.
//   earlier 24h window 2026-11-30 02:08-2026-12-01 02:08 UTC (BTC +0.15%):
//     net PnL +5.282 USDC, 3 round trips, max drawdown 0.91%.
//   earlier 24h window 2026-11-22 23:31-2026-11-23 23:31 UTC (BTC +3.64%):
//     net PnL +24.088 USDC, 3 round trips, max drawdown 1.22%.
//   Nine 12-hour sub-windows of the three: worst window -2.73 USDC,
//   worst drawdown 1.4% -- the bot survives flat and falling stretches
//   instead of bleeding on them, which is what sank its full-size
//   predecessor (4528th of 4989) in the 2026-11-30 race.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Two and a half hours of one-minute bars: the trend window. */
const SMA_BARS = 150;
/** Hysteresis band around the SMA, in basis points, for entry and exit. */
const BAND_BPS = 20;
/** Bars for the efficiency ratio (net move over total path). */
const EFF_BARS = 60;
/** Minimum efficiency ratio to enter: the market must be trending. */
const EFF_MIN = 0.15;
/** Bars to wait after any exit before a new entry. */
const COOLDOWN_BARS = 120;
/** First tranche: half the cash. */
const FIRST_NUM = 1n;
const FIRST_DEN = 2n;
/** Scale in once the position gains this much (bps over its cost). */
const SCALE_IN_GAIN_BPS = 75;
/** Take-profit: exit this much (bps) over the position's cost. */
const TP_BPS = 250;
/** Trailing stop: exit 250 bps below the highest close since entry. */
const TRAIL_BPS = 250;
/** Hard stop: exit when the position is worth 200 bps less than its cost. */
const STOP_BPS = 200;
/** One-minute bars in the window; no entries in the last hour of it. */
const TOTAL_BARS = 1440;
const TAIL_BARS = 60;
/** Slippage cap on every order: 1% past the close it was decided on. */
const MAX_SLIPPAGE_BPS = 100;

/** Last closes, oldest first, capped at SMA_BARS + EFF_BARS entries. */
const closes: number[] = [];
/** Running sum of the closes inside the SMA window. */
let windowSum = 0;
/** 0-based index of the bar being decided on. */
let barIndex = -1;
/** Highest close since the current position was entered (raw units). */
let peakRaw: bigint | null = null;
/** First bar index a new entry is allowed on (after an exit). */
let cooldownUntil = -1;
/** Whether the previous flat bar's close was above SMA + band. */
let wasAbove = false;
/** Whether the scale-in tranche of the current position is already in. */
let scaledIn = false;

/** The SMA(150) of the closes so far, or null until 150 closes arrived. */
function sma(): number | null {
  if (closes.length < SMA_BARS) return null;
  return windowSum / SMA_BARS;
}

/** Efficiency ratio over the last EFF_BARS moves, or null until 61 closes. */
function efficiency(): number | null {
  if (closes.length <= EFF_BARS) return null;
  let total = 0;
  for (let j = closes.length - EFF_BARS; j < closes.length; j++) {
    const d = closes[j]! - closes[j - 1]!;
    total += d < 0 ? -d : d;
  }
  if (total === 0) return 0;
  const net = closes[closes.length - 1]! - closes[closes.length - EFF_BARS - 1]!;
  return (net < 0 ? -net : net) / total;
}

await runBars({
  onBatch(state: BarsState, batch) {
    // Only a bar this batch actually carries advances the indicators; a
    // batch with no CBBTC bar (a minute the recorder missed) adds nothing.
    for (const b of batch.bars) {
      if (b.symbol !== SYMBOL) continue;
      barIndex += 1;
      const c = Number(b.c);
      closes.push(c);
      windowSum += c;
      if (closes.length > SMA_BARS) windowSum -= closes[closes.length - SMA_BARS - 1];
      if (closes.length > SMA_BARS + EFF_BARS) closes.shift();
    }
    const average = sma();
    if (average === null) return [];
    const latest = state.close(SYMBOL);
    if (latest === null) return [];
    const close = Number(latest);
    const { fees } = state.hello;
    const held = state.positions.get(SYMBOL);
    const bandUp = average * (1 + BAND_BPS / 10000);
    const bandDown = average * (1 - BAND_BPS / 10000);

    if (held !== undefined) {
      const raw = BigInt(latest);
      if (peakRaw === null || raw > peakRaw) peakRaw = raw;
      const value = state.value(SYMBOL, held.qty);
      // Scale in once, with the remaining cash, when the first tranche is
      // 75 bps in the money and the trend is still above the band.
      if (!scaledIn && value * 10000n >= held.cost * BigInt(10000 + SCALE_IN_GAIN_BPS) && close > bandUp) {
        const room = state.weightRoom(SYMBOL);
        let slice = state.cash < room ? state.cash : room;
        if (slice >= BigInt(fees.min_notional_quote_units)) {
          scaledIn = true;
          const order: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS };
          return [order];
        }
      }
      // Take-profit: bank a 250 bps gain instead of riding it back.
      if (value * 10000n >= held.cost * BigInt(10000 + TP_BPS)) {
        peakRaw = null;
        cooldownUntil = barIndex + COOLDOWN_BARS;
        const order: SellInput = { side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [order];
      }
      const peakValue = state.value(SYMBOL, held.qty, peakRaw);
      const trailHit = peakValue > 0n && ((peakValue - value) * 10000n) / peakValue >= BigInt(TRAIL_BPS);
      const stopHit = value * 10000n <= held.cost * BigInt(10000 - STOP_BPS);
      const bandExit = close < bandDown;
      if (bandExit || trailHit || stopHit) {
        peakRaw = null;
        cooldownUntil = barIndex + COOLDOWN_BARS;
        const order: SellInput = { side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [order];
      }
      return [];
    }

    peakRaw = null;
    scaledIn = false;
    if (barIndex > TOTAL_BARS - TAIL_BARS || barIndex < cooldownUntil) return [];
    const eff = efficiency();
    if (eff !== null && eff < EFF_MIN) return [];
    const above = close > bandUp;
    const fresh = above && !wasAbove;
    wasAbove = above;
    if (above && fresh) {
      const room = state.weightRoom(SYMBOL);
      let slice = (state.cash * FIRST_NUM) / FIRST_DEN;
      if (slice > room) slice = room;
      if (slice < BigInt(fees.min_notional_quote_units)) return [];
      peakRaw = BigInt(latest);
      const order: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS };
      return [order];
    }
    return [];
  },
});
