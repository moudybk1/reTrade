'use client';

import {
  ArrowRight,
  ArrowUpRight,
  Broadcast,
  Lightning,
  Scales,
  ShieldCheck,
  SlidersHorizontal,
  Waves,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { formatUnits } from 'viem';
import { useReadContract, useReadContracts } from 'wagmi';
import { DeltaProfileChart } from '@/components/charts';
import { CopyButton, Num, TxLink, short, useToast } from '@/components/guard';
import { AssetBadge, useMarket } from '@/components/market';
import { Tag, Button, cx } from '@/components/ui';
import { clock, useApi } from '@/lib/api';
import type { DeltaRebalanceRow, Page } from '@/lib/api';
import { ADDRESS, BASE, MARKETS, UNICHAIN, UNISWAP_V4, deltaVaultAbi, explorer } from '@/lib/config';
import type { MarketSymbol } from '@/lib/config';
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

/** Signed USD, e.g. +$1,234 / −$56. */
function fmtPnl(n: number): string {
  return `${n >= 0 ? '+' : '−'}$${fmtUsd(Math.abs(n))}`;
}

/** Vault amounts are base-token units with 18 decimals. */
const fromWad = (v: bigint) => Number(formatUnits(v, 18));

// 'settled': the vault reacted to the swap, either by resizing the short or by leaving it (drift inside the band).
type SimStep = 'idle' | 'swap' | 'reactive' | 'settled';
type SimLedgerEntry = {
  id: string;
  ts: number;
  market: string;
  base: string;
  origin: string;
  shockPct: number;
  spotDelta: string;
  /** Hedge trade: > 0 sold more perp, < 0 bought back, 0 = within band */
  trade: number;
  newHedge: string;
  latencyMs: number;
};

export default function DeltaNeutralPage() {
  const toast = useToast();
  const { market, setMarket } = useMarket();

  const [originPool, setOriginPool] = useState<'unichain' | 'base'>('unichain');
  const [capitalUsd, setCapitalUsd] = useState<number>(100_000);
  const [rangePct, setRangePct] = useState<number>(10);
  const [shockPct, setShockPct] = useState<number>(-4);
  const [feeTierBps, setFeeTierBps] = useState<number>(30);
  const [driftBandPct, setDriftBandPct] = useState<number>(1.0);
  const [simStep, setSimStep] = useState<SimStep>('idle');
  const [rebalanceCount, setRebalanceCount] = useState<number>(0);
  const [lastSimMs, setLastSimMs] = useState<number | null>(null);
  const [simHistory, setSimHistory] = useState<SimLedgerEntry[]>([]);
  const [simRunning, setSimRunning] = useState(false);
  const simTimers = useRef<number[]>([]);

  // Live onchain DeltaNeutralVault rebalances from the local indexer
  const onChainRebalances = useApi<Page<DeltaRebalanceRow>>(
    `/delta/rebalances?market=${market.symbol}&limit=15`,
    5000,
  );

  // A simulated run must not land (state + toast) after the page is gone.
  useEffect(() => () => simTimers.current.forEach(clearTimeout), []);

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

  // Live onchain DeltaNeutralVault position (only when deployed via `npm run deploy -- --with-delta`)
  const vaultPosition = useReadContract({
    address: ADDRESS.deltaVault || undefined,
    abi: deltaVaultAbi,
    functionName: 'positionOf',
    args: [market.id],
    chainId: UNICHAIN,
    query: { enabled: Boolean(ADDRESS.deltaVault), refetchInterval: 3000 },
  });
  const vaultNet = useReadContract({
    address: ADDRESS.deltaVault || undefined,
    abi: deltaVaultAbi,
    functionName: 'netDeltaOf',
    args: [market.id],
    chainId: UNICHAIN,
    query: { enabled: Boolean(ADDRESS.deltaVault), refetchInterval: 3000 },
  });
  const vault = vaultPosition.data?.active ? vaultPosition.data : null;

  // The vault only holds positions on the markets set up with `npm run delta:configure` (ETH-PERP on testnet).
  // Opened on another market without ?market=, the page shows the live vault instead, and hands the
  // terminal its market back on the way out unless a market was picked here.
  const positions = useReadContracts({
    contracts: MARKETS.map(
      (m) =>
        ({
          address: ADDRESS.deltaVault,
          abi: deltaVaultAbi,
          functionName: 'positionOf',
          args: [m.id],
          chainId: UNICHAIN,
        }) as const,
    ),
    query: { enabled: Boolean(ADDRESS.deltaVault) },
  });
  const activeAt = (i: number) => Boolean(positions.data?.[i]?.result?.active);
  const liveVaultMarket = MARKETS.find((_, i) => activeAt(i))?.symbol as MarketSymbol | undefined;
  const autoSwitch = useRef<{ from: MarketSymbol; to: MarketSymbol } | null>(null);
  const current = useRef(market.symbol);
  current.current = market.symbol;
  useEffect(() => {
    if (!liveVaultMarket || autoSwitch.current) return;
    if (activeAt(MARKETS.findIndex((m) => m.symbol === market.symbol))) return;
    if (new URLSearchParams(window.location.search).has('market')) return;
    autoSwitch.current = { from: market.symbol, to: liveVaultMarket };
    setMarket(liveVaultMarket);
    // Runs once, when the vault positions first load.
  }, [liveVaultMarket]);
  useEffect(
    () => () => {
      const s = autoSwitch.current;
      if (s && current.current === s.to) setMarket(s.from);
    },
    [setMarket],
  );

  // `||`: the candles route reports lastPrice 0 when the upstream feed is empty.
  const liveMark = ticker.data?.lastPrice || Number(market.defaultPrice);

  const { snap, pts } = useMemo(
    () =>
      buildDeltaCurve({
        markPrice: liveMark,
        capitalUsd,
        rangePct,
        shockPct,
        feeTierBps,
        fundingAprPct: 8.4,
        driftBandPct,
      }),
    [liveMark, capitalUsd, rangePct, shockPct, feeTierBps, driftBandPct],
  );

  // Before the vault reacts, the short is still the one opened at entry.
  const settled = simStep === 'settled' || shockPct === 0;
  const activeHedgeQty = settled ? snap.hedgeAfterQty : snap.entryHedgeQty;
  const liveNetDelta = snap.currentSpotQty - activeHedgeQty;
  const liveNetBps = snap.maxBaseQty > 0 ? (Math.abs(liveNetDelta) / snap.maxBaseQty) * 10_000 : 0;
  const bandBps = driftBandPct * 100;
  const netState: { tone: 'bid' | 'neutral' | 'warn'; label: string } =
    liveNetBps < 0.5
      ? { tone: 'bid', label: 'Neutral' }
      : liveNetBps < bandBps
        ? { tone: 'neutral', label: 'Within band' }
        : { tone: 'warn', label: 'Rebalance due' };
  const trade = snap.hedgeTradeQty;
  const tradeText =
    Math.abs(trade) < 1e-9
      ? 'No trade'
      : `${trade > 0 ? 'Sell' : 'Buy back'} ${fmtQty(Math.abs(trade))} ${market.base}-PERP`;

  const poolManagerAddr =
    originPool === 'unichain' ? UNISWAP_V4.unichainPoolManager : UNISWAP_V4.basePoolManager;
  const poolChainId = originPool === 'unichain' ? UNICHAIN : BASE;
  const poolHref = explorer(poolChainId, 'address', poolManagerAddr);

  /** Cancels an in-flight simulated run (the user changed the shock it was simulating). */
  function stopSim() {
    simTimers.current.forEach(clearTimeout);
    simTimers.current = [];
    setSimRunning(false);
  }

  function triggerReactiveRebalance() {
    if (simRunning) return;
    const s = shockPct === 0 ? -5 : shockPct;
    setShockPct(s); // the UI always shows the shock the run actually simulates
    setSimRunning(true);
    setSimStep('swap');
    const started = performance.now();
    const toReactive = window.setTimeout(() => setSimStep('reactive'), 420);
    const toSettled = window.setTimeout(() => {
      setSimRunning(false);
      const elapsed = Math.round(1750 + (performance.now() - started) * 0.25);
      const nextSnap = buildDeltaCurve({
        markPrice: liveMark,
        capitalUsd,
        rangePct,
        shockPct: s,
        feeTierBps,
        fundingAprPct: 8.4,
        driftBandPct,
      }).snap;
      setSimStep('settled');
      if (nextSnap.needsRebalance) setRebalanceCount((c) => c + 1);
      setLastSimMs(elapsed);
      setSimHistory((prev) => [
        {
          id: `sim-${Date.now()}`,
          ts: Math.floor(Date.now() / 1000),
          market: market.symbol,
          base: market.base,
          origin: originPool === 'unichain' ? 'Unichain v4 (1s)' : 'Base v4 (200ms)',
          shockPct: s,
          spotDelta: fmtQty(nextSnap.currentSpotQty),
          trade: nextSnap.hedgeTradeQty,
          newHedge: fmtQty(nextSnap.hedgeAfterQty),
          latencyMs: elapsed,
        },
        ...prev.slice(0, 9),
      ]);
      toast(
        nextSnap.needsRebalance
          ? `Vault ${nextSnap.hedgeTradeQty > 0 ? 'sold' : 'bought back'} ${fmtQty(Math.abs(nextSnap.hedgeTradeQty))} ${market.base}-PERP: short is now ${fmtQty(nextSnap.hedgeAfterQty)}, net delta 0.`
          : `Drift ${(nextSnap.driftBps / 100).toFixed(2)}% is inside the ${driftBandPct}% band: short unchanged, no trade.`,
      );
    }, 1150);
    simTimers.current = [toReactive, toSettled];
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
            Delta Neutral Liquidity Engine
          </h1>
          <p className="max-w-[68ch] text-[13px] text-fg-2">
            Monitors canonical Uniswap v4 <code className="font-mono text-fg">PoolManager.Swap</code> events on{' '}
            {originPool === 'unichain' ? 'Unichain Sepolia (1s blocks)' : 'Base Sepolia (200ms Denim blocks)'} and
            resizes the perp short hedge so net delta returns to zero via{' '}
            <code className="font-mono text-fg">DeltaNeutralVault</code> in ~2 s, whenever drift crosses the band.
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
            {rebalanceCount > 0 && lastSimMs !== null
              ? `Rebalanced ${rebalanceCount}× · ~${(lastSimMs / 1000).toFixed(2)}s callback`
              : 'Opened at entry = LP delta'}
          </span>
        </div>

        <div className="flex flex-col gap-1 px-4 py-3.5">
          <span className="label">Net Portfolio Delta</span>
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <Num
              value={`${liveNetDelta >= 0 ? '+' : '−'}${fmtQty(Math.abs(liveNetDelta))}`}
              className={cx('text-[20px] font-bold', netState.tone === 'warn' ? 'text-ask-fg' : 'text-bid-fg')}
            />
            <Tag tone={netState.tone}>{netState.label}</Tag>
          </div>
          <span className="num text-[11.5px] text-fg-3">
            {(liveNetBps / 100).toFixed(2)}% drift · band {driftBandPct}% ·{' '}
            {snap.inRange ? 'LP in range' : 'LP out of range'}
          </span>
        </div>

        <div className="flex flex-col gap-1 px-4 py-3.5">
          <span className="label">Est. Delta Neutral APY</span>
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
        {/* LEFT: Delta Profile Curve + 3 Hop Swap Simulator + Latency Leakage Proof */}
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
                  LP inventory shifts and Reactive adjusts the short hedge within ~2 s.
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
                        stopSim();
                        setSimStep(p === 0 ? 'settled' : 'idle');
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
                    stopSim();
                    setSimStep(v === 0 ? 'settled' : 'idle');
                  }}
                  className="pro-slider flex-1"
                />
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => triggerReactiveRebalance()}
                  disabled={simRunning}
                  className="shrink-0"
                >
                  <Lightning size={14} weight="fill" aria-hidden />
                  Fire Swap → Reactive Rebalance
                </Button>
              </div>

              {/* Live 3 Hop Reactive Pipeline Strip */}
              <div className="mt-3.5 grid grid-cols-1 gap-2 border-t border-line pt-3 text-[11.5px] sm:grid-cols-3">
                <div className="flex items-center gap-2">
                  <span
                    className={cx(
                      'size-2 shrink-0 rounded-full',
                      simStep === 'swap'
                        ? 'live-dot bg-warn'
                        : simStep === 'reactive' || simStep === 'settled'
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
                        : simStep === 'settled'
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
                      simStep === 'settled' ? 'bg-bid' : 'bg-fg-3/50',
                    )}
                  />
                  <div className="min-w-0">
                    <span className="block font-bold text-fg">3. DeltaNeutralVault</span>
                    <span className="block truncate text-fg-3">
                      {simStep === 'settled'
                        ? snap.needsRebalance
                          ? `${tradeText} → short ${fmtQty(snap.hedgeAfterQty)}, Δ → 0`
                          : `Drift ${(snap.driftBps / 100).toFixed(2)}% < ${driftBandPct}% band: no trade`
                        : snap.needsRebalance
                          ? `Pending: ${tradeText}`
                          : `Drift ${(snap.driftBps / 100).toFixed(2)}% inside band`}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* 2. "Every Second Counts": Why Latency Directly Costs Money in Delta Neutral LPing */}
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
              <Tag tone="bid">15× to 150× Faster</Tag>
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

          {/* 3. Live Onchain & Session Delta Rebalance Ledger */}
          <section className="panel">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
              <div>
                <h2 className="text-[14px] font-bold text-fg">
                  Delta Rebalance Feed · {market.symbol}
                </h2>
                <p className="text-[11.5px] text-fg-3">
                  Streams live <code className="font-mono text-fg-2">DeltaRebalanced</code> callbacks from{' '}
                  <code className="font-mono text-fg-2">/api/v1/delta/rebalances</code> alongside interactive swap shock runs.
                </p>
              </div>
              <Tag tone={(onChainRebalances.data?.items.length ?? 0) > 0 ? 'bid' : 'neutral'}>
                {(onChainRebalances.data?.items.length ?? 0) > 0
                  ? `${onChainRebalances.data!.items.length} Onchain`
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
                        <td className="px-3 py-2.5"><Tag tone="bid">Onchain</Tag></td>
                        <td className="num px-3 py-2.5 text-right text-fg-2">{r.tick}</td>
                        <td className="num px-3 py-2.5 text-right text-fg">
                          {fmtQty(fromWad(BigInt(r.spotDelta)))}
                        </td>
                        <td className="num px-3 py-2.5 text-right font-bold text-bid-fg">
                          −{fmtQty(fromWad(BigInt(r.prevHedge)))} → −{fmtQty(fromWad(BigInt(r.newHedge)))}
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
                      <th className="label px-3 py-2.5 text-right">Recentered Hedge</th>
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
                          {Math.abs(h.trade) < 1e-9
                            ? `−${h.newHedge} ${h.base} (in band)`
                            : `${h.trade > 0 ? 'Sell' : 'Buy'} ${fmtQty(Math.abs(h.trade))} → −${h.newHedge} ${h.base}`}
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
                <code className="font-mono text-fg-2">DeltaNeutralVault</code> (<code className="font-mono text-fg-2">deploy --with-delta</code>) to stream onchain callbacks here.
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
            <Tag tone={vault ? 'bid' : 'accent'}>{vault ? 'Vault Onchain' : 'Simulator'}</Tag>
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

            {/* Hedge order the vault sends after this swap (always a short: it only ever reduces delta) */}
            <div className="flex flex-col gap-1 border-l-2 border-accent py-1 pl-3 text-[11.5px]">
              <div className="flex items-center justify-between font-bold">
                <span className="text-fg">Hedge Order · {market.base}-PERP</span>
                <span className={cx('num', Math.abs(trade) < 1e-9 ? 'text-fg-2' : trade > 0 ? 'text-ask-fg' : 'text-bid-fg')}>
                  {tradeText}
                </span>
              </div>
              <p className="text-fg-3">
                {snap.needsRebalance
                  ? `Drift ${(snap.driftBps / 100).toFixed(2)}% ≥ ${driftBandPct}% band: short ${fmtQty(snap.entryHedgeQty)} → ${fmtQty(snap.hedgeAfterQty)} ${market.base}, net delta back to 0.`
                  : `Drift ${(snap.driftBps / 100).toFixed(2)}% < ${driftBandPct}% band: short stays ${fmtQty(snap.entryHedgeQty)} ${market.base}, no callback trade.`}
              </p>
            </div>

            {/* P&L of the move: the short offsets the LP's price exposure; what remains is the gamma cost */}
            <dl className="divide-y divide-line-subtle border-y border-line text-[12px]">
              <div className="flex items-center justify-between py-2">
                <dt className="text-fg-3">LP position (unhedged)</dt>
                <dd className={cx('num font-bold', snap.lpPnlUsd >= 0 ? 'text-bid-fg' : 'text-ask-fg')}>
                  {fmtPnl(snap.lpPnlUsd)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="text-fg-3">Perp short −{fmtQty(snap.entryHedgeQty)}</dt>
                <dd className={cx('num font-bold', snap.hedgePnlUsd >= 0 ? 'text-bid-fg' : 'text-ask-fg')}>
                  {fmtPnl(snap.hedgePnlUsd)}
                </dd>
              </div>
              <div className="flex items-center justify-between py-2">
                <dt className="font-semibold text-fg">Delta neutral net</dt>
                <dd className={cx('num font-bold', snap.hedgedPnlUsd >= 0 ? 'text-bid-fg' : 'text-ask-fg')}>
                  {fmtPnl(snap.hedgedPnlUsd)}
                </dd>
              </div>
              <p className="py-2 text-[11px] text-fg-3">
                At {shockPct > 0 ? '+' : ''}
                {shockPct}%. The residual is the LP&apos;s gamma (curvature) cost, paid for by swap fees; IL vs holding{' '}
                {snap.ilPct.toFixed(2)}%.
              </p>
            </dl>

            {/* Live vault state on Unichain, when deployed */}
            <div className="flex flex-col gap-1 border-l-2 border-line-2 py-1 pl-3 text-[11.5px]">
              <span className="inline-flex items-center gap-1.5 font-bold text-fg">
                <ShieldCheck size={13} className="text-bid-fg" aria-hidden />
                DeltaNeutralVault · {market.symbol}
              </span>
              {vault ? (
                <p className="num text-fg-2">
                  LP +{fmtQty(fromWad(vault.spotDelta))} · short −{fmtQty(fromWad(vault.shortHedge))} · net{' '}
                  {fmtQty(fromWad(vault.spotDelta) - fromWad(vault.shortHedge))}
                  {vaultNet.data ? ` (${(Number(vaultNet.data[1]) / 100).toFixed(2)}% drift)` : ''} · rebalanced{' '}
                  {vault.rebalanceCount.toString()}×
                </p>
              ) : (
                <p className="text-fg-3">
                  {!ADDRESS.deltaVault ? (
                    'Not deployed on this network: the numbers above are the simulator. Deploy with npm run deploy -- --with-delta and Reactive resizes the short on every Uniswap v4 swap.'
                  ) : liveVaultMarket ? (
                    <>
                      No LP position on {market.symbol}: the numbers above are the simulator.{' '}
                      <button
                        type="button"
                        onClick={() => setMarket(liveVaultMarket)}
                        className="font-bold text-accent hover:underline"
                      >
                        See the live vault on {liveVaultMarket} →
                      </button>
                    </>
                  ) : (
                    `Deployed; no LP position configured for ${market.symbol} yet (configurePool).`
                  )}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-line pt-3 text-[11.5px] text-fg-3">
              <Link href="/trade" className="inline-flex items-center gap-1 font-bold text-fg-2 hover:text-fg">
                <SlidersHorizontal size={12} aria-hidden />
                Open Terminal
              </Link>
              <Link href="/loop" className="inline-flex items-center gap-1 font-bold text-accent hover:underline">
                <Broadcast size={12} aria-hidden />
                3 Hop Proofs
                <ArrowRight size={11} aria-hidden />
              </Link>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
