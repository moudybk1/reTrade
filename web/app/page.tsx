'use client';

import Link from 'next/link';
import { ApiDown, DecisionTag, ExposureBar, LimitStatus, Stat } from '@/components/guard';
import { ButtonLink, Notice, Panel, Skeleton } from '@/components/ui';
import { STRATEGY_LABEL, useApi, useNow } from '@/lib/api';
import type { Decision, Exposure, Latency, Page } from '@/lib/api';
import { MARKET } from '@/lib/config';

export default function Overview() {
  const exposure = useApi<Exposure>(`/markets/${MARKET.symbol}/exposure`);
  const events = useApi<Page<Decision>>(`/markets/${MARKET.symbol}/events?limit=5`);
  const latency = useApi<Latency>('/stats/latency');
  const now = useNow();
  const e = exposure.data;

  const limit = Number(e?.limit ?? 0);
  const filled = Number(e?.filled ?? 0);
  const open = Number(e?.open ?? 0);
  const pendingFor = e?.limitStatus === 'pending' && e.registry ? Math.max(0, now - e.registry.setAt) : null;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="display text-[28px] leading-8">One limit. Three strategies. No keeper.</h1>
        <p className="max-w-[60ch] text-fg-2">Guard holds every Monday strategy to one long limit, enforced on-chain.</p>
      </header>

      {exposure.isError ? <ApiDown retry={() => exposure.refetch()} /> : null}

      <Panel
        title="Exposure"
        aside={
          <>
            <span>{MARKET.symbol}</span>
            {e ? <LimitStatus status={e.limitStatus} seconds={e.limitStatus === 'pending' ? pendingFor : e.guard.latencySec} /> : null}
          </>
        }
        bodyClassName="p-4"
      >
        {!e ? (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-[54px]" />)}
            </div>
            <Skeleton className="h-3" />
          </div>
        ) : e.limitStatus === 'unset' ? (
          <div className="flex flex-col items-start gap-3">
            <p className="text-fg-2">No limit yet. All orders are rejected.</p>
            <ButtonLink href="/limit" variant="ghost">Set Limit</ButtonLink>
          </div>
        ) : (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <Stat label="Limit" value={e.limit} unit="contracts" />
              <Stat label="Filled" value={e.filled} unit="contracts" />
              <Stat label="Open" value={e.open} unit="contracts" />
              <Stat label="Remaining" value={e.remaining} unit="contracts" />
            </div>
            <ExposureBar limit={limit} filled={filled} open={open} />
            {filled > limit ? <Notice tone="warn">Filled size is above your limit. Guard will not sell it.</Notice> : null}
          </div>
        )}
      </Panel>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Panel title="By Strategy">
          {!e ? (
            <Rows n={3} />
          ) : (
            <ul>
              {e.byStrategy.map((s) => (
                <li key={s.strategy} className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 text-[13px] last:border-0">
                  <span>{STRATEGY_LABEL[s.strategy]}</span>
                  <span className="num text-fg-2">
                    {s.open} open · {s.filled} filled
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Last Decisions" aside={<Link href="/history" className="hover:text-fg">History</Link>}>
          {!events.data ? (
            <Rows n={5} />
          ) : events.data.items.length === 0 ? (
            <p className="p-3 text-[13px] text-fg-2">No decisions yet.</p>
          ) : (
            <ul>
              {events.data.items.map((d) => (
                <li key={d.id} className="flex items-center gap-2.5 border-b border-line px-3 py-2 text-[13px] last:border-0">
                  <DecisionTag type={d.type} />
                  <span className="min-w-0 truncate" title={d.sentence}>{d.sentence}</span>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Latency" aside={<Link href="/loop" className="hover:text-fg">Loop</Link>} className="sm:col-span-2 lg:col-span-1">
          {!latency.data ? (
            <Rows n={3} />
          ) : (
            <ul>
              {latency.data.paths.map((p) => (
                <li key={p.kind} className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 text-[13px] last:border-0">
                  <span className="capitalize">{p.kind}</span>
                  <span className="num text-fg-2">
                    {p.count === 0 ? 'No loops yet' : `median ${p.medianSec} s · ${p.count} ${p.count === 1 ? 'loop' : 'loops'}`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}

function Rows({ n }: { n: number }) {
  return (
    <div className="flex flex-col gap-2 p-3">
      {Array.from({ length: n }, (_, i) => <Skeleton key={i} className="h-5" />)}
    </div>
  );
}
