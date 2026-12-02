'use client';

import { ArrowRight, ShieldCheck } from '@phosphor-icons/react';
import { useQueries } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { ApiDown, LimitStatus, Num } from '@/components/guard';
import { AssetBadge, useMarket } from '@/components/market';
import { Button, Panel, Skeleton, Tag, cx } from '@/components/ui';
import { useApi } from '@/lib/api';
import type { MarketSummary } from '@/lib/api';
import { MARKETS } from '@/lib/config';
import type { MarketSymbol } from '@/lib/config';

type CandleSummary = { coin: string; lastPrice: number; changePct: number };

function fmtPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (n >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

export default function MarketsPage() {
  const router = useRouter();
  const { market: activeMarket, setMarket } = useMarket();
  const summaries = useApi<{ items: MarketSummary[] }>('/markets', 5000);

  const tickers = useQueries({
    queries: MARKETS.map((m) => ({
      queryKey: ['candles', m.base, '15m'],
      refetchInterval: 20_000,
      queryFn: async (): Promise<CandleSummary> => {
        const res = await fetch(`/api/candles?coin=${m.base}&interval=15m`);
        if (!res.ok) throw new Error('ticker failed');
        return res.json();
      },
    })),
  });

  function openMarket(symbol: MarketSymbol) {
    setMarket(symbol);
    router.push('/');
  }

  const items = summaries.data?.items ?? [];
  const totalOpenOrders = items.reduce((acc, m) => acc + m.liveOrders, 0);
  const configuredCount = items.filter((m) => m.limitStatus !== 'unset').length;

  return (
    <div className="flex flex-col gap-5">
      {summaries.isError ? <ApiDown retry={() => summaries.refetch()} /> : null}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[20px] font-semibold tracking-[-0.015em] text-fg">Perpetual Markets</h1>
          <p className="mt-1 text-[13px] text-fg-2">
            Each market has an isolated on-chain exposure book enforced across Market Maker, TWAP, and Agentic strategies.
          </p>
        </div>
        <div className="flex items-center gap-3 text-[12px] text-fg-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5">
            <ShieldCheck size={14} className="text-bid-fg" aria-hidden />
            <strong className="num text-fg">{configuredCount}/{MARKETS.length}</strong> caps active
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-3 py-1.5">
            <strong className="num text-accent">{totalOpenOrders}</strong> live bids
          </span>
        </div>
      </div>

      <Panel title="All Guarded Markets" subtitle="Click any market to open its Pro Trading Terminal">
        {!summaries.data ? (
          <div className="flex flex-col gap-2 p-5">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-12" />)}
          </div>
        ) : (
          <div className="scroll">
            <table className="w-full min-w-[780px] text-[13px]">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="label px-5 py-3">Market</th>
                  <th className="label px-3 py-3 text-right">Mark Price</th>
                  <th className="label px-3 py-3 text-right">Max Cap</th>
                  <th className="label px-3 py-3 text-right">Filled</th>
                  <th className="label px-3 py-3 text-right">Open Bids</th>
                  <th className="label px-3 py-3 text-right">Room Left</th>
                  <th className="label px-3 py-3">Cap Usage</th>
                  <th className="label px-3 py-3">Status</th>
                  <th className="label px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {MARKETS.map((m, idx) => {
                  const s = items.find((x) => x.symbol === m.symbol);
                  const tk = tickers[idx]?.data;
                  const limit = Number(s?.limit ?? 0);
                  const filled = Number(s?.filled ?? 0);
                  const open = Number(s?.open ?? 0);
                  const used = filled + open;
                  const denom = Math.max(limit, used, 1);
                  const fPct = Math.min(100, (filled / denom) * 100);
                  const oPct = Math.min(100 - fPct, (open / denom) * 100);
                  const util = limit > 0 ? Math.round((used / limit) * 100) : 0;
                  const isCurrent = m.symbol === activeMarket.symbol;

                  return (
                    <tr
                      key={m.symbol}
                      onClick={() => openMarket(m.symbol)}
                      className={cx(
                        'cursor-pointer transition-colors hover:bg-raised/65',
                        isCurrent && 'bg-raised/35',
                      )}
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <AssetBadge symbol={m.symbol} />
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-fg">{m.symbol}</span>
                              {isCurrent ? <Tag tone="accent">Active</Tag> : null}
                            </div>
                            <span className="text-[11px] text-fg-3">
                              {m.name} · {s?.liveOrders ?? 0} live {s?.liveOrders === 1 ? 'order' : 'orders'}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="num px-3 py-3.5 text-right">
                        {tk ? (
                          <div className="flex flex-col items-end">
                            <span className="font-semibold text-fg">${fmtPrice(tk.lastPrice)}</span>
                            <span className={cx('text-[11px]', tk.changePct >= 0 ? 'text-bid-fg' : 'text-ask-fg')}>
                              {tk.changePct >= 0 ? '+' : ''}
                              {tk.changePct.toFixed(2)}%
                            </span>
                          </div>
                        ) : (
                          <span className="text-fg-3">—</span>
                        )}
                      </td>
                      <td className="num px-3 py-3.5 text-right font-semibold text-fg">
                        {s ? (s.limitStatus === 'unset' ? '—' : s.limit) : '—'}
                      </td>
                      <td className="num px-3 py-3.5 text-right text-bid-fg">{s ? s.filled : '—'}</td>
                      <td className="num px-3 py-3.5 text-right text-accent">{s ? s.open : '—'}</td>
                      <td className="num px-3 py-3.5 text-right">
                        <Num
                          value={s ? (s.limitStatus === 'unset' ? '0' : s.remaining) : '—'}
                          className={cx(
                            'font-semibold',
                            !s || s.limitStatus === 'unset'
                              ? 'text-fg-3'
                              : Number(s.remaining) === 0
                                ? 'text-warn'
                                : 'text-bid-fg',
                          )}
                        />
                      </td>
                      <td className="w-36 px-3 py-3.5">
                        {s && s.limitStatus !== 'unset' ? (
                          <div className="flex flex-col gap-1">
                            <div className="flex h-2 overflow-hidden rounded-full bg-raised-2">
                              <div className="bg-bid" style={{ width: `${fPct}%` }} />
                              <div className="bg-accent" style={{ width: `${oPct}%` }} />
                            </div>
                            <span className="num text-[11px] text-fg-3">{util}% used</span>
                          </div>
                        ) : (
                          <span className="text-[11px] text-fg-3">Fail-closed</span>
                        )}
                      </td>
                      <td className="px-3 py-3.5">
                        {s ? <LimitStatus status={s.limitStatus} /> : <span className="text-fg-3">—</span>}
                      </td>
                      <td className="px-5 py-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                        <Button variant={isCurrent ? 'primary' : 'ghost'} size="xs" onClick={() => openMarket(m.symbol)}>
                          Trade
                          <ArrowRight size={12} aria-hidden />
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
