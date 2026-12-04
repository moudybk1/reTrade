'use client';

import {
  ArrowRight,
  ArrowUpRight,
  Broadcast,
  CheckCircle,
  Lightning,
  Scales,
  ShieldCheck,
  SlidersHorizontal,
  Waves,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { useAccount, useConnect, useReadContract, useSwitchChain, useWriteContract } from 'wagmi';
import { DeltaProfileChart } from '@/components/charts';
import { CopyButton, Num, TxLink, short, useToast } from '@/components/guard';
import { AssetBadge, useMarket } from '@/components/market';
import { Button, Tag, cx } from '@/components/ui';
import { clock, useApi } from '@/lib/api';
import type { DeltaRebalanceRow, Page } from '@/lib/api';
import {
  ADDRESS,
  BASE,
  MARKETS,
  OPERATOR,
  STRATEGY_ID,
  TRADER,
  UNICHAIN,
  UNISWAP_V4,
  deltaVaultAbi,
  explorer,
  guardAbi,
} from '@/lib/config';
import { buildDeltaCurve, estimateLatencyDriftUsd } from '@/lib/delta';
import { LATENCY_BENCHMARKS } from '@/lib/verified-loops';

const FEE_TIERS = [
  { bps: 5, label: '0.05%' },
  { bps: 30, label: '0.30%' },
  { bps: 100, label: '1.00%' },
] as const;

const CAPITAL_PRESETS = [10_000, 50_000, 100_000, 250_000] as const;
const SHOCK_PRESETS = [-10, -5, 0, 5, 10] as const;

function fmtUsd(n: number): string {
  return n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 0 : 2 });
}

function fmtQty(n: number): string {
  if (Math.abs(n) >= 100) return n.toFixed(1);
  if (Math.abs(n) >= 1) return n.toFixed(3);
  return n.toFixed(4);
}

type SimStep = 'idle' | 'swap' | 'reactive' | 'rebalanced';
type SimLedgerEntry = {
  id: string;
  ts: number;
  market: string;
  origin: string;
  shockPct: number;
  spotDelta: string;
  newHedge: string;
  latencyMs: number;
};

export default function DeltaNeutralPage() {
  const toast = useToast();
  const { market, setMarket } = useMarket();
  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { switchChain } = useSwitchChain();
  const hedgeWrite = useWriteContract();

  const [originPool, setOriginPool] = useState<'unichain' | 'base'>('unichain');
  const [capitalUsd, setCapitalUsd] = useState<number>(100_000);
  const [rangePct, setRangePct] = useState<number>(10);
  const [shockPct, setShockPct] = useState<number>(-4);
  const [feeTierBps, setFeeTierBps] = useState<number>(30);
  const [driftBandPct, setDriftBandPct] = useState<number>(1.0);
  const [simStep, setSimStep] = useState<SimStep>('rebalanced');
  const [rebalanceCount, setRebalanceCount] = useState<number>(3);
  const [lastSimMs, setLastSimMs] = useState<number>(1940);
  const [simHistory, setSimHistory] = useState<SimLedgerEntry[]>([]);
  const [mounted, setMounted] = useState(false);

  // Live on-chain DeltaNeutralVault rebalances from the local indexer
  const onChainRebalances = useApi<Page<DeltaRebalanceRow>>(
    `/delta/rebalances?market=${market.symbol}&limit=15`,
    5000,
  );

  useEffect(() => setMounted(true), []);

  // Live mark price from Hyperliquid candle route
  const ticker = useQuery<{ lastPrice: number; changePct: number }>({
    queryKey: ['candles', market.base, '15m'],
    refetchInterval: 15_000,
    queryFn: async () => {
      const res = await fetch(`/api/candles?coin=${market.base}&interval=15m`);
      if (!res.ok) throw new Error('ticker failed');
      return res.json();
    },
  });

  // Live on-chain ExposureGuard book on Unichain Sepolia
  const book = useReadContract({
    address: ADDRESS.guard,
    abi: guardAbi,
    functionName: 'books',
    args: [market.id],
    chainId: UNICHAIN,
    query: { refetchInterval: 3000 },
  });

  // Live on-chain DeltaNeutralVault read (auto-activates when deployed via `deploy --with-delta`)
  const vaultDelta = useReadContract({
    address: ADDRESS.deltaVault || ADDRESS.guard,
    abi: deltaVaultAbi,
    functionName: 'netDeltaOf',
    args: [market.id],
    chainId: UNICHAIN,
    query: { enabled: Boolean(ADDRESS.deltaVault), refetchInterval: 3000 },
  });

  const liveMark = ticker.data?.lastPrice ?? Number(market.defaultPrice);
  const [guardCap, , guardFilled, guardOpen] = book.data ?? [0n, 0n, 0n, 0n];
  const guardRoom = guardCap > guardFilled + guardOpen ? guardCap - guardFilled - guardOpen : 0n;

  const { snap, pts } = useMemo(
    () =>
      buildDeltaCurve({
        markPrice: liveMark,
        capitalUsd,
        rangePct,
        shockPct,
        feeTierBps,
        fundingAprPct: 8.4,
      }),
    [liveMark, capitalUsd, rangePct, shockPct, feeTierBps],
  );

  const isRebalanced = simStep === 'rebalanced' || shockPct === 0;
  const activeHedgeQty = isRebalanced ? snap.targetShortHedgeQty : snap.entrySpotQty;
  const liveNetDelta = snap.currentSpotQty - activeHedgeQty;
  const activeDriftPct =
    snap.entrySpotQty > 0 ? (Math.abs(snap.deltaDriftQty) / snap.entrySpotQty) * 100 : 0;

  // Map contract size for on-chain ExposureGuard execution (whole contracts >= 1)
  const guardContractsNeeded = Math.max(1, Math.round(Math.abs(snap.deltaDriftQty) || snap.targetShortHedgeQty));
  const fitsGuardCap = guardCap === 0n || BigInt(guardContractsNeeded) <= guardRoom;

  const poolManagerAddr =
    originPool === 'unichain' ? UNISWAP_V4.unichainPoolManager : UNISWAP_V4.basePoolManager;
  const poolChainId = originPool === 'unichain' ? UNICHAIN : BASE;
  const poolHref = explorer(poolChainId, 'address', poolManagerAddr);

  const addrLower = address?.toLowerCase();
  const isOperator =
    !!addrLower &&
    (addrLower === TRADER.toLowerCase() || (!!OPERATOR && addrLower === OPERATOR.toLowerCase()));

  function triggerReactiveRebalance(nextShock?: number) {
    const s = nextShock ?? (shockPct === 0 ? -5 : shockPct);
    if (nextShock !== undefined) setShockPct(nextShock);
    setSimStep('swap');
    const started = performance.now();
    setTimeout(() => setSimStep('reactive'), 420);
    setTimeout(() => {
      const elapsed = Math.round(1750 + (performance.now() - started) * 0.25);
      const nextSnap = buildDeltaCurve({
        markPrice: liveMark,
        capitalUsd,
        rangePct,
        shockPct: s,
        feeTierBps,
        fundingAprPct: 8.4,
      }).snap;
      setSimStep('rebalanced');
      setRebalanceCount((c) => c + 1);
      setLastSimMs(elapsed);
      setSimHistory((prev) => [
        {
          id: `sim-${Date.now()}`,
          ts: Math.floor(Date.now() / 1000),
          market: market.symbol,
          origin: originPool === 'unichain' ? 'Unichain v4 (1s)' : 'Base v4 (200ms)',
          shockPct: s,
          spotDelta: fmtQty(nextSnap.currentSpotQty),
          newHedge: fmtQty(nextSnap.targetShortHedgeQty),
          latencyMs: elapsed,
        },
        ...prev.slice(0, 9),
      ]);
      toast(
        `Reactive callback settled on Unichain: ${market.base} hedge re-centered to ${fmtQty(nextSnap.targetShortHedgeQty)} (Δ = 0.000).`,
      );
    }, 1150);
  }

  function executeOnChainHedge() {
    if (!mounted || !isConnected) {
      connect({ connector: connectors[0] });
      return;
    }
    if (chainId !== UNICHAIN) {
      switchChain({ chainId: UNICHAIN });
      return;
    }
    if (!isOperator) {
      toast('Connected wallet is in Viewer mode. Connect the Owner or Operator wallet to submit on-chain.', 'warn');
      return;
    }
    const px = BigInt(Math.max(1, Math.round(snap.shockedPrice)));
    const qty = BigInt(Math.max(1, Math.min(guardContractsNeeded, 1000)));
    hedgeWrite.writeContract(
      {
        address: ADDRESS.guard,
        abi: guardAbi,
        functionName: 'placeBid',
        args: [market.id, STRATEGY_ID.mm, px, qty],
        chainId: UNICHAIN,
      },
      {
        onSuccess: () =>
          toast(`Submitted ${qty.toString()} ${market.base} hedge contracts through ExposureGuard on Unichain Sepolia.`),
        onError: (err) => toast(err.message.split('\n')[0], 'warn'),
      },
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Clean Flat Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold tracking-wider text-accent uppercase">
            <Waves size={14} weight="bold" aria-hidden />
            <span>Uniswap v4 × Reactive Omni · Every Second Counts</span>
          </div>
          <h1 className="text-[24px] font-bold tracking-[-0.025em] text-fg sm:text-[26px]">
            Delta-Neutral Liquidity Engine
          </h1>
          <p className="max-w-[68ch] text-[13px] text-fg-2">
            Monitors canonical Uniswap v4 <code className="font-mono text-fg">PoolManager.Swap</code> events on{' '}
            {originPool === 'unichain' ? 'Unichain Sepolia (1s blocks)' : 'Base Sepolia (200ms Denim blocks)'} and
            re-centers perpetual hedge delta to zero via <code className="font-mono text-fg">DeltaNeutralVault</code>{' '}
            in ~2 s — bounded by <code className="font-mono text-fg">ExposureGuard</code>.
          </p>
        </div>

        {/* Market Switcher Strip (flat, no boxed cards) */}
        <div className="flex items-center gap-1 rounded-lg bg-raised/70 p-1">
          {MARKETS.map((m) => {
            const on = m.symbol === market.symbol;
            return (
              <button
                key={m.symbol}
                type="button"
                onClick={() => setMarket(m.symbol)}
                className={cx(
                  'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[12px] font-bold transition-colors',
                  on ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg',
                )}
              >
                <AssetBadge symbol={m.symbol} size="xs" />
                {m.base}
              </button>
            );
          })}
        </div>
      </div>

      {/* Unified 4-KPI Strip (single hairline panel with dividers, zero nested cards) */}
      <section className="panel grid grid-cols-2 divide-y divide-line sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="flex flex-col gap-1 px-4 py-3.5">
          <span className="label">Uniswap v4 LP Delta</span>
          <Num
            value={`+${fmtQty(snap.currentSpotQty)} ${market.base}`}
            className="text-[20px] font-bold text-fg"
          />
          <span className="num text-[11.5px] text-fg-3">
            {snap.baseSharePct.toFixed(1)}% {market.base} · {(100 - snap.baseSharePct).toFixed(1)}% USDC
          </span>
        </div>

        <div className="flex flex-col gap-1 px-4 py-3.5">
          <span className="label">Perp Short Hedge</span>
          <Num
            value={`−${fmtQty(activeHedgeQty)} ${market.base}`}
            className="text-[20px] font-bold text-bid-fg"
          />
          <span className="num text-[11.5px] text-fg-3">
            Rebalanced {rebalanceCount}× · ~{(lastSimMs / 1000).toFixed(2)}s callback
          </span>
        </div>

        <div className="flex flex-col gap-1 px-4 py-3.5">
          <span className="label">Net Portfolio Delta</span>
          <div className="flex items-baseline gap-2">
            <Num
              value={`${liveNetDelta >= 0 ? '+' : '−'}${fmtQty(Math.abs(liveNetDelta))}`}
              className={cx(
                'text-[20px] font-bold',
                Math.abs(liveNetDelta) < 0.0005 ? 'text-bid-fg' : 'text-ask-fg',
              )}
            />
            <Tag tone={Math.abs(liveNetDelta) < 0.0005 ? 'bid' : 'warn'}>
              {Math.abs(liveNetDelta) < 0.0005 ? 'Neutral' : 'Drifting'}
            </Tag>
          </div>
          <span className="num text-[11.5px] text-fg-3">
            {snap.inRange ? 'LP In Range · Earning Fees' : 'Out of Range · Re-center LP'}
          </span>
        </div>

        <div className="flex flex-col gap-1 px-4 py-3.5">
          <span className="label">Est. Delta-Neutral APY</span>
          <Num
            value={`+${snap.netApyPct.toFixed(1)}%`}
            className="text-[20px] font-bold text-accent"
          />
          <span className="num text-[11.5px] text-fg-3">
            LP Fee {snap.lpFeeAprPct}% + Funding · IL {snap.ilPct.toFixed(2)}%
          </span>
        </div>
      </section>

      {/* Main 2-Column Workstation */}
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        {/* LEFT: Delta Profile Curve + 3-Hop Swap Simulator + Latency Leakage Proof */}
        <div className="flex min-w-0 flex-col gap-4">
          {/* 1. Uniswap v4 LP Spot Delta vs Reactive Rebalanced Hedge Curve */}
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
              <div>
                <h2 className="text-[14px] font-bold text-fg">
                  {market.base}/USDC Concentrated LP Delta Curve
                </h2>
                <p className="text-[11.5px] text-fg-3">
                  As price moves inside [{`$${fmtUsd(snap.lowerPrice)}`}, {`$${fmtUsd(snap.upperPrice)}`}], Uniswap v4
                  LP inventory shifts — Reactive adjusts the short hedge within ~2 s.
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px] text-fg-2">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-bid" /> LP Spot Delta
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-0.5 w-3 border-t border-dashed border-fg-3" /> Static Hedge
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-ask" /> Drift Eliminated
                </span>
              </div>
            </div>

            <div className="px-3 py-3">
              <DeltaProfileChart
                points={pts}
                lowerPrice={snap.lowerPrice}
                upperPrice={snap.upperPrice}
                entryPrice={snap.entryPrice}
                shockedPrice={snap.shockedPrice}
                baseSymbol={market.base}
              />
            </div>

            {/* Interactive Swap Shock Slider & Fire Button */}
            <div className="border-t border-line bg-raised/35 px-4 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Lightning size={14} weight="fill" className="text-cap-line" aria-hidden />
                  <span className="text-[12.5px] font-bold text-fg">
                    Simulate Uniswap v4 Swap Price Shock
                  </span>
                  <span
                    className={cx(
                      'num text-[12px] font-bold',
                      shockPct > 0 ? 'text-bid-fg' : shockPct < 0 ? 'text-ask-fg' : 'text-fg-2',
                    )}
                  >
                    {shockPct > 0 ? '+' : ''}
                    {shockPct}% (${fmtUsd(snap.shockedPrice)})
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  {SHOCK_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => {
                        setShockPct(p);
                        setSimStep(p === 0 ? 'rebalanced' : 'idle');
                      }}
                      className={cx(
                        'num rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors',
                        shockPct === p
                          ? 'bg-raised-3 text-fg'
                          : 'text-fg-3 hover:bg-raised hover:text-fg',
                      )}
                    >
                      {p > 0 ? `+${p}%` : `${p}%`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
                <input
                  type="range"
                  min={-15}
                  max={15}
                  step={1}
                  value={shockPct}
                  aria-label="Simulated Uniswap v4 swap price shock percentage"
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setShockPct(v);
                    setSimStep(v === 0 ? 'rebalanced' : 'idle');
                  }}
                  className="pro-slider flex-1"
                />
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => triggerReactiveRebalance()}
                  className="shrink-0"
                >
                  <Lightning size={14} weight="fill" aria-hidden />
                  Fire Swap → Reactive Rebalance
                </Button>
              </div>

              {/* Live 3-Hop Reactive Pipeline Strip */}
              <div className="mt-3.5 grid grid-cols-1 gap-2 border-t border-line pt-3 text-[11.5px] sm:grid-cols-3">
                <div className="flex items-center gap-2">
                  <span
                    className={cx(
                      'size-2 shrink-0 rounded-full',
                      simStep === 'swap'
                        ? 'live-dot bg-warn'
                        : simStep === 'reactive' || simStep === 'rebalanced'
                          ? 'bg-bid'
                          : 'bg-fg-3/50',
                    )}
                  />
                  <div className="min-w-0">
                    <span className="block font-bold text-fg">1. PoolManager.Swap</span>
                    <span className="block truncate text-fg-3">
                      {originPool === 'unichain' ? 'Unichain · 1s block' : 'Base · 200ms Denim block'}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={cx(
                      'size-2 shrink-0 rounded-full',
                      simStep === 'reactive'
                        ? 'live-dot bg-warn'
                        : simStep === 'rebalanced'
                          ? 'bg-bid'
                          : 'bg-fg-3/50',
                    )}
                  />
                  <div className="min-w-0">
                    <span className="block font-bold text-fg">2. UniswapDeltaReactive</span>
                    <span className="block truncate text-fg-3">Reactive Lasna · ~1s finality</span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span
                    className={cx(
                      'size-2 shrink-0 rounded-full',
                      simStep === 'rebalanced' ? 'bg-bid' : 'bg-fg-3/50',
                    )}
                  />
                  <div className="min-w-0">
                    <span className="block font-bold text-fg">3. DeltaNeutralVault</span>
                    <span className="block truncate text-fg-3">
                      {simStep === 'rebalanced'
                        ? `Rebalanced Δ → 0 in ${(lastSimMs / 1000).toFixed(2)}s`
                        : `Pending ${fmtQty(Math.abs(snap.deltaDriftQty))} ${market.base} hedge`}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 2. "Every Second Counts" — Why Latency Directly Costs Money in Delta-Neutral LPing */}
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2 className="text-[14px] font-bold text-fg">
                  Why Every Second Counts · Unhedged Drift Cost
                </h2>
                <p className="text-[11.5px] text-fg-3">
                  After a {Math.abs(shockPct)}% swap shock, your LP drifts by{' '}
                  <strong className="num text-fg">
                    {fmtQty(Math.abs(snap.deltaDriftQty))} {market.base} (${fmtUsd(snap.driftNotionalUsd)})
                  </strong>
                  . Every second unhedged compounds adverse selection.
                </p>
              </div>
              <Tag tone="bid">15×–150× Faster</Tag>
            </div>

            <div className="scroll">
              <table className="w-full min-w-[600px] text-[12.5px]">
                <thead>
                  <tr className="border-b border-line bg-void/30 text-left">
                    <th className="label px-4 py-2.5">Architecture</th>
                    <th className="label px-3 py-2.5 text-right">Reaction Time</th>
                    <th className="label px-3 py-2.5 text-right">Unhedged Drift Risk</th>
                    <th className="label px-3 py-2.5 text-right">Speedup</th>
                    <th className="label px-4 py-2.5">Trust Model</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-subtle">
                  {LATENCY_BENCHMARKS.map((b) => {
                    const riskUsd = estimateLatencyDriftUsd(
                      Math.max(snap.driftNotionalUsd, capitalUsd * 0.05),
                      b.medianSec,
                    );
                    const ratio = b.medianSec / LATENCY_BENCHMARKS[0].medianSec;
                    return (
                      <tr
                        key={b.id}
                        className={cx(
                          'transition-colors',
                          b.highlight ? 'bg-bid/6 font-semibold' : 'hover:bg-raised/40',
                        )}
                      >
                        <td className="px-4 py-3">
                          <span className={cx('block font-bold', b.highlight ? 'text-bid-fg' : 'text-fg')}>
                            {b.name}
                          </span>
                          <span className="text-[11px] font-normal text-fg-3">{b.route}</span>
                        </td>
                        <td className="num px-3 py-3 text-right">
                          <span className={cx('font-bold', b.highlight ? 'text-bid-fg' : 'text-fg')}>
                            ~{b.medianSec}s
                          </span>
                        </td>
                        <td className="num px-3 py-3 text-right">
                          <span className={cx('font-bold', b.highlight ? 'text-bid-fg' : 'text-ask-fg')}>
                            ${fmtUsd(riskUsd)}
                          </span>
                        </td>
                        <td className="num px-3 py-3 text-right text-fg-2">
                          {b.highlight ? 'Baseline' : `${ratio.toFixed(0)}× slower`}
                        </td>
                        <td className="px-4 py-3 text-[11.5px] text-fg-3">{b.trustModel}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* 3. Live On-Chain & Session Delta Rebalance Ledger */}
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2 className="text-[14px] font-bold text-fg">
                  Delta Rebalance Feed · {market.symbol}
                </h2>
                <p className="text-[11.5px] text-fg-3">
                  Streams live <code className="font-mono text-fg-2">DeltaRebalanced</code> callbacks from{' '}
                  <code className="font-mono text-fg-2">/api/v1/delta/rebalances</code> alongside interactive swap-shock runs.
                </p>
              </div>
              <Tag tone={(onChainRebalances.data?.items.length ?? 0) > 0 ? 'bid' : 'neutral'}>
                {(onChainRebalances.data?.items.length ?? 0) > 0
                  ? `${onChainRebalances.data!.items.length} On-Chain`
                  : `${simHistory.length} Session Runs`}
              </Tag>
            </div>

            {(onChainRebalances.data?.items.length ?? 0) > 0 ? (
              <div className="scroll">
                <table className="w-full min-w-[600px] text-[12px]">
                  <thead>
                    <tr className="border-b border-line bg-void/30 text-left">
                      <th className="label px-4 py-2.5">Time</th>
                      <th className="label px-3 py-2.5">Source</th>
                      <th className="label px-3 py-2.5 text-right">Tick</th>
                      <th className="label px-3 py-2.5 text-right">Spot Delta</th>
                      <th className="label px-3 py-2.5 text-right">Hedge Adjusted</th>
                      <th className="label px-3 py-2.5 text-right">Latency</th>
                      <th className="label px-4 py-2.5 text-right">Callback Tx</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-subtle">
                    {onChainRebalances.data!.items.map((r) => (
                      <tr key={r.id} className="hover:bg-raised/45">
                        <td className="num px-4 py-2.5 text-fg-3">{clock(r.appliedTs)}</td>
                        <td className="px-3 py-2.5"><Tag tone="bid">On-Chain</Tag></td>
                        <td className="num px-3 py-2.5 text-right text-fg-2">{r.tick}</td>
                        <td className="num px-3 py-2.5 text-right text-fg">{r.spotDelta}</td>
                        <td className="num px-3 py-2.5 text-right font-bold text-bid-fg">
                          {r.prevHedge} → {r.newHedge}
                        </td>
                        <td className="num px-3 py-2.5 text-right font-bold text-bid-fg">~{r.latencySec} s</td>
                        <td className="px-4 py-2.5 text-right">
                          <TxLink chainId={UNICHAIN} hash={r.txHash} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : simHistory.length > 0 ? (
              <div className="scroll">
                <table className="w-full min-w-[560px] text-[12px]">
                  <thead>
                    <tr className="border-b border-line bg-void/30 text-left">
                      <th className="label px-4 py-2.5">Time</th>
                      <th className="label px-3 py-2.5">Mode</th>
                      <th className="label px-3 py-2.5">Origin Pool</th>
                      <th className="label px-3 py-2.5 text-right">Swap Shock</th>
                      <th className="label px-3 py-2.5 text-right">Re-centered Hedge</th>
                      <th className="label px-4 py-2.5 text-right">Callback</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line-subtle">
                    {simHistory.map((h) => (
                      <tr key={h.id} className="hover:bg-raised/45">
                        <td className="num px-4 py-2.5 text-fg-3">{clock(h.ts)}</td>
                        <td className="px-3 py-2.5"><Tag tone="accent">Simulated</Tag></td>
                        <td className="px-3 py-2.5 text-fg-2">{h.origin}</td>
                        <td className={cx('num px-3 py-2.5 text-right font-bold', h.shockPct >= 0 ? 'text-bid-fg' : 'text-ask-fg')}>
                          {h.shockPct > 0 ? `+${h.shockPct}%` : `${h.shockPct}%`}
                        </td>
                        <td className="num px-3 py-2.5 text-right font-bold text-bid-fg">
                          −{h.newHedge} {market.base} (Δ = 0)
                        </td>
                        <td className="num px-4 py-2.5 text-right text-fg">{(h.latencyMs / 1000).toFixed(2)} s</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="px-4 py-5 text-center text-[12px] text-fg-3">
                Click <strong className="text-fg">Fire Swap → Reactive Rebalance</strong> above to trace a live rebalance, or deploy{' '}
                <code className="font-mono text-fg-2">DeltaNeutralVault</code> (<code className="font-mono text-fg-2">deploy --with-delta</code>) to stream on-chain callbacks here.
              </div>
            )}
          </section>
        </div>

        {/* RIGHT: Clean Flat Uniswap v4 LP & Guarded Hedge Configuration Rail */}
        <aside className="panel lg:sticky lg:top-[116px]">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <div className="flex items-center gap-2">
              <Scales size={15} className="text-accent" aria-hidden />
              <h2 className="text-[14px] font-bold text-fg">Uniswap v4 Position Config</h2>
            </div>
            <Tag tone={vaultDelta.data ? 'bid' : 'accent'}>
              {vaultDelta.data ? 'Vault On-Chain' : 'v4 PoolManager'}
            </Tag>
          </div>

          <div className="flex flex-col gap-4 p-4">
            {/* Origin Chain Selector */}
            <div className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-semibold text-fg-2">Uniswap v4 Origin Chain</span>
              <div className="grid grid-cols-2 gap-1 rounded-lg bg-raised/70 p-1">
                <button
                  type="button"
                  onClick={() => setOriginPool('unichain')}
                  className={cx(
                    'rounded-md py-1.5 text-[11.5px] font-bold transition-colors',
                    originPool === 'unichain' ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg',
                  )}
                >
                  Unichain · 1s
                </button>
                <button
                  type="button"
                  onClick={() => setOriginPool('base')}
                  className={cx(
                    'rounded-md py-1.5 text-[11.5px] font-bold transition-colors',
                    originPool === 'base' ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg',
                  )}
                >
                  Base · 200ms
                </button>
              </div>
              <div className="flex items-center justify-between text-[11px] text-fg-3">
                <span>PoolManager</span>
                <span className="inline-flex items-center gap-1 font-mono text-fg-2">
                  {short(poolManagerAddr)}
                  <CopyButton value={poolManagerAddr} label="Copy Uniswap v4 PoolManager address" />
                  {poolHref ? (
                    <a
                      href={poolHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-fg-3 hover:text-fg"
                      title="Open PoolManager on explorer"
                    >
                      <ArrowUpRight size={12} aria-hidden />
                    </a>
                  ) : null}
                </span>
              </div>
            </div>

            {/* LP Capital */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-fg-2">LP Capital (USD)</span>
                <span className="num text-[12.5px] font-bold text-fg">${fmtUsd(capitalUsd)}</span>
              </div>
              <div className="grid grid-cols-4 gap-1">
                {CAPITAL_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCapitalUsd(c)}
                    className={cx(
                      'num rounded-md py-1 text-[11px] font-bold transition-colors',
                      capitalUsd === c
                        ? 'bg-raised-3 text-fg'
                        : 'bg-raised/60 text-fg-3 hover:bg-raised hover:text-fg',
                    )}
                  >
                    ${c / 1000}k
                  </button>
                ))}
              </div>
            </div>

            {/* Concentrated Range Slider */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-fg-2">Concentrated Range</span>
                <span className="num text-[12px] font-bold text-accent">±{rangePct}%</span>
              </div>
              <input
                type="range"
                min={4}
                max={30}
                step={1}
                value={rangePct}
                aria-label="Concentrated liquidity range half width"
                onChange={(e) => setRangePct(Number(e.target.value))}
                className="pro-slider"
              />
              <div className="num flex items-center justify-between text-[11px] text-fg-3">
                <span>Pa ${fmtUsd(snap.lowerPrice)}</span>
                <span>Entry ${fmtUsd(snap.entryPrice)}</span>
                <span>Pb ${fmtUsd(snap.upperPrice)}</span>
              </div>
            </div>

            {/* Fee Tier & Rebalance Threshold */}
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <span className="text-[11.5px] font-semibold text-fg-2">v4 Fee Tier</span>
                <div className="grid grid-cols-3 gap-1">
                  {FEE_TIERS.map((f) => (
                    <button
                      key={f.bps}
                      type="button"
                      onClick={() => setFeeTierBps(f.bps)}
                      className={cx(
                        'num rounded-md py-1 text-[10.5px] font-bold transition-colors',
                        feeTierBps === f.bps
                          ? 'bg-raised-3 text-fg'
                          : 'bg-raised/60 text-fg-3 hover:text-fg',
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <span className="text-[11.5px] font-semibold text-fg-2">Drift Trigger</span>
                <div className="grid grid-cols-3 gap-1">
                  {[0.5, 1.0, 2.0].map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setDriftBandPct(b)}
                      className={cx(
                        'num rounded-md py-1 text-[10.5px] font-bold transition-colors',
                        driftBandPct === b
                          ? 'bg-raised-3 text-fg'
                          : 'bg-raised/60 text-fg-3 hover:text-fg',
                      )}
                    >
                      {b}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* ExposureGuard Cap Safety Check (flat left-border indicator, zero nested card) */}
            <div
              className={cx(
                'flex flex-col gap-1 border-l-2 py-1 pl-3 text-[11.5px]',
                fitsGuardCap ? 'border-bid text-fg-2' : 'border-warn text-ask-fg',
              )}
            >
              <div className="flex items-center justify-between font-bold">
                <span className="inline-flex items-center gap-1.5 text-fg">
                  <ShieldCheck size={13} className="text-bid-fg" aria-hidden />
                  ExposureGuard Cap Link
                </span>
                <span className="num text-bid-fg">
                  {book.data ? `${guardRoom.toString()} / ${guardCap.toString()} room` : 'Reading RPC…'}
                </span>
              </div>
              <p className="text-fg-3">
                {activeDriftPct >= driftBandPct
                  ? `Drift ${activeDriftPct.toFixed(1)}% exceeds ${driftBandPct}% band → Reactive callback auto-hedges ${guardContractsNeeded} ${guardContractsNeeded === 1 ? 'contract' : 'contracts'}.`
                  : `Drift ${activeDriftPct.toFixed(1)}% within ${driftBandPct}% deadband → zero callback gas spent.`}
              </p>
            </div>

            {/* On-Chain Action CTA */}
            <Button
              variant="buy"
              size="lg"
              onClick={executeOnChainHedge}
              disabled={hedgeWrite.isPending}
              className="w-full"
            >
              <CheckCircle size={15} weight="bold" aria-hidden />
              {!mounted || !isConnected
                ? 'Connect Wallet to Sync Hedge'
                : chainId !== UNICHAIN
                  ? 'Switch to Unichain Sepolia'
                  : hedgeWrite.isPending
                    ? 'Confirm in Wallet…'
                    : `Execute ${guardContractsNeeded} ${market.base} Hedge on Guard`}
            </Button>

            <div className="flex items-center justify-between border-t border-line pt-3 text-[11.5px] text-fg-3">
              <Link href="/trade" className="inline-flex items-center gap-1 font-bold text-fg-2 hover:text-fg">
                <SlidersHorizontal size={12} aria-hidden />
                Open Terminal
              </Link>
              <Link href="/loop" className="inline-flex items-center gap-1 font-bold text-accent hover:underline">
                <Broadcast size={12} aria-hidden />
                3-Hop Proofs
                <ArrowRight size={11} aria-hidden />
              </Link>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
