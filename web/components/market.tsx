'use client';

import { CaretDown, Check } from '@phosphor-icons/react';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useReadContracts } from 'wagmi';
import { useApi } from '@/lib/api';
import type { MarketSummary } from '@/lib/api';
import { ADDRESS, BASE, DEPLOYED, MARKET, MARKETS, TRADER, UNICHAIN, guardAbi, registryAbi } from '@/lib/config';
import type { MarketInfo, MarketSymbol } from '@/lib/config';
import { cx } from './ui';

type MarketCtx = {
  market: MarketInfo;
  setMarket: (symbol: MarketSymbol) => void;
};

const Context = createContext<MarketCtx>({ market: MARKET, setMarket: () => {} });
export const useMarket = () => useContext(Context);

const STORAGE_KEY = 'retrade-market';

export function MarketProvider({ children }: { children: ReactNode }) {
  const [symbol, setSymbol] = useState<MarketSymbol>(MARKET.symbol);

  useEffect(() => {
    try {
      // ?market= wins: the landing page links here from another origin, where sessionStorage is not shared.
      // An empty or unknown ?market= falls back to the saved market.
      const known = (s: string | null): s is MarketSymbol => MARKETS.some((m) => m.symbol === s);
      const param = new URLSearchParams(window.location.search).get('market');
      const stored = window.sessionStorage.getItem(STORAGE_KEY);
      const saved = known(param) ? param : known(stored) ? stored : null;
      if (saved) {
        setSymbol(saved);
        window.sessionStorage.setItem(STORAGE_KEY, saved);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const setMarket = useCallback((next: MarketSymbol) => {
    setSymbol(next);
    try {
      window.sessionStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }, []);

  const market = MARKETS.find((m) => m.symbol === symbol) ?? MARKET;
  return <Context.Provider value={{ market, setMarket }}>{children}</Context.Provider>;
}

export type OnChainMarketBook = {
  symbol: MarketSymbol;
  limit: bigint;
  filled: bigint;
  open: bigint;
  remaining: bigint;
  regMax: bigint;
  regNonce: bigint;
  guardNonce: bigint;
  limitStatus: 'unset' | 'pending' | 'applied';
  ready: boolean;
};

/**
 * Direct Onchain Multi-Market Reader (Base Sepolia + Unichain Sepolia).
 * Ensures every market strip, dropdown, and overview page displays live cap & exposure
 * immediately from RPC, even when the optional local SQLite indexer is offline.
 */
export function useOnChainMarkets(pollMs = 4000): Record<MarketSymbol, OnChainMarketBook> {
  const contracts = useMemo(
    () =>
      MARKETS.flatMap((m) => [
        {
          address: ADDRESS.registry,
          abi: registryAbi,
          functionName: 'limits' as const,
          args: [TRADER, m.id] as const,
          chainId: BASE,
        },
        {
          address: ADDRESS.guard,
          abi: guardAbi,
          functionName: 'books' as const,
          args: [m.id] as const,
          chainId: UNICHAIN,
        },
      ]),
    [],
  );

  const { data } = useReadContracts({
    contracts,
    query: { enabled: DEPLOYED, refetchInterval: pollMs },
  });

  return useMemo(() => {
    const out = {} as Record<MarketSymbol, OnChainMarketBook>;
    MARKETS.forEach((m, idx) => {
      const regRes = data?.[idx * 2]?.result as readonly [bigint, bigint, bigint] | undefined;
      const bookRes = data?.[idx * 2 + 1]?.result as readonly [bigint, bigint, bigint, bigint] | undefined;
      const ready = regRes !== undefined && bookRes !== undefined;
      const [regMax, regNonce] = regRes ?? [0n, 0n];
      const [limit, guardNonce, filled, open] = bookRes ?? [0n, 0n, 0n, 0n];
      const used = filled + open;
      const remaining = limit > used ? limit - used : 0n;
      const limitStatus = regNonce === 0n ? 'unset' : regNonce > guardNonce ? 'pending' : 'applied';

      out[m.symbol] = {
        symbol: m.symbol,
        limit,
        filled,
        open,
        remaining,
        regMax,
        regNonce,
        guardNonce,
        limitStatus,
        ready,
      };
    });
    return out;
  }, [data]);
}

const BADGE_PX = { xs: 18, sm: 24, md: 30, lg: 38 } as const;

/** Authentic crisp SVG crypto brand logos for BTC, ETH, and SOL (zero external CDN dependency). */
export function AssetBadge({
  symbol,
  size = 'md',
  className,
}: {
  symbol: MarketSymbol;
  size?: keyof typeof BADGE_PX;
  className?: string;
}) {
  const uid = useId();
  const px = BADGE_PX[size];

  if (symbol === 'BTC-PERP') {
    return (
      <svg width={px} height={px} viewBox="0 0 32 32" className={cx('flex-none', className)} aria-hidden>
        <circle cx="16" cy="16" r="16" fill="#F7931A" />
        <path
          fill="#FFFFFF"
          d="M22.5 14.1c.3-2-1.2-3.1-3.3-3.8l.7-2.7-1.7-.4-.7 2.6c-.4-.1-.9-.2-1.4-.3l.7-2.7-1.7-.4-.7 2.7c-.4-.1-.7-.2-1.1-.3l-2.3-.6-.4 1.8s1.2.3 1.2.3c.7.2.8.6.8 1l-.8 3.1c.1 0 .1 0 .2.1h-.2l-1.1 4.4c-.1.2-.3.5-.8.4 0 0-1.2-.3-1.2-.3l-.8 1.9 2.2.5c.4.1.8.2 1.2.3l-.7 2.7 1.7.4.7-2.7c.5.1.9.2 1.4.3l-.7 2.7 1.7.4.7-2.7c2.8.5 5 .3 5.9-2.2.7-2.1 0-3.3-1.5-4.1 1.1-.3 1.9-1 2.1-2.5zm-3.8 5.3c-.5 2.1-4 .9-5.1.7l.9-3.7c1.1.3 4.8.8 4.2 3zm.5-5.3c-.5 1.9-3.4.9-4.3.7l.8-3.3c1 .2 4 .7 3.5 2.6z"
        />
      </svg>
    );
  }

  if (symbol === 'ETH-PERP') {
    return (
      <svg width={px} height={px} viewBox="0 0 32 32" className={cx('flex-none', className)} aria-hidden>
        <circle cx="16" cy="16" r="16" fill="#627EEA" />
        <g fill="#FFFFFF">
          <polygon points="16.4,5.5 16.4,13.2 22.9,16.1" fillOpacity="0.65" />
          <polygon points="16.4,5.5 9.9,16.1 16.4,13.2" />
          <polygon points="16.4,21.2 16.4,26.5 23,17.4" fillOpacity="0.65" />
          <polygon points="16.4,26.5 16.4,21.2 9.9,17.4" />
          <polygon points="16.4,19.9 22.9,16.1 16.4,13.2" fillOpacity="0.3" />
          <polygon points="9.9,16.1 16.4,19.9 16.4,13.2" fillOpacity="0.65" />
        </g>
      </svg>
    );
  }

  const gradId = `sol-${uid}`;
  return (
    <svg width={px} height={px} viewBox="0 0 32 32" className={cx('flex-none', className)} aria-hidden>
      <circle cx="16" cy="16" r="15.5" fill="#0B1018" stroke="rgba(255,255,255,0.16)" />
      <defs>
        <linearGradient id={gradId} x1="7" y1="24" x2="25" y2="8" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#9945FF" />
          <stop offset="50%" stopColor="#45A9FF" />
          <stop offset="100%" stopColor="#14F195" />
        </linearGradient>
      </defs>
      <path
        fill={`url(#${gradId})`}
        d="M10.1 20.6c.2-.2.4-.3.7-.3h13.6c.4 0 .6.5.3.8l-2.3 2.4c-.2.2-.4.3-.7.3H8.1c-.4 0-.6-.5-.3-.8l2.3-2.4zm0-11.5c.2-.2.4-.3.7-.3h13.6c.4 0 .6.5.3.8L22.4 12c-.2.2-.4.3-.7.3H8.1c-.4 0-.6-.5-.3-.8l2.3-2.4zm12.3 5.5c-.2-.2-.4-.3-.7-.3H8.1c-.4 0-.6.5-.3.8l2.3 2.4c.2.2.4.3.7.3h13.6c.4 0 .6-.5.3-.8l-2.3-2.4z"
      />
    </svg>
  );
}

/** Pro terminal asset selector with live onchain utilization meters inside the dropdown. */
export function InstrumentSelector({
  onChainBooks,
}: {
  onChainBooks?: Record<MarketSymbol, OnChainMarketBook>;
}) {
  const { market, setMarket } = useMarket();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const summaries = useApi<{ items: MarketSummary[] }>('/markets', 5000, open);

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

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label="Switch perpetual market"
        onClick={() => setOpen(!open)}
        className={cx(
          'group flex items-center gap-2.5 rounded-xl border px-2.5 py-1.5 text-left transition-all duration-150',
          open ? 'border-accent/45 bg-raised-2' : 'border-line bg-raised/65 hover:border-line-2 hover:bg-raised',
        )}
      >
        <AssetBadge symbol={market.symbol} size="sm" />
        <div className="flex flex-col leading-tight">
          <span className="flex items-center gap-1.5 text-[14px] font-bold tracking-[-0.015em] text-fg">
            {market.symbol}
            <CaretDown
              size={12}
              className={cx('text-fg-3 transition-transform duration-200', open && 'rotate-180 text-accent')}
              aria-hidden
            />
          </span>
          <span className="text-[10.5px] font-medium text-fg-3">{market.name} Perp</span>
        </div>
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label="Select perpetual market"
          className="panel-elevated absolute left-0 z-50 mt-2 w-[360px] max-w-[calc(100vw-1.5rem)] overflow-hidden"
        >
          <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-line bg-raised/70 px-3.5 py-2 text-[10px] font-semibold tracking-wider text-fg-3 uppercase">
            <span>Perpetual Book</span>
            <span className="w-16 text-right">Max Cap</span>
            <span className="w-20 text-right">Room Left</span>
          </div>
          <div className="divide-y divide-line-subtle p-1.5">
            {MARKETS.map((m) => {
              const active = m.symbol === market.symbol;
              const s = summaries.data?.items.find((x) => x.symbol === m.symbol);
              const oc = onChainBooks?.[m.symbol];

              const status = oc?.ready ? oc.limitStatus : s?.limitStatus;
              const limStr = oc?.ready ? oc.limit.toString() : s?.limit;
              const remStr = oc?.ready ? oc.remaining.toString() : s?.remaining;
              const usedNum = oc?.ready
                ? Number(oc.filled + oc.open)
                : s
                  ? Number(s.filled) + Number(s.open)
                  : 0;
              const limNum = Number(limStr ?? 0);
              const util = limNum > 0 ? Math.min(100, Math.round((usedNum / limNum) * 100)) : 0;

              return (
                <button
                  key={m.symbol}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    setMarket(m.symbol);
                    setOpen(false);
                  }}
                  className={cx(
                    'grid w-full grid-cols-[1fr_auto_auto] items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors',
                    active ? 'bg-raised-2 ring-1 ring-accent/30' : 'hover:bg-raised',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AssetBadge symbol={m.symbol} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-fg">{m.symbol}</span>
                        {active ? <Check size={12} className="text-accent" aria-hidden /> : null}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-[11px] text-fg-3">
                        <span>{m.name}</span>
                        {status && status !== 'unset' && limNum > 0 ? (
                          <span className="inline-flex items-center gap-1">
                            <span className="h-1 w-10 overflow-hidden rounded-full bg-void">
                              <span className="block h-full bg-accent" style={{ width: `${util}%` }} />
                            </span>
                            <span className="num text-[10px]">{util}%</span>
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  <span className="num w-16 text-right text-[12.5px] font-medium text-fg-2">
                    {status ? (status === 'unset' ? 'Unset' : limStr) : '…'}
                  </span>
                  <span
                    className={cx(
                      'num w-20 text-right text-[12.5px] font-semibold',
                      !status || status === 'unset'
                        ? 'text-fg-3'
                        : Number(remStr) === 0
                          ? 'text-warn'
                          : 'text-bid-fg',
                    )}
                  >
                    {status ? (status === 'unset' ? 'Unset' : remStr) : '…'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
