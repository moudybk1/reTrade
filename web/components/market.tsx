'use client';

import { CaretDown, Check } from '@phosphor-icons/react';
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useApi } from '@/lib/api';
import type { MarketSummary } from '@/lib/api';
import { MARKET, MARKETS } from '@/lib/config';
import type { MarketInfo, MarketSymbol } from '@/lib/config';
import { cx } from './ui';

const ASSET_GLYPH: Record<MarketSymbol, { glyph: string; tint: string }> = {
  'BTC-PERP': { glyph: '₿', tint: 'border-warn/35 bg-warn/10 text-warn' },
  'ETH-PERP': { glyph: 'Ξ', tint: 'border-accent/40 bg-accent/12 text-accent' },
  'SOL-PERP': { glyph: '◎', tint: 'border-bid/40 bg-bid/10 text-bid-fg' },
  'BNB-PERP': { glyph: '◈', tint: 'border-line-2 bg-raised-2 text-fg-2' },
};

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

export function AssetBadge({ symbol, size = 'md' }: { symbol: MarketSymbol; size?: 'sm' | 'md' }) {
  const meta = ASSET_GLYPH[symbol];
  return (
    <span
      aria-hidden
      className={cx(
        'inline-flex flex-none items-center justify-center rounded-md border font-semibold',
        size === 'sm' ? 'size-6 text-[12px]' : 'size-8 text-[15px]',
        meta.tint,
      )}
    >
      {meta.glyph}
    </span>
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
