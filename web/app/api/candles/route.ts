import { NextResponse } from 'next/server';

const COINS = new Set(['BTC', 'ETH', 'SOL']);
const INTERVAL_MS: Record<string, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};
const TTL_MS = 10_000;

type RawCandle = { t: number; o: string; h: string; l: string; c: string; v: string };
type Payload = { coin: string; interval: string; candles: { t: number; o: number; h: number; l: number; c: number; v: number }[]; lastPrice: number; changePct: number };

// At most 3 coins x 6 intervals = 18 keys. The request body carries Date.now(), so Next's
// fetch cache would store a new entry per request; this map is the cache instead. The
// promise is stored as soon as the fetch starts, so concurrent requests share one call.
const cache = new Map<string, { at: number; p: Promise<Payload> }>();

async function load(coin: string, interval: string): Promise<Payload> {
  const endTime = Date.now();
  const count = 200;
  const startTime = endTime - count * INTERVAL_MS[interval];
  const res = await fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval, startTime, endTime } }),
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`Upstream status ${res.status}`);

  const raw = (await res.json()) as RawCandle[];
  const seen = new Set<number>();
  const candles = (Array.isArray(raw) ? raw : [])
    .map((r) => ({
      t: Math.floor(Number(r.t) / 1000),
      o: Number(r.o),
      h: Number(r.h),
      l: Number(r.l),
      c: Number(r.c),
      v: Number(r.v),
    }))
    .sort((a, b) => a.t - b.t)
    .filter((c) => {
      if (seen.has(c.t)) return false;
      seen.add(c.t);
      return true;
    })
    .slice(-count);

  const last = candles[candles.length - 1]?.c ?? 0;
  // 24 h change against Hyperliquid's own prevDayPx, the same number its UI shows. If that call fails,
  // fall back to the first candle in the window.
  const prev = (await prevDay().catch(() => undefined))?.[coin] || candles[0]?.o || 0;
  const changePct = prev > 0 ? ((last - prev) / prev) * 100 : 0;
  return { coin, interval, candles, lastPrice: last, changePct };
}

// One upstream call for all coins, shared by every interval, refreshed at most once a minute.
let prevDayCache: { at: number; p: Promise<Record<string, number>> } | null = null;
function prevDay(): Promise<Record<string, number>> {
  if (prevDayCache && Date.now() - prevDayCache.at < 60_000) return prevDayCache.p;
  const p = fetch('https://api.hyperliquid.xyz/info', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
    cache: 'no-store',
    signal: AbortSignal.timeout(5000),
  })
    .then((res) => {
      if (!res.ok) throw new Error(`Upstream status ${res.status}`);
      return res.json() as Promise<[{ universe: { name: string }[] }, { prevDayPx: string }[]]>;
    })
    .then(([meta, ctxs]) =>
      Object.fromEntries(meta.universe.map((a, i) => [a.name, Number(ctxs[i]?.prevDayPx)]).filter(([n]) => COINS.has(n as string))),
    );
  const entry = { at: Date.now(), p };
  p.catch(() => {
    if (prevDayCache === entry) prevDayCache = null;
  });
  prevDayCache = entry;
  return p;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const coin = (searchParams.get('coin') ?? 'BTC').toUpperCase();
  const interval = searchParams.get('interval') ?? '15m';

  if (!COINS.has(coin) || !Object.hasOwn(INTERVAL_MS, interval)) {
    return NextResponse.json({ error: 'Invalid coin or interval' }, { status: 400 });
  }

  const key = `${coin}:${interval}`;
  let entry = cache.get(key);
  if (!entry || Date.now() - entry.at >= TTL_MS) {
    const fresh = { at: Date.now(), p: load(coin, interval) };
    fresh.p.catch(() => {
      if (cache.get(key) === fresh) cache.delete(key);
    });
    cache.set(key, fresh);
    entry = fresh;
  }

  try {
    return NextResponse.json(await entry.p, { headers: { 'Cache-Control': 'public, max-age=10' } });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load candles' },
      { status: 502 },
    );
  }
}
