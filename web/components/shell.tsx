'use client';

import { CaretDown } from '@phosphor-icons/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { WagmiProvider, useAccount, useConnect, useDisconnect } from 'wagmi';
import { useApi } from '@/lib/api';
import type { Health } from '@/lib/api';
import { DEPLOYED, LOCAL, MARKET, REPO_URL, wagmi } from '@/lib/config';
import { ToastProvider, short } from './guard';
import { Button, Notice, Wordmark, cx } from './ui';

const NAV = [
  { href: '/', label: 'Overview' },
  { href: '/limit', label: 'Limit' },
  { href: '/history', label: 'History' },
  { href: '/loop', label: 'Loop' },
];

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } });

export function Shell({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={wagmi}>
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <div className="flex min-h-dvh flex-col">
            <Header />
            <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-8 sm:px-8">
              {DEPLOYED ? (
                children
              ) : (
                <Notice tone="warn">
                  No deployment found. Run <code className="font-mono">npm run deploy</code> (or <code className="font-mono">npm run local</code>) at the repo root, then restart the web.
                </Notice>
              )}
            </main>
            <Footer />
          </div>
        </ToastProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}

// Same structure as Monday's AppHeader: mark left, sections as tabs in one track, status and account right.
function Header() {
  const path = usePathname();
  return (
    <header className="sticky top-0 z-30 grid flex-none grid-cols-[auto_minmax(0,1fr)] border-b border-line bg-canvas px-4 lg:h-14 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <div className="flex h-14 items-center gap-2.5">
        <Wordmark size={24} />
        <span className="text-[17px] font-medium text-fg-2">Guard</span>
      </div>
      <nav aria-label="Guard" className="col-span-2 row-start-2 -mx-4 flex items-center justify-center border-t border-line py-1.5 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:mx-0 lg:border-0 lg:py-0">
        <span className="flex gap-0.5 rounded-lg bg-raised p-0.5 shadow-[inset_0_0_0_1px_var(--line)]">
          {NAV.map((n) => {
            const on = path === n.href;
            return (
              <Link key={n.href} href={n.href} aria-current={on ? 'page' : undefined} className={cx('flex h-9 items-center rounded-md px-3 text-[15px] font-medium transition-colors duration-200 sm:px-[1.125rem]', on ? 'bg-raised-2 text-fg shadow-[inset_0_0_0_1px_var(--line-2)]' : 'text-fg-2 hover:text-fg')}>
                {n.label}
              </Link>
            );
          })}
        </span>
      </nav>
      <div className="flex h-14 items-center justify-end gap-2 lg:col-start-3">
        <select aria-label="Market" defaultValue={MARKET.symbol} className="hidden h-7 rounded-sm border border-line-2 bg-raised px-2 text-[13px] text-fg sm:block">
          <option>{MARKET.symbol}</option>
        </select>
        {DEPLOYED ? <NetworkPill /> : null}
        <WalletButton />
      </div>
    </header>
  );
}

function NetworkPill() {
  const { data, isError } = useApi<Health>('/health', 15_000);
  const delayed = isError || (data ? data.lagSec > 30 : false);
  return (
    <span className="flex h-7 items-center gap-1.5 rounded-sm border border-line-2 px-2 text-[13px] whitespace-nowrap text-fg-2" role="status">
      <span className={cx('size-1.5 rounded-full', delayed ? 'bg-warn' : 'bg-bid-fg')} aria-hidden />
      {delayed ? 'Data delayed' : LOCAL ? 'Local' : 'Testnet'}
    </span>
  );
}

function WalletButton() {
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

  // Wallet state only exists in the browser; render the neutral button on the server.
  if (!mounted || !isConnected || !address) {
    return (
      <Button variant="ghost" size="sm" onClick={() => connect({ connector: connectors[0] })}>
        Connect<span className="hidden sm:inline">Wallet</span>
      </Button>
    );
  }
  return (
    <div ref={ref} className="relative">
      <Button variant="ghost" size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} className="font-mono">
        {short(address)}
        <CaretDown size={12} aria-hidden />
      </Button>
      {open ? (
        <div role="menu" className="absolute right-0 mt-1 flex w-40 flex-col rounded-md border border-line-2 bg-raised p-1 shadow-[0_12px_32px_-12px_rgb(0_0_0/0.7)]">
          <Button variant="quiet" size="sm" role="menuitem" className="justify-start" onClick={() => { navigator.clipboard.writeText(address); setOpen(false); }}>
            Copy Address
          </Button>
          <Button variant="quiet" size="sm" role="menuitem" className="justify-start" onClick={() => { disconnect(); setOpen(false); }}>
            Disconnect
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex w-full max-w-[1320px] flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-4 text-[13px] text-fg-2 sm:px-8">
        <span>Testnet pilot. Unaudited.</span>
        <span className="flex items-center gap-5">
          <Link href="/loop#contracts" className="hover:text-fg">Contracts</Link>
          {REPO_URL ? <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:text-fg">GitHub</a> : null}
          <a href="https://reactive.network" target="_blank" rel="noopener noreferrer" className="hover:text-fg">Built on Reactive</a>
        </span>
      </div>
    </footer>
  );
}
