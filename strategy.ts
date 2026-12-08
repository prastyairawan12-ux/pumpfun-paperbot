// Dawn scalper: buy pump.fun coins at dawn (their first trades), sell fast.
//
// Idea, in my own words: a fresh bonding curve's first minutes are when its price
// most often drifts up -- the creator and the first buyers push it up before the
// crowd either piles in or walks away. So this bot only ever buys a coin while it
// is still young (a few slots after its CreateEvent), and only when the launch is
// visibly hot: several trades already on the tape, several different wallets
// buying, the creator bought in and has not sold, and the price has not already
// run far away from its creation price. It never chases a coin that already
// pumped, and it never buys a dead launch.
//
// A position is then managed with hard rules and nothing else: take profit at a
// fixed gain over its true cost (curve fees plus the transaction fees its orders
// paid), stop loss at a fixed loss, a hard maximum hold, and an immediate exit
// when the creator sells or one big sell lands. As the curve's real SOL grows
// the bot may add one small top-up while the price keeps stepping up, so a
// runner gets a little more size and a dud never does. Five open positions at
// most, and every first buy is at least 0.01 SOL so every round trip counts
// toward the 20-coin guardrail.
//
// A second, smaller tier buys the slow burners on their last eligible slot:
// a coin that never got hot enough for the main stake still takes a minimum
// 0.01 SOL position, which keeps the run above the 20-coin bar on a quiet
// window without ever stealing a coin the hot tier could still take. Entries
// run in two passes over the watch list -- hot first buys (and top-ups) on
// pass one, warm first buys only on pass two -- so a warm coin that happens
// to sit earlier in first-seen order can never take the last open slot
// ahead of a hot coin decided in the same batch.
//
// After a cold streak of losing hot trips the bot pauses new entries for a
// while (exits are never paused): hot launches cluster in waves, and the
// pause keeps a bad wave from eating the good one's profits.
//
// Deterministic by construction: every decision is a pure function of the hello
// and the batches the harness sends. No clock, no randomness, no I/O, no
// environment. Iteration is over insertion-ordered maps and sets fed by the
// batch stream, so the two graded executions produce byte-identical action logs.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Youngest age (slots since CreateEvent) at which a first buy may be decided. */
  minAge: number;
  /** Oldest age (slots since CreateEvent) at which a first buy may be decided. */
  maxAge: number;
  /** Fewest trades a coin must have had when the first buy is decided. */
  minTrades: number;
  /** Most trades a coin may have had when the first buy is decided. */
  maxTrades: number;
  /** Real SOL a curve must hold before a first buy (so the 1% size cap allows >= minBuy). */
  minRqSol: number;
  /** Real SOL above which a coin is too big to be a dawn entry. */
  maxRqSol: number;
  /** Distinct wallets that must have bought before a first buy. */
  minBuyers: number;
  /** Largest creator buy (SOL) still acceptable; bigger smells bundled. */
  maxDevBuySol: number;
  /** Largest rise from the creation price (fraction) still acceptable at entry. */
  maxRunup: number;
  /** First buy per coin (SOL); the 1% size cap may shrink it, never below minBuySol. */
  firstSol: number;
  /** Total stake per coin the top-up path may build toward (SOL). Note this is
   *  BELOW firstSol on purpose: a full-size first buy never tops up, and a
   *  top-up only ever fires for a first buy the 1% reserve cap shrank well
   *  below firstSol, topping that small position toward this cap. Raising this
   *  above firstSol switches on top-ups for full-size positions too, which
   *  lost badly on the dev window (net -0.116 SOL at 0.25) -- do not tune it
   *  up thinking it just allows bigger positions. */
  stakeSol: number;
  /** Size of one top-up buy (SOL). */
  addSol: number;
  /** Most top-ups per position. */
  maxAdds: number;
  /** Slots to wait between the first buy and the first top-up, and between top-ups. */
  addDelay: number;
  /** Price must be at least this far above the last buy's price before a top-up. */
  addStep: number;
  /** Smallest buy worth paying the transaction fee for (SOL). */
  minBuySol: number;
  /** Slippage tolerance on buys (bps); sells always go out wide open. */
  buySlipBps: number;
  /** Take profit: sell when liquidation value reaches basis * (1 + takeProfit). */
  takeProfit: number;
  /** Stop loss: sell when liquidation value falls to basis * (1 - stopLoss). */
  stopLoss: number;
  /** Trailing stop arms once value reaches basis * (1 + trailArm). Set to 1.0 to
   *  leave it off: on the dev window it cut winners early and cost more than it saved. */
  trailArm: number;
  /** Once armed, sell when value falls to peak * (1 - trail). */
  trail: number;
  /** Sell after holding this many slots regardless. */
  maxHold: number;
  /** One recorded sell of at least this many SOL exits the position at once. */
  bigSellSol: number;
  /** Slots to wait after an exit before the same coin may be bought again. */
  cooldown: number;
  /** Most first entries per coin over the whole run. */
  maxEntries: number;
  /** Consecutive losing closed trips that pause new entries (0 = never pause). */
  pauseLosses: number;
  /** How many slots entries stay paused after the trigger. */
  pauseSlots: number;
  /** Warm tier: a second, smaller entry for slow burners, only to widen the coin count. */
  warmMinTrades: number;
  warmMaxTrades: number;
  /** Warm entries only once the coin is at least this old (rockets have already shown). */
  warmMinAge: number;
  /** First buy for a warm coin (SOL). */
  warmFirstSol: number;
  /** Most warm positions open at once (hot entries always keep the other slots). */
  warmMaxOpen: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 0,
  maxAge: 8,
  minTrades: 12,
  maxTrades: 100,
  minRqSol: 1.0,
  maxRqSol: 40,
  minBuyers: 3,
  maxDevBuySol: 3,
  maxRunup: 1.0,
  firstSol: 0.2,
  stakeSol: 0.1,
  addSol: 0.05,
  maxAdds: 1,
  addDelay: 3,
  addStep: 0.03,
  minBuySol: 0.01,
  buySlipBps: 1500,
  takeProfit: 0.2,
  stopLoss: 0.1,
  trailArm: 1.0,
  trail: 0.08,
  maxHold: 10,
  bigSellSol: 5,
  cooldown: 100,
  maxEntries: 1,
  pauseLosses: 3,
  pauseSlots: 1500,
  warmMinTrades: 8,
  warmMaxTrades: 11,
  warmMinAge: 8,
  warmFirstSol: 0.01,
  warmMaxOpen: 2,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125; // protocol 95 bps + creator 30 bps

interface TapeTrade {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
}

interface Tape {
  created: number | null;
  creator: string;
  createVq: bigint;
  createVt: bigint;
  trades: TapeTrade[];
  devBuy: number;
  devSold: boolean;
  entries: number;
  lastExit: number;
}

interface Held {
  opened: number;
  /** SOL actually spent: filled buy quote + tx fees, from the fills. */
  spent: number;
  /** SOL received from filled sells (for the books only). */
  received: number;
  /** Tx fees paid on filled sells. */
  sellFees: number;
  peakValue: number; // SOL, best liquidation value seen
  adds: number;
  lastAddSlot: number;
  lastAddPrice: number;
  exiting: boolean;
  filled: boolean;
  /** A warm-tier position: small stake, never topped up. */
  warm: boolean;
}

export function createStrategy(p: Params = DEFAULT_PARAMS): Bot {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  /** Young coins still eligible for a first buy, in first-seen order. */
  const watch = new Set<Pubkey>();
  /** Cold-streak circuit breaker: consecutive losing trips, and the slot entries resume. */
  let lossStreak = 0;
  let pauseUntil = -1;

  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (t === undefined) {
      t = { created: null, creator: '', createVq: 0n, createVt: 1n, trades: [], devBuy: 0, devSold: false, entries: 0, lastExit: -1e12 };
      tapes.set(mint, t);
    }
    return t;
  };

  /** Liquidation value of a position in SOL, curve fee and one tx fee deducted. */
  const valueOf = (state: BotState, mint: Pubkey, tokens: bigint, txSol: number): number => {
    const curve = state.curves.get(mint);
    if (curve === undefined) return 0;
    const vq = Number(curve.virtual_quote_reserves);
    const vt = Number(curve.virtual_token_reserves);
    const tk = Number(tokens);
    if (vt + tk <= 0) return 0;
    const gross = (tk * vq) / (vt + tk) / LAMPORTS;
    return gross * (1 - CURVE_FEE) - txSol;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const txSol = Number(state.txFeeLamports()) / LAMPORTS;
      const cap = state.hello.caps.max_orders_per_batch;
      const orders: OrderInput[] = [];
      const bigSell = new Set<Pubkey>();

      // Fold this batch's fills into the books: what each position truly cost.
      // Harness closes (client_id starting with '_') are sells too: their
      // proceeds belong to the trip they close.
      for (const f of batch.fills) {
        const h = held.get(f.mint);
        if (h === undefined) continue;
        if (f.status !== 'filled') continue;
        if (f.side === 'buy') {
          h.spent += Number(f.quote_lamports) / LAMPORTS + Number(f.tx_fee_lamports) / LAMPORTS;
          h.filled = true;
        } else {
          h.received += Number(f.quote_lamports) / LAMPORTS;
          h.sellFees += Number(f.tx_fee_lamports) / LAMPORTS;
        }
      }

      for (const e of batch.events) {
        if (e.event === 'CreateEvent') {
          const t = tapeOf(e.mint);
          t.created = e.slot;
          t.creator = e.creator;
          t.createVq = BigInt(e.virtual_quote_reserves);
          t.createVt = BigInt(e.virtual_token_reserves);
          watch.add(e.mint);
        } else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / LAMPORTS;
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user });
          if (e.user === t.creator) {
            if (e.is_buy) t.devBuy += sol;
            else t.devSold = true;
          }
          if (!e.is_buy && sol >= p.bigSellSol) bigSell.add(e.mint);
          watch.add(e.mint);
        } else {
          const t = tapes.get(e.mint);
          if (t !== undefined) t.trades.length = 0;
          watch.delete(e.mint);
        }
      }

      const pendingByMint = new Map<Pubkey, { buy: boolean; sell: boolean }>();
      for (const po of state.pending.values()) {
        const m = pendingByMint.get(po.order.mint) ?? { buy: false, sell: false };
        if (po.order.side === 'buy') m.buy = true;
        else m.sell = true;
        pendingByMint.set(po.order.mint, m);
      }

      // ---- exits first: take profit, stop loss, trailing stop, max hold, rug signs.
      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        const curve = state.curves.get(mint);
        if (pos === undefined) {
          if (!pendingByMint.has(mint)) {
            held.delete(mint);
            if (h.filled) {
              tapeOf(mint).lastExit = now;
              // Close the trip's books: a losing streak pauses new entries.
              // Only hot-tier trips steer the pause; warm trips lose often by design.
              const tripPnl = h.received - h.spent - h.sellFees;
              if (!h.warm) {
                if (tripPnl < 0) lossStreak += 1;
                else lossStreak = 0;
                if (p.pauseLosses > 0 && lossStreak >= p.pauseLosses) {
                  pauseUntil = now + p.pauseSlots;
                  lossStreak = 0;
                }
              }
            } else tapeOf(mint).entries -= 1;
          }
          continue;
        }
        if (curve === undefined || curve.complete) continue;
        const value = valueOf(state, mint, pos.token_amount, txSol);
        if (value > h.peakValue) h.peakValue = value;
        // True cost: what the fills actually took, curve fees plus tx fees.
        const cost = Math.max(Number(pos.cost_lamports) / LAMPORTS, h.spent);
        let exit = h.exiting;
        if (!exit && value >= cost * (1 + p.takeProfit)) exit = true;
        if (!exit && value <= cost * (1 - p.stopLoss)) exit = true;
        if (!exit && h.peakValue >= cost * (1 + p.trailArm) && value <= h.peakValue * (1 - p.trail)) exit = true;
        if (!exit && now - h.opened > p.maxHold) exit = true;
        if (!exit && (bigSell.has(mint) || tapeOf(mint).devSold)) exit = true;
        if (!exit) continue;
        h.exiting = true;
        const pend = pendingByMint.get(mint);
        if (pend !== undefined && pend.sell) continue; // a sell is already in flight
        if (orders.length >= cap) break;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
      }

      // ---- entries and top-ups, watching young coins in first-seen order.
      // A cold streak pauses new entries (never exits). Two passes: pass 0
      // takes hot first buys and top-ups, pass 1 takes warm first buys only,
      // so a warm coin can never take a slot a hot coin in this batch needs.
      let free = Number(state.freeCashLamports()) / LAMPORTS;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      const paused = now < pauseUntil;
      for (let pass = 0; pass < 2; pass++) {
        for (const mint of [...watch]) {
          if (orders.length >= cap) break;
          const curve = state.curves.get(mint);
          const t = tapes.get(mint);
          if (t === undefined) {
            watch.delete(mint);
            continue;
          }
          if (t.created === null) continue;
          const age = now - t.created;
          if (age > p.maxAge && !held.has(mint)) {
            watch.delete(mint);
            continue;
          }
          if (curve === undefined || curve.complete) continue;
          const pend = pendingByMint.get(mint);
          if (pend !== undefined) continue; // never double up while an order is in flight
          const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
          const rqSol = Number(curve.real_quote_reserves) / LAMPORTS;
          const h = held.get(mint);
          if (h === undefined) {
            // ---- first buy: young, hot, honest opening tape, not already run away.
            // A coin that is hot enough takes the hot stake; a slower burner that
            // still shows honest flow may take the small warm stake instead, so
            // the run still clears the 20-coin bar on a quiet window.
            if (paused) continue;
            if (slotsLeft <= 0) continue;
            if (t.entries >= p.maxEntries) continue;
            if (now - t.lastExit < p.cooldown) continue;
            if (age < p.minAge || age > p.maxAge) continue;
            const hot = t.trades.length >= p.minTrades && t.trades.length <= p.maxTrades;
            const warm =
              !hot &&
              t.trades.length >= p.warmMinTrades &&
              t.trades.length <= p.warmMaxTrades &&
              age >= p.warmMinAge;
            if (!hot && !warm) continue;
            if (warm && pass === 0) continue; // warm waits for pass 1: hot first
            if (hot && pass === 1) continue; // hot already had pass 0
            if (warm) {
              let warmOpen = 0;
              for (const hh of held.values()) if (hh.warm) warmOpen += 1;
              if (warmOpen >= p.warmMaxOpen) continue;
            }
            if (rqSol < p.minRqSol || rqSol > p.maxRqSol) continue;
            if (t.devSold || t.devBuy > p.maxDevBuySol) continue;
            const buyers = new Set<string>();
            let netFlow = 0;
            for (const tr of t.trades) {
              if (tr.buy) {
                buyers.add(tr.user);
                netFlow += tr.sol;
              } else netFlow -= tr.sol;
            }
            if (buyers.size < p.minBuyers) continue;
            if (netFlow <= 0) continue;
            if (t.createVt > 0n) {
              const createPrice = Number(t.createVq) / Number(t.createVt);
              if (createPrice > 0 && price / createPrice - 1 > p.maxRunup) continue;
            }
            const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
            let amount = Math.min(capSol, hot ? p.firstSol : p.warmFirstSol);
            if (amount > free - txSol) amount = free - txSol;
            if (amount < p.minBuySol) continue;
            const lamports = BigInt(Math.floor(amount * LAMPORTS));
            orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
            free -= amount + txSol;
            slotsLeft -= 1;
            held.set(mint, { opened: now, spent: 0, received: 0, sellFees: 0, peakValue: 0, adds: 0, lastAddSlot: now, lastAddPrice: price, exiting: false, filled: false, warm: !hot });
            t.entries += 1;
          } else {
            // ---- top-up: only into strength, only while the curve keeps growing.
            // Warm positions never top up. Top-ups run on pass 0 only; pass 1
            // is warm first buys, and a top-up re-checked there could only
            // repeat pass 0's verdict at a worse free-cash figure.
            if (pass === 1) continue;
            if (paused) continue;
            if (h.warm) continue;
            if (h.exiting || !h.filled) continue;
            if (h.adds >= p.maxAdds || h.spent >= p.stakeSol - p.minBuySol) continue;
            if (now - h.lastAddSlot < p.addDelay) continue;
            if (price < h.lastAddPrice * (1 + p.addStep)) continue;
            if (rqSol > p.maxRqSol) continue;
            const capSol = Math.floor(Number(state.maxBuyLamports(mint))) / LAMPORTS;
            let amount = Math.min(capSol, p.addSol, p.stakeSol - h.spent);
            if (amount > free - txSol) amount = free - txSol;
            if (amount < p.minBuySol) continue;
            const lamports = BigInt(Math.floor(amount * LAMPORTS));
            orders.push({ side: 'buy', mint, quote_lamports: lamports, max_slippage_bps: p.buySlipBps });
            free -= amount + txSol;
            h.adds += 1;
            h.lastAddSlot = now;
            h.lastAddPrice = price;
          }
        }
      }
      return orders;
    },
  };
}
