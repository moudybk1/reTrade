'use client';

import { ArrowRight, ArrowUpRight, Broadcast, GitBranch, Lightning, ShieldCheck } from '@phosphor-icons/react';
import { useState } from 'react';
import { LatencyBarChart } from '@/components/charts';
import { ApiDown, CopyButton, Empty, TxLink, short } from '@/components/guard';
import { useMarket } from '@/components/market';
import { Button, ButtonLink, Panel, Skeleton, Tag, cx } from '@/components/ui';
import { clock, useApi, useNow } from '@/lib/api';
import type { Latency, Loop, Page } from '@/lib/api';
import { ADDRESS, BASE, CHAIN, CONTRACT_CHAIN, LASNA, UNICHAIN, explorer } from '@/lib/config';

const KINDS = ['', 'limit', 'fill', 'cancel'] as const;

const CONTRACT_META = {
  registry: {
    label: 'LimitRegistry',
    badge: 'Origin Governance',
    role: 'Stores trader max long cap on Base Sepolia & emits LimitSet events.',
  },
  reactive: {
    label: 'ExposureReactive',
    badge: 'Autonomous Relay',
    role: 'Subscribes to Base & Unichain logs on Reactive Lasna; dispatches authenticated callbacks.',
  },
  guard: {
    label: 'ExposureGuard',
    badge: 'Risk Enforcement',
    role: 'Enforces filled + open ≤ cap on Unichain; trims or cancels excess bids.',
  },
  venue: {
    label: 'DemoVenue',
    badge: 'Execution Book',
    role: 'Unmodified perpetual order book emitting OrderFilled & OrderCancelled.',
  },
} as const;

const PATH_INFO: Record<'limit' | 'fill' | 'cancel', { title: string; route: string; desc: string; tone: 'accent' | 'bid' | 'neutral' }> = {
  limit: {
    title: 'Cap Sync Path',
    route: 'Base → Lasna → Unichain',
    desc: 'Applies new cap & auto-cancels excess open bids',
    tone: 'accent',
  },
  fill: {
    title: 'Venue Fill Path',
    route: 'Unichain → Lasna → Unichain',
    desc: 'Moves executed size from open to filled',
    tone: 'bid',
  },
  cancel: {
    title: 'Venue Cancel Path',
    route: 'Unichain → Lasna → Unichain',
    desc: 'Releases reserved room after exchange cancel',
    tone: 'neutral',
  },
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
    <div className="flex flex-col gap-6">
      {loops.isError ? <ApiDown retry={() => loops.refetch()} /> : null}

      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-2.5 py-0.5 text-[10.5px] font-semibold tracking-wider text-accent uppercase">
            <GitBranch size={13} aria-hidden />
            Cryptographic Cross-Chain Audit
          </span>
          <h1 className="mt-2 text-[24px] font-bold tracking-[-0.025em] text-fg sm:text-[28px]">
            Reactive 3-Hop Proof Explorer
          </h1>
          <p className="mt-1 max-w-[65ch] text-[13.5px] text-fg-2">
            Zero centralized keepers or off-chain servers in the enforcement path. Every cap update, fill, and venue cancel is relayed autonomously through Reactive Lasna.
          </p>
        </div>

        <ButtonLink href="/" variant="ghost" size="sm">
          Back to Terminal
          <ArrowRight size={13} aria-hidden />
        </ButtonLink>
      </div>

      {/* Interactive 3-Chain Architecture Pipeline Visualizer */}
      <div className="bezel-shell">
        <section className="bezel-core p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Broadcast size={15} className="text-accent" aria-hidden />
              <h2 className="text-[14px] font-bold text-fg">Autonomous 3-Chain Enforcement Topology</h2>
            </div>

            <div role="tablist" aria-label="Highlight cross-chain path" className="flex flex-wrap items-center gap-1 rounded-xl border border-line bg-void/70 p-1">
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
                      'rounded-lg px-2.5 py-1 text-[11.5px] font-semibold capitalize transition-colors',
                      on ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg-2',
                    )}
                  >
                    {k ? `${k} Path` : 'All Paths'}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid items-center gap-3 lg:grid-cols-[1fr_auto_1fr_auto_1fr]">
            {/* Node 1: Origin (Jingga Bakar Cap Governance) */}
            <div
              className={cx(
                'rounded-xl border p-4 transition-all',
                kind === '' || kind === 'limit'
                  ? 'border-cap-line/45 bg-cap-line/6'
                  : 'border-line bg-raised/45 opacity-60',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <Tag tone="warn">1 · Risk Origin</Tag>
                <span className="font-mono text-[11px] text-fg-3">Chain {BASE}</span>
              </div>
              <h3 className="font-display mt-2.5 text-[16px] font-bold text-fg">Base Sepolia</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-fg-3">
                Trader calls <code className="font-mono text-fg-2">LimitRegistry.setLimit()</code> to govern shared max long exposure.
              </p>
            </div>

            {/* Connector 1 */}
            <div className="hidden flex-col items-center gap-1 px-1 lg:flex" aria-hidden>
              <span className="text-[10px] font-bold tracking-wider text-ask-fg uppercase">Event Logs</span>
              <svg width="58" height="12" viewBox="0 0 58 12" className="text-cap-line">
                <line x1="0" y1="6" x2="50" y2="6" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 4" className="flow-line" />
                <polygon points="50,2 58,6 50,10" fill="currentColor" />
              </svg>
            </div>

            {/* Node 2: Reactive Lasna (Estuary Teal Autonomous Relay) */}
            <div className="rounded-xl border border-bid/40 bg-bid/6 p-4">
              <div className="flex items-center justify-between gap-2">
                <Tag tone="bid">
                  <Lightning size={11} weight="fill" aria-hidden />
                  2 · Autonomous Relay
                </Tag>
                <span className="font-mono text-[11px] text-fg-3">Chain {LASNA}</span>
              </div>
              <h3 className="font-display mt-2.5 text-[16px] font-bold text-fg">Reactive Lasna</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-fg-3">
                <code className="font-mono text-fg-2">ExposureReactive</code> watches Base &amp; Venue events and triggers callbacks in ~2 s.
              </p>
            </div>

            {/* Connector 2 */}
            <div className="hidden flex-col items-center gap-1 px-1 lg:flex" aria-hidden>
              <span className="text-[10px] font-bold tracking-wider text-bid-fg uppercase">Callback</span>
              <svg width="58" height="12" viewBox="0 0 58 12" className="text-bid">
                <line x1="0" y1="6" x2="50" y2="6" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 4" className="flow-line" />
                <polygon points="50,2 58,6 50,10" fill="currentColor" />
              </svg>
            </div>

            {/* Node 3: Unichain Sepolia (Biru Tinta Enforcement) */}
            <div className="rounded-xl border border-line-2 bg-raised/55 p-4">
              <div className="flex items-center justify-between gap-2">
                <Tag tone="solid">
                  <ShieldCheck size={11} weight="bold" aria-hidden />
                  3 · Enforcement
                </Tag>
                <span className="font-mono text-[11px] text-fg-3">Chain {UNICHAIN}</span>
              </div>
              <h3 className="font-display mt-2.5 text-[16px] font-bold text-fg">Unichain Sepolia</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-fg-3">
                <code className="font-mono text-fg-2">ExposureGuard</code> enforces <code className="font-mono text-fg-2">filled + open ≤ cap</code> &amp; trims/cancels bids on <code className="font-mono text-fg-2">DemoVenue</code>.
              </p>
            </div>
          </div>
        </section>
      </div>

      {/* Path Latency Summary Strip */}
      <div className="grid gap-4 md:grid-cols-3">
        {(['limit', 'fill', 'cancel'] as const).map((k) => {
          const p = latency.data?.paths.find((x) => x.kind === k);
          const info = PATH_INFO[k];
          const selected = kind === k;

          return (
            <button
              key={k}
              type="button"
              onClick={() => setKind(selected ? '' : k)}
              className={cx(
                'panel flex flex-col justify-between gap-3.5 p-4 text-left transition-all hover:border-line-2',
                selected && 'ring-1 ring-accent/45',
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[14px] font-bold text-fg">{info.title}</h2>
                  <p className="mt-0.5 text-[11.5px] text-fg-3">{info.desc}</p>
                </div>
                <Tag tone={info.tone}>{info.route}</Tag>
              </div>

              {latency.isLoading ? (
                <Skeleton className="h-11" />
              ) : !p || p.count === 0 ? (
                <div className="border-t border-line pt-3 text-[12px] text-fg-3">
                  {latency.isError ? 'Start indexer to aggregate path latency' : 'No completed loops recorded yet'}
                </div>
              ) : (
                <dl className="grid grid-cols-3 gap-3 border-t border-line pt-3">
                  <Figure k="Verified" v={String(p.count)} />
                  <Figure k="Median" v={`${p.medianSec} s`} accent />
                  <Figure k="Max" v={`${p.maxSec} s`} />
                </dl>
              )}
            </button>
          );
        })}
      </div>

      {/* On-Chain Latency Chart */}
      <LatencyBarChart loops={loops.data?.items ?? []} />

      {/* Filter Toolbar + 3-Hop Proof Ledger */}
      <Panel
        title="3-Hop Cross-Chain Proof Ledger"
        subtitle="Origin Tx → Reactive Lasna Relay → Unichain Callback"
        aside={
          <div role="tablist" aria-label="Market scope" className="flex items-center gap-1 rounded-lg border border-line bg-void/70 p-0.5">
            <button
              type="button"
              role="tab"
              aria-selected={!onlySelected}
              onClick={() => setOnlySelected(false)}
              className={cx(
                'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors',
                !onlySelected ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg-2',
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
                'rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors',
                onlySelected ? 'bg-raised-2 text-accent' : 'text-fg-3 hover:text-fg-2',
              )}
            >
              {market.symbol} Only
            </button>
          </div>
        }
      >
        {loops.isLoading ? (
          <div className="flex flex-col gap-2 p-5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : loops.isError ? (
          <Empty
            title="3-hop proof ledger requires the local indexer"
            action={
              <Button variant="ghost" size="xs" onClick={() => loops.refetch()}>
                Reconnect
              </Button>
            }
          >
            Run <code className="rounded bg-void px-1.5 py-0.5 font-mono text-accent">npm run indexer</code> to index Base, Lasna, and Unichain logs. Verified contract addresses remain available below.
          </Empty>
        ) : !loops.data || loops.data.items.length === 0 ? (
          <Empty
            title="No matching cross-chain loops"
            action={
              <ButtonLink href="/limit" variant="ghost" size="xs">
                Publish Cap on Base
              </ButtonLink>
            }
          >
            {kind || onlySelected
              ? `No ${kind ? `${kind} ` : ''}loops recorded${onlySelected ? ` for ${market.symbol}` : ''} yet.`
              : 'Publish a cap or fill an order to record a 3-hop proof.'}
          </Empty>
        ) : (
          <div className="scroll">
            <table className="w-full min-w-[840px] text-[12.5px]">
              <thead>
                <tr className="border-b border-line bg-void/25 text-left">
                  <th className="label px-4 py-2.5 sm:px-5">Time</th>
                  <th className="label px-4 py-2.5">Market</th>
                  <th className="label px-4 py-2.5">Path</th>
                  <th className="label px-4 py-2.5">1. Origin Tx</th>
                  <th className="label px-4 py-2.5">2. Reactive Relay</th>
                  <th className="label px-4 py-2.5">3. Callback Tx</th>
                  <th className="label px-4 py-2.5 text-right sm:px-5">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {loops.data.items.map((l) => (
                  <tr key={l.id} className="transition-colors hover:bg-raised/50">
                    <td className="num px-4 py-3 text-fg-3 sm:px-5">{clock(l.origin.timestamp)}</td>
                    <td className="px-4 py-3 text-[12px] font-bold text-fg">{l.market ?? '—'}</td>
                    <td className="px-4 py-3">
                      <Tag tone={l.kind === 'limit' ? 'accent' : l.kind === 'fill' ? 'bid' : 'neutral'}>{l.kind}</Tag>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-2">
                        <TxLink chainId={l.origin.chainId} hash={l.origin.txHash} tag />
                        <ArrowRight size={11} className="text-fg-3" aria-hidden />
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-2">
                        {l.reactive ? <TxLink chainId={l.reactive.chainId} hash={l.reactive.txHash} tag /> : <Waiting status={l.status} />}
                        <ArrowRight size={11} className="text-fg-3" aria-hidden />
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {l.callback ? <TxLink chainId={l.callback.chainId} hash={l.callback.txHash} tag /> : <Waiting status={l.status} />}
                    </td>
                    <td className="num px-4 py-3 text-right sm:px-5">
                      {l.latencySec !== null ? (
                        <span className="rounded-md bg-bid/12 px-2 py-0.5 font-bold text-bid-fg">{l.latencySec} s</span>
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

      {/* Deployed Smart Contracts Grid */}
      <section id="contracts" className="scroll-mt-32 flex flex-col gap-3">
        <div>
          <h2 className="text-[16px] font-bold text-fg">Verified On-Chain Contracts</h2>
          <p className="text-[12.5px] text-fg-3">Live deployed smart contracts across Base Sepolia, Reactive Lasna, and Unichain Sepolia.</p>
        </div>

        <div className="grid gap-3.5 md:grid-cols-2">
          {(Object.keys(CONTRACT_META) as (keyof typeof CONTRACT_META)[]).map((name) => {
            const chainId = CONTRACT_CHAIN[name];
            const href = explorer(chainId, 'address', ADDRESS[name]);
            const meta = CONTRACT_META[name];

            return (
              <div key={name} className="panel flex flex-col justify-between gap-3 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-bold text-fg">{meta.label}</span>
                      <Tag tone={name === 'reactive' ? 'bid' : name === 'guard' ? 'accent' : 'neutral'}>{meta.badge}</Tag>
                    </div>
                    <p className="mt-1 text-[12px] text-fg-3">{meta.role}</p>
                  </div>
                  <span className="rounded-md border border-line bg-raised px-2 py-0.5 text-[10.5px] font-medium whitespace-nowrap text-fg-2">
                    {CHAIN[chainId].name}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-void/65 px-3 py-2 font-mono text-[12px] text-fg-2">
                  <span className="hidden truncate sm:inline">{ADDRESS[name]}</span>
                  <span className="sm:hidden">{short(ADDRESS[name])}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <CopyButton value={ADDRESS[name]} label={`Copy ${meta.label} address`} />
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`View ${meta.label} on block explorer`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-raised-2 hover:text-fg"
                      >
                        <ArrowUpRight size={13} aria-hidden />
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

function Figure({ k, v, accent }: { k: string; v: string; accent?: boolean }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="label">{k}</dt>
      <dd className={cx('num text-[18px] leading-6 font-bold', accent ? 'text-accent' : 'text-fg')}>{v}</dd>
    </div>
  );
}

function Waiting({ status }: { status: Loop['status'] }) {
  return status === 'pending' ? (
    <span className="text-[12px] font-medium text-warn">syncing…</span>
  ) : (
    <span className="text-[12px] text-fg-3">none</span>
  );
}
