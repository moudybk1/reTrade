'use client';

import { useState } from 'react';
import { ApiDown, CopyButton, Empty, TxLink } from '@/components/guard';
import { Button, ButtonLink, Panel, Skeleton, cx } from '@/components/ui';
import { clock, useApi, useNow } from '@/lib/api';
import type { Latency, Loop, Page } from '@/lib/api';
import { ADDRESS, CHAIN, CONTRACT_CHAIN, explorer } from '@/lib/config';

const KINDS = ['', 'limit', 'fill', 'cancel'] as const;
const CONTRACT_LABEL = { registry: 'LimitRegistry', reactive: 'ExposureReactive', guard: 'ExposureGuard', venue: 'DemoVenue' } as const;

export default function LoopPage() {
  const [kind, setKind] = useState<(typeof KINDS)[number]>('');
  const loops = useApi<Page<Loop>>(`/loops?limit=100${kind ? `&kind=${kind}` : ''}`);
  const latency = useApi<Latency>('/stats/latency');
  const now = useNow();

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="display text-[28px] leading-8">Loop</h1>
        <p className="text-fg-2">Origin event, Reactive, callback. Every hop is a transaction you can open.</p>
      </header>

      {loops.isError ? <ApiDown retry={() => loops.refetch()} /> : null}

      <div className="grid gap-4 sm:grid-cols-3">
        {(['limit', 'fill', 'cancel'] as const).map((k) => {
          const p = latency.data?.paths.find((x) => x.kind === k);
          return (
            <Panel key={k} title={<span className="capitalize">{k} Path</span>} bodyClassName="p-3">
              {!p ? (
                <Skeleton className="h-[62px]" />
              ) : p.count === 0 ? (
                <p className="text-[13px] text-fg-2">No loops yet.</p>
              ) : (
                <dl className="grid grid-cols-3 gap-3">
                  <Figure k="Loops" v={String(p.count)} />
                  <Figure k="Median" v={`${p.medianSec} s`} />
                  <Figure k="Max" v={`${p.maxSec} s`} />
                </dl>
              )}
            </Panel>
          );
        })}
      </div>

      <div role="tablist" aria-label="Path" className="flex flex-wrap gap-1">
        {KINDS.map((k) => (
          <Button key={k} role="tab" aria-selected={kind === k} variant={kind === k ? 'ghost' : 'quiet'} size="sm" className={cx('capitalize', kind === k && 'bg-raised-2')} onClick={() => setKind(k)}>
            {k || 'All'}
          </Button>
        ))}
      </div>

      <Panel title="Loops" aside={<span title="Callback block timestamp minus origin block timestamp. Block timestamps have one second resolution.">Latency from on-chain timestamps, 1 s resolution</span>}>
        {!loops.data ? (
          <div className="flex flex-col gap-2 p-3">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-6" />)}
          </div>
        ) : loops.data.items.length === 0 ? (
          <Empty action={<ButtonLink href="/limit" variant="ghost">Set Limit</ButtonLink>}>
            {kind ? `No ${kind} loops yet.` : 'No loops yet. Set a limit to create the first one.'}
          </Empty>
        ) : (
          <div className="scroll">
            <table className="w-full min-w-[760px] text-[13px]">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="label px-3 py-2">Time</th>
                  <th className="label px-3 py-2">Path</th>
                  <th className="label px-3 py-2">Origin</th>
                  <th className="label px-3 py-2">Reactive</th>
                  <th className="label px-3 py-2">Callback</th>
                  <th className="label px-3 py-2 text-right">Latency</th>
                </tr>
              </thead>
              <tbody>
                {loops.data.items.map((l) => (
                  <tr key={l.id} className="border-b border-line last:border-0">
                    <td className="num px-3 py-2 text-fg-2">{clock(l.origin.timestamp)}</td>
                    <td className="px-3 py-2 capitalize">{l.kind}</td>
                    <td className="px-3 py-2"><TxLink chainId={l.origin.chainId} hash={l.origin.txHash} tag /></td>
                    <td className="px-3 py-2">{l.reactive ? <TxLink chainId={l.reactive.chainId} hash={l.reactive.txHash} tag /> : <Waiting status={l.status} />}</td>
                    <td className="px-3 py-2">{l.callback ? <TxLink chainId={l.callback.chainId} hash={l.callback.txHash} tag /> : <Waiting status={l.status} />}</td>
                    <td className="num px-3 py-2 text-right">
                      {l.latencySec !== null ? `${l.latencySec} s` : l.status === 'stale' ? <span className="text-fg-3">stale</span> : <span className="text-warn">{Math.max(0, now - l.origin.timestamp)} s …</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Contracts" className="scroll-mt-20" bodyClassName="p-0">
        <ul id="contracts">
          {(Object.keys(CONTRACT_LABEL) as (keyof typeof CONTRACT_LABEL)[]).map((name) => {
            const href = explorer(CONTRACT_CHAIN[name], 'address', ADDRESS[name]);
            return (
              <li key={name} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-3 py-2 text-[13px] last:border-0">
                <span>
                  {CONTRACT_LABEL[name]} <span className="text-fg-2">· {CHAIN[CONTRACT_CHAIN[name]].name}</span>
                </span>
                <span className="flex items-center gap-0.5 font-mono text-fg-2">
                  {href ? <a href={href} target="_blank" rel="noopener noreferrer" className="break-all hover:text-fg">{ADDRESS[name]}</a> : <span className="break-all">{ADDRESS[name]}</span>}
                  <CopyButton value={ADDRESS[name]} label="Copy address" />
                </span>
              </li>
            );
          })}
        </ul>
      </Panel>
    </div>
  );
}

function Figure({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="label">{k}</dt>
      <dd className="num text-[20px] leading-6 font-medium">{v}</dd>
    </div>
  );
}

function Waiting({ status }: { status: Loop['status'] }) {
  return status === 'pending' ? <span className="text-warn">pending</span> : <span className="text-fg-3">none</span>;
}
