'use client';

import { ArrowRight, ArrowUpRight } from '@phosphor-icons/react';
import { useState } from 'react';
import { LatencyBarChart } from '@/components/charts';
import { ApiDown, CopyButton, Empty, TxLink } from '@/components/guard';
import { useMarket } from '@/components/market';
import { ButtonLink, Panel, Skeleton, Tag, cx } from '@/components/ui';
import { clock, useApi, useNow } from '@/lib/api';
import type { Latency, Loop, Page } from '@/lib/api';
import { ADDRESS, CHAIN, CONTRACT_CHAIN, explorer } from '@/lib/config';

const KINDS = ['', 'limit', 'fill', 'cancel'] as const;
const CONTRACT_META = {
  registry: { label: 'LimitRegistry', role: 'Stores trader max long cap & emits LimitSet' },
  reactive: { label: 'ExposureReactive', role: 'Subscribes to origin logs & requests callbacks' },
  guard: { label: 'ExposureGuard', role: 'Enforces shared cap & cancels excess bids' },
  venue: { label: 'DemoVenue', role: 'Order book emitting OrderFilled & OrderCancelled' },
} as const;

const PATH_INFO: Record<'limit' | 'fill' | 'cancel', { route: string; desc: string }> = {
  limit: { route: 'Base → Lasna → Uni', desc: 'Syncs cap & auto-cancels excess bids' },
  fill: { route: 'Uni → Lasna → Uni', desc: 'Moves executed size from open to filled' },
  cancel: { route: 'Uni → Lasna → Uni', desc: 'Frees room after venue-side cancel' },
};

export default function LoopPage() {
  const { market } = useMarket();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('');
  const [onlySelected, setOnlySelected] = useState(false);
  const query = new URLSearchParams({
    limit: '100',
    ...(kind && { kind }),
    ...(onlySelected && { market: market.symbol }),
  });
  const loops = useApi<Page<Loop>>(`/loops?${query}`);
  const latency = useApi<Latency>('/stats/latency');
  const now = useNow();

  return (
    <div className="flex flex-col gap-5">
      {loops.isError ? <ApiDown retry={() => loops.refetch()} /> : null}

      {/* Path Latency Summary Strip */}
      <div className="grid gap-4 md:grid-cols-3">
        {(['limit', 'fill', 'cancel'] as const).map((k) => {
          const p = latency.data?.paths.find((x) => x.kind === k);
          return (
            <section key={k} className="panel flex flex-col justify-between gap-3 p-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-[13px] font-semibold capitalize text-fg">{k} Path</h2>
                  <p className="text-[11px] text-fg-3">{PATH_INFO[k].desc}</p>
                </div>
                <Tag>{PATH_INFO[k].route}</Tag>
              </div>
              {!p ? (
                <Skeleton className="h-10" />
              ) : p.count === 0 ? (
                <p className="text-[12px] text-fg-3">No completed loops yet.</p>
              ) : (
                <dl className="grid grid-cols-3 gap-3 border-t border-line pt-3">
                  <Figure k="Loops" v={String(p.count)} />
                  <Figure k="Median" v={`${p.medianSec} s`} accent />
                  <Figure k="Max" v={`${p.maxSec} s`} />
                </dl>
              )}
            </section>
          );
        })}
      </div>

      {/* On-Chain Latency Chart */}
      <LatencyBarChart loops={loops.data?.items ?? []} />

      {/* Filter toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="Loop path filter" className="flex flex-wrap items-center gap-1 rounded-md border border-line bg-canvas p-1">
            {KINDS.map((k) => {
              const on = kind === k;
              return (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setKind(k)}
                  className={cx(
                    'rounded px-2.5 py-1 text-[12px] font-medium capitalize transition-colors',
                    on ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg',
                  )}
                >
                  {k || 'All'}
                </button>
              );
            })}
          </div>
          <div role="tablist" aria-label="Market scope" className="flex items-center gap-1 rounded-md border border-line bg-canvas p-1">
            <button
              type="button"
              role="tab"
              aria-selected={!onlySelected}
              onClick={() => setOnlySelected(false)}
              className={cx(
                'rounded px-2.5 py-1 text-[12px] font-medium transition-colors',
                !onlySelected ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg',
              )}
            >
              All Markets
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={onlySelected}
              onClick={() => setOnlySelected(true)}
              className={cx(
                'rounded px-2.5 py-1 text-[12px] font-medium transition-colors',
                onlySelected ? 'bg-raised-2 text-accent' : 'text-fg-3 hover:text-fg',
              )}
            >
              {market.symbol} Only
            </button>
          </div>
        </div>
        <span className="text-[11px] text-fg-3">On-chain timestamp delta (1 s block resolution)</span>
      </div>

      {/* 3-Hop Proof Table */}
      <Panel title="Cross-Chain Reactive Loops" subtitle="Origin tx → Reactive Lasna relay → Unichain callback">
        {!loops.data ? (
          <div className="flex flex-col gap-2 p-5">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-8" />)}
          </div>
        ) : loops.data.items.length === 0 ? (
          <Empty action={<ButtonLink href="/limit" variant="ghost" size="xs">Set Limit</ButtonLink>}>
            {kind || onlySelected
              ? `No ${kind ? `${kind} ` : ''}loops recorded${onlySelected ? ` for ${market.symbol}` : ''} yet.`
              : 'No loops recorded yet.'}
          </Empty>
        ) : (
          <div className="scroll">
            <table className="w-full min-w-[840px] text-[13px]">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="label px-4 py-2.5 sm:px-5">Time</th>
                  <th className="label px-4 py-2.5">Market</th>
                  <th className="label px-4 py-2.5">Path</th>
                  <th className="label px-4 py-2.5">1. Origin</th>
                  <th className="label px-4 py-2.5">2. Reactive</th>
                  <th className="label px-4 py-2.5">3. Callback</th>
                  <th className="label px-4 py-2.5 text-right sm:px-5">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loops.data.items.map((l) => (
                  <tr key={l.id} className="transition-colors hover:bg-raised/45">
                    <td className="num px-4 py-2.5 text-fg-3 sm:px-5">{clock(l.origin.timestamp)}</td>
                    <td className="px-4 py-2.5 text-[12px] font-semibold text-fg">{l.market ?? '—'}</td>
                    <td className="px-4 py-2.5">
                      <Tag tone={l.kind === 'limit' ? 'accent' : l.kind === 'fill' ? 'bid' : 'neutral'}>{l.kind}</Tag>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-2">
                        <TxLink chainId={l.origin.chainId} hash={l.origin.txHash} tag />
                        <ArrowRight size={11} className="text-fg-3" aria-hidden />
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="inline-flex items-center gap-2">
                        {l.reactive ? <TxLink chainId={l.reactive.chainId} hash={l.reactive.txHash} tag /> : <Waiting status={l.status} />}
                        <ArrowRight size={11} className="text-fg-3" aria-hidden />
                      </span>
                    </td>
                    <td className="px-4 py-2.5">
                      {l.callback ? <TxLink chainId={l.callback.chainId} hash={l.callback.txHash} tag /> : <Waiting status={l.status} />}
                    </td>
                    <td className="num px-4 py-2.5 text-right sm:px-5">
                      {l.latencySec !== null ? (
                        <span className="font-semibold text-bid-fg">{l.latencySec} s</span>
                      ) : l.status === 'stale' ? (
                        <span className="text-fg-3">stale</span>
                      ) : (
                        <span className="text-warn">{Math.max(0, now - l.origin.timestamp)} s …</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {/* Deployed Contracts */}
      <Panel id="contracts" title="Deployed Contracts" className="scroll-mt-20">
        <ul className="divide-y divide-line">
          {(Object.keys(CONTRACT_META) as (keyof typeof CONTRACT_META)[]).map((name) => {
            const chainId = CONTRACT_CHAIN[name];
            const href = explorer(chainId, 'address', ADDRESS[name]);
            return (
              <li key={name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-4 py-3 text-[13px] transition-colors hover:bg-raised/45 sm:px-5">
                <div className="flex items-center gap-2.5">
                  <span className="font-semibold text-fg">{CONTRACT_META[name].label}</span>
                  <Tag>{CHAIN[chainId].name}</Tag>
                  <span className="hidden text-[12px] text-fg-3 md:inline">{CONTRACT_META[name].role}</span>
                </div>
                <span className="flex items-center gap-1 font-mono text-[12px] text-fg-2">
                  {href ? (
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 break-all transition-colors hover:bg-raised-2 hover:text-fg"
                    >
                      {ADDRESS[name]}
                      <ArrowUpRight size={12} className="shrink-0" aria-hidden />
                    </a>
                  ) : (
                    <span className="break-all">{ADDRESS[name]}</span>
                  )}
                  <CopyButton value={ADDRESS[name]} label={`Copy ${CONTRACT_META[name].label} address`} />
                </span>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}

function Figure({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="label">{k}</dt>
      <dd className={cx('num text-[18px] leading-6 font-semibold', accent ? 'text-accent' : 'text-fg')}>{v}</dd>
    </div>
  );
}

function Waiting({ status }: { status: Loop['status'] }) {
  return status === 'pending' ? <span className="text-[12px] text-warn">pending…</span> : <span className="text-[12px] text-fg-3">none</span>;
}
