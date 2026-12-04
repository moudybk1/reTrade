'use client';

import { Robot, Scales, Timer } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { STRATEGY_LABEL } from '@/lib/api';
import type { Exposure, OrderRow } from '@/lib/api';
import { Skeleton, cx } from './ui';

type Level = { px: number; sz: number; total: number };
type BookPayload = { coin: string; bids: Level[]; asks: Level[]; mid: number; spread: number; spreadPct: number };

const STRATEGY_ICON = { mm: Scales, twap: Timer, agentic: Robot } as const;
const STRATEGY_ROLE = {
  mm: 'Continuous resting liquidity bids',
  twap: 'Time-sliced accumulation',
  agentic: 'Autonomous AI execution',
} as const;

function fmtPx(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (n >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

function fmtSz(n: number): string {
  if (n >= 100) return n.toFixed(1);
  if (n >= 1) return n.toFixed(2);
  return n.toFixed(3);
}

/**
 * Dedicated Live L2 Order Book + Bot Split Column alongside the Candlestick Chart.
 * Clicking any price row snaps the Limit Price into the Order Ticket.
 */
export function OrderBookColumn({
  coin,
  exposure,
  openOrders = [],
  activeStrategy,
  onSelectStrategy,
  onPickPrice,
}: {
  coin: string;
  exposure?: Exposure;
  openOrders?: OrderRow[];
  activeStrategy?: 'mm' | 'twap' | 'agentic';
  onSelectStrategy?: (s: 'mm' | 'twap' | 'agentic') => void;
  onPickPrice: (roundedPrice: string) => void;
}) {
  const [tab, setTab] = useState<'book' | 'bots'>('book');

  const q = useQuery<BookPayload>({
    queryKey: ['l2Book', coin],
    refetchInterval: 4000,
    enabled: tab === 'book',
    queryFn: async () => {
      const res = await fetch(`/api/book?coin=${coin}`);
      if (!res.ok) throw new Error('Failed to load order book');
      return res.json();
    },
  });

  const asks = [...(q.data?.asks ?? []).slice(0, 8)].reverse();
  const bids = (q.data?.bids ?? []).slice(0, 8);
  const maxAsk = asks[0]?.total ?? 1;
  const maxBid = bids[bids.length - 1]?.total ?? 1;
  const maxDepth = Math.max(maxAsk, maxBid, 0.0001);

  const limit = Number(exposure?.limit ?? 0);
  const used = Number(exposure?.filled ?? 0) + Number(exposure?.open ?? 0);
  const denom = Math.max(limit, used, 1);

  const userBidPrices = new Set(openOrders.map((o) => Math.round(Number(o.price))));

  const strategies =
    exposure?.byStrategy ??
    ([
      { strategy: 'mm', filled: '0', open: '0' },
      { strategy: 'twap', filled: '0', open: '0' },
      { strategy: 'agentic', filled: '0', open: '0' },
    ] as const);

  return (
    <aside className="flex min-h-0 flex-col border-t border-line bg-canvas xl:border-t-0 xl:border-l">
      {/* Compact Header */}
      <div className="flex min-h-11 flex-none items-center justify-between border-b border-line bg-raised/45 px-3">
        <div role="tablist" aria-label="Order book or bot split" className="flex items-center gap-1 rounded-lg border border-line bg-void p-0.5">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'book'}
            onClick={() => setTab('book')}
            className={cx(
              'rounded-md px-2.5 py-1 text-[11.5px] font-bold transition-colors',
              tab === 'book' ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg-2',
            )}
          >
            Order Book
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'bots'}
            onClick={() => setTab('bots')}
            className={cx(
              'rounded-md px-2.5 py-1 text-[11.5px] font-bold transition-colors',
              tab === 'bots' ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg-2',
            )}
          >
            Bot Split
          </button>
        </div>
        <span className="text-[10px] font-bold tracking-wider text-fg-3 uppercase">
          {tab === 'book' ? 'Click Px' : 'Shared'}
        </span>
      </div>

      {tab === 'book' ? (
        <div className="flex flex-1 flex-col text-[11.5px]">
          <div className="grid grid-cols-3 border-b border-line-subtle px-3 py-1.5 text-[10px] font-bold tracking-wider text-fg-3 uppercase">
            <span>Price</span>
            <span className="text-right">Size</span>
            <span className="text-right">Total</span>
          </div>

          {q.isLoading ? (
            <div className="flex flex-col gap-1.5 px-3 py-2.5">
              {Array.from({ length: 14 }, (_, i) => (
                <Skeleton key={i} className="h-4" />
              ))}
            </div>
          ) : q.isError || (!asks.length && !bids.length) ? (
            <div className="flex flex-1 items-center justify-center p-4 text-center text-[12px] text-fg-3">
              Live L2 order book temporarily unavailable.
            </div>
          ) : (
            <div className="flex flex-1 flex-col justify-between">
              {/* Asks (Jingga Bakar) */}
              <div className="flex flex-col pt-1">
                {asks.map((l) => {
                  const pct = Math.min(100, (l.total / maxDepth) * 100);
                  return (
                    <button
                      key={`a-${l.px}`}
                      type="button"
                      onClick={() => onPickPrice(String(Math.max(1, Math.round(l.px))))}
                      className="relative grid grid-cols-3 px-3 py-[3.5px] text-left transition-colors hover:bg-raised/80"
                    >
                      <span
                        className="pointer-events-none absolute inset-y-[1px] right-0 rounded-l-xs bg-ask/14 transition-[width] duration-300"
                        style={{ width: `${pct}%` }}
                        aria-hidden
                      />
                      <span className="num relative font-bold text-ask-fg">{fmtPx(l.px)}</span>
                      <span className="num relative text-right text-fg-2">{fmtSz(l.sz)}</span>
                      <span className="num relative text-right text-fg-3">{fmtSz(l.total)}</span>
                    </button>
                  );
                })}
              </div>

              {/* Mid & Spread Pill */}
              <div className="my-1 flex items-center justify-between border-y border-line bg-void/85 px-3 py-1.5">
                <span className="num text-[13px] font-bold text-fg">${q.data ? fmtPx(q.data.mid) : '—'}</span>
                <span className="num rounded border border-line bg-canvas px-1.5 py-0.5 text-[10px] font-bold text-fg-3">
                  Spread {q.data ? `${q.data.spreadPct.toFixed(3)}%` : '—'}
                </span>
              </div>

              {/* Bids (Estuary Teal) */}
              <div className="flex flex-col pb-1.5">
                {bids.map((l) => {
                  const pct = Math.min(100, (l.total / maxDepth) * 100);
                  const hasOwn = userBidPrices.has(Math.round(l.px));
                  return (
                    <button
                      key={`b-${l.px}`}
                      type="button"
                      onClick={() => onPickPrice(String(Math.max(1, Math.round(l.px))))}
                      className="relative grid grid-cols-3 px-3 py-[3.5px] text-left transition-colors hover:bg-raised/80"
                    >
                      <span
                        className="pointer-events-none absolute inset-y-[1px] right-0 rounded-l-xs bg-bid/14 transition-[width] duration-300"
                        style={{ width: `${pct}%` }}
                        aria-hidden
                      />
                      <span className="num relative inline-flex items-center gap-1 font-bold text-bid-fg">
                        {hasOwn ? <span className="size-1.5 rounded-full bg-cap-line" title="DemoVenue bot bid (Unichain Sepolia) near this level; it does not rest in this Hyperliquid book" /> : null}
                        {fmtPx(l.px)}
                      </span>
                      <span className="num relative text-right text-fg-2">{fmtSz(l.sz)}</span>
                      <span className="num relative text-right text-fg-3">{fmtSz(l.total)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <p className="mt-auto border-t border-line-subtle px-3 py-1.5 text-[10px] leading-snug text-fg-3">
            Reference book: Hyperliquid (off-chain). <span className="inline-block size-1.5 rounded-full bg-cap-line align-middle" aria-hidden /> = DemoVenue bid (Unichain Sepolia). Click a row to snap price.
          </p>
        </div>
      ) : (
        <div className="flex flex-1 flex-col justify-between gap-3 p-3 text-[12px]">
          <div className="flex flex-col gap-2">
            {strategies.map((s) => {
              const Icon = STRATEGY_ICON[s.strategy];
              const sf = Number(s.filled);
              const so = Number(s.open);
              const fPct = Math.min(100, (sf / denom) * 100);
              const oPct = Math.min(100 - fPct, (so / denom) * 100);
              const selected = activeStrategy === s.strategy;
              return (
                <button
                  key={s.strategy}
                  type="button"
                  onClick={() => onSelectStrategy?.(s.strategy)}
                  className={cx(
                    'flex flex-col gap-2 rounded-xl border p-2.5 text-left transition-all',
                    selected ? 'border-accent/45 bg-accent/8' : 'border-line bg-void/65 hover:border-line-2 hover:bg-raised',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 font-bold text-fg">
                      <Icon size={14} className={selected ? 'text-accent' : 'text-fg-3'} aria-hidden />
                      {STRATEGY_LABEL[s.strategy]}
                    </span>
                    <span className="num text-[11.5px] font-bold text-fg">{sf + so} qty</span>
                  </div>
                  <p className="text-[11px] text-fg-3">{STRATEGY_ROLE[s.strategy]}</p>
                  <div className="flex h-1.5 overflow-hidden rounded-full bg-raised ring-1 ring-line">
                    <div className="bg-bid transition-all duration-300" style={{ width: `${fPct}%` }} />
                    <div className="bg-open-bar transition-all duration-300" style={{ width: `${oPct}%` }} />
                  </div>
                  <div className="num flex items-center justify-between text-[10.5px]">
                    <span className="font-bold text-bid-fg">{s.filled} filled</span>
                    <span className="font-bold text-fg">{s.open} open</span>
                  </div>
                </button>
              );
            })}
          </div>
          <p className="rounded-lg border border-line-subtle bg-void/60 px-2.5 py-2 text-[10.5px] leading-relaxed text-fg-3">
            Click any bot card above to simulate orders under its strategy ID.
          </p>
        </div>
      )}
    </aside>
  );
}

/** Full-width side-by-side L2 Depth Deck inside Chart Tabs. */
export function OrderBookDeck({
  coin,
  leftSlot,
  onPickPrice,
  height = 380,
}: {
  coin: string;
  leftSlot?: ReactNode;
  onPickPrice: (roundedPrice: string) => void;
  height?: number;
}) {
  const q = useQuery<BookPayload>({
    queryKey: ['l2Book', coin],
    refetchInterval: 4000,
    queryFn: async () => {
      const res = await fetch(`/api/book?coin=${coin}`);
      if (!res.ok) throw new Error('Failed to load order book');
      return res.json();
    },
  });

  const bids = q.data?.bids ?? [];
  const asks = q.data?.asks ?? [];
  const maxDepth = Math.max(bids[bids.length - 1]?.total ?? 1, asks[asks.length - 1]?.total ?? 1, 0.0001);

  return (
    <div className="flex flex-col bg-canvas">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line bg-raised/45 px-3.5 py-1">
        <div className="flex items-center gap-3">{leftSlot}</div>
        <div className="flex items-center gap-3 text-[11px] text-fg-3">
          {q.data ? (
            <span className="num">
              Mid <strong className="text-fg">${fmtPx(q.data.mid)}</strong> · Spread {q.data.spreadPct.toFixed(3)}%
            </span>
          ) : null}
          <span>Reference book: Hyperliquid (off-chain)</span>
          <span className="hidden sm:inline">Click any row to snap Limit Price</span>
        </div>
      </div>

      <div className="scroll flex flex-col" style={{ height }}>
        {q.isLoading ? (
          <div className="grid grid-cols-2 gap-3 p-4">
            <div className="flex flex-col gap-1.5">
              {Array.from({ length: 10 }, (_, i) => (
                <Skeleton key={i} className="h-6" />
              ))}
            </div>
            <div className="flex flex-col gap-1.5">
              {Array.from({ length: 10 }, (_, i) => (
                <Skeleton key={i} className="h-6" />
              ))}
            </div>
          </div>
        ) : q.isError || (!bids.length && !asks.length) ? (
          <div className="flex flex-1 items-center justify-center p-6 text-[13px] text-fg-3">
            Live market depth feed temporarily unavailable.
          </div>
        ) : (
          <div className="grid flex-1 grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
            {/* Bids */}
            <div className="flex flex-col">
              <div className="grid grid-cols-3 border-b border-line bg-void/55 px-4 py-2 text-[10px] font-bold tracking-wider text-fg-3 uppercase">
                <span>Total ({coin})</span>
                <span className="text-right">Size</span>
                <span className="text-right text-bid-fg">Bid Price</span>
              </div>
              <div className="flex flex-col divide-y divide-line-subtle">
                {bids.map((l) => {
                  const pct = Math.min(100, (l.total / maxDepth) * 100);
                  return (
                    <button
                      key={`b-${l.px}`}
                      type="button"
                      onClick={() => onPickPrice(String(Math.max(1, Math.round(l.px))))}
                      className="relative grid grid-cols-3 px-4 py-2 text-left text-[12px] transition-colors hover:bg-raised/80"
                    >
                      <span className="pointer-events-none absolute inset-y-0 right-0 bg-bid/12" style={{ width: `${pct}%` }} aria-hidden />
                      <span className="num relative text-fg-3">{fmtSz(l.total)}</span>
                      <span className="num relative text-right text-fg-2">{fmtSz(l.sz)}</span>
                      <span className="num relative text-right font-bold text-bid-fg">${fmtPx(l.px)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Asks */}
            <div className="flex flex-col">
              <div className="grid grid-cols-3 border-b border-line bg-void/55 px-4 py-2 text-[10px] font-bold tracking-wider text-fg-3 uppercase">
                <span className="text-ask-fg">Ask Price</span>
                <span className="text-right">Size</span>
                <span className="text-right">Total ({coin})</span>
              </div>
              <div className="flex flex-col divide-y divide-line-subtle">
                {asks.map((l) => {
                  const pct = Math.min(100, (l.total / maxDepth) * 100);
                  return (
                    <button
                      key={`a-${l.px}`}
                      type="button"
                      onClick={() => onPickPrice(String(Math.max(1, Math.round(l.px))))}
                      className="relative grid grid-cols-3 px-4 py-2 text-left text-[12px] transition-colors hover:bg-raised/80"
                    >
                      <span className="pointer-events-none absolute inset-y-0 left-0 bg-ask/12" style={{ width: `${pct}%` }} aria-hidden />
                      <span className="num relative font-bold text-ask-fg">${fmtPx(l.px)}</span>
                      <span className="num relative text-right text-fg-2">{fmtSz(l.sz)}</span>
                      <span className="num relative text-right text-fg-3">{fmtSz(l.total)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
