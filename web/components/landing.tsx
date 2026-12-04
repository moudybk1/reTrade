'use client';

import {
  ArrowRight,
  ArrowUpRight,
  ArrowsClockwise,
  ChartLineUp,
  CheckCircle,
  GitBranch,
  LockSimple,
  Robot,
  Scales,
  ShieldCheck,
  SquaresFour,
  Timer,
  Waves,
} from '@phosphor-icons/react';
import { useQueries } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { LandingHero } from '@/components/landing-hero';
import type { CandlePayload } from '@/components/charts';
import { ExposureBar, short } from '@/components/guard';
import { AssetBadge, useMarket, useOnChainMarkets } from '@/components/market';
import { Button, ButtonLink, Mark, Tag, cx } from '@/components/ui';
import { ADDRESS, BASE, CHAIN, LASNA, MARKETS, UNICHAIN, appHref, explorer } from '@/lib/config';
import type { MarketSymbol } from '@/lib/config';

type SimStrategy = 'mm' | 'twap' | 'agentic';
type SimOrder = { id: number; strategy: SimStrategy; qty: number };
type SimLog = { id: number; tone: 'bid' | 'warn' | 'ask' | 'neutral'; text: string };

const SIM_BOTS: Record<SimStrategy, { label: string; short: string; qty: number; icon: typeof Scales }> = {
  mm: { label: 'Market Maker', short: 'MM', qty: 20, icon: Scales },
  twap: { label: 'TWAP', short: 'TWAP', qty: 25, icon: Timer },
  agentic: { label: 'Agentic AI', short: 'Agentic', qty: 50, icon: Robot },
};

function fmtPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (n >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

export function LandingPage() {
  const { setMarket } = useMarket();
  const onChainBooks = useOnChainMarkets(8000);

  // Live Hyperliquid mark prices for the live markets telemetry strip
  const tickers = useQueries({
    queries: MARKETS.map((m) => ({
      queryKey: ['candles', m.base, '15m'],
      refetchInterval: 30_000,
      queryFn: async (): Promise<CandlePayload> => {
        const res = await fetch(`/api/candles?coin=${m.base}&interval=15m`);
        if (!res.ok) throw new Error('ticker failed');
        return res.json();
      },
    })),
  });

  // ---- Interactive Hero Device: Live Shared Cap & Auto-Trim Simulator ----
  const [simCap, setSimCap] = useState(100);
  const [simFilled] = useState(30);
  const [simOrders, setSimOrders] = useState<SimOrder[]>([
    { id: 1, strategy: 'mm', qty: 20 },
    { id: 2, strategy: 'twap', qty: 25 },
  ]);
  const [simNextId, setSimNextId] = useState(3);
  const [simVerdict, setSimVerdict] = useState<SimLog>({
    id: 0,
    tone: 'bid',
    text: 'Try clicking a bot below or dragging Max Cap down to see on-chain auto-trim & auto-cancel live.',
  });

  const simOpen = simOrders.reduce((acc, o) => acc + o.qty, 0);
  const simUsed = simFilled + simOpen;
  const simRoom = Math.max(0, simCap - simUsed);

  function simulateBotOrder(strategy: SimStrategy) {
    const bot = SIM_BOTS[strategy];
    const req = bot.qty;
    if (simCap === 0) {
      setSimVerdict({
        id: Date.now(),
        tone: 'ask',
        text: `Rejected · ${bot.label} requested ${req}, but Max Cap is 0 (fail-closed). Nothing reached DemoVenue.`,
      });
      return;
    }
    if (simRoom === 0) {
      setSimVerdict({
        id: Date.now(),
        tone: 'ask',
        text: `Rejected · ${bot.label} requested ${req} with 0 room left. Blocked on-chain without reverting.`,
      });
      return;
    }
    const accepted = Math.min(req, simRoom);
    const id = simNextId;
    setSimNextId((n) => n + 1);
    setSimOrders((prev) => [...prev, { id, strategy, qty: accepted }]);
    if (accepted < req) {
      setSimVerdict({
        id: Date.now(),
        tone: 'warn',
        text: `Auto-Trimmed · ${bot.label} requested ${req}, ExposureGuard trimmed to ${accepted} to hold cap ${simCap}.`,
      });
    } else {
      setSimVerdict({
        id: Date.now(),
        tone: 'bid',
        text: `Accepted Full · ${bot.label} bid #${id} reserved ${accepted} qty. ${simRoom - accepted} capacity left.`,
      });
    }
  }

  function handleSimCapChange(nextCap: number) {
    setSimCap(nextCap);
    // Simulate ExposureGuard.onLimitSet() newest-first automatic open-bid cancellation
    let currentOpen = simOrders.reduce((a, o) => a + o.qty, 0);
    if (simFilled + currentOpen <= nextCap) {
      setSimVerdict({
        id: Date.now(),
        tone: 'neutral',
        text: `Base → Reactive (~2s) → Unichain · Shared cap updated to ${nextCap}. Available capacity: ${Math.max(0, nextCap - simFilled - currentOpen)}.`,
      });
      return;
    }
    const kept = [...simOrders];
    const cancelled: SimOrder[] = [];
    while (kept.length > 0 && simFilled + currentOpen > nextCap) {
      const newest = kept.pop()!;
      currentOpen -= newest.qty;
      cancelled.push(newest);
    }
    setSimOrders(kept);
    if (cancelled.length > 0) {
      const labels = cancelled.map((c) => `#${c.id} (${SIM_BOTS[c.strategy].short} ${c.qty})`).join(', ');
      setSimVerdict({
        id: Date.now(),
        tone: 'warn',
        text: `Auto-Cancelled via Reactive · Cap lowered to ${nextCap} cancelled newest open bids: ${labels}. Filled (${simFilled}) never force-sold.`,
      });
    } else {
      setSimVerdict({
        id: Date.now(),
        tone: 'warn',
        text: `Cap (${nextCap}) below filled (${simFilled}). All open bids cleared; new buys blocked until exposure clears.`,
      });
    }
  }

  function resetSim() {
    setSimCap(100);
    setSimOrders([
      { id: 1, strategy: 'mm', qty: 20 },
      { id: 2, strategy: 'twap', qty: 25 },
    ]);
    setSimNextId(3);
    setSimVerdict({
      id: Date.now(),
      tone: 'bid',
      text: 'Simulator reset · Cap 100, Filled 30, Open 45 across MM + TWAP (25 capacity left).',
    });
  }

  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pageRef.current;
    if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.registerPlugin(ScrollTrigger);
    const ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>('[data-sr]').forEach((node) => {
        gsap.from(node, {
          y: 70,
          opacity: 0,
          rotateX: -10,
          transformPerspective: 1000,
          duration: 1.1,
          ease: 'expo.out',
          scrollTrigger: { trigger: node, start: 'top 88%', once: true },
        });
      });
      gsap.utils.toArray<HTMLElement>('[data-sr-stagger]').forEach((group) => {
        gsap.from(group.children, {
          y: 60,
          opacity: 0,
          duration: 1,
          ease: 'expo.out',
          stagger: 0.09,
          scrollTrigger: { trigger: group, start: 'top 85%', once: true },
        });
      });
    }, el);
    // 3D tilt on hover for module / chain cards
    const cards = Array.from(el.querySelectorAll<HTMLElement>('[data-tilt]'));
    const offs = cards.map((card) => {
      card.classList.add('tilt-card');
      const rx = gsap.quickTo(card, 'rotateX', { duration: 0.5, ease: 'power3.out' });
      const ry = gsap.quickTo(card, 'rotateY', { duration: 0.5, ease: 'power3.out' });
      gsap.set(card, { transformPerspective: 900 });
      const move = (e: PointerEvent) => {
        const r = card.getBoundingClientRect();
        ry(((e.clientX - r.left) / r.width - 0.5) * 10);
        rx(-((e.clientY - r.top) / r.height - 0.5) * 10);
      };
      const leave = () => {
        rx(0);
        ry(0);
      };
      card.addEventListener('pointermove', move);
      card.addEventListener('pointerleave', leave);
      return () => {
        card.removeEventListener('pointermove', move);
        card.removeEventListener('pointerleave', leave);
      };
    });
    return () => {
      offs.forEach((f) => f());
      ctx.revert();
    };
  }, []);

  return (
    <div ref={pageRef} className="flex flex-col">
      <LandingHero />
      {/* =====================================================================
          HERO: Editorial Asymmetric Split + Interactive Shared Cap Simulator
          ===================================================================== */}
      <section id="sandbox" className="relative overflow-hidden border-y border-line bg-void/45">
        <div data-sr className="mx-auto grid w-full max-w-[1380px] items-center gap-10 px-4 pt-16 pb-16 sm:px-6 lg:grid-cols-12 lg:gap-12 lg:px-8 lg:pt-20 lg:pb-24">
          {/* Left Narrative Column */}
          <div className="flex flex-col items-start lg:col-span-6">
            <span className="eyebrow">01 · Try the guard</span>
            <h2 className="mt-4 font-display text-[40px] leading-[0.95] font-medium tracking-[-0.045em] text-fg uppercase sm:text-[56px]">
              Drag the cap.
              <br />
              <span className="text-mint">Watch bots obey.</span>
            </h2>
            <p className="mt-5 max-w-[50ch] text-[15.5px] leading-[1.7] text-fg-2">
              This sandbox mirrors <code className="font-mono text-accent">ExposureGuard</code> exactly: oversized bids are
              trimmed to the remaining room, zero room is rejected without reverting, and lowering the cap cancels the newest
              open bids first. On testnet the same rules run on-chain in about two seconds.
            </p>

            {/* Verified Protocol Metrics Strip */}
            <dl className="mt-10 grid w-full max-w-[540px] grid-cols-2 gap-x-6 gap-y-4 border-t border-line pt-6 sm:grid-cols-4">
              <Metric k="Relay Speed" v="~2 s" sub="Cross-chain median" accent />
              <Metric k="Keeper Risk" v="0" sub="Pure on-chain callbacks" />
              <Metric k="Invariant" v="24 / 24" sub="Foundry + fuzz tests" />
              <Metric k="Live Books" v="3 Perps" sub="BTC · ETH · SOL" />
            </dl>
          </div>

          {/* Right Interactive Device: Live Shared Cap & Auto-Trim Playground */}
          <div className="lg:col-span-6">
            <div className="bezel-shell">
              <div className="bezel-core flex flex-col gap-5 p-5 sm:p-6">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-4">
                  <div className="flex items-center gap-2.5">
                    <Mark size={26} />
                    <div>
                      <span className="block text-[13.5px] font-bold text-fg">
                        Interactive ExposureGuard Sandbox
                      </span>
                      <span className="font-mono text-[11px] text-fg-3">
                        filled ({simFilled}) + open ({simOpen}) ≤ maxLongCap ({simCap})
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={resetSim}
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-raised px-2.5 py-1 text-[11px] font-bold text-fg-2 transition-colors hover:border-line-2 hover:text-fg"
                  >
                    <ArrowsClockwise size={12} aria-hidden />
                    Reset
                  </button>
                </div>

                {/* Live Estuary Exposure Bar */}
                <ExposureBar limit={simCap} filled={simFilled} open={simOpen} />

                {/* Interactive Base Sepolia Cap Slider */}
                <div className="rounded-xl border border-line bg-void/70 p-3.5">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <label htmlFor="landing-cap-slider" className="text-[12px] font-bold text-fg">
                      1. Drag Shared Max Cap <span className="font-normal text-fg-3">(Base Sepolia)</span>
                    </label>
                    <span className="num rounded-md bg-cap-line/12 px-2 py-0.5 text-[12.5px] font-bold text-ask-fg">
                      Cap: {simCap} qty
                    </span>
                  </div>
                  <input
                    id="landing-cap-slider"
                    type="range"
                    min={0}
                    max={150}
                    step={5}
                    value={simCap}
                    onChange={(e) => handleSimCapChange(Number(e.target.value))}
                    className="pro-slider"
                  />
                  <div className="mt-1.5 flex items-center justify-between text-[10.5px] text-fg-3">
                    <span>0 (Freeze)</span>
                    <span>Drop below {simUsed} to watch auto-cancel</span>
                    <span>150</span>
                  </div>
                </div>

                {/* Interactive Bot Order Triggers */}
                <div>
                  <div className="mb-2 flex items-center justify-between text-[12px]">
                    <span className="font-bold text-fg">
                      2. Fire Bot Orders <span className="font-normal text-fg-3">(Unichain Sepolia)</span>
                    </span>
                    <span className="num text-[11.5px] text-fg-3">
                      Capacity left: <strong className={simRoom > 0 ? 'text-bid-fg' : 'text-ask-fg'}>{simRoom}</strong>
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {(Object.keys(SIM_BOTS) as SimStrategy[]).map((k) => {
                      const b = SIM_BOTS[k];
                      const Icon = b.icon;
                      return (
                        <button
                          key={k}
                          type="button"
                          onClick={() => simulateBotOrder(k)}
                          className="group flex flex-col items-start gap-1 rounded-xl border border-line bg-canvas p-2.5 text-left transition-all hover:border-accent/55 hover:bg-raised"
                        >
                          <span className="flex w-full items-center justify-between">
                            <Icon size={15} className="text-accent" aria-hidden />
                            <span className="num rounded bg-raised px-1.5 py-0.5 text-[10.5px] font-bold text-fg">
                              +{b.qty}
                            </span>
                          </span>
                          <span className="text-[12px] font-bold text-fg">{b.short}</span>
                          <span className="text-[10.5px] text-fg-3">Place bid</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live On-Chain Verdict Readout */}
                <div
                  className={cx(
                    'rounded-xl border px-3.5 py-2.5 text-[12px] leading-relaxed transition-colors',
                    simVerdict.tone === 'bid' && 'border-bid/35 bg-bid/8 text-fg',
                    simVerdict.tone === 'warn' && 'border-cap-line/45 bg-cap-line/10 text-fg',
                    simVerdict.tone === 'ask' && 'border-ask/45 bg-ask/12 text-ask-fg',
                    simVerdict.tone === 'neutral' && 'border-line-2 bg-raised/70 text-fg-2',
                  )}
                >
                  <div className="flex items-start gap-2">
                    <CheckCircle
                      size={15}
                      weight="fill"
                      className={cx(
                        'mt-0.5 shrink-0',
                        simVerdict.tone === 'bid'
                          ? 'text-bid-fg'
                          : simVerdict.tone === 'neutral'
                            ? 'text-fg-3'
                            : 'text-ask-fg',
                      )}
                      aria-hidden
                    />
                    <span>{simVerdict.text}</span>
                  </div>
                </div>

                {/* Resting Simulated Orders Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[11px] text-fg-3">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span>Resting bids:</span>
                    {simOrders.length === 0 ? (
                      <span className="font-bold text-fg-2">None (all cleared)</span>
                    ) : (
                      simOrders.slice(-4).map((o) => (
                        <Tag key={o.id} tone="neutral">
                          #{o.id} {SIM_BOTS[o.strategy].short} · {o.qty}
                        </Tag>
                      ))
                    )}
                  </div>
                  <Link href={appHref('/trade')} className="inline-flex items-center gap-1 font-bold text-accent hover:underline">
                    Try on live testnet →
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 2: Autonomous 3-Chain Relay Architecture
          ===================================================================== */}
      <section id="architecture" className="border-b border-line bg-void/30 py-20 lg:py-28">
        <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-10 px-4 sm:px-6 lg:px-8">
          <div data-sr className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div>
              <span className="eyebrow !text-accent">02 · How Reactive enforcement works</span>
              <h2 className="mt-3 font-display text-[34px] leading-[0.98] font-medium tracking-[-0.045em] text-fg uppercase sm:text-[48px]">
                Govern on Base. Enforced on Unichain.
              </h2>
            </div>
            <p className="max-w-[46ch] text-[14px] leading-relaxed text-fg-2">
              Even if your frontend, strategy bots, and indexer go completely offline, Reactive Smart Contracts enforce every limit change and venue fill autonomously.
            </p>
          </div>

          <div data-sr-stagger className="grid items-stretch gap-4 lg:grid-cols-[1fr_auto_1fr_auto_1fr]">
            <ChainCard
              step="01"
              badge="Risk Governance"
              badgeTone="warn"
              chain={CHAIN[BASE].name}
              chainId={BASE}
              speed="200ms flashblocks"
              contract="LimitRegistry"
              address={ADDRESS.registry}
              desc="Trader publishes one shared maxLong cap per perpetual market. Emits LimitSet with a monotonic nonce—zero trust in off-chain bots."
            />

            <FlowArrow label="Event Logs" tone="warn" />

            <ChainCard
              step="02"
              badge="Autonomous Relay"
              badgeTone="bid"
              chain={CHAIN[LASNA].name}
              chainId={LASNA}
              speed="~1s relay"
              contract="ExposureReactive"
              address={ADDRESS.reactive}
              desc="Listens to LimitSet on Base and OrderFilled / OrderCancelled on Unichain. Dispatches authenticated cross-chain callbacks without any keeper."
            />

            <FlowArrow label="Callback (~2s)" tone="bid" />

            <ChainCard
              step="03"
              badge="On-Chain Enforcement"
              badgeTone="solid"
              chain={CHAIN[UNICHAIN].name}
              chainId={UNICHAIN}
              speed="1s blocks"
              contract="ExposureGuard"
              address={ADDRESS.guard}
              desc="Trims oversized bids to remaining room, rejects at zero capacity, and cancels newest resting bids immediately whenever the cap drops."
            />
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 3: Four App Modules (Direct Entry Doors into the App)
          ===================================================================== */}
      <section id="modules" className="border-b border-line py-20 lg:py-28">
        <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-10 px-4 sm:px-6 lg:px-8">
          <div data-sr className="max-w-[60ch]">
            <span className="eyebrow !text-ask-fg">03 · Inside the application</span>
            <h2 className="mt-3 font-display text-[34px] leading-[0.98] font-medium tracking-[-0.045em] text-fg uppercase sm:text-[48px]">
              Four live modules, one unified risk engine.
            </h2>
            <p className="mt-2.5 text-[14.5px] leading-relaxed text-fg-2">
              Jump directly into the trading terminal, monitor Uniswap v4 delta-neutral hedging, inspect multi-market risk books, or audit every 3-hop Reactive transaction hash.
            </p>
          </div>

          <div data-sr-stagger className="grid gap-4 md:grid-cols-2">
            <ModuleCard
              href={appHref('/trade')}
              icon={ChartLineUp}
              tag="Core Terminal"
              tagTone="bid"
              title="Pro Trading & Exposure Guard"
              desc="TradingView candlesticks with resting open-bid overlays, live L2 order book, Nansen Smart Money flow signals, pre-trade accept/trim/reject verdicts, and Base cap controls."
              cta="Open Trading Terminal"
            />
            <ModuleCard
              href={appHref('/delta')}
              icon={Waves}
              tag="Uniswap v4"
              tagTone="accent"
              title="Delta-Neutral Reactive Vault"
              desc="Autonomous LP gamma protection across Reactive Network. Watches pool swaps and triggers cross-chain hedge rebalances via DeltaNeutralVault & UniswapDeltaReactive."
              cta="Open Delta Neutral"
            />
            <ModuleCard
              href={appHref('/markets')}
              icon={SquaresFour}
              tag="Portfolio Risk"
              tagTone="neutral"
              title="Isolated Perpetual Markets"
              desc="Compare BTC-PERP, ETH-PERP, and SOL-PERP mark prices, sparklines, shared cap utilization, and remaining capacity across isolated on-chain exposure books."
              cta="Browse Guarded Markets"
            />
            <ModuleCard
              href={appHref('/loop')}
              icon={GitBranch}
              tag="Every Second Counts"
              tagTone="warn"
              title="3-Hop Cryptographic Proofs"
              desc="Audit every Base Origin → Reactive Lasna → Unichain Callback transaction pair, interactive latency histogram (~2 s median), and verified testnet contract addresses."
              cta="Inspect Proof Explorer"
            />
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 4: Live On-Chain Markets Telemetry Strip
          ===================================================================== */}
      <section id="markets-live" className="border-b border-line bg-void/30 py-20 lg:py-24">
        <div className="mx-auto flex w-full max-w-[1380px] flex-col gap-8 px-4 sm:px-6 lg:px-8">
          <div data-sr className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className="eyebrow !text-accent">04 · Live testnet telemetry</span>
              <h2 className="mt-3 font-display text-[34px] leading-[0.98] font-medium tracking-[-0.045em] text-fg uppercase sm:text-[44px]">
                Active Perpetual Risk Books
              </h2>
            </div>
            <Link
              href={appHref('/markets')}
              className="inline-flex items-center gap-1.5 text-[13px] font-bold text-accent transition-colors hover:underline"
            >
              View full portfolio matrix
              <ArrowRight size={14} aria-hidden />
            </Link>
          </div>

          <div data-sr-stagger className="grid gap-4 md:grid-cols-3">
            {MARKETS.map((m, idx) => {
              const tk = tickers[idx]?.data;
              const oc = onChainBooks[m.symbol];
              const up = (tk?.changePct ?? 0) >= 0;
              const capNum = oc?.ready ? Number(oc.limit) : null;
              const remNum = oc?.ready ? Number(oc.remaining) : null;

              return (
                <Link
                  key={m.symbol}
                  href={appHref(`/trade?market=${m.symbol}`)}
                  onClick={() => setMarket(m.symbol as MarketSymbol)}
                  className="panel group flex flex-col justify-between gap-4 p-5 transition-all hover:border-accent/55"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <AssetBadge symbol={m.symbol} size="md" />
                      <div>
                        <span className="block text-[15px] font-bold text-fg">{m.symbol}</span>
                        <span className="text-[11.5px] text-fg-3">{m.name} Perpetual</span>
                      </div>
                    </div>
                    <ArrowUpRight size={16} className="text-fg-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent" aria-hidden />
                  </div>

                  <div className="flex items-baseline justify-between border-y border-line py-3">
                    <span className="num text-[22px] font-bold text-fg">
                      {tk?.lastPrice ? `$${fmtPrice(tk.lastPrice)}` : '—'}
                    </span>
                    {tk ? (
                      <span
                        className={cx(
                          'num rounded-md px-2 py-0.5 text-[11.5px] font-bold',
                          up ? 'bg-bid/12 text-bid-fg' : 'bg-ask/12 text-ask-fg',
                        )}
                      >
                        {up ? '+' : ''}
                        {tk.changePct.toFixed(2)}%
                      </span>
                    ) : null}
                  </div>

                  <div className="grid grid-cols-2 gap-3 text-[12px]">
                    <div>
                      <span className="block text-[10px] font-bold tracking-wider text-fg-3 uppercase">On-Chain Cap</span>
                      <span className="num mt-0.5 block text-[14px] font-bold text-ask-fg">
                        {capNum !== null ? (oc.limitStatus === 'unset' ? 'Unset' : `${capNum} qty`) : '…'}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10px] font-bold tracking-wider text-fg-3 uppercase">Available Capacity</span>
                      <span className="num mt-0.5 block text-[14px] font-bold text-bid-fg">
                        {remNum !== null ? (oc.limitStatus === 'unset' ? '0 qty' : `${remNum} qty`) : '…'}
                      </span>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* =====================================================================
          SECTION 5: Editorial Closing CTA Band (High-Contrast Estuary Ink)
          ===================================================================== */}
      <section className="py-20 lg:py-28">
        <div className="mx-auto w-full max-w-[1380px] px-4 sm:px-6 lg:px-8">
          <div data-sr className="relative overflow-hidden rounded-[22px] border border-line-2 bg-[#20394B] px-6 py-12 text-[#F7F4EE] shadow-(--shadow-elevated) sm:px-12 lg:py-16 dark:bg-canvas dark:text-fg">
            <div className="relative z-10 flex flex-col items-start justify-between gap-8 lg:flex-row lg:items-center">
              <div className="max-w-[58ch]">
                <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/8 px-3 py-1 text-[11px] font-bold tracking-wider text-[#F7F4EE]/90 uppercase">
                  <ShieldCheck size={14} className="text-[#3CD4CB]" aria-hidden />
                  Dua arus, satu batas
                </div>
                <h2 className="mt-4 text-[28px] leading-[1.12] font-bold tracking-[-0.025em] text-[#F7F4EE] sm:text-[38px]">
                  Step into the live cross-chain terminal.
                </h2>
                <p className="mt-3 text-[15px] leading-relaxed text-[#F7F4EE]/80">
                  Publish a shared cap on Base Sepolia, simulate Market Maker / TWAP / Agentic bids on Unichain, and watch Reactive Network enforce your risk ceiling in ~2 seconds.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <Link
                  href={appHref('/trade')}
                  className="inline-flex h-12 items-center gap-2 rounded-full bg-[#007C76] px-6 text-[14.5px] font-bold text-white shadow-lg transition-all hover:brightness-110 active:scale-[0.98]"
                >
                  Enter reTrade App
                  <ArrowRight size={15} weight="bold" aria-hidden />
                </Link>
                <Link
                  href={appHref('/loop#contracts')}
                  className="inline-flex h-12 items-center gap-1.5 rounded-full border border-white/25 bg-white/8 px-5 text-[14px] font-bold text-[#F7F4EE] transition-colors hover:bg-white/15"
                >
                  <LockSimple size={15} aria-hidden />
                  Verified Contracts
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

function Metric({ k, v, sub, accent }: { k: string; v: string; sub: string; accent?: boolean }) {
  return (
    <div className="flex flex-col">
      <dt className="label">{k}</dt>
      <dd className={cx('num mt-1 text-[22px] leading-none font-bold', accent ? 'text-accent' : 'text-fg')}>{v}</dd>
      <span className="mt-1 text-[11px] text-fg-3">{sub}</span>
    </div>
  );
}

function ChainCard({
  step,
  badge,
  badgeTone,
  chain,
  chainId,
  speed,
  contract,
  address,
  desc,
}: {
  step: string;
  badge: string;
  badgeTone: 'warn' | 'bid' | 'solid';
  chain: string;
  chainId: number;
  speed: string;
  contract: string;
  address: string;
  desc: string;
}) {
  const href = address ? explorer(chainId, 'address', address) : null;
  return (
    <article data-tilt className="panel flex flex-col justify-between gap-4 p-5">
      <div>
        <div className="flex items-center justify-between gap-2">
          <Tag tone={badgeTone}>
            {step} · {badge}
          </Tag>
          <span className="num text-[11px] font-bold text-fg-3">{speed}</span>
        </div>
        <h3 className="mt-4 text-[18px] font-bold tracking-[-0.02em] text-fg">{chain}</h3>
        <p className="mt-2 text-[13px] leading-relaxed text-fg-2">{desc}</p>
      </div>

      <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-void/70 px-3 py-2 text-[11.5px]">
        <span className="font-mono font-bold text-fg">{contract}</span>
        {address && href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-mono text-fg-2 transition-colors hover:text-accent"
          >
            {short(address)}
            <ArrowUpRight size={12} aria-hidden />
          </a>
        ) : (
          <span className="font-mono text-fg-3">{address ? short(address) : '—'}</span>
        )}
      </div>
    </article>
  );
}

function FlowArrow({ label, tone }: { label: string; tone: 'warn' | 'bid' }) {
  return (
    <div className="hidden flex-col items-center justify-center gap-1 px-1 lg:flex" aria-hidden>
      <span className={cx('text-[10px] font-bold tracking-wider uppercase', tone === 'warn' ? 'text-ask-fg' : 'text-bid-fg')}>
        {label}
      </span>
      <svg width="48" height="12" viewBox="0 0 48 12" className={tone === 'warn' ? 'text-cap-line' : 'text-bid'}>
        <line x1="0" y1="6" x2="40" y2="6" stroke="currentColor" strokeWidth="1.75" strokeDasharray="4 4" className="flow-line" />
        <polygon points="40,2 48,6 40,10" fill="currentColor" />
      </svg>
    </div>
  );
}

function ModuleCard({
  href,
  icon: Icon,
  tag,
  tagTone,
  title,
  desc,
  cta,
}: {
  href: string;
  icon: typeof ChartLineUp;
  tag: string;
  tagTone: 'bid' | 'accent' | 'neutral' | 'warn';
  title: string;
  desc: string;
  cta: string;
}) {
  return (
    <Link
      href={href}
      data-tilt
      className="panel group flex flex-col justify-between gap-5 p-6 transition-colors duration-300 hover:border-accent/55 hover:shadow-[0_0_40px_-12px_var(--accent)]"
    >
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="flex size-10 items-center justify-center rounded-xl border border-line bg-raised text-accent">
            <Icon size={20} weight="duotone" aria-hidden />
          </span>
          <Tag tone={tagTone}>{tag}</Tag>
        </div>
        <h3 className="mt-4 text-[18px] font-bold tracking-[-0.02em] text-fg">{title}</h3>
        <p className="mt-2 text-[13.5px] leading-relaxed text-fg-2">{desc}</p>
      </div>

      <span className="inline-flex items-center gap-1.5 text-[13px] font-bold text-accent">
        {cta}
        <ArrowRight size={14} className="transition-transform group-hover:translate-x-1" aria-hidden />
      </span>
    </Link>
  );
}
