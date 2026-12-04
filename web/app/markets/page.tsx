'use client';

import { ArrowRight, Broadcast, ShieldCheck, SlidersHorizontal, TrendDown, TrendUp, Waves } from '@phosphor-icons/react';
import { useQueries } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { MiniSparkline } from '@/components/charts';
import type { CandlePayload } from '@/components/charts';
import { ApiDown, ExposureBar, LimitStatus, Num } from '@/components/guard';
import { AssetBadge, useMarket, useOnChainMarkets } from '@/components/market';
import { Button, Panel, Skeleton, Tag, cx } from '@/components/ui';
import { useApi } from '@/lib/api';
import type { MarketSummary } from '@/lib/api';
import { MARKETS } from '@/lib/config';
import type { MarketSymbol } from '@/lib/config';

function fmtPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (n >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

export default function MarketsPage() {
  const router = useRouter();
  const { market: activeMarket, setMarket } = useMarket();
  const onChainBooks = useOnChainMarkets(4000);
  const summaries = useApi<{ items: MarketSummary[] }>('/markets', 6000);

  const tickers = useQueries({
    queries: MARKETS.map((m) => ({
      queryKey: ['candles', m.base, '15m'],
      refetchInterval: 20_000,
      queryFn: async (): Promise<CandlePayload> => {
        const res = await fetch(`/api/candles?coin=${m.base}&interval=15m`);
        if (!res.ok) throw new Error('ticker failed');
        return res.json();
      },
    })),
  });

  function openMarket(symbol: MarketSymbol, path: '/trade' | '/limit' | '/delta' = '/trade') {
    setMarket(symbol);
    router.push(path);
  }

  const items = summaries.data?.items ?? [];

  // Merge direct on-chain RPC truth with optional indexer metadata (`liveOrders`)
  const merged = MARKETS.map((m, idx) => {
    const oc = onChainBooks[m.symbol];
    const api = items.find((x) => x.symbol === m.symbol);
    const tk = tickers[idx]?.data;

    const ready = oc?.ready || !!api;
    const status = oc?.ready ? oc.limitStatus : (api?.limitStatus ?? 'unset');
    const limit = oc?.ready ? Number(oc.limit) : Number(api?.limit ?? 0);
    const filled = oc?.ready ? Number(oc.filled) : Number(api?.filled ?? 0);
    const open = oc?.ready ? Number(oc.open) : Number(api?.open ?? 0);
    const remaining = oc?.ready ? Number(oc.remaining) : Number(api?.remaining ?? 0);
    const liveOrders = api?.liveOrders ?? null;
    const spark = (tk?.candles ?? []).slice(-32).map((c) => c.c);

    return {
      ...m,
      ready,
      status,
      limit,
      filled,
      open,
      remaining,
      used: filled + open,
      liveOrders,
      lastPrice: tk?.lastPrice ?? 0,
      changePct: tk?.changePct ?? 0,
      hasTicker: !!tk,
      spark,
    };
  });

  const configuredCount = merged.filter((m) => m.ready && m.status !== 'unset').length;
  const totalCap = merged.reduce((acc, m) => acc + m.limit, 0);
  const totalUsed = merged.reduce((acc, m) => acc + m.used, 0);
  const totalLiveOrders = items.reduce((acc, m) => acc + m.liveOrders, 0);

  return (
    <div className="flex flex-col gap-6">
      {summaries.isError ? <ApiDown retry={() => summaries.refetch()} /> : null}

      {/* Hero Header + Aggregate Risk Strip */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-[10.5px] font-semibold tracking-wider text-accent uppercase">
            <ShieldCheck size={13} aria-hidden />
            Multi-Market Risk Portfolio
          </span>
          <h1 className="mt-2 text-[24px] font-bold tracking-[-0.025em] text-fg sm:text-[28px]">
            Guarded Perpetual Books
          </h1>
          <p className="mt-1 max-w-[62ch] text-[13.5px] text-fg-2">
            Every perpetual market enforces an isolated on-chain exposure cap across Market Maker, TWAP, and Agentic strategies via Reactive Network.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <KpiTile label="Active Caps" value={`${configuredCount} / ${MARKETS.length}`} tone="bid" />
          <KpiTile label="Total Cap" value={`${totalCap} qty`} />
          <KpiTile label="Used Exposure" value={`${totalUsed} qty`} tone="accent" />
          <KpiTile
            label="Sync Engine"
            value={summaries.data ? `${totalLiveOrders} live bids` : '~2s Reactive'}
            icon={<Broadcast size={13} className="text-accent" />}
          />
        </div>
      </div>

      {/* 3 Featured Flat Interactive Market Cards */}
      <div className="grid gap-4 lg:grid-cols-3">
        {merged.map((m) => {
          const isCurrent = m.symbol === activeMarket.symbol;
          const up = m.changePct >= 0;

          return (
            <article
              key={m.symbol}
              onClick={() => openMarket(m.symbol, '/trade')}
              className={cx(
                'panel group flex h-full cursor-pointer flex-col justify-between gap-4 p-5 transition-all duration-200 hover:border-accent/45',
                isCurrent && 'ring-1 ring-accent/35',
              )}
            >
                {/* Card Top: Asset + Status */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <AssetBadge symbol={m.symbol} size="lg" />
                    <div>
                      <div className="flex items-center gap-2">
                        <h2 className="text-[16px] font-bold tracking-[-0.015em] text-fg">{m.symbol}</h2>
                        {isCurrent ? <Tag tone="accent">Selected</Tag> : null}
                      </div>
                      <p className="text-[12px] text-fg-3">{m.name} Perpetual</p>
                    </div>
                  </div>
                  {m.ready ? <LimitStatus status={m.status} /> : <Skeleton className="h-5 w-20" />}
                </div>

                {/* Price + Sparkline Row */}
                <div className="flex items-end justify-between gap-3 border-y border-line py-3.5">
                  <div>
                    <span className="label block">Mark Price</span>
                    <div className="mt-1 flex items-baseline gap-2">
                      <span className="num text-[22px] font-bold tracking-[-0.02em] text-fg">
                        {m.lastPrice > 0 ? `$${fmtPrice(m.lastPrice)}` : '—'}
                      </span>
                      {m.hasTicker ? (
                        <span
                          className={cx(
                            'num inline-flex items-center gap-0.5 text-[12px] font-semibold',
                            up ? 'text-bid-fg' : 'text-ask-fg',
                          )}
                        >
                          {up ? <TrendUp size={12} aria-hidden /> : <TrendDown size={12} aria-hidden />}
                          {up ? '+' : ''}
                          {m.changePct.toFixed(2)}%
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <MiniSparkline values={m.spark} positive={up} width={116} height={38} />
                </div>

                {/* Exposure Gauge + Metrics */}
                <div className="flex flex-col gap-3">
                  {m.ready ? (
                    <>
                      <ExposureBar limit={m.limit} filled={m.filled} open={m.open} compact />
                      <div className="grid grid-cols-4 gap-2 rounded-xl border border-line bg-void/60 p-2.5 text-center">
                        <div>
                          <span className="block text-[9.5px] font-semibold text-fg-3 uppercase">Cap</span>
                          <span className="num text-[13px] font-bold text-fg">
                            {m.status === 'unset' ? '—' : m.limit}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[9.5px] font-semibold text-fg-3 uppercase">Filled</span>
                          <span className="num text-[13px] font-bold text-bid-fg">{m.filled}</span>
                        </div>
                        <div>
                          <span className="block text-[9.5px] font-semibold text-fg-3 uppercase">Open</span>
                          <span className="num text-[13px] font-bold text-accent">{m.open}</span>
                        </div>
                        <div>
                          <span className="block text-[9.5px] font-semibold text-fg-3 uppercase">Room</span>
                          <span
                            className={cx(
                              'num text-[13px] font-bold',
                              m.status === 'unset' ? 'text-fg-3' : m.remaining === 0 ? 'text-warn' : 'text-bid-fg',
                            )}
                          >
                            {m.status === 'unset' ? '0' : m.remaining}
                          </span>
                        </div>
                      </div>
                    </>
                  ) : (
                    <Skeleton className="h-16" />
                  )}
                </div>

                {/* Dual Action Footer */}
                <div className="flex items-center gap-2 pt-1" onClick={(e) => e.stopPropagation()}>
                  <Button
                    variant={isCurrent ? 'primary' : 'ghost'}
                    size="sm"
                    className="flex-1"
                    onClick={() => openMarket(m.symbol, '/trade')}
                  >
                    Open Terminal
                    <ArrowRight size={13} aria-hidden />
                  </Button>
                  <Button
                    variant="subtle"
                    size="sm"
                    title={`Open Uniswap v4 Delta-Neutral hedge for ${m.symbol}`}
                    onClick={() => openMarket(m.symbol, '/delta')}
                  >
                    <Waves size={13} className="text-accent" aria-hidden />
                    Delta
                  </Button>
                  <Button
                    variant="subtle"
                    size="sm"
                    title={`Configure ${m.symbol} Max Cap on Base`}
                    onClick={() => openMarket(m.symbol, '/limit')}
                  >
                    <SlidersHorizontal size={13} aria-hidden />
                    Cap
                  </Button>
                </div>
              </article>
          );
        })}
      </div>

      {/* Comparative Institutional Matrix */}
      <Panel title="Side-by-Side Exposure Matrix" subtitle="Live on-chain books across Unichain Sepolia & Base Sepolia">
        <div className="scroll">
          <table className="w-full min-w-[780px] text-[13px]">
            <thead>
              <tr className="border-b border-line bg-void/25 text-left">
                <th className="label px-5 py-3">Market</th>
                <th className="label px-3 py-3 text-right">Mark Price</th>
                <th className="label px-3 py-3 text-right">Max Cap</th>
                <th className="label px-3 py-3 text-right">Filled</th>
                <th className="label px-3 py-3 text-right">Open Bids</th>
                <th className="label px-3 py-3 text-right">Room Left</th>
                <th className="label px-3 py-3">Utilization</th>
                <th className="label px-3 py-3">Guard State</th>
                <th className="label px-5 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line-subtle">
              {merged.map((m) => {
                const denom = Math.max(m.limit, m.used, 1);
                const fPct = Math.min(100, (m.filled / denom) * 100);
                const oPct = Math.min(100 - fPct, (m.open / denom) * 100);
                const util = m.limit > 0 ? Math.round((m.used / m.limit) * 100) : 0;
                const isCurrent = m.symbol === activeMarket.symbol;

                return (
                  <tr
                    key={m.symbol}
                    onClick={() => openMarket(m.symbol, '/trade')}
                    className={cx(
                      'cursor-pointer transition-colors hover:bg-raised/60',
                      isCurrent && 'bg-raised/35',
                    )}
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <AssetBadge symbol={m.symbol} size="sm" />
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-fg">{m.symbol}</span>
                            {isCurrent ? <Tag tone="accent">Active</Tag> : null}
                          </div>
                          <span className="text-[11px] text-fg-3">
                            {m.name}
                            {m.liveOrders !== null ? ` · ${m.liveOrders} open ${m.liveOrders === 1 ? 'order' : 'orders'}` : ''}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="num px-3 py-3.5 text-right">
                      {m.lastPrice > 0 ? (
                        <div className="flex flex-col items-end">
                          <span className="font-semibold text-fg">${fmtPrice(m.lastPrice)}</span>
                          <span className={cx('text-[11px]', m.changePct >= 0 ? 'text-bid-fg' : 'text-ask-fg')}>
                            {m.changePct >= 0 ? '+' : ''}
                            {m.changePct.toFixed(2)}%
                          </span>
                        </div>
                      ) : (
                        <span className="text-fg-3">—</span>
                      )}
                    </td>
                    <td className="num px-3 py-3.5 text-right font-semibold text-fg">
                      {m.ready ? (m.status === 'unset' ? '—' : m.limit) : '…'}
                    </td>
                    <td className="num px-3 py-3.5 text-right text-bid-fg">{m.ready ? m.filled : '…'}</td>
                    <td className="num px-3 py-3.5 text-right text-accent">{m.ready ? m.open : '…'}</td>
                    <td className="num px-3 py-3.5 text-right">
                      <Num
                        value={m.ready ? (m.status === 'unset' ? '0' : m.remaining) : '…'}
                        className={cx(
                          'font-bold',
                          !m.ready || m.status === 'unset'
                            ? 'text-fg-3'
                            : m.remaining === 0
                              ? 'text-warn'
                              : 'text-bid-fg',
                        )}
                      />
                    </td>
                    <td className="w-36 px-3 py-3.5">
                      {m.ready && m.status !== 'unset' ? (
                        <div className="flex flex-col gap-1">
                          <div className="flex h-2 overflow-hidden rounded-full bg-raised ring-1 ring-line">
                            <div className="bg-bid" style={{ width: `${fPct}%` }} />
                            <div className="bg-open-bar" style={{ width: `${oPct}%` }} />
                          </div>
                          <span className="num text-[11px] text-fg-3">{util}% utilized</span>
                        </div>
                      ) : (
                        <span className="text-[11px] text-fg-3">Fail-closed</span>
                      )}
                    </td>
                    <td className="px-3 py-3.5">{m.ready ? <LimitStatus status={m.status} /> : <span className="text-fg-3">…</span>}</td>
                    <td className="px-5 py-3.5 text-right" onClick={(e) => e.stopPropagation()}>
                      <Button variant={isCurrent ? 'primary' : 'ghost'} size="xs" onClick={() => openMarket(m.symbol, '/trade')}>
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
      </Panel>
    </div>
  );
}

function KpiTile({
  label,
  value,
  tone = 'default',
  icon,
}: {
  label: string;
  value: string;
  tone?: 'default' | 'bid' | 'accent';
  icon?: ReactNode;
}) {
  const c = { default: 'text-fg', bid: 'text-bid-fg', accent: 'text-accent' }[tone];
  return (
    <div className="flex flex-col justify-between rounded-xl border border-line bg-canvas px-3.5 py-2.5 shadow-(--shadow-panel)">
      <span className="label">{label}</span>
      <span className={cx('num mt-1 inline-flex items-center gap-1.5 text-[15px] font-bold', c)}>
        {icon}
        {value}
      </span>
    </div>
  );
}
