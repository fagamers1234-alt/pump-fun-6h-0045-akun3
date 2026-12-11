// Akun 3 launch scalper — Pump.fun 6h Paper Sprint, screening 00:45 WIB 12 Des 2026.
//
// Ide: di replay pump.fun, nyaris semua koin mati muda, tapi slot-slot
// pertama setelah sebuah launch menyimpan sinyal paling tajam. Bot ini
// hanya bertaruh kecil pada launch yang tampak organik, lalu keluar cepat.
//
// Angka awal diadopsi dari entry Akun 3 sebelumnya pada dev window yang
// sama (dataset identik): TP +5%, SL -30%, tahan maks 200 slot, 0,3 SOL
// per koin, masuk usia <= 2 slot, creator setor 0,3-2,5 SOL, minimal 3
// pembeli non-creator, cadangan real 1-100 SOL — entry itu mencetak
// +0,94 SOL di grade-local. Dari titik itu dilakukan sweep kecil untuk
// melihat apakah ada varian yang lebih kuat pada window ini.
//
// Dua varian lain yang sempat diuji di repo ini mencetak negatif di
// grade-local (organic-flow -0,33 SOL; launch snipe v18 -0,22 SOL),
// jadi pendekatan launch scalper inilah yang dipakai.
//
// Deterministik: tidak ada jam, tidak ada acak, tidak ada I/O. Semua
// keputusan hanya fungsi dari batch yang masuk; iterasi hanya pada map
// yang menjaga urutan sisipan, sehingga dua run pada data yang sama
// mengeluarkan order yang sama persis.

import {
  BPS,
  type Batch,
  type BotState,
  type OrderInput,
  type Pubkey,
} from './vendor/makefun-bot.ts';

export interface Params {
  /** Usia termuda (slot sejak CreateEvent) saat koin boleh dibeli. */
  minAge: number;
  /** Usia tertua saat pembelian pertama masih boleh diputuskan. */
  maxAge: number;
  /** SOL yang ditargetkan per koin (tiap balasan tetap dibatasi 1% cadangan real). */
  stakeSol: number;
  /** Pembelian tunggal terkecil yang masih layak membayar biaya tx (SOL). */
  minBuySol: number;
  /** Jendela cadangan real SOL saat keputusan diambil. */
  minRealSol: number;
  maxRealSol: number;
  /** Pembelian creator sendiri di slot create (SOL): jendela. */
  minDevBuySol: number;
  maxDevBuySol: number;
  /** Pembeli berbeda selain creator sebelum masuk, paling banyak. */
  maxBuyers: number;
  /** Pembeli berbeda selain creator sebelum masuk, paling sedikit. */
  minBuyers: number;
  /** Lamport dijual pihak lain / lamport dibeli, dalam bps, paling banyak. */
  maxSellRatioBps: number;
  /** Keluar saat posisi bernilai sekian di atas biayanya (bps). */
  takeProfitBps: number;
  /** Keluar saat posisi bernilai sekian di bawah biayanya (bps). */
  stopLossBps: number;
  /** Keluar setelah memegang selama sekian slot. */
  maxHoldSlots: number;
  /** Keluar saat creator menjual selagi posisi dipegang. */
  exitOnDevSell: boolean;
  /** Lewati koin yang creatornya sudah menjual sebelum masuk. */
  skipDevSold: boolean;
  /** Slippage yang diizinkan untuk pembelian (bps). */
  buySlippageBps: number;
}

export const DEFAULT_PARAMS: Params = {
  minAge: 0,
  maxAge: 2,
  stakeSol: 0.3,
  minBuySol: 0.005,
  minRealSol: 1.0,
  maxRealSol: 100,
  minDevBuySol: 0.3,
  maxDevBuySol: 2.5,
  maxBuyers: 100,
  minBuyers: 3,
  maxSellRatioBps: 10_000,
  takeProfitBps: 500,
  stopLossBps: 3000,
  maxHoldSlots: 200,
  exitOnDevSell: true,
  skipDevSold: true,
  buySlippageBps: 10_000,
};

const LAMPORTS_PER_SOL = 1_000_000_000n;
/** Biaya kurva saat menjual: protokol 95 bps + creator 30 bps. */
const SELL_FEE_BPS = 125n;

const toLamports = (sol: number): bigint => BigInt(Math.round(sol * 1e9));

/** Hasil menjual `tokens` pada cadangan (vq, vt), setelah biaya kurva. */
function sellQuote(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const gross = (tokens * vq) / (vt + tokens);
  return gross - (gross * SELL_FEE_BPS + BPS - 1n) / BPS;
}

/** Catatan satu launch yang sedang diawasi. */
interface Watched {
  createdAt: number;
  creator: Pubkey;
  devBuy: bigint;
  buyers: Set<Pubkey>;
  bought: bigint;
  soldOthers: bigint;
  devSold: boolean;
  /** true = jangan pernah beli lagi (sudah keluar / gugur / selesai). */
  done: boolean;
}

/** Catatan satu posisi yang sedang dipegang. */
interface Held {
  openedAt: number;
  /** Biaya tx yang sudah dibayar untuk order posisi ini. */
  txPaid: bigint;
  /** Nilai jual terbaik yang pernah terlihat (lamport, setelah biaya kurva). */
  best: bigint;
}

export function createStrategy(p: Params = DEFAULT_PARAMS) {
  const watched = new Map<Pubkey, Watched>();
  const held = new Map<Pubkey, Held>();
  const leaving = new Set<Pubkey>();

  const target = toLamports(p.stakeSol);
  const floor = toLamports(p.minBuySol);
  const realLo = toLamports(p.minRealSol);
  const realHi = toLamports(p.maxRealSol);
  const devLo = toLamports(p.minDevBuySol);
  const devHi = toLamports(p.maxDevBuySol);

  const hasPending = (state: BotState, mint: Pubkey, side: 'buy' | 'sell'): boolean => {
    for (const pend of state.pending.values()) {
      if (pend.order.mint === mint && pend.order.side === side) return true;
    }
    return false;
  };

  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      // Serap event batch ini ke catatan tiap launch.
      for (const ev of batch.events) {
        if (ev.event === 'CreateEvent') {
          watched.set(ev.mint, {
            createdAt: ev.slot,
            creator: ev.creator,
            devBuy: 0n,
            buyers: new Set(),
            bought: 0n,
            soldOthers: 0n,
            devSold: false,
            done: false,
          });
        } else if (ev.event === 'TradeEvent') {
          const rec = watched.get(ev.mint);
          if (rec === undefined) continue;
          const size = BigInt(ev.sol_amount);
          const byCreator = ev.user === rec.creator;
          if (ev.is_buy) {
            rec.bought += size;
            if (byCreator && ev.slot === rec.createdAt) rec.devBuy += size;
            else if (!byCreator) rec.buyers.add(ev.user);
          } else if (byCreator) {
            rec.devSold = true;
          } else {
            rec.soldOthers += size;
          }
        } else {
          const rec = watched.get(ev.mint);
          if (rec !== undefined) rec.done = true;
        }
      }

      const orders: OrderInput[] = [];
      const perReply = state.hello.caps.max_orders_per_batch;
      const txFee = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const mark of batch.marks) {
        marks.set(mark.mint, {
          vq: BigInt(mark.virtual_quote_reserves),
          vt: BigInt(mark.virtual_token_reserves),
        });
      }

      // Lacak fill: pembelian terisi membuka catatan posisi; penutupan
      // harness (client_id berawalan '_') menghapusnya.
      for (const fill of batch.fills) {
        if (fill.client_id.startsWith('_')) {
          held.delete(fill.mint);
          leaving.delete(fill.mint);
          continue;
        }
        const h = held.get(fill.mint);
        if (fill.status !== 'rejected' && h !== undefined) {
          h.txPaid += BigInt(fill.tx_fee_lamports);
        }
        if (fill.side === 'buy' && fill.status === 'filled' && h === undefined) {
          held.set(fill.mint, {
            openedAt: fill.slot,
            txPaid: BigInt(fill.tx_fee_lamports),
            best: 0n,
          });
        }
      }
      for (const mint of [...leaving]) {
        if (!hasPending(state, mint, 'sell')) leaving.delete(mint);
      }
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !leaving.has(mint) && !hasPending(state, mint, 'buy')) {
          held.delete(mint);
        }
      }

      // Pintu keluar dulu: take profit, stop loss, batas waktu, creator dump.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= perReply) break;
        if (leaving.has(mint)) continue;
        const rec = watched.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { openedAt: state.slot, txPaid: txFee, best: 0n };
          held.set(mint, h);
        }
        let quote = marks.get(mint);
        if (quote === undefined) {
          const curve = state.curves.get(mint);
          if (curve === undefined) continue;
          quote = { vq: curve.virtual_quote_reserves, vt: curve.virtual_token_reserves };
        }
        const value = sellQuote(pos.token_amount, quote.vq, quote.vt) - txFee;
        const cost = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        let exit = false;
        if (cost > 0n) {
          if (value * BPS >= cost * (BPS + BigInt(p.takeProfitBps))) exit = true;
          if (value * BPS <= cost * (BPS - BigInt(p.stopLossBps))) exit = true;
        }
        if (state.slot - h.openedAt >= p.maxHoldSlots) exit = true;
        if (rec !== undefined && p.exitOnDevSell && rec.devSold) exit = true;
        if (!exit) continue;
        orders.push({
          side: 'sell',
          mint,
          token_amount: pos.token_amount,
          max_slippage_bps: 10_000,
        });
        leaving.add(mint);
        if (rec !== undefined) rec.done = true;
      }

      // Pintu masuk: koin muda yang lolos filter launch organik.
      let cashLeft = state.freeCashLamports() - txFee * BigInt(orders.length);
      let openCount = state.committedPositionCount();
      for (const [mint, rec] of watched) {
        if (orders.length >= perReply) break;
        if (rec.done) continue;
        const age = state.slot - rec.createdAt;
        if (age > p.maxAge) {
          rec.done = true;
          continue;
        }
        if (age < p.minAge) continue;
        if (openCount >= state.hello.caps.max_open_positions) continue;
        if (hasPending(state, mint, 'buy')) continue;
        const curve = state.curves.get(mint);
        if (curve === undefined || curve.complete) continue;
        if (rec.devSold && p.skipDevSold) {
          rec.done = true;
          continue;
        }
        const realReserve = curve.real_quote_reserves;
        if (realReserve < realLo || realReserve > realHi) continue;
        if (rec.devBuy < devLo || rec.devBuy > devHi) continue;
        if (rec.buyers.size < p.minBuyers || rec.buyers.size > p.maxBuyers) continue;
        if (
          rec.bought > 0n &&
          (rec.soldOthers * BPS) / rec.bought > BigInt(p.maxSellRatioBps)
        ) {
          continue;
        }
        const sizeCap = state.maxBuyLamports(mint);
        const size = target < sizeCap ? target : sizeCap;
        if (size < floor) continue;
        if (cashLeft < size + txFee) continue;
        orders.push({
          side: 'buy',
          mint,
          quote_lamports: size,
          max_slippage_bps: p.buySlippageBps,
        });
        cashLeft -= size + txFee;
        openCount += 1;
      }
      return orders;
    },
  };
}
