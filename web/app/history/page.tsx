'use client';

import { ArrowLeft, X } from '@phosphor-icons/react';
import { useEffect, useState } from 'react';
import { ApiDown, DecisionTag, Empty, ExposureBar, IndexerDown, TxLink } from '@/components/guard';
import { useMarket } from '@/components/market';
import { Button, ButtonLink, Panel, Skeleton, cx } from '@/components/ui';
import { STRATEGY_LABEL, clock, useApi } from '@/lib/api';
import type { Decision, Page } from '@/lib/api';
import { UNICHAIN } from '@/lib/config';

const FILTERS = [
  { label: 'All', type: '' },
  { label: 'Accepted', type: 'reserved' },
  { label: 'Trimmed', type: 'trimmed' },
  { label: 'Rejected', type: 'rejected' },
  { label: 'Released', type: 'released' },
  { label: 'Filled', type: 'fill' },
  { label: 'Cap Synced', type: 'limit' },
];

export default function HistoryPage() {
  const { market } = useMarket();
  const [type, setType] = useState('');
  const [strategy, setStrategy] = useState('');
  const [picked, setPicked] = useState<Decision | null>(null);
  useEffect(() => setPicked(null), [market.symbol]);

  const query = new URLSearchParams({ limit: '100', ...(type && { type }), ...(strategy && { strategy }) });
  const events = useApi<Page<Decision>>(`/markets/${market.symbol}/events?${query}`);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <ButtonLink href="/trade" variant="subtle" size="sm">
            <ArrowLeft size={14} aria-hidden />
            Terminal
          </ButtonLink>
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-fg">{market.symbol} Guard Decision Ledger</h1>
            <p className="text-[12.5px] text-fg-3">Inspect exact onchain cap, filled, and open math recorded at every block.</p>
          </div>
        </div>
      </div>

      {events.isError ? <ApiDown retry={() => events.refetch()} /> : null}

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Decision type" className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-canvas p-1">
          {FILTERS.map((f) => {
            const on = type === f.type;
            return (
              <button
                key={f.label}
                type="button"
                role="tab"
                aria-selected={on}
                onClick={() => setType(f.type)}
                className={cx(
                  'rounded-lg px-2.5 py-1 text-[12px] font-semibold transition-colors',
                  on ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg-2',
                )}
              >
                {f.label}
              </button>
            );
          })}
        </div>
        <select
          aria-label="Filter by strategy"
          value={strategy}
          onChange={(ev) => setStrategy(ev.target.value)}
          className="h-9 rounded-xl border border-line-2 bg-canvas px-3 text-[12px] font-medium text-fg focus:border-accent focus:outline-none"
        >
          <option value="">All Bot Strategies</option>
          {Object.entries(STRATEGY_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>

      {/* Main Split: Decisions List (8) + Math Inspector (4) */}
      <div className="grid items-start gap-5 lg:grid-cols-12">
        <Panel
          title={`${market.symbol} Guard Events`}
          subtitle="Click any row to inspect block level exposure math"
          aside={events.data ? `${events.data.items.length}${events.data.nextCursor ? '+' : ''}` : null}
          className="lg:col-span-8"
        >
          {events.isLoading ? (
            <div className="flex flex-col gap-2 p-5">
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} className="h-9" />
              ))}
            </div>
          ) : events.isError ? (
            <Empty
              title="Decision ledger unavailable"
              action={
                <Button variant="ghost" size="xs" onClick={() => events.refetch()}>
                  Reconnect
                </Button>
              }
            >
              <IndexerDown dev={<>Start <code className="rounded bg-void px-1.5 py-0.5 font-mono text-accent">npm run indexer</code> to inspect historical ExposureGuard events.</>} />
            </Empty>
          ) : !events.data || events.data.items.length === 0 ? (
            <Empty
              title="No decisions match"
              action={
                type || strategy ? (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      setType('');
                      setStrategy('');
                    }}
                  >
                    Clear Filters
                  </Button>
                ) : (
                  <ButtonLink href="/trade" variant="ghost" size="xs">
                    Open Terminal
                  </ButtonLink>
                )
              }
            >
              {type || strategy ? 'Try clearing your active filters.' : `No guard decisions recorded for ${market.symbol} yet.`}
            </Empty>
          ) : (
            <ul className="divide-y divide-line-subtle">
              {events.data.items.map((d) => {
                const selected = picked?.id === d.id;
                return (
                  <li key={d.id}>
                    <button
                      type="button"
                      onClick={() => setPicked(d)}
                      aria-current={selected || undefined}
                      className={cx(
                        'grid w-full grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 border-l-2 px-4 py-3 text-left text-[13px] transition-colors sm:grid-cols-[4.5rem_6.5rem_6rem_minmax(0,1fr)_auto]',
                        selected ? 'border-l-accent bg-raised-2/80' : 'border-l-transparent hover:bg-raised/50',
                      )}
                    >
                      <span className="num text-[12px] text-fg-3">{clock(d.timestamp)}</span>
                      <span className="hidden truncate text-[12px] font-medium text-fg-2 sm:block">
                        {d.strategy ? STRATEGY_LABEL[d.strategy] : 'Risk Guard'}
                      </span>
                      <div>
                        <DecisionTag type={d.type} />
                      </div>
                      <span className="col-span-3 truncate text-fg sm:col-span-1">{d.sentence}</span>
                      <span className="hidden font-mono text-[11px] text-fg-3 sm:block">
                        {d.txHash.slice(0, 6)}…{d.txHash.slice(-4)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <div className="lg:col-span-4">
          {picked ? (
            <Detail d={picked} close={() => setPicked(null)} />
          ) : (
            <div className="bezel-shell hidden lg:block">
              <div className="bezel-core flex flex-col gap-3 p-5 text-[12.5px]">
                <h2 className="text-[14px] font-bold text-fg">Block Math Inspector</h2>
                <p className="text-fg-2">Select any decision row to inspect the exact cap, filled, open, and room math recorded at that block.</p>
                <dl className="flex flex-col gap-2.5 border-t border-line pt-3.5">
                  <LegendRow type="reserved" text="Fit within shared room; placed in full." />
                  <LegendRow type="trimmed" text="Exceeded room; auto trimmed to fit cap." />
                  <LegendRow type="rejected" text="0 room left or paused; blocked safely." />
                  <LegendRow type="released" text="Open bid cancelled by operator, venue, or cap drop." />
                  <LegendRow type="fill" text="Reactive settled a DemoVenue fill." />
                  <LegendRow type="limit" text="New cap synced from Base Sepolia." />
                </dl>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function LegendRow({ type, text }: { type: Decision['type']; text: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <div className="w-[5.5rem] flex-none">
        <DecisionTag type={type} />
      </div>
      <span className="text-[12px] text-fg-3">{text}</span>
    </div>
  );
}

function Detail({ d, close }: { d: Decision; close: () => void }) {
  const s = d.snapshot;
  const sized = d.type === 'reserved' || d.type === 'trimmed' || d.type === 'rejected';
  return (
    <div className="fixed inset-x-0 bottom-16 z-40 max-h-[75dvh] p-2 lg:sticky lg:top-[114px] lg:bottom-auto lg:z-auto lg:max-h-none lg:p-0">
      <div className="bezel-shell">
        <div className="bezel-core flex flex-col gap-4 p-5">
          <div className="flex items-center justify-between border-b border-line pb-3">
            <span className="text-[13.5px] font-bold text-fg">{d.strategy ? STRATEGY_LABEL[d.strategy] : 'Limit Update'}</span>
            <Button variant="quiet" size="xs" aria-label="Close details" onClick={close}>
              <X size={13} />
            </Button>
          </div>

          <div className="flex items-start justify-between gap-2">
            <p className="text-[13.5px] font-medium leading-snug text-fg">{d.sentence}</p>
            <DecisionTag type={d.type} />
          </div>

          {sized ? (
            <p className="num rounded-xl border border-line bg-void/75 px-3.5 py-2.5 text-[12px] text-fg-2">
              {s.limit} cap − {s.filled} filled − {s.open} open = <strong className="text-fg">{s.remainingBefore ?? '0'}</strong> room
            </p>
          ) : null}

          <ExposureBar limit={Number(s.limit)} filled={Number(s.filled)} open={Number(s.open)} />

          <dl className="flex flex-col gap-2 border-t border-line pt-3 text-[12px]">
            <div className="flex items-center justify-between">
              <dt className="text-fg-3">Timestamp</dt>
              <dd className="num text-fg-2">{clock(d.timestamp)}</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-fg-3">Transaction</dt>
              <dd>
                <TxLink chainId={UNICHAIN} hash={d.txHash} copy />
              </dd>
            </div>
            {d.orderId ? (
              <div className="flex items-center justify-between">
                <dt className="text-fg-3">Order ID</dt>
                <dd className="num font-semibold text-fg">#{d.orderId}</dd>
              </div>
            ) : null}
            {d.requested ? (
              <div className="flex items-center justify-between">
                <dt className="text-fg-3">Requested → Accepted</dt>
                <dd className="num font-semibold text-fg">
                  {d.requested} → {d.accepted}
                </dd>
              </div>
            ) : null}
          </dl>
        </div>
      </div>
    </div>
  );
}
