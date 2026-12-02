'use client';

import { CaretDown, Check } from '@phosphor-icons/react';
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useApi } from '@/lib/api';
import type { MarketSummary } from '@/lib/api';
import { MARKET, MARKETS } from '@/lib/config';
import type { MarketInfo, MarketSymbol } from '@/lib/config';
import { cx } from './ui';

type MarketCtx = {
  market: MarketInfo;
  setMarket: (symbol: MarketSymbol) => void;
};

const Context = createContext<MarketCtx>({ market: MARKET, setMarket: () => {} });
export const useMarket = () => useContext(Context);

const STORAGE_KEY = 'monday-guard-market';

export function MarketProvider({ children }: { children: ReactNode }) {
  const [symbol, setSymbol] = useState<MarketSymbol>(MARKET.symbol);

  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(STORAGE_KEY) as MarketSymbol | null;
      if (saved && MARKETS.some((m) => m.symbol === saved)) setSymbol(saved);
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

const BADGE_PX = { xs: 18, sm: 24, md: 32, lg: 36 } as const;

/** Authentic crisp SVG crypto brand logos for BTC, ETH, SOL, and BNB (zero external CDN dependency). */
export function AssetBadge({ symbol, size = 'md', className }: { symbol: MarketSymbol; size?: keyof typeof BADGE_PX; className?: string }) {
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

  if (symbol === 'SOL-PERP') {
    const gradId = `sol-${uid}`;
    return (
      <svg width={px} height={px} viewBox="0 0 32 32" className={cx('flex-none', className)} aria-hidden>
        <circle cx="16" cy="16" r="15.5" fill="#0B1018" stroke="rgba(255,255,255,0.14)" />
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

  // BNB-PERP
  return (
    <svg width={px} height={px} viewBox="0 0 32 32" className={cx('flex-none', className)} aria-hidden>
      <circle cx="16" cy="16" r="16" fill="#F3BA2F" />
      <path
        fill="#FFFFFF"
        d="M12.1 14.3 16 10.4l3.9 3.9 2.3-2.3L16 5.8 9.8 12l2.3 2.3zm-6.3 1.7 2.3-2.3 2.3 2.3-2.3 2.3L5.8 16zm6.3 1.7L16 21.6l3.9-3.9 2.3 2.3L16 26.2 9.8 20l2.3-2.3zm9.5-1.7 2.3-2.3 2.3 2.3-2.3 2.3-2.3-2.3zM18.3 16 16 13.7 13.7 16 16 18.3 18.3 16z"
      />
    </svg>
  );
}

/** Pro terminal asset selector used inside the dedicated Market Instrument Bar (not the navbar). */
export function InstrumentSelector() {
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
        className="group flex items-center gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-raised"
      >
        <AssetBadge symbol={market.symbol} />
        <div className="flex flex-col leading-tight">
          <span className="flex items-center gap-1.5 text-[14px] font-semibold text-fg">
            {market.symbol}
            <CaretDown size={13} className={cx('text-fg-3 transition-transform duration-150', open && 'rotate-180 text-fg')} aria-hidden />
          </span>
          <span className="text-[11px] text-fg-3">{market.name} Perpetual</span>
        </div>
      </button>

      {open ? (
        <div
          role="listbox"
          aria-label="Select perpetual market"
          className="absolute left-0 z-50 mt-2 w-[340px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-line-2 bg-canvas shadow-[0_20px_50px_-14px_rgb(0_0_0/0.9)]"
        >
          <div className="grid grid-cols-[1fr_auto_auto] gap-3 border-b border-line bg-raised/60 px-3.5 py-2 text-[10px] font-medium tracking-wider text-fg-3 uppercase">
            <span>Market</span>
            <span className="w-16 text-right">Cap</span>
            <span className="w-20 text-right">Room Left</span>
          </div>
          <div className="divide-y divide-line p-1">
            {MARKETS.map((m) => {
              const active = m.symbol === market.symbol;
              const s = summaries.data?.items.find((x) => x.symbol === m.symbol);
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
                    'grid w-full grid-cols-[1fr_auto_auto] items-center gap-3 rounded-md px-2.5 py-2.5 text-left transition-colors',
                    active ? 'bg-raised-2' : 'hover:bg-raised',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <AssetBadge symbol={m.symbol} size="sm" />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-fg">{m.symbol}</span>
                        {active ? <Check size={12} className="text-accent" aria-hidden /> : null}
                      </div>
                      <span className="text-[11px] text-fg-3">
                        {s ? (s.limitStatus === 'unset' ? 'No cap set' : `${s.liveOrders} open ${s.liveOrders === 1 ? 'bid' : 'bids'}`) : m.name}
                      </span>
                    </div>
                  </div>
                  <span className="num w-16 text-right text-[13px] text-fg-2">
                    {s ? (s.limitStatus === 'unset' ? '—' : s.limit) : '…'}
                  </span>
                  <span
                    className={cx(
                      'num w-20 text-right text-[13px] font-semibold',
                      !s || s.limitStatus === 'unset'
                        ? 'text-fg-3'
                        : Number(s.remaining) === 0
                          ? 'text-warn'
                          : 'text-bid-fg',
                    )}
                  >
                    {s ? (s.limitStatus === 'unset' ? 'Unset' : s.remaining) : '…'}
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
