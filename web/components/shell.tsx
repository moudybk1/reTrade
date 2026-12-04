'use client';

import {
  ArrowRight,
  ArrowsLeftRight,
  Broadcast,
  CaretDown,
  ChartLineUp,
  ClockCounterClockwise,
  Copy,
  Gauge,
  GitBranch,
  SignOut,
  SquaresFour,
  Wallet,
  Waves,
} from '@phosphor-icons/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { WagmiProvider, useAccount, useConnect, useDisconnect, useSwitchChain } from 'wagmi';
import { useApi } from '@/lib/api';
import type { Exposure, Health } from '@/lib/api';
import { BASE, CHAIN, DEPLOYED, LOCAL, OPERATOR, REPO_URL, SITE_URL, TRADER, UNICHAIN, appHref, wagmi } from '@/lib/config';
import { LimitStatus, Num, ToastProvider, short, useToast } from './guard';
import { InstrumentSelector, MarketProvider, useMarket, useOnChainMarkets } from './market';
import { gsap } from 'gsap';
import { Field } from './three/field';
import { PageTransitions } from './transitions';
import { BrandWordmark, Button, ButtonLink, Notice, Tag, cx } from './ui';

// App pages only: the landing page (/) has its own header and, in prod, its own host.
// Every navbar entry is its own independent page (and its own 3D formation).
const NAV = [
  { href: '/trade', label: 'Terminal', icon: ChartLineUp },
  { href: '/delta', label: 'Delta', icon: Waves },
  { href: '/markets', label: 'Markets', icon: SquaresFour },
  { href: '/limit', label: 'Risk Cap', icon: Gauge },
  { href: '/loop', label: 'Proof', icon: GitBranch },
  { href: '/history', label: 'History', icon: ClockCounterClockwise },
] as const;

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

function fmtMark(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (n >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmi}>
      <QueryClientProvider client={queryClient}>
        <MarketProvider>
          <ToastProvider>
            <ShellInner>{children}</ShellInner>
          </ToastProvider>
        </MarketProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

function ShellInner({ children }: { children: ReactNode }) {
  const path = usePathname();
  const isLanding = path === '/';
  const isTerminal = path === '/trade';

  return (
    <div className={cx('relative flex min-h-dvh flex-col', !isLanding && 'pb-16 lg:pb-0')}>
      <Field />
      <div className="field-vignette" aria-hidden />
      <Header landing={isLanding} />
      {DEPLOYED && !isLanding && path !== '/markets' ? <MarketInstrumentBar /> : null}
      <main
        className={cx(
          'relative z-[1] flex w-full flex-1 flex-col',
          isLanding ? '' : isTerminal ? 'p-0' : 'mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8',
        )}
      >
        <PageTransitions>
          {DEPLOYED || isLanding ? (
            children
          ) : (
            <div className="mx-auto w-full max-w-[900px] p-6">
              <Notice tone="warn">
                No contract deployment detected. Run <code className="font-mono">npm run deploy</code> (or{' '}
                <code className="font-mono">npm run local</code>) at the repository root, then restart the web app.
              </Notice>
            </div>
          )}
        </PageTransitions>
      </main>
      <Footer fullBleed={isTerminal} />
      {isLanding ? null : <MobileNav />}
    </div>
  );
}

/** Floating glass bar · wordmark · page nav with a GSAP-sliding indicator · chain status · wallet. */
function Header({ landing }: { landing: boolean }) {
  if (landing) return <LandingHeader />;
  return (
    <header className="sticky top-0 z-30 px-2 pt-2 sm:px-3 sm:pt-3">
      <div className="glass-bar mx-auto flex h-[58px] w-full max-w-[1640px] items-center justify-between gap-3 rounded-2xl px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-5">
          <BrandWordmark href={SITE_URL + '/'} height={24} />
          <PrimaryNav />
        </div>
        <div className="flex items-center gap-2">
          {DEPLOYED ? <NetworkPill /> : null}
          <WalletButton />
        </div>
      </div>
    </header>
  );
}

/**
 * Landing: wordmark · Launch App, aligned with the hero column. Transparent over the hero at the top of
 * the page, a full-width glass bar once the page scrolls (so the hero text never slides under bare logos).
 */
function LandingHeader() {
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const update = () => setSolid(window.scrollY > 24);
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);

  return (
    <header
      className={cx(
        'sticky top-0 z-30 border-b transition-[background-color,border-color,backdrop-filter,box-shadow] duration-300',
        solid
          ? 'border-line bg-[rgb(8_13_11/0.62)] shadow-[0_20px_40px_-24px_rgb(0_0_0/0.9)] backdrop-blur-[20px] backdrop-saturate-[1.4]'
          : 'border-transparent',
      )}
    >
      <div className="mx-auto flex h-[76px] w-full max-w-[1480px] items-center justify-between gap-4 px-5 sm:px-8 lg:px-12">
        <BrandWordmark href={SITE_URL + '/'} height={30} />
        <ButtonLink href={appHref('/trade')} size="lg" className="rounded-full! px-5">
          Launch App
          <ArrowRight size={16} weight="bold" aria-hidden />
        </ButtonLink>
      </div>
    </header>
  );
}

function isActive(href: string, path: string): boolean {
  return path === href;
}

function PrimaryNav() {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  const pill = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);

  useEffect(() => {
    function place(animate: boolean) {
      const root = nav.current;
      const ind = pill.current;
      if (!root || !ind) return;
      const on = root.querySelector<HTMLElement>('[aria-current="page"]');
      if (!on) {
        gsap.to(ind, { opacity: 0, duration: 0.25 });
        return;
      }
      const x = on.offsetLeft;
      const w = on.offsetWidth;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (!animate || reduce || !placed.current) {
        gsap.set(ind, { x, width: w, opacity: 1 });
      } else {
        gsap.to(ind, { x, width: w, opacity: 1, duration: 0.7, ease: 'expo.out' });
      }
      placed.current = true;
    }
    place(true);
    const onResize = () => place(false);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [path]);

  function hover(e: React.MouseEvent<HTMLAnchorElement>, enter: boolean) {
    const icon = e.currentTarget.querySelector('svg');
    if (!icon || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    gsap.to(icon, { rotate: enter ? -12 : 0, scale: enter ? 1.18 : 1, duration: 0.35, ease: 'back.out(3)' });
  }

  return (
    <nav ref={nav} aria-label="Primary" className="relative hidden items-center gap-0.5 xl:flex">
      <span ref={pill} className="nav-pill" aria-hidden />
      {NAV.map((n) => {
        const on = isActive(n.href, path);
        const Icon = n.icon;
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={on ? 'page' : undefined}
            onMouseEnter={(e) => hover(e, true)}
            onMouseLeave={(e) => hover(e, false)}
            className={cx(
              'relative z-[1] inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-[12.5px] font-medium transition-colors duration-300',
              on ? 'text-fg' : 'text-fg-3 hover:text-fg',
            )}
          >
            <Icon size={14} weight={on ? 'fill' : 'regular'} className={on ? 'text-accent' : ''} aria-hidden />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

/**
 * Sticky Market Instrument & Live On-Chain Guard Ribbon:
 * Reads directly from Base Sepolia + Unichain Sepolia RPC (instant truth) + Hyperliquid Mark Feed.
 */
function MarketInstrumentBar() {
  const { market } = useMarket();
  const onChainBooks = useOnChainMarkets(3000);
  const oc = onChainBooks[market.symbol];
  const { data: apiExp } = useApi<Exposure>(`/markets/${market.symbol}/exposure`, 5000);

  const ticker = useQuery<{ lastPrice: number; changePct: number }>({
    queryKey: ['candles', market.base, '15m'],
    refetchInterval: 15_000,
    queryFn: async () => {
      const res = await fetch(`/api/candles?coin=${market.base}&interval=15m`);
      if (!res.ok) throw new Error('ticker failed');
      return res.json();
    },
  });

  const status = oc?.ready ? oc.limitStatus : apiExp?.limitStatus;
  const limitVal = oc?.ready ? Number(oc.limit) : Number(apiExp?.limit ?? 0);
  const filledVal = oc?.ready ? Number(oc.filled) : Number(apiExp?.filled ?? 0);
  const openVal = oc?.ready ? Number(oc.open) : Number(apiExp?.open ?? 0);
  const remVal = oc?.ready ? Number(oc.remaining) : Number(apiExp?.remaining ?? 0);
  const hasData = oc?.ready || !!apiExp;

  const used = filledVal + openVal;
  const utilPct = limitVal > 0 ? Math.min(100, Math.round((used / limitVal) * 100)) : 0;

  const lastPrice = ticker.data?.lastPrice ?? 0;
  const changePct = ticker.data?.changePct ?? 0;
  const up = changePct >= 0;

  return (
    <div className="sticky top-[56px] z-20 border-b border-line bg-canvas/94 backdrop-blur-xl">
      <div className="mx-auto flex min-h-[50px] w-full max-w-[1640px] flex-wrap items-center justify-between gap-x-4 gap-y-1.5 px-3 py-1.5 sm:px-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
          {/* Pair Selector */}
          <InstrumentSelector onChainBooks={onChainBooks} />

          <span className="hidden h-6 w-px bg-line sm:block" aria-hidden />

          {/* Live Mark Price + Delta */}
          <div className="flex items-center gap-2.5">
            <span className="num text-[17px] font-bold tracking-[-0.02em] text-fg">
              {lastPrice > 0 ? `$${fmtMark(lastPrice)}` : '—'}
            </span>
            {ticker.data ? (
              <span
                className={cx(
                  'num inline-flex items-center rounded-md px-1.5 py-0.5 text-[11.5px] font-bold',
                  up ? 'bg-bid/12 text-bid-fg' : 'bg-ask/12 text-ask-fg',
                )}
              >
                {up ? '+' : ''}
                {changePct.toFixed(2)}%
              </span>
            ) : null}
          </div>

          <span className="hidden h-6 w-px bg-line md:block" aria-hidden />

          {/* Live On-Chain Exposure Telemetry */}
          <div className="hidden flex-wrap items-center gap-x-5 gap-y-1 sm:flex">
            <TickerStat
              label="Max Cap"
              value={hasData ? (status === 'unset' ? 'Unset' : String(limitVal)) : '…'}
              tone="warn"
            />
            <TickerStat label="Filled" value={hasData ? String(filledVal) : '…'} tone="bid" />
            <TickerStat label="Open Bids" value={hasData ? String(openVal) : '…'} />
            <TickerStat
              label="Available Capacity"
              value={hasData ? (status === 'unset' ? '0' : String(remVal)) : '…'}
              tone={hasData && status !== 'unset' && remVal === 0 ? 'warn' : hasData && remVal > 0 ? 'bid' : 'default'}
            />

            {/* Inline Estuary Utilization Bar */}
            {hasData && status !== 'unset' && limitVal > 0 ? (
              <div className="hidden flex-col gap-1 lg:flex">
                <div className="flex items-center justify-between gap-2 text-[10px] font-bold tracking-wider text-fg-3 uppercase">
                  <span>Cap Load</span>
                  <span className="num text-fg-2">{utilPct}%</span>
                </div>
                <div className="flex h-1.5 w-24 overflow-hidden rounded-full bg-raised ring-1 ring-line">
                  <div className="bg-bid transition-all duration-300" style={{ width: `${Math.min(100, (filledVal / limitVal) * 100)}%` }} />
                  <div className="bg-open-bar transition-all duration-300" style={{ width: `${Math.min(100, (openVal / limitVal) * 100)}%` }} />
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {status ? <LimitStatus status={status} seconds={apiExp?.guard.latencySec ?? 2} /> : null}
        </div>
      </div>
    </div>
  );
}

function TickerStat({
  label,
  value,
  tone = 'default',
  className,
}: {
  label: string;
  value: string;
  tone?: 'default' | 'bid' | 'accent' | 'warn';
  className?: string;
}) {
  const c = { default: 'text-fg', bid: 'text-bid-fg', accent: 'text-accent', warn: 'text-ask-fg' }[tone];
  return (
    <div className={cx('flex flex-col leading-tight', className)}>
      <span className="text-[10px] font-bold tracking-wider text-fg-3 uppercase">{label}</span>
      <Num value={value} className={cx('mt-0.5 text-[13px] font-bold', c)} />
    </div>
  );
}

function MobileNav() {
  const path = usePathname();
  return (
    <nav
      aria-label="Mobile"
      className="glass-bar fixed inset-x-2 bottom-2 z-40 flex overflow-x-auto rounded-2xl xl:hidden"
    >
      {NAV.map((n) => {
        const on = isActive(n.href, path);
        const Icon = n.icon;
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={on ? 'page' : undefined}
            className={cx(
              'relative flex min-w-[68px] flex-1 flex-col items-center justify-center gap-0.5 py-2.5 text-[10.5px] font-medium transition-colors',
              on ? 'text-accent' : 'text-fg-3',
            )}
          >
            {on ? <span className="absolute top-0 h-0.5 w-8 rounded-full bg-accent shadow-[0_0_12px_var(--accent)]" aria-hidden /> : null}
            <Icon size={18} weight={on ? 'duotone' : 'regular'} aria-hidden />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

function NetworkPill() {
  const { data, isError } = useApi<Health>('/health', 15_000);
  const indexerOnline = !isError && !!data;
  const healthy = indexerOnline && data.lagSec <= 30;

  return (
    <Link
      href="/loop"
      title={
        indexerOnline
          ? `3-Chain Reactive Mesh · Indexer lag ${data.lagSec}s`
          : 'Direct RPC mode active · Click to inspect cross-chain contracts'
      }
      className="hidden h-8 items-center gap-2 px-1.5 text-[11.5px] font-bold whitespace-nowrap text-fg-2 transition-colors hover:text-fg sm:inline-flex"
      role="status"
    >
      <Broadcast size={13} className={healthy ? 'text-bid-fg' : 'text-ask-fg'} aria-hidden />
      <span className="hidden font-normal text-fg-3 xl:inline">Base · Lasna · Uni</span>
      <span className="inline-flex items-center gap-1.5 text-fg">
        <span className={cx('size-1.5 rounded-full', healthy ? 'bg-bid' : 'bg-warn live-dot')} aria-hidden />
        {LOCAL ? 'Local Mesh' : 'Testnet'}
      </span>
    </Link>
  );
}

function WalletButton() {
  const toast = useToast();
  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  function onConnect() {
    connect(
      { connector: connectors[0] },
      {
        onError: (err) => {
          if (err.name === 'UserRejectedRequestError') return;
          toast('No browser wallet found. Install MetaMask, Rabby, or Coinbase Wallet.', 'warn');
        },
      },
    );
  }

  if (!mounted || !isConnected || !address) {
    return (
      <Button variant="primary" size="sm" onClick={onConnect}>
        <Wallet size={14} weight="bold" aria-hidden />
        Connect<span className="hidden sm:inline"> Wallet</span>
      </Button>
    );
  }

  const lower = address.toLowerCase();
  const role =
    lower === TRADER.toLowerCase()
      ? { label: 'Owner', tone: 'accent' as const }
      : OPERATOR && lower === OPERATOR.toLowerCase()
        ? { label: 'Operator', tone: 'bid' as const }
        : { label: 'Viewer', tone: 'neutral' as const };

  const activeChainName = chainId && CHAIN[chainId] ? CHAIN[chainId].short : 'Unsupported';
  const supportedChain = chainId === BASE || chainId === UNICHAIN;

  return (
    <div ref={ref} className="relative">
      <Button
        variant="quiet"
        size="sm"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="gap-2 px-2.5"
      >
        <span className={cx('size-1.5 rounded-full', supportedChain ? 'bg-bid' : 'bg-warn live-dot')} aria-hidden />
        <span className="hidden text-[11px] font-bold text-fg-3 sm:inline">
          {activeChainName}
        </span>
        <span className="font-mono text-[12px] font-medium">{short(address)}</span>
        <span className="hidden text-[11px] font-bold text-fg-3 md:inline">· {role.label}</span>
        <CaretDown size={11} className={cx('text-fg-3 transition-transform', open && 'rotate-180')} aria-hidden />
      </Button>

      {open ? (
        <div role="menu" className="panel-elevated absolute right-0 z-50 mt-2 flex w-64 flex-col p-2">
          <div className="mb-1.5 flex items-center justify-between border-b border-line px-2 pb-2">
            <div>
              <span className="block text-[10px] font-bold tracking-wider text-fg-3 uppercase">Connected Role</span>
              <span className="text-[12.5px] font-bold text-fg">{role.label} Wallet</span>
            </div>
            <Tag tone={role.tone}>{activeChainName}</Tag>
          </div>

          <div className="mb-1.5 flex flex-col gap-1 border-b border-line pb-1.5">
            <span className="px-2 py-0.5 text-[10px] font-bold tracking-wider text-fg-3 uppercase">
              Switch Active Chain
            </span>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                switchChain({ chainId: UNICHAIN });
                setOpen(false);
              }}
              className={cx(
                'flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] transition-colors',
                chainId === UNICHAIN ? 'bg-bid/12 font-bold text-bid-fg' : 'text-fg-2 hover:bg-raised hover:text-fg',
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <ArrowsLeftRight size={13} aria-hidden />
                Unichain Sepolia
              </span>
              <span className="text-[10.5px] opacity-80">Execution</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                switchChain({ chainId: BASE });
                setOpen(false);
              }}
              className={cx(
                'flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[12px] transition-colors',
                chainId === BASE ? 'bg-warn/12 font-bold text-ask-fg' : 'text-fg-2 hover:bg-raised hover:text-fg',
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <ArrowsLeftRight size={13} aria-hidden />
                Base Sepolia
              </span>
              <span className="text-[10.5px] opacity-80">Risk Cap</span>
            </button>
          </div>

          <button
            type="button"
            role="menuitem"
            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] text-fg-2 transition-colors hover:bg-raised hover:text-fg"
            onClick={() => {
              navigator.clipboard.writeText(address);
              toast('Wallet address copied to clipboard.');
              setOpen(false);
            }}
          >
            <Copy size={13} aria-hidden />
            Copy Wallet Address
          </button>
          <button
            type="button"
            role="menuitem"
            className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-[12px] font-bold text-ask-fg transition-colors hover:bg-ask/12"
            onClick={() => {
              disconnect();
              setOpen(false);
            }}
          >
            <SignOut size={13} aria-hidden />
            Disconnect Wallet
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Footer({ fullBleed }: { fullBleed: boolean }) {
  return (
    <footer className="relative z-[1] border-t border-line bg-void/60 backdrop-blur-md">
      <div
        className={cx(
          'mx-auto flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3.5 text-[11.5px] text-fg-3',
          fullBleed ? 'max-w-[1640px] px-3 sm:px-4' : 'max-w-[1440px] px-4 sm:px-6 lg:px-8',
        )}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-display text-[13px] font-bold text-fg">reTrade</span>
          <span aria-hidden>·</span>
          <span>Dua arus, satu batas · Cross-Chain Exposure Guard</span>
          <span className="hidden rounded border border-line bg-void px-1.5 py-0.5 text-[10px] font-bold text-fg-3 sm:inline">
            Testnet Pilot · Unaudited
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Link href={appHref('/delta')} className="transition-colors hover:text-fg">
            Delta Neutral
          </Link>
          <Link href={appHref('/markets')} className="transition-colors hover:text-fg">
            Markets
          </Link>
          <Link href={appHref('/loop')} className="transition-colors hover:text-fg">
            3-Hop Proofs
          </Link>
          <Link href={appHref('/loop#contracts')} className="transition-colors hover:text-fg">
            Contracts
          </Link>
          {REPO_URL ? (
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-fg">
              GitHub
            </a>
          ) : null}
          <a href="https://reactive.network" target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-fg">
            Reactive Network
          </a>
        </div>
      </div>
    </footer>
  );
}
