# Pump.fun 6h Paper Sprint — Launch Scalper (Akun 3)

Autonomous paper-trading bot for the `pumpfun-replay` template
(`pumpfun-forward-6h`, ranked by net PnL). Node 22, zero dependencies.

## Idea

In the pump.fun replay, almost every coin dies young, but the first slots
after a launch carry the sharpest signal. This bot only bets small on
launches that look organic, then exits fast.

Entry (all must pass): the creator put 0.3–2.5 SOL of their own in the
create slot; at least 3 distinct wallets besides the creator have bought;
the creator has never sold; the curve's real SOL reserve is 1–100; the
decision is made at most 2 slots after the CreateEvent. One position of
0.3 SOL per coin (still capped at 1% of real reserve per reply).

Exit: take-profit +5%, stop-loss −30%, a 200-slot hold limit, or the
creator selling while the position is held.

## Run

```sh
node main.ts   # the grader runs exactly this
```

## Files

- `main.ts` — entrypoint
- `strategy.ts` — the strategy (all logic, all parameters)
- `vendor/makefun-bot.ts` — the kit's SDK shim, vendored byte for byte
