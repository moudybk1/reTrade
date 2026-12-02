'use client';

import { Robot, Scales, Timer } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { STRATEGY_LABEL } from '@/lib/api';
import type { Exposure } from '@/lib/api';
import { Skeleton, cx } from './ui';

type Level = { px: number; sz: number; total: number };
type BookPayload = { coin: string; bids: Level[]; asks: Level[]; mid: number; spread: number; spreadPct: number };

const STRATEGY_ICON = { mm: Scales, twap: Timer, agentic: Robot } as const;
const STRATEGY_ROLE = {
  mm: 'Continuous resting bids',
  twap: 'Time-sliced batches',
  agentic: 'Directional AI trades',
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

export function OrderBookColumn({
  coin,
  exposure,
  onPickPrice,
}: {
  coin: string;
  exposure?: Exposure;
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

  const asks = [...(q.data?.asks ?? [])].reverse(); // lowest ask sits directly above spread
  const bids = q.data?.bids ?? [];
  const maxAsk = asks[0]?.total ?? 1;
  const maxBid = bids[bids.length - 1]?.total ?? 1;
  const maxDepth = Math.max(maxAsk, maxBid, 0.0001);

  const limit = Number(exposure?.limit ?? 0);
  const used = Number(exposure?.filled ?? 0) + Number(exposure?.open ?? 0);
  const denom = Math.max(limit, used, 1);

  return (
    <aside className="flex min-h-0 flex-col bg-canvas">
      {/* Tabs header */}
      <div className="flex h-10 flex-none items-center justify-between border-b border-line px-3">
        <div role="tablist" aria-label="Market book or bots" className="flex h-full items-stretch gap-3">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'book'}
            onClick={() => setTab('book')}
            className={cx(
              'relative inline-flex items-center text-[12px] font-medium transition-colors',
              tab === 'book' ? 'text-fg' : 'text-fg-3 hover:text-fg-2',
            )}
          >
            Order Book
            {tab === 'book' ? <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" /> : null}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'bots'}
            onClick={() => setTab('bots')}
            className={cx(
              'relative inline-flex items-center text-[12px] font-medium transition-colors',
              tab === 'bots' ? 'text-fg' : 'text-fg-3 hover:text-fg-2',
            )}
          >
            Bots (3)
            {tab === 'bots' ? <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" /> : null}
          </button>
        </div>
        <span className="text-[10px] font-medium tracking-wider text-fg-3 uppercase">
          {tab === 'book' ? 'Click px' : 'Shared cap'}
        </span>
      </div>

      {tab === 'book' ? (
        <div className="flex flex-1 flex-col text-[11px]">
          {/* Column headers */}
          <div className="grid grid-cols-3 px-3 py-1.5 text-[10px] font-medium tracking-wider text-fg-3 uppercase">
            <span>Price</span>
            <span className="text-right">Size ({coin})</span>
            <span className="text-right">Total</span>
          </div>

          {q.isLoading ? (
            <div className="flex flex-col gap-1.5 px-3 py-2">
              {Array.from({ length: 16 }, (_, i) => <Skeleton key={i} className="h-4" />)}
            </div>
          ) : q.isError || (!asks.length && !bids.length) ? (
            <div className="flex flex-1 items-center justify-center p-4 text-center text-[12px] text-fg-3">
              Live L2 order book unavailable.
            </div>
          ) : (
            <div className="flex flex-1 flex-col justify-between">
              {/* Asks (Red / Coral) */}
              <div className="flex flex-col">
                {asks.map((l) => {
                  const pct = Math.min(100, (l.total / maxDepth) * 100);
                  return (
                    <button
                      key={`a-${l.px}`}
                      type="button"
                      onClick={() => onPickPrice(String(Math.max(1, Math.round(l.px))))}
                      className="relative grid grid-cols-3 px-3 py-[3px] text-left transition-colors hover:bg-raised-2/60"
                    >
                      <span
                        className="pointer-events-none absolute inset-y-0 right-0 bg-ask/14"
                        style={{ width: `${pct}%` }}
                        aria-hidden
                      />
                      <span className="num relative font-medium text-ask-fg">{fmtPx(l.px)}</span>
                      <span className="num relative text-right text-fg-2">{fmtSz(l.sz)}</span>
                      <span className="num relative text-right text-fg-3">{fmtSz(l.total)}</span>
                    </button>
                  );
                })}
              </div>

              {/* Spread / Mid Bar */}
              <div className="my-1 flex items-center justify-between border-y border-line bg-void/65 px-3 py-1.5">
                <span className="num text-[13px] font-semibold text-fg">
                  ${q.data ? fmtPx(q.data.mid) : '—'}
                </span>
                <span className="num text-[10px] text-fg-3">
                  Spread {q.data ? `${q.data.spreadPct.toFixed(3)}%` : '—'}
                </span>
              </div>

              {/* Bids (Green / Bid) */}
              <div className="flex flex-col pb-1.5">
                {bids.map((l) => {
                  const pct = Math.min(100, (l.total / maxDepth) * 100);
                  return (
                    <button
                      key={`b-${l.px}`}
                      type="button"
                      onClick={() => onPickPrice(String(Math.max(1, Math.round(l.px))))}
                      className="relative grid grid-cols-3 px-3 py-[3px] text-left transition-colors hover:bg-raised-2/60"
                    >
                      <span
                        className="pointer-events-none absolute inset-y-0 right-0 bg-bid/14"
                        style={{ width: `${pct}%` }}
                        aria-hidden
                      />
                      <span className="num relative font-medium text-bid-fg">{fmtPx(l.px)}</span>
                      <span className="num relative text-right text-fg-2">{fmtSz(l.sz)}</span>
                      <span className="num relative text-right text-fg-3">{fmtSz(l.total)}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-1 flex-col gap-3 p-3.5 text-[12px]">
          <p className="text-[11px] leading-relaxed text-fg-3">
            All 3 automated strategies share one on-chain cap on ExposureGuard.
          </p>
          {!exposure ? (
            <div className="flex flex-col gap-2">
              {[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}
            </div>
          ) : (
            <div className="flex flex-col divide-y divide-line border-y border-line">
              {exposure.byStrategy.map((s) => {
                const Icon = STRATEGY_ICON[s.strategy];
                const sf = Number(s.filled);
                const so = Number(s.open);
                const fPct = Math.min(100, (sf / denom) * 100);
                const oPct = Math.min(100 - fPct, (so / denom) * 100);
                return (
                  <div key={s.strategy} className="flex flex-col gap-2 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-fg">
                        <Icon size={14} className="text-accent" aria-hidden />
                        {STRATEGY_LABEL[s.strategy]}
                      </span>
                      <span className="num text-[11px] font-semibold text-fg">{sf + so}</span>
                    </div>
                    <p className="text-[11px] text-fg-3">{STRATEGY_ROLE[s.strategy]}</p>
                    <div className="flex h-1.5 overflow-hidden rounded-full bg-raised-2">
                      <div className="bg-bid" style={{ width: `${fPct}%` }} />
                      <div className="bg-accent" style={{ width: `${oPct}%` }} />
                    </div>
                    <div className="num flex items-center justify-between text-[11px] text-fg-3">
                      <span className="text-bid-fg">{s.filled} filled</span>
                      <span className="text-accent">{s.open} open</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
