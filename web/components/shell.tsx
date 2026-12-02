'use client';

import {
  CaretDown,
  ChartLineUp,
  GitBranch,
  SquaresFour,
} from '@phosphor-icons/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { WagmiProvider, useAccount, useConnect, useDisconnect } from 'wagmi';
import { useApi } from '@/lib/api';
import type { Exposure, Health } from '@/lib/api';
import { DEPLOYED, LOCAL, REPO_URL, wagmi } from '@/lib/config';
import { LimitStatus, Num, ToastProvider, short, useToast } from './guard';
import { InstrumentSelector, MarketProvider, useMarket } from './market';
import { Button, Mark, Notice, cx } from './ui';

const NAV = [
  { href: '/', label: 'Terminal', icon: ChartLineUp, match: (p: string) => p === '/' || p === '/trade' || p === '/limit' },
  { href: '/markets', label: 'Markets', icon: SquaresFour, match: (p: string) => p === '/markets' },
  { href: '/loop', label: 'Reactive Proof', icon: GitBranch, match: (p: string) => p === '/loop' || p === '/history' },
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
  const isTerminal = path === '/' || path === '/trade';

  return (
    <div className="flex min-h-dvh flex-col pb-14 lg:pb-0">
      <Header />
      {DEPLOYED && path !== '/markets' ? <MarketInstrumentBar /> : null}
      <main
        className={cx(
          'flex w-full flex-1 flex-col',
          isTerminal ? 'p-0' : 'mx-auto max-w-[1360px] px-4 py-6 sm:px-6 lg:px-8',
        )}
      >
        {DEPLOYED ? (
          children
        ) : (
          <div className={isTerminal ? 'p-6' : undefined}>
            <Notice tone="warn">
              No deployment found. Run <code className="font-mono">npm run deploy</code> (or <code className="font-mono">npm run local</code>) at the repo root, then rebuild the web.
            </Notice>
          </div>
        )}
      </main>
      <Footer fullBleed={isTerminal} />
      <MobileNav />
    </div>
  );
}

/** Sleek Pro Terminal Top Bar: Brand · 3 clear tabs · Testnet status · Wallet. */
function Header() {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-void/95 backdrop-blur-md">
      <div className="mx-auto flex h-12 w-full max-w-[1580px] items-center justify-between gap-4 px-3 sm:px-4">
        <div className="flex items-center gap-7">
          <Link href="/" className="inline-flex items-center gap-2 transition-opacity hover:opacity-90" aria-label="reTrade home">
            <Mark size={20} />
            <span className="text-[15px] font-semibold tracking-tight text-fg">reTrade</span>
            <span className="hidden rounded border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-accent uppercase sm:inline">
              Guard
            </span>
          </Link>

          <nav aria-label="Primary" className="hidden h-12 items-stretch gap-1 lg:flex">
            {NAV.map((n) => {
              const on = n.match(path);
              return (
                <Link
                  key={n.href}
                  href={n.href}
                  aria-current={on ? 'page' : undefined}
                  className={cx(
                    'relative inline-flex items-center px-3 text-[13px] font-medium transition-colors',
                    on ? 'text-fg' : 'text-fg-3 hover:text-fg-2',
                  )}
                >
                  {n.label}
                  {on ? <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" aria-hidden /> : null}
                </Link>
              );
            })}
          </nav>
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
 * Sticky Market Instrument Ticker Bar:
 * [Pair Selector with SVG Logo ▾] | Live Mark Price & % | Max Cap | Filled | Open Bids | Room Left | Sync Status
 */
function MarketInstrumentBar() {
  const { market } = useMarket();
  const { data } = useApi<Exposure>(`/markets/${market.symbol}/exposure`, 4000);
  const ticker = useQuery<{ lastPrice: number; changePct: number }>({
    queryKey: ['candles', market.base, '15m'],
    refetchInterval: 15_000,
    queryFn: async () => {
      const res = await fetch(`/api/candles?coin=${market.base}&interval=15m`);
      if (!res.ok) throw new Error('ticker failed');
      return res.json();
    },
  });

  const limit = Number(data?.limit ?? 0);
  const used = Number(data?.filled ?? 0) + Number(data?.open ?? 0);
  const utilPct = limit > 0 ? Math.round((used / limit) * 100) : 0;
  const lastPrice = ticker.data?.lastPrice ?? 0;
  const changePct = ticker.data?.changePct ?? 0;
  const up = changePct >= 0;

  return (
    <div className="sticky top-12 z-20 border-b border-line bg-canvas/95 backdrop-blur-md">
      <div className="mx-auto flex min-h-[54px] w-full max-w-[1580px] flex-wrap items-center justify-between gap-x-5 gap-y-1.5 px-3 py-1 sm:px-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <InstrumentSelector />

          {/* Live Mark Price + % Change */}
          <div className="flex items-baseline gap-2 border-l border-line pl-4">
            <span className="num text-[17px] font-semibold tracking-tight text-fg">
              {lastPrice > 0 ? `$${fmtMark(lastPrice)}` : '—'}
            </span>
            {ticker.data ? (
              <span className={cx('num text-[12px] font-medium', up ? 'text-bid-fg' : 'text-ask-fg')}>
                {up ? '+' : ''}
                {changePct.toFixed(2)}%
              </span>
            ) : null}
          </div>

          <span className="hidden h-7 w-px bg-line sm:block" aria-hidden />

          {/* Live On-Chain Exposure Cap Metrics */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <TickerStat label="Max Cap" value={data ? (data.limitStatus === 'unset' ? 'Unset' : data.limit) : '—'} />
            <TickerStat label="Filled" value={data ? data.filled : '—'} tone="bid" />
            <TickerStat label="Open Bids" value={data ? data.open : '—'} tone="accent" />
            <TickerStat
              label="Room Left"
              value={data ? data.remaining : '—'}
              tone={data && data.limitStatus !== 'unset' && Number(data.remaining) === 0 ? 'warn' : 'default'}
            />
            <TickerStat label="Used" value={data && limit > 0 ? `${utilPct}%` : '—'} className="hidden md:flex" />
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          {data ? <LimitStatus status={data.limitStatus} seconds={data.guard.latencySec} /> : null}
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
  const c = { default: 'text-fg', bid: 'text-bid-fg', accent: 'text-accent', warn: 'text-warn' }[tone];
  return (
    <div className={cx('flex flex-col leading-tight', className)}>
      <span className="text-[10px] font-medium tracking-wider text-fg-3 uppercase">{label}</span>
      <Num value={value} className={cx('mt-0.5 text-[13px] font-semibold', c)} />
    </div>
  );
}

function MobileNav() {
  const path = usePathname();
  return (
    <nav
      aria-label="Mobile"
      className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t border-line bg-void/95 backdrop-blur-xl lg:hidden"
    >
      {NAV.map((n) => {
        const on = n.match(path);
        const Icon = n.icon;
        return (
          <Link
            key={n.href}
            href={n.href}
            aria-current={on ? 'page' : undefined}
            className={cx('flex flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium', on ? 'text-accent' : 'text-fg-3')}
          >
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
  const delayed = isError || (data ? data.lagSec > 30 : false);
  return (
    <Link
      href="/loop"
      title="View cross-chain Reactive health"
      className="flex h-8 items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 text-[12px] font-medium whitespace-nowrap text-fg-2 transition-colors hover:border-line-2 hover:text-fg"
      role="status"
    >
      <span className={cx('size-1.5 rounded-full', delayed ? 'bg-warn live-dot' : 'bg-bid-fg')} aria-hidden />
      {delayed ? 'Delayed' : LOCAL ? 'Local' : 'Testnet'}
    </Link>
  );
}

function WalletButton() {
  const toast = useToast();
  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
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
          toast('No browser wallet found. Install MetaMask or another wallet extension.', 'warn');
        },
      },
    );
  }

  if (!mounted || !isConnected || !address) {
    return (
      <Button variant="primary" size="sm" onClick={onConnect}>
        Connect<span className="hidden sm:inline">Wallet</span>
      </Button>
    );
  }
  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className="font-mono">
        <span className="size-1.5 rounded-full bg-bid-fg" aria-hidden />
        {short(address)}
        <CaretDown size={12} aria-hidden />
      </Button>
      {open ? (
        <div role="menu" className="absolute right-0 mt-1.5 flex w-44 flex-col rounded-md border border-line-2 bg-canvas p-1 shadow-[0_18px_40px_-14px_rgb(0_0_0/0.9)]">
          <Button
            variant="quiet"
            size="sm"
            role="menuitem"
            className="justify-start"
            onClick={() => {
              navigator.clipboard.writeText(address);
              toast('Wallet address copied.');
              setOpen(false);
            }}
          >
            Copy Address
          </Button>
          <Button
            variant="quiet"
            size="sm"
            role="menuitem"
            className="justify-start text-ask-fg"
            onClick={() => {
              disconnect();
              setOpen(false);
            }}
          >
            Disconnect
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Footer({ fullBleed }: { fullBleed: boolean }) {
  return (
    <footer className="border-t border-line bg-void">
      <div
        className={cx(
          'mx-auto flex w-full flex-wrap items-center justify-between gap-x-6 gap-y-1.5 py-3 text-[11px] text-fg-3',
          fullBleed ? 'max-w-[1580px] px-3 sm:px-4' : 'max-w-[1360px] px-4 sm:px-6 lg:px-8',
        )}
      >
        <span>reTrade · Cross-Chain Exposure Guard (Base Sepolia · Reactive Lasna · Unichain Sepolia) · Testnet pilot</span>
        <span className="flex items-center gap-4">
          <Link href="/loop#contracts" className="transition-colors hover:text-fg">Contracts</Link>
          {REPO_URL ? <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-fg">GitHub</a> : null}
          <a href="https://reactive.network" target="_blank" rel="noopener noreferrer" className="transition-colors hover:text-fg">Reactive Network</a>
        </span>
      </div>
    </footer>
  );
}
