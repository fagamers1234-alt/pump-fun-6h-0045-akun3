# Pump.fun 6h Paper Sprint — Launch Scalper (Akun 3)

[![make.fun](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/fagamers1234-alt/pump-fun-6h-0045-akun3/rank.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/fagamers1234-alt/pump-fun-6h-0045-akun3/reward.svg)](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

A deterministic paper-trading bot for the [Pump.fun 6h Paper Sprint: Sharpest Trading Bot Wins](https://make.fun/c/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) on make.fun. It trades 10 SOL of paper money on a 6-hour Pump.fun replay; entries are ranked on Net PnL.

## Strategy

Most pump.fun coins die fast, but the first slots after a launch carry the
most signal. A launch is worth a small bet when it looks organic:

- the creator put in a modest amount of their own SOL (0.3–2.5 SOL in the
  create slot),
- at least 3 distinct non-creator wallets bought in the opening slots,
- the creator has not sold, and the curve already holds 1–100 SOL of real
  SOL.

The bet is 0.3 SOL per coin (still capped at 1% of the curve's real SOL
reserve per reply), decided within 2 slots of the CreateEvent. It takes
profit fast (+5%), cuts losers at -30%, never holds past 200 slots, and
leaves at once when the creator sells while it holds.

Everything is a pure function of the batches the harness feeds in: no clock,
no randomness, no I/O. Two runs on the same data produce the same orders.

## Layout

- `main.ts` — entrypoint; the grader runs `node /bot/main.ts`.
- `strategy.ts` — the strategy (entry filter, exits).
- `vendor/makefun-bot.ts` — the kit's TypeScript SDK shim, vendored byte
  for byte.

## Local backtest (dev window)

On the kit's dev window the bot scores about +0.93 SOL net PnL over 329
fills on 142 coins, max drawdown 1.05% — comfortably above the 20-coin
guardrail and the 50% max-drawdown guardrail. The kit's own grader
(`grade-local --driver process`) confirms it: Net PnL +0.9322 SOL,
max drawdown 1.05%, 329 fills, 142 coins. A small sweep around these
parameters (TP +7%, stake 0.4 SOL) found no better variant — the
parameters sit on a flat optimum.

## License

MIT — see [LICENSE](LICENSE).
