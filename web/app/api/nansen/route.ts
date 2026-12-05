import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { NextResponse } from 'next/server';

const ALLOWED_COINS = new Set(['BTC', 'ETH', 'SOL']);
const MIN_REFRESH_COOLDOWN_MS = 60_000; // hard 60s cooldown on manual force refresh to protect credits

type RawNansenTrade = {
  trader_address_label?: string;
  trader_address?: string;
  token_symbol?: string;
  side?: string;
  action?: string;
  token_amount?: number;
  price_usd?: number;
  value_usd?: number;
  type?: string;
  block_timestamp?: string;
  transaction_hash?: string;
};

export type SmartMoneyTrade = {
  label: string;
  address: string;
  symbol: string;
  side: 'Long' | 'Short';
  action: string;
  type: string;
  amount: number;
  priceUsd: number;
  valueUsd: number;
  timestamp: number;
  txHash: string;
};

type CacheEntry = {
  fetchedAt: number;
  trades: SmartMoneyTrade[];
};

type DiskCache = Record<string, CacheEntry>;

const ROOT_DIR = path.resolve(process.cwd(), '..');
const CACHE_FILE = path.join(ROOT_DIR, '.nansen-cache.json');

// In-memory mirror so warm requests don't even touch disk
let memCache: DiskCache | null = null;
// One upstream call per coin at a time: concurrent requests (force=1 included) share it.
const inflight = new Map<string, Promise<Response>>();

function readRootEnv(key: string): string {
  if (process.env[key]) return process.env[key]!;
  const envPath = path.join(ROOT_DIR, '.env');
  if (!existsSync(envPath)) return '';
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    if (line.slice(0, eq).trim() === key) {
      return line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return '';
}

function loadCache(): DiskCache {
  if (memCache) return memCache;
  try {
    if (existsSync(CACHE_FILE)) {
      const parsed = JSON.parse(readFileSync(CACHE_FILE, 'utf8')) as Record<string, unknown>;
      // Migrate legacy single-raw shape if present
      if (parsed && typeof parsed === 'object' && 'raw' in parsed) {
        const rawData = ((parsed.raw as { data?: RawNansenTrade[] })?.data ?? []) as RawNansenTrade[];
        const fetchedAt = Number(parsed.fetchedAt ?? Date.now());
        const migrated: DiskCache = {};
        for (const coin of ALLOWED_COINS) {
          const filtered = normalizeTrades(rawData, coin);
          if (filtered.length > 0) migrated[coin] = { fetchedAt, trades: filtered };
        }
        memCache = migrated;
        saveCache(migrated);
        return migrated;
      }
      memCache = parsed as DiskCache;
      return memCache;
    }
  } catch {
    // ignore corrupt cache file
  }
  memCache = {};
  return memCache;
}

function saveCache(cache: DiskCache) {
  memCache = cache;
  try {
    writeFileSync(CACHE_FILE, JSON.stringify(cache));
  } catch {
    // read-only FS fallback: in-memory cache still works
  }
}

function normalizeTrades(rows: RawNansenTrade[], coin: string): SmartMoneyTrade[] {
  return rows
    .filter((r) => String(r.token_symbol ?? '').toUpperCase() === coin)
    .map((r) => {
      const sideRaw = String(r.side ?? '').toLowerCase();
      const side: 'Long' | 'Short' = sideRaw.includes('short') ? 'Short' : 'Long';
      const ts = r.block_timestamp ? Math.floor(Date.parse(r.block_timestamp) / 1000) : Math.floor(Date.now() / 1000);
      return {
        label: (r.trader_address_label || '').trim() || `${String(r.trader_address ?? '').slice(0, 6)}…${String(r.trader_address ?? '').slice(-4)}`,
        address: String(r.trader_address ?? ''),
        symbol: coin,
        side,
        action: String(r.action ?? 'Trade'),
        type: String(r.type ?? 'Market'),
        amount: Number(r.token_amount ?? 0),
        priceUsd: Number(r.price_usd ?? 0),
        valueUsd: Number(r.value_usd ?? 0),
        timestamp: Number.isFinite(ts) ? ts : Math.floor(Date.now() / 1000),
        txHash: String(r.transaction_hash ?? ''),
      };
    })
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 30);
}

/**
 * Directional order-flow classification for perpetual trades:
 * - Open/Add Long  & Close/Reduce Short => Buying / Bullish pressure
 * - Open/Add Short & Close/Reduce Long  => Selling / Bearish pressure (take-profit / distribution)
 */
function isBullishFlow(side: 'Long' | 'Short', action: string): boolean {
  const a = action.toLowerCase();
  const isReducing = a.includes('reduce') || a.includes('close');
  return side === 'Long' ? !isReducing : isReducing;
}

function summarize(coin: string, entry: CacheEntry, cached: boolean, ttlSec: number) {
  const trades = entry.trades;
  let longUsd = 0; // Buying pressure (Open/Add Long + Reduce/Close Short)
  let shortUsd = 0; // Selling pressure (Open/Add Short + Reduce/Close Long)
  let longCount = 0;
  let shortCount = 0;
  const wallets = new Set<string>();

  for (const t of trades) {
    if (t.address) wallets.add(t.address.toLowerCase());
    if (isBullishFlow(t.side, t.action)) {
      longUsd += t.valueUsd;
      longCount += 1;
    } else {
      shortUsd += t.valueUsd;
      shortCount += 1;
    }
  }

  const totalUsd = longUsd + shortUsd;
  const netFlowUsd = longUsd - shortUsd;
  const longPct = totalUsd > 0 ? Math.round((longUsd / totalUsd) * 100) : 50;
  const bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    longPct >= 58 ? 'BULLISH' : longPct <= 42 ? 'BEARISH' : 'NEUTRAL';

  const recommendation =
    bias === 'BULLISH'
      ? {
          mode: 'agentic' as const,
          title: `Smart Money Net Buying ${coin}`,
          detail: `${longPct}% of recent Nansen Hyperliquid Smart Money flow ($${Math.round(longUsd).toLocaleString('en-US')}) is net buying (Open/Add Long or Short covering). Suitable for guarded Agentic bid.`,
        }
      : bias === 'BEARISH'
        ? {
            mode: 'cap' as const,
            title: `Smart Money Selling / Reducing Longs on ${coin}`,
            detail: `${100 - longPct}% of recent Smart Money flow ($${Math.round(shortUsd).toLocaleString('en-US')}) is net selling (Open/Add Short or Reduce/Close Long). Consider tightening Max Cap on Base (~2s sync).`,
          }
        : {
            mode: 'neutral' as const,
            title: `Balanced Smart Money Flow on ${coin}`,
            detail: `Balanced Smart Money pressure (${longPct}% Buy / ${100 - longPct}% Sell). Ideal regime for Market Maker / Uniswap v4 Delta Neutral yield.`,
          };

  return {
    configured: true,
    source: 'Nansen Smart Money · Hyperliquid Perps',
    coin,
    cached,
    fetchedAt: entry.fetchedAt,
    ttlSec,
    summary: {
      bias,
      longUsd,
      shortUsd,
      netFlowUsd,
      longPct,
      longCount,
      shortCount,
      uniqueTraders: wallets.size,
      totalTrades: trades.length,
    },
    recommendation,
    trades: trades.slice(0, 20),
  };
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const coin = (searchParams.get('coin') ?? 'BTC').toUpperCase();
  const force = searchParams.get('force') === '1';

  if (!ALLOWED_COINS.has(coin)) {
    return NextResponse.json({ error: 'Only BTC, ETH, and SOL markets are supported.' }, { status: 400 });
  }

  const apiKey = readRootEnv('NANSEN_API_KEY');
  const ttlSec = Math.max(120, Number(readRootEnv('NANSEN_CACHE_TTL_SEC')) || 900);
  const ttlMs = ttlSec * 1000;

  if (!apiKey) {
    return NextResponse.json({ configured: false, coin, error: 'NANSEN_API_KEY is not configured in .env.' }, { status: 200 });
  }

  const cache = loadCache();
  const existing = cache[coin];
  const ageMs = existing ? Date.now() - existing.fetchedAt : Infinity;

  // Credit-saver: serve from cache unless expired, OR manual force refresh past 60s cooldown
  if (existing && (!force || ageMs < MIN_REFRESH_COOLDOWN_MS) && ageMs < ttlMs) {
    return NextResponse.json(summarize(coin, existing, true, ttlSec), {
      headers: { 'Cache-Control': 'private, max-age=60' },
    });
  }

  let pending = inflight.get(coin);
  if (!pending) {
    pending = refresh(coin, apiKey, existing, ttlSec).finally(() => inflight.delete(coin));
    inflight.set(coin, pending);
  }
  return (await pending).clone();
}

async function refresh(coin: string, apiKey: string, existing: CacheEntry | undefined, ttlSec: number): Promise<Response> {
  try {
    // 1 focused query per coin (5 credits), cached 15 min on disk + memory
    const res = await fetch('https://api.nansen.ai/api/v1/smart-money/perp-trades', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: apiKey,
      },
      signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({
        only_new_positions: false,
        filters: {
          token_symbol: coin,
          value_usd: { min: 2500 },
        },
        pagination: { page: 1, per_page: 25 },
        order_by: [{ field: 'block_timestamp', direction: 'DESC' }],
      }),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      // Graceful fallback to stale cache if available so credits aren't wasted on retry storms
      if (existing) {
        return NextResponse.json(summarize(coin, existing, true, ttlSec));
      }
      return NextResponse.json(
        { configured: true, coin, error: `Nansen API error (${res.status}): ${text.slice(0, 140)}` },
        { status: 502 },
      );
    }

    const raw = (await res.json()) as { data?: RawNansenTrade[] };
    const trades = normalizeTrades(raw.data ?? [], coin);
    const entry: CacheEntry = { fetchedAt: Date.now(), trades };
    const cache = loadCache();
    cache[coin] = entry;
    saveCache(cache);

    return NextResponse.json(summarize(coin, entry, false, ttlSec), {
      headers: { 'Cache-Control': 'private, max-age=60' },
    });
  } catch (e) {
    if (existing) {
      return NextResponse.json(summarize(coin, existing, true, ttlSec));
    }
    return NextResponse.json(
      { configured: true, coin, error: e instanceof Error ? e.message : 'Failed to reach Nansen API' },
      { status: 502 },
    );
  }
}
