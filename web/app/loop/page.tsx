'use client';

import { ArrowRight, ArrowUpRight, Broadcast, GitBranch, Lightning, ShieldCheck, Waves } from '@phosphor-icons/react';
import { useMemo, useState } from 'react';
import { LatencyBarChart } from '@/components/charts';
import { CopyButton, Empty, IndexerDown, TxLink, short } from '@/components/guard';
import { useMarket } from '@/components/market';
import { Button, ButtonLink, Panel, Skeleton, Tag, cx } from '@/components/ui';
import { clock, useApi, useNow } from '@/lib/api';
import type { Latency, Loop, Page } from '@/lib/api';
import { ADDRESS, BASE, CHAIN, CONTRACT_CHAIN, LASNA, UNICHAIN, UNISWAP_V4, explorer } from '@/lib/config';
import { LATENCY_BENCHMARKS, VERIFIED_SNAPSHOT_LATENCY, VERIFIED_SNAPSHOT_LOOPS } from '@/lib/verified-loops';

const KINDS = ['', 'limit', 'fill', 'cancel'] as const;

const CONTRACT_META = {
  registry: {
    label: 'LimitRegistry',
    badge: 'Origin Governance',
    role: 'Stores trader max long cap on Base Sepolia (200ms Denim blocks) & emits LimitSet.',
  },
  reactive: {
    label: 'ExposureReactive',
    badge: 'Autonomous Relay',
    role: 'Subscribes to Base & Unichain logs on Reactive Lasna (~1s finality); dispatches callbacks.',
  },
  guard: {
    label: 'ExposureGuard',
    badge: 'Risk Enforcement',
    role: 'Enforces filled + open ≤ cap on Unichain (1s blocks); trims or cancels excess bids.',
  },
  venue: {
    label: 'DemoVenue',
    badge: 'Execution Book',
    role: 'Unmodified perpetual order book emitting OrderFilled & OrderCancelled.',
  },
} as const;

const UNISWAP_CONTRACTS = [
  {
    label: 'Uniswap v4 PoolManager (Unichain)',
    badge: 'LP Swap Origin',
    chainId: UNICHAIN,
    address: UNISWAP_V4.unichainPoolManager,
    role: 'Canonical Uniswap v4 PoolManager on Unichain Sepolia watched by UniswapDeltaReactive.',
  },
  {
    label: 'Uniswap v4 PoolManager (Base)',
    badge: '200ms Swap Origin',
    chainId: BASE,
    address: UNISWAP_V4.basePoolManager,
    role: 'Canonical Uniswap v4 PoolManager on Base Sepolia for subsecond delta rebalance signals.',
  },
] as const;

const PATH_INFO: Record<'limit' | 'fill' | 'cancel', { title: string; route: string; desc: string; tone: 'accent' | 'bid' | 'neutral' }> = {
  limit: {
    title: 'Cap Sync Path',
    route: 'Base (200ms) → Lasna → Uni (1s)',
    desc: 'Applies new cap & auto cancels excess open bids',
    tone: 'accent',
  },
  fill: {
    title: 'Venue Fill Path',
    route: 'Uni (1s) → Lasna → Uni (1s)',
    desc: 'Moves executed size from open to filled',
    tone: 'bid',
  },
  cancel: {
    title: 'Venue Cancel Path',
    route: 'Uni (1s) → Lasna → Uni (1s)',
    desc: 'Releases reserved room after exchange cancel',
    tone: 'neutral',
  },
};

export default function LoopPage() {
  const { market } = useMarket();
  const [kind, setKind] = useState<(typeof KINDS)[number]>('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [botVelocity, setBotVelocity] = useState<number>(5);

  const query = new URLSearchParams({
    limit: '100',
    ...(kind && { kind }),
    ...(onlySelected && { market: market.symbol }),
  });
  const loops = useApi<Page<Loop>>(`/loops?${query}`);
  const latency = useApi<Latency>('/stats/latency');
  const now = useNow();

  // Fallback to verified testnet transactions from LOOP.md, per query, only when that query has no data at all
  // (React Query keeps the last good data after an error; that is still live data, not the snapshot).
  const loopsSnap = !loops.data && loops.isError;
  const latencySnap = !latency.data && latency.isError;
  const usingSnapshot = loopsSnap || latencySnap;
  // Memoized: useNow() re-renders this page every second, and a new array would rebuild the latency chart.
  const effectiveLoops = useMemo(
    () =>
      loops.data?.items ??
      (loopsSnap
        ? VERIFIED_SNAPSHOT_LOOPS.filter(
            (l) => (!kind || l.kind === kind) && (!onlySelected || l.market === market.symbol),
          )
        : []),
    [loops.data, loopsSnap, kind, onlySelected, market.symbol],
  );
  const effectiveLatency = latency.data ?? (latencySnap ? VERIFIED_SNAPSHOT_LATENCY : undefined);

  return (
    <div className="flex flex-col gap-5">
      {/* Honest Data Source Strip */}
      {usingSnapshot ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-4 py-2.5 text-[12px] text-fg-2">
          <div className="flex items-center gap-2">
            <span className="size-2 rounded-full bg-accent" aria-hidden />
            <span>
              <strong className="text-fg">Verified Testnet Snapshot (LOOP.md):</strong>{' '}
              {loopsSnap
                ? 'Displaying real Base Sepolia → Reactive Lasna → Unichain Sepolia tx hashes.'
                : 'Path latency stats are from the snapshot; the ledger below is live.'}{' '}
              <IndexerDown dev={<>Run{' '}<code className="rounded bg-raised px-1.5 py-0.5 font-mono text-[11px] text-fg">npm run indexer</code> for live streaming.</>} prod="Live data resumes on its own once the history service responds." />
            </span>
          </div>
          <Button variant="quiet" size="xs" onClick={() => { loops.refetch(); latency.refetch(); }}>
            Reconnect Indexer
          </Button>
        </div>
      ) : null}

      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold tracking-wider text-accent uppercase">
            <GitBranch size={13} aria-hidden />
            Every Second Counts · Cryptographic Cross Chain Audit
          </span>
          <h1 className="mt-1.5 text-[24px] font-bold tracking-[-0.025em] text-fg sm:text-[26px]">
            Reactive 3 Hop Proof &amp; Latency Explorer
          </h1>
          <p className="mt-1 max-w-[68ch] text-[13px] text-fg-2">
            Zero centralized keepers or offchain servers in the enforcement path. Every cap update, fill, venue cancel,
            and Uniswap v4 delta rebalance settles autonomously through Reactive Lasna in ~2 s.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <ButtonLink href="/delta" variant="subtle" size="sm">
            <Waves size={14} className="text-accent" aria-hidden />
            Delta Neutral
          </ButtonLink>
          <ButtonLink href="/trade" variant="ghost" size="sm">
            Terminal
            <ArrowRight size={13} aria-hidden />
          </ButtonLink>
        </div>
      </div>

      {/* 1. Flat 3 Chain Architecture Pipeline Visualizer */}
      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div className="flex items-center gap-2">
            <Broadcast size={15} className="text-accent" aria-hidden />
            <h2 className="text-[14px] font-bold text-fg">Autonomous 3 Chain Enforcement Topology</h2>
          </div>

          <div role="tablist" aria-label="Highlight cross chain path" className="flex flex-wrap items-center gap-1 rounded-lg bg-raised/70 p-1">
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
                    'rounded-md px-2.5 py-1 text-[11.5px] font-bold capitalize transition-colors',
                    on ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg',
                  )}
                >
                  {k ? `${k} Path` : 'All Paths'}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid divide-y divide-line lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          {/* Node 1: Origin */}
          <div
            className={cx(
              'p-4 transition-opacity',
              kind === '' || kind === 'limit' ? 'opacity-100' : 'opacity-55',
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <Tag tone="warn">1 · Origin · 200ms / 1s</Tag>
              <span className="font-mono text-[11px] text-fg-3">Base {BASE} · Uni {UNICHAIN}</span>
            </div>
            <h3 className="font-display mt-2.5 text-[16px] font-bold text-fg">Base &amp; Uniswap v4</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-fg-3">
              <code className="font-mono text-fg-2">LimitRegistry.setLimit()</code> on Base (200ms Denim blocks) and{' '}
              <code className="font-mono text-fg-2">PoolManager.Swap</code> / <code className="font-mono text-fg-2">DemoVenue</code> events emit origin logs.
            </p>
          </div>

          {/* Node 2: Reactive Lasna */}
          <div className="p-4">
            <div className="flex items-center justify-between gap-2">
              <Tag tone="bid">
                <Lightning size={11} weight="fill" aria-hidden />
                2 · Reactive Omni · ~1s
              </Tag>
              <span className="font-mono text-[11px] text-fg-3">Lasna {LASNA}</span>
            </div>
            <h3 className="font-display mt-2.5 text-[16px] font-bold text-fg">Reactive Lasna</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-fg-3">
              <code className="font-mono text-fg-2">ExposureReactive</code> &amp;{' '}
              <code className="font-mono text-fg-2">UniswapDeltaReactive</code> filter stale/noise logs and dispatch authenticated callbacks with instant finality.
            </p>
          </div>

          {/* Node 3: Unichain Enforcement */}
          <div className="p-4">
            <div className="flex items-center justify-between gap-2">
              <Tag tone="accent">
                <ShieldCheck size={11} weight="bold" aria-hidden />
                3 · Enforcement · 1s
              </Tag>
              <span className="font-mono text-[11px] text-fg-3">Unichain {UNICHAIN}</span>
            </div>
            <h3 className="font-display mt-2.5 text-[16px] font-bold text-fg">Unichain Sepolia</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-fg-3">
              <code className="font-mono text-fg-2">ExposureGuard</code> enforces{' '}
              <code className="font-mono text-fg-2">filled + open ≤ cap</code> while{' '}
              <code className="font-mono text-fg-2">DeltaNeutralVault</code> recenters LP hedge delta to 0.
            </p>
          </div>
        </div>
      </section>

      {/* 2. "Every Second Counts" Risk Window & Latency Benchmark Comparison */}
      <section className="panel">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
          <div>
            <h2 className="text-[14px] font-bold text-fg">
              Why Every Second Counts · Risk Window Leakage Benchmark
            </h2>
            <p className="text-[11.5px] text-fg-3">
              Measures how much unwanted exposure bots can accumulate between a cap cut on Base and enforcement on Unichain.
            </p>
          </div>

          <div className="flex items-center gap-2.5 text-[11.5px]">
            <span className="text-fg-3">Bot Flow Rate:</span>
            <input
              type="range"
              min={1}
              max={20}
              step={1}
              value={botVelocity}
              aria-label="Bot order velocity in contracts per second"
              onChange={(e) => setBotVelocity(Number(e.target.value))}
              className="pro-slider w-28"
            />
            <span className="num font-bold text-fg">{botVelocity} qty/s</span>
          </div>
        </div>

        <div className="divide-y divide-line-subtle">
          {LATENCY_BENCHMARKS.map((b) => {
            const leakedQty = Math.round(b.medianSec * botVelocity);
            const barPct = Math.min(100, Math.max(2, (b.medianSec / 300) * 100));
            const factor = b.medianSec / LATENCY_BENCHMARKS[0].medianSec;
            return (
              <div
                key={b.id}
                className={cx(
                  'grid items-center gap-3 px-4 py-3 md:grid-cols-[240px_1fr_140px_120px]',
                  b.highlight && 'bg-bid/6',
                )}
              >
                <div>
                  <span className={cx('block text-[12.5px] font-bold', b.highlight ? 'text-bid-fg' : 'text-fg')}>
                    {b.name}
                  </span>
                  <span className="block text-[11px] text-fg-3">{b.route}</span>
                </div>

                <div className="flex items-center gap-3">
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-raised">
                    <div
                      className={cx('h-full rounded-full transition-all duration-300', b.highlight ? 'bg-bid' : 'bg-ask/70')}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>
                  <span className={cx('num w-14 text-right text-[12px] font-bold', b.highlight ? 'text-bid-fg' : 'text-fg-2')}>
                    ~{b.medianSec}s
                  </span>
                </div>

                <div className="num text-right text-[12px]">
                  <span className="block text-[10px] tracking-wider text-fg-3 uppercase">Risk Window</span>
                  <strong className={b.highlight ? 'text-bid-fg' : 'text-ask-fg'}>
                    {leakedQty.toLocaleString('en-US')} qty
                  </strong>
                </div>

                <div className="num text-right text-[12px]">
                  {b.highlight ? (
                    <Tag tone="bid">1× Fastest</Tag>
                  ) : (
                    <span className="font-bold text-ask-fg">{factor.toFixed(0)}× larger</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. Path Latency Summary Strip (single flat panel with dividers) */}
      <section className="panel grid divide-y divide-line md:grid-cols-3 md:divide-x md:divide-y-0">
        {(['limit', 'fill', 'cancel'] as const).map((k) => {
          const p = effectiveLatency?.paths.find((x) => x.kind === k);
          const info = PATH_INFO[k];
          const selected = kind === k;

          return (
            <button
              key={k}
              type="button"
              onClick={() => setKind(selected ? '' : k)}
              className={cx(
                'relative flex flex-col justify-between gap-3.5 p-4 text-left transition-colors hover:bg-raised/45',
                selected && 'bg-accent/6',
              )}
            >
              {selected ? <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" aria-hidden /> : null}
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-[14px] font-bold text-fg">{info.title}</h2>
                  <p className="mt-0.5 text-[11.5px] text-fg-3">{info.desc}</p>
                </div>
                <span className="text-[10.5px] font-semibold text-fg-3">{info.route}</span>
              </div>

              {latency.isLoading && !effectiveLatency ? (
                <Skeleton className="h-11" />
              ) : !p || p.count === 0 ? (
                <div className="border-t border-line pt-3 text-[12px] text-fg-3">
                  No completed loops recorded yet
                </div>
              ) : (
                <dl className="grid grid-cols-4 gap-2 border-t border-line pt-3">
                  <Figure k="Loops" v={String(p.count)} />
                  <Figure k="p50" v={`~${p.medianSec}s`} accent />
                  <Figure k="p95" v={`~${p.p95Sec ?? p.maxSec}s`} />
                  <Figure k="Max" v={`~${p.maxSec}s`} />
                </dl>
              )}
            </button>
          );
        })}
      </section>

      {/* 4. Onchain Latency Histogram */}
      <LatencyBarChart loops={effectiveLoops} />

      {/* 5. Filter Toolbar + 3 Hop Proof Ledger */}
      <Panel
        title="3 Hop Cross Chain Proof Ledger"
        subtitle={
          loopsSnap
            ? 'Verified Base Sepolia → Reactive Lasna → Unichain Sepolia transactions (LOOP.md)'
            : 'Live Origin Tx → Reactive Lasna Relay → Unichain Callback'
        }
        aside={
          <div role="tablist" aria-label="Market scope" className="flex items-center gap-1 rounded-lg bg-raised/70 p-0.5">
            <button
              type="button"
              role="tab"
              aria-selected={!onlySelected}
              onClick={() => setOnlySelected(false)}
              className={cx(
                'rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors',
                !onlySelected ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg',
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
                'rounded-md px-2.5 py-1 text-[11px] font-bold transition-colors',
                onlySelected ? 'bg-canvas text-accent shadow-xs' : 'text-fg-3 hover:text-fg',
              )}
            >
              {market.symbol} Only
            </button>
          </div>
        }
      >
        {loops.isLoading && !loopsSnap ? (
          <div className="flex flex-col gap-2 p-5">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-9" />
            ))}
          </div>
        ) : effectiveLoops.length === 0 ? (
          <Empty
            title="No matching cross chain loops"
            action={
              <ButtonLink href="/limit" variant="ghost" size="xs">
                Publish Cap on Base
              </ButtonLink>
            }
          >
            {kind || onlySelected
              ? `No ${kind ? `${kind} ` : ''}loops recorded${onlySelected ? ` for ${market.symbol}` : ''} yet.`
              : 'Publish a cap or fill an order to record a 3 hop proof.'}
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
                {effectiveLoops.map((l) => (
                  <tr key={l.id} className="transition-colors hover:bg-raised/50">
                    <td className="num px-4 py-3 text-fg-3 sm:px-5">{clock(l.origin.timestamp)}</td>
                    <td className="px-4 py-3 text-[12px] font-bold whitespace-nowrap text-fg">{l.market ?? 'n/a'}</td>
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
                        <span className="rounded-md bg-bid/12 px-2 py-0.5 font-bold text-bid-fg">~{l.latencySec} s</span>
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

      {/* 6. Verified Onchain Contracts (Core Guard + Official Uniswap v4 PoolManagers) */}
      <section id="contracts" className="scroll-mt-32 flex flex-col gap-3">
        <div>
          <h2 className="text-[16px] font-bold text-fg">Verified Onchain Contracts &amp; Uniswap v4 Endpoints</h2>
          <p className="text-[12.5px] text-fg-3">
            Live deployed contracts across Base Sepolia, Reactive Lasna, and Unichain Sepolia plus official Uniswap v4 PoolManager integrations.
          </p>
        </div>

        <div className="panel grid divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
          {(Object.keys(CONTRACT_META) as (keyof typeof CONTRACT_META)[]).map((name) => {
            const chainId = CONTRACT_CHAIN[name];
            const href = explorer(chainId, 'address', ADDRESS[name]);
            const meta = CONTRACT_META[name];

            return (
              <div key={name} className="flex flex-col justify-between gap-2.5 border-b border-line p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-bold text-fg">{meta.label}</span>
                      <Tag tone={name === 'reactive' ? 'bid' : name === 'guard' ? 'accent' : 'neutral'}>{meta.badge}</Tag>
                    </div>
                    <p className="mt-1 text-[12px] text-fg-3">{meta.role}</p>
                  </div>
                  <span className="text-[11px] font-semibold whitespace-nowrap text-fg-3">
                    {CHAIN[chainId].name}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 font-mono text-[12px] text-fg-2">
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

          {UNISWAP_CONTRACTS.map((u) => {
            const href = explorer(u.chainId, 'address', u.address);
            return (
              <div key={u.label} className="flex flex-col justify-between gap-2.5 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[14px] font-bold text-fg">{u.label}</span>
                      <Tag tone="accent">{u.badge}</Tag>
                    </div>
                    <p className="mt-1 text-[12px] text-fg-3">{u.role}</p>
                  </div>
                  <span className="text-[11px] font-semibold whitespace-nowrap text-fg-3">
                    {CHAIN[u.chainId].name}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 font-mono text-[12px] text-fg-2">
                  <span className="hidden truncate sm:inline">{u.address}</span>
                  <span className="sm:hidden">{short(u.address)}</span>
                  <div className="flex shrink-0 items-center gap-1">
                    <CopyButton value={u.address} label={`Copy ${u.label} address`} />
                    {href ? (
                      <a
                        href={href}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`View ${u.label} on block explorer`}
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
      <dd className={cx('num text-[17px] leading-6 font-bold', accent ? 'text-accent' : 'text-fg')}>{v}</dd>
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
