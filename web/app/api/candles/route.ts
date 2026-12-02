import { NextResponse } from 'next/server';

const COINS = new Set(['BTC', 'ETH', 'SOL', 'BNB']);
const INTERVAL_MS: Record<string, number> = {
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000,
};

type RawCandle = { t: number; o: string; h: string; l: string; c: string; v: string };

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const coin = (searchParams.get('coin') ?? 'BTC').toUpperCase();
  const interval = searchParams.get('interval') ?? '15m';

  if (!COINS.has(coin) || !INTERVAL_MS[interval]) {
    return NextResponse.json({ error: 'Invalid coin or interval' }, { status: 400 });
  }

  const endTime = Date.now();
  const count = 200;
  const startTime = endTime - count * INTERVAL_MS[interval];

  try {
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'candleSnapshot', req: { coin, interval, startTime, endTime } }),
      next: { revalidate: 10 },
    });

    if (!res.ok) {
      return NextResponse.json({ error: `Upstream status ${res.status}` }, { status: 502 });
    }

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

    const first = candles[0]?.o ?? 0;
    const last = candles[candles.length - 1]?.c ?? 0;
    const changePct = first > 0 ? ((last - first) / first) * 100 : 0;

    return NextResponse.json(
      { coin, interval, candles, lastPrice: last, changePct },
      { headers: { 'Cache-Control': 'public, max-age=10' } },
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load candles' },
      { status: 502 },
    );
  }
}
