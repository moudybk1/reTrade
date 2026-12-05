import { NextResponse } from 'next/server';

const COINS = new Set(['BTC', 'ETH', 'SOL']);
type RawLevel = { px: string; sz: string; n: number };

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const coin = (searchParams.get('coin') ?? 'BTC').toUpperCase();
  if (!COINS.has(coin)) {
    return NextResponse.json({ error: 'Invalid coin' }, { status: 400 });
  }

  try {
    const res = await fetch('https://api.hyperliquid.xyz/info', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'l2Book', coin }),
      next: { revalidate: 3 },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return NextResponse.json({ error: `Upstream status ${res.status}` }, { status: 502 });
    }
    const data = (await res.json()) as { levels?: [RawLevel[], RawLevel[]] };
    const rawBids = data.levels?.[0] ?? [];
    const rawAsks = data.levels?.[1] ?? [];

    const mapLevels = (arr: RawLevel[]) => {
      let total = 0;
      return arr.slice(0, 10).map((l) => {
        const px = Number(l.px);
        const sz = Number(l.sz);
        total += sz;
        return { px, sz, total };
      });
    };

    const bids = mapLevels(rawBids);
    const asks = mapLevels(rawAsks);
    const topBid = bids[0]?.px ?? 0;
    const topAsk = asks[0]?.px ?? 0;
    const mid = topBid && topAsk ? (topBid + topAsk) / 2 : topBid || topAsk;
    const spread = topAsk > topBid ? topAsk - topBid : 0;
    const spreadPct = mid > 0 ? (spread / mid) * 100 : 0;

    return NextResponse.json(
      { coin, bids, asks, mid, spread, spreadPct },
      { headers: { 'Cache-Control': 'public, max-age=3' } },
    );
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to load order book' },
      { status: 502 },
    );
  }
}
