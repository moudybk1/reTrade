// Three strategies, one guard. Each strategy only knows submit() and cancel(); none of them
// tracks the shared limit:
//   market maker: keeps one resting bid, re-quoted every tick
//   TWAP:         works a total in slices, counting what the guard accepted, not what it asked
//   Agentic:      reads cached Nansen Smart Money Hyperliquid Perps flow (when NANSEN_API_KEY
//                 is set, 15-min disk cache to conserve credits) + live Hyperliquid mark price
//
//   npx tsx --env-file-if-exists=.env runner/run.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { MARKET_SYMBOL, ROOT, sleep } from '../shared/config.ts';
import { cancel, exposure, submit } from './guard.ts';

const TICK_MS = Number(process.env.RUNNER_TICK_MS ?? 5000);
const BASE_COIN = MARKET_SYMBOL.split('-')[0]; // BTC
const NANSEN_KEY = process.env.NANSEN_API_KEY ?? '';
const NANSEN_TTL_MS = Math.max(120, Number(process.env.NANSEN_CACHE_TTL_SEC ?? 900)) * 1000;
const CACHE_PATH = `${ROOT}.nansen-cache.json`;

let mid = 60_000;

async function refreshLiveMid() {
  try {
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'allMids' }),
    });
    if (!res.ok) return;
    const mids = (await res.json()) as Record<string, string>;
    const px = Number(mids[BASE_COIN]);
    if (Number.isFinite(px) && px > 0) mid = px;
  } catch {
    mid += (Math.random() - 0.5) * 40;
  }
}

type CachedSignal = { fetchedAt: number; trades: { side: 'Long' | 'Short'; action?: string; valueUsd: number }[] };

function isBullishFlow(side: 'Long' | 'Short', action = ''): boolean {
  const a = action.toLowerCase();
  const isReducing = a.includes('reduce') || a.includes('close');
  return side === 'Long' ? !isReducing : isReducing;
}

async function readNansenBias(coin: string): Promise<'BULLISH' | 'BEARISH' | 'NEUTRAL' | null> {
  if (!NANSEN_KEY) return null;
  let cache: Record<string, CachedSignal> = {};
  try {
    if (existsSync(CACHE_PATH)) cache = JSON.parse(readFileSync(CACHE_PATH, 'utf8'));
  } catch {
    cache = {};
  }

  let entry = cache[coin];
  if (!entry || Date.now() - entry.fetchedAt >= NANSEN_TTL_MS) {
    try {
      const res = await fetch('https://api.nansen.ai/api/v1/smart-money/perp-trades', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: NANSEN_KEY },
        body: JSON.stringify({
          only_new_positions: false,
          filters: { token_symbol: coin, value_usd: { min: 2500 } },
          pagination: { page: 1, per_page: 25 },
          order_by: [{ field: 'block_timestamp', direction: 'DESC' }],
        }),
      });
      if (res.ok) {
        const raw = (await res.json()) as { data?: { side?: string; action?: string; value_usd?: number }[] };
        entry = {
          fetchedAt: Date.now(),
          trades: (raw.data ?? []).map((r) => ({
            side: String(r.side ?? '').toLowerCase().includes('short') ? 'Short' : 'Long',
            action: String(r.action ?? ''),
            valueUsd: Number(r.value_usd ?? 0),
          })),
        };
        cache[coin] = entry;
        writeFileSync(CACHE_PATH, JSON.stringify(cache));
      }
    } catch {
      // fall back to stale cache if present
    }
  }
  if (!entry || entry.trades.length === 0) return null;
  let buyUsd = 0;
  let sellUsd = 0;
  for (const t of entry.trades) {
    if (isBullishFlow(t.side, t.action)) buyUsd += t.valueUsd;
    else sellUsd += t.valueUsd;
  }
  const tot = buyUsd + sellUsd;
  const pct = tot > 0 ? (buyUsd / tot) * 100 : 50;
  return pct >= 58 ? 'BULLISH' : pct <= 42 ? 'BEARISH' : 'NEUTRAL';
}

function report(name: string, r: Awaited<ReturnType<typeof submit>>) {
  const what = r.status === 'rejected' ? 'rejected' : `got ${r.accepted} (order #${r.orderId})`;
  console.log(`${name.padEnd(8)} asked ${r.requested}, ${what}  ${r.txHash}`);
}

let mmOrder: bigint | null = null;
async function marketMaker() {
  if (mmOrder !== null) await cancel(mmOrder);
  const r = await submit('mm', BigInt(Math.round(mid * 0.999)), 5n);
  mmOrder = r.orderId;
  report('MM', r);
}

let twapLeft = 60n;
async function twap() {
  if (twapLeft === 0n) return;
  const r = await submit('twap', BigInt(Math.round(mid)), twapLeft < 10n ? twapLeft : 10n);
  twapLeft -= r.accepted;
  report('TWAP', r);
}

async function agentic(tick: number) {
  if (tick % 4 !== 3) return;
  const bias = await readNansenBias(BASE_COIN);
  if (bias === 'BEARISH') {
    console.log(`Agentic  skipped bid — Nansen Smart Money bias on ${BASE_COIN} is BEARISH`);
    return;
  }
  const qty = bias === 'BULLISH' ? 20n : 15n;
  report(bias ? `Agentic[${bias}]` : 'Agentic', await submit('agentic', BigInt(Math.round(mid * 1.001)), qty));
}

for (let tick = 0; ; tick++) {
  // One failed RPC call or tx must not stop all three bots: log it and retry next tick.
  try {
    await refreshLiveMid();
    await marketMaker();
    await twap();
    await agentic(tick);
    const e = await exposure();
    console.log(`         mid $${Math.round(mid)}  limit ${e.limit}  filled ${e.filled}  open ${e.open}  remaining ${e.remaining}\n`);
  } catch (e) {
    console.error('tick failed, retrying:', e instanceof Error ? e.message.split('\n')[0] : e);
  }
  await sleep(TICK_MS);
}
