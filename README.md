# pumpfun-paperbot

[![Bounty](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/prastyairawan12-ux/pumpfun-paperbot/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![Reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/prastyairawan12-ux/pumpfun-paperbot/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A deterministic paper-trading bot for the [Pump.fun 6H Paper Bot Sprint](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) on make.fun. It trades 10 SOL of paper money on a 6-hour pump.fun bonding-curve replay (`agent-fun/replay/v2`), no shorts, no leverage, at most 5 open positions.

## Strategy: "Dawn scalper"

The only edge that survives the 2-slot latency is in a coin's first few slots, so the bot buys only the hottest launches: coins no more than 8 slots old with at least 12 trades on the tape, at least 3 distinct buyers, a creator who bought in and never sold, positive net buy flow, and a price run-up of at most 100% from creation. It buys `min(0.2 SOL, 1% of real reserve)` with a tight 1500 bps buy slippage — a buy whose price ran away during the latency is rejected, not filled. One 0.05 SOL top-up into strength. Exits are fast: +20% take-profit, −10% stop-loss, 10-slot max hold, creator sell, or a big sell. A cold-streak pause (3 straight losing hot trips) blocks new entries for 1500 slots. A small "warm" tier (0.01 SOL, only on a coin's last eligible slot, age 8, 8–11 trades) widens the coin count so the run clears the 20-mint guardrail on a quiet window; entries run in two passes so a warm coin can never take a hot coin's slot in the same batch.

Fully deterministic: every decision comes from the hello/batch state only — no randomness, no wall-clock, no network — so two runs produce byte-identical action logs.

## Dev-window results

Official `grade-local --driver process` on the dev window: **net +0.058912173 SOL** (233 fills, 109 coins, 109 round trips, win rate 0.294, max drawdown 0.01099). All guardrails met (109 coins with ≥ 0.01 SOL round trips, drawdown well under 50%). For comparison on the same window: hold-cash 0, equal-weight −0.019 SOL, pilot momentum −9.387 SOL, pilot reversion −4.016 SOL, pilot sniper −0.490 SOL.

## Run it

The grader runs `node /bot/main.ts` (Node 22.18+). To grade locally with the kit:

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot <repo> --driver process
```

`main.ts` wires the strategy in `strategy.ts` to the replay harness through `vendor/makefun-bot.ts`, the kit's SDK vendored byte for byte.
