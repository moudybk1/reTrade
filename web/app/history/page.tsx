'use client';

import { X } from '@phosphor-icons/react';
import { useState } from 'react';
import { ApiDown, DecisionTag, Empty, ExposureBar, TxLink } from '@/components/guard';
import { Button, ButtonLink, Panel, Skeleton, Tag, cx } from '@/components/ui';
import { STRATEGY_LABEL, clock, useApi } from '@/lib/api';
import type { Decision, Exposure, Page } from '@/lib/api';
import { MARKET, UNICHAIN } from '@/lib/config';

const FILTERS = [
  { label: 'All', type: '' },
  { label: 'Trimmed', type: 'trimmed' },
  { label: 'Rejected', type: 'rejected' },
  { label: 'Released', type: 'released' },
  { label: 'Fills', type: 'fill' },
  { label: 'Limits', type: 'limit' },
];

export default function HistoryPage() {
  const [type, setType] = useState('');
  const [strategy, setStrategy] = useState('');
  const [picked, setPicked] = useState<Decision | null>(null);

  const query = new URLSearchParams({ limit: '100', ...(type && { type }), ...(strategy && { strategy }) });
  const events = useApi<Page<Decision>>(`/markets/${MARKET.symbol}/events?${query}`);
  const exposure = useApi<Exposure>(`/markets/${MARKET.symbol}/exposure`);
  const e = exposure.data;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="display text-[28px] leading-8">History</h1>
        <p className="text-fg-2">Every decision Guard made, newest first.</p>
      </header>

      {events.isError ? <ApiDown retry={() => events.refetch()} /> : null}
      {e && e.limitStatus !== 'unset' ? <ExposureBar limit={Number(e.limit)} filled={Number(e.filled)} open={Number(e.open)} /> : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" aria-label="Decision type" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <Button key={f.label} role="tab" aria-selected={type === f.type} variant={type === f.type ? 'ghost' : 'quiet'} size="sm" className={cx(type === f.type && 'bg-raised-2')} onClick={() => setType(f.type)}>
              {f.label}
            </Button>
          ))}
        </div>
        <select aria-label="Strategy" value={strategy} onChange={(ev) => setStrategy(ev.target.value)} className="h-7 rounded-sm border border-line-2 bg-raised px-2 text-[13px] text-fg">
          <option value="">All Strategies</option>
          {Object.entries(STRATEGY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Panel title="Decisions" aside={events.data ? `${events.data.items.length}${events.data.nextCursor ? '+' : ''}` : null}>
          {!events.data ? (
            <div className="flex flex-col gap-2 p-3">
              {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-6" />)}
            </div>
          ) : events.data.items.length === 0 ? (
            <Empty action={type || strategy ? <Button variant="ghost" onClick={() => { setType(''); setStrategy(''); }}>Clear Filters</Button> : <ButtonLink href="/limit" variant="ghost">Set Limit</ButtonLink>}>
              {type || strategy ? 'No decisions match these filters.' : 'No decisions yet. Set a limit and run a strategy to see them here.'}
            </Empty>
          ) : (
            <ul>
              {events.data.items.map((d) => (
                <li key={d.id} className="border-b border-line last:border-0">
                  <button
                    type="button"
                    onClick={() => setPicked(d)}
                    aria-current={picked?.id === d.id || undefined}
                    className={cx('grid w-full grid-cols-[auto_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3 py-2 text-left text-[13px] transition-colors duration-150 hover:bg-raised sm:grid-cols-[auto_7rem_auto_minmax(0,1fr)_auto]', picked?.id === d.id && 'bg-raised')}
                  >
                    <span className="num text-fg-2">{clock(d.timestamp)}</span>
                    <span className="hidden truncate text-fg-2 sm:block">{d.strategy ? STRATEGY_LABEL[d.strategy] : 'Limit'}</span>
                    <DecisionTag type={d.type} />
                    <span className="col-span-3 truncate sm:col-span-1">{d.sentence}</span>
                    <span className="hidden font-mono text-fg-3 sm:block">{d.txHash.slice(0, 6)}…{d.txHash.slice(-2)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        {picked ? <Detail d={picked} close={() => setPicked(null)} /> : <p className="hidden p-3 text-[13px] text-fg-3 lg:block">Select a decision to see the numbers behind it.</p>}
      </div>
    </div>
  );
}

/** The numbers at the moment of the decision. A side panel on desktop, a bottom sheet below 1024px. */
function Detail({ d, close }: { d: Decision; close: () => void }) {
  const s = d.snapshot;
  const sized = d.type === 'reserved' || d.type === 'trimmed' || d.type === 'rejected';
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 max-h-[70dvh] lg:sticky lg:top-20 lg:z-auto lg:max-h-none">
      <Panel
        title={d.strategy ? STRATEGY_LABEL[d.strategy] : 'Limit'}
        aside={<Button variant="quiet" size="xs" aria-label="Close details" onClick={close}><X size={14} /></Button>}
        className="max-h-[70dvh] rounded-b-none shadow-[0_-24px_48px_-12px_rgb(0_0_0/0.7)] lg:max-h-none lg:rounded-b-md lg:shadow-none"
        bodyClassName="flex flex-col gap-4 p-4"
      >
        <p className="text-[15px] font-medium text-balance">{d.sentence}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-[13px]">
          <Row k="Limit" v={s.limit} />
          <Row k="Filled" v={s.filled} />
          <Row k="Open" v={s.open} />
          {sized ? <Row k="Room Left" v={s.remainingBefore ?? '0'} note={d.type === 'rejected' ? 'nothing to give' : `accepted ${d.accepted}`} /> : null}
        </dl>
        <ExposureBar limit={Number(s.limit)} filled={Number(s.filled)} open={Number(s.open)} />
        <dl className="grid grid-cols-[auto_1fr] items-center gap-x-6 gap-y-1.5 border-t border-line pt-3 text-[13px]">
          <dt className="label">Transaction</dt>
          <dd><TxLink chainId={UNICHAIN} hash={d.txHash} copy /></dd>
          {d.orderId ? (
            <>
              <dt className="label">Order</dt>
              <dd>
                <span className="num">#{d.orderId}</span> on DemoVenue
              </dd>
            </>
          ) : null}
          <dt className="label">Type</dt>
          <dd><Tag>{d.type}</Tag></dd>
        </dl>
      </Panel>
    </div>
  );
}

function Row({ k, v, note }: { k: string; v: string; note?: string }) {
  return (
    <>
      <dt className="label self-center">{k}</dt>
      <dd>
        <span className="num">{v}</span>
        {note ? <span className="text-fg-2"> ← {note}</span> : null}
      </dd>
    </>
  );
}
