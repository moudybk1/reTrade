'use client';

import { ArrowsClockwise, Crosshair } from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  LineType,
  createChart,
} from 'lightweight-charts';
import type { IChartApi, IPriceLine, UTCTimestamp } from 'lightweight-charts';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { STRATEGY_LABEL, clock } from '@/lib/api';
import type { Decision, Loop, OrderRow } from '@/lib/api';
import { Button, Panel, Skeleton, Tag, cx } from './ui';

/** Subscribes to Estuary Light/Dark theme toggles so TradingView charts re-theme live. */
function useThemeRevision() {
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const onChange = () => setRev((r) => r + 1);
    window.addEventListener('retrade-theme-change', onChange);
    return () => window.removeEventListener('retrade-theme-change', onChange);
  }, []);
  return rev;
}

/**
 * Reads semantic Estuary CSS custom properties at mount/theme-switch time so
 * TradingView candlesticks, grid lines, crosshairs, and cap lines match the active theme.
 */
function readThemePalette() {
  if (typeof window === 'undefined') {
    return {
      canvas: '#ffffff',
      raised2: '#e6e0d4',
      fg: '#20394b',
      fg2: '#4a6274',
      accent: '#007c76',
      bid: '#007c76',
      ask: '#d9683b',
      warn: '#d9683b',
      openBar: '#20394b',
      capLine: '#d9683b',
      chartGrid: 'rgba(32, 57, 75, 0.075)',
      chartCrosshair: 'rgba(32, 57, 75, 0.34)',
      chartBorder: 'rgba(32, 57, 75, 0.14)',
      font: 'ui-sans-serif',
    };
  }
  const s = getComputedStyle(document.documentElement);
  const pick = (name: string, fallback: string) => s.getPropertyValue(name).trim() || fallback;
  return {
    canvas: pick('--canvas', '#ffffff'),
    raised2: pick('--raised-2', '#e6e0d4'),
    fg: pick('--fg', '#20394b'),
    fg2: pick('--fg-2', '#4a6274'),
    accent: pick('--accent', '#007c76'),
    bid: pick('--bid', '#007c76'),
    ask: pick('--ask', '#d9683b'),
    warn: pick('--warn', '#d9683b'),
    openBar: pick('--open-bar', '#20394b'),
    capLine: pick('--cap-line', '#d9683b'),
    chartGrid: pick('--chart-grid', 'rgba(32, 57, 75, 0.075)'),
    chartCrosshair: pick('--chart-crosshair', 'rgba(32, 57, 75, 0.34)'),
    chartBorder: pick('--chart-border', 'rgba(32, 57, 75, 0.14)'),
    // The canvas cannot resolve var(): read the resolved Figtree family (tabular figures for the axes).
    font: pick('--font-display-face', 'ui-sans-serif'),
  };
}

function makeChartOptions(p: ReturnType<typeof readThemePalette>) {
  return {
    layout: {
      background: { type: ColorType.Solid, color: p.canvas },
      textColor: p.fg2,
      fontFamily: `${p.font}, ui-sans-serif, system-ui, sans-serif`,
      fontSize: 11,
      attributionLogo: false,
    },
    grid: {
      vertLines: { color: p.chartGrid },
      horzLines: { color: p.chartGrid },
    },
    crosshair: {
      mode: CrosshairMode.Normal,
      vertLine: {
        color: p.chartCrosshair,
        width: 1 as const,
        style: LineStyle.Dashed,
        labelBackgroundColor: p.fg,
      },
      horzLine: {
        color: p.chartCrosshair,
        width: 1 as const,
        style: LineStyle.Dashed,
        labelBackgroundColor: p.fg,
      },
    },
    rightPriceScale: {
      borderColor: p.chartBorder,
    },
    timeScale: {
      borderColor: p.chartBorder,
      timeVisible: true,
      secondsVisible: false,
    },
  };
}

function withAlpha(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(0, 124, 118, ${alpha})`;
}

// ============================================================================
// 0. Crisp Inline SVG Sparkline (Estuary Teal & Jingga Bakar)
// ============================================================================

export function MiniSparkline({
  values,
  positive = true,
  width = 120,
  height = 36,
  className,
}: {
  values: number[];
  positive?: boolean;
  width?: number;
  height?: number;
  className?: string;
}) {
  const gradId = useId();
  if (values.length < 2) {
    return <div className={cx('rounded bg-raised', className)} style={{ width, height }} aria-hidden />;
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = 3;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const lineD = `M${pts.join(' L')}`;
  const areaD = `${lineD} L${width},${height} L0,${height} Z`;
  const stroke = positive ? 'var(--bid)' : 'var(--ask)';

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className={cx('overflow-visible', className)} aria-hidden>
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.24" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={areaD} fill={`url(#${gradId})`} />
      <path d={lineD} fill="none" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// ============================================================================
// 1. Live Perpetual Candlestick + Volume + Open-Bid Overlay (TradingView LWC)
// ============================================================================

export type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
export type CandlePayload = { coin: string; interval: string; candles: Candle[]; lastPrice: number; changePct: number };
const INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const;

function fmtPrice(n: number): string {
  if (n >= 1000) return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (n >= 100) return n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return n.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

export function LivePriceChart({
  coin,
  symbol,
  openOrders = [],
  lpRange = null,
  onSelectPrice,
  embedded = false,
  height = 380,
  leftSlot,
}: {
  coin: string;
  symbol: string;
  openOrders?: OrderRow[];
  lpRange?: { lower: number; upper: number } | null;
  onSelectPrice?: (roundedPrice: string) => void;
  embedded?: boolean;
  height?: number;
  leftSlot?: ReactNode;
}) {
  const themeRev = useThemeRevision();
  const [interval, setInterval] = useState<(typeof INTERVALS)[number]>('15m');
  const [hovered, setHovered] = useState<Candle | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ReturnType<IChartApi['addSeries']> | null>(null);
  const volSeriesRef = useRef<ReturnType<IChartApi['addSeries']> | null>(null);
  const orderLinesRef = useRef<IPriceLine[]>([]);
  const candleByTimeRef = useRef<Map<number, Candle>>(new Map());

  const q = useQuery<CandlePayload>({
    queryKey: ['candles', coin, interval],
    refetchInterval: 15_000,
    queryFn: async () => {
      const res = await fetch(`/api/candles?coin=${coin}&interval=${interval}`);
      if (!res.ok) throw new Error('Failed to load candles');
      return res.json();
    },
  });

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const pal = readThemePalette();

    const chart = createChart(el, {
      ...makeChartOptions(pal),
      width: el.clientWidth,
      height,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: pal.bid,
      downColor: pal.ask,
      borderVisible: false,
      wickUpColor: pal.bid,
      wickDownColor: pal.ask,
    });
    candleSeries.priceScale().applyOptions({
      autoScale: true,
      scaleMargins: { top: 0.08, bottom: 0.22 },
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
      priceLineVisible: false,
      lastValueVisible: false,
    });
    volSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 },
    });

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHovered(null);
        return;
      }
      const c = candleByTimeRef.current.get(param.time);
      setHovered(c ?? null);
    });

    const ro = new ResizeObserver(() => {
      if (hostRef.current) chart.applyOptions({ width: hostRef.current.clientWidth });
    });
    ro.observe(el);

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volSeriesRef.current = volSeries;

    return () => {
      ro.disconnect();
      chart.remove();
      chartRef.current = null;
      candleSeriesRef.current = null;
      volSeriesRef.current = null;
      orderLinesRef.current = [];
    };
  }, [height, themeRev]);

  useEffect(() => {
    const candles = q.data?.candles;
    const cs = candleSeriesRef.current;
    const vs = volSeriesRef.current;
    const chart = chartRef.current;
    if (!candles || !cs || !vs || !chart) return;
    const pal = readThemePalette();

    const byTime = new Map<number, Candle>();
    for (const c of candles) byTime.set(c.t, c);
    candleByTimeRef.current = byTime;

    cs.setData(
      candles.map((c) => ({
        time: c.t as UTCTimestamp,
        open: c.o,
        high: c.h,
        low: c.l,
        close: c.c,
      })),
    );

    vs.setData(
      candles.map((c) => ({
        time: c.t as UTCTimestamp,
        value: c.v,
        color: c.c >= c.o ? withAlpha(pal.bid, 0.24) : withAlpha(pal.ask, 0.24),
      })),
    );

    chart.timeScale().fitContent();
  }, [q.data, themeRev]);

  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    const pal = readThemePalette();
    for (const line of orderLinesRef.current) cs.removePriceLine(line);
    orderLinesRef.current = [];
    // On a phone-width chart the "TWAP #23 (5)" titles stack over the candles: keep only the price labels.
    const titles = (hostRef.current?.clientWidth ?? 0) >= 560;

    for (const o of openOrders) {
      const price = Number(o.price);
      if (!Number.isFinite(price) || price <= 0) continue;
      const rem = BigInt(o.accepted) - BigInt(o.filled);
      const line = cs.createPriceLine({
        price,
        color: pal.accent,
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: titles ? `${STRATEGY_LABEL[o.strategy]} #${o.orderId} (${rem})` : '',
      });
      orderLinesRef.current.push(line);
    }

    if (lpRange && lpRange.lower > 0 && lpRange.upper > lpRange.lower) {
      orderLinesRef.current.push(
        cs.createPriceLine({
          price: lpRange.upper,
          color: pal.capLine,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'Uni v4 Upper',
        }),
        cs.createPriceLine({
          price: lpRange.lower,
          color: pal.bid,
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: 'Uni v4 Lower',
        }),
      );
    }
  }, [openOrders, lpRange, q.data?.coin, themeRev]);

  const candles = q.data?.candles ?? [];
  const active = hovered ?? candles[candles.length - 1] ?? null;
  const lastPrice = q.data?.lastPrice ?? 0;
  const changePct = q.data?.changePct ?? 0;
  const up = changePct >= 0;

  const controls = (
    <div className="flex flex-wrap items-center gap-1.5">
      <div role="tablist" aria-label="Chart timeframe" className="flex items-center gap-0.5 rounded-lg border border-line bg-void p-0.5">
        {INTERVALS.map((iv) => (
          <button
            key={iv}
            type="button"
            role="tab"
            aria-selected={interval === iv}
            onClick={() => setInterval(iv)}
            className={cx(
              'rounded-md px-2 py-0.5 text-[11px] font-bold transition-colors',
              interval === iv ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg-2',
            )}
          >
            {iv}
          </button>
        ))}
      </div>
      <Button
        variant="quiet"
        size="xs"
        title="Fit chart to viewport"
        onClick={() => chartRef.current?.timeScale().fitContent()}
        className="px-2"
      >
        <ArrowsClockwise size={12} aria-hidden />
      </Button>
      {onSelectPrice && lastPrice > 0 ? (
        <Button
          variant="subtle"
          size="xs"
          title="Snap order limit price to live mark price"
          onClick={() => onSelectPrice(String(Math.max(1, Math.round(lastPrice))))}
        >
          <Crosshair size={12} className="text-accent" aria-hidden />
          Snap Mark
        </Button>
      ) : null}
    </div>
  );

  const canvasBody = (
    <div className="relative" style={{ height }}>
      <div ref={hostRef} className="h-full w-full" />
      <span className="pointer-events-none absolute top-2 left-2.5 z-10 max-w-[calc(100%-96px)] rounded-md border border-line-subtle bg-canvas/85 px-1.5 py-0.5 text-[10px] text-fg-3">
        Reference price: Hyperliquid (offchain)
        {openOrders.length > 0 ? (
          <span className="hidden sm:inline"> · dashed lines: DemoVenue bids (Unichain Sepolia)</span>
        ) : null}
      </span>
      {q.isLoading ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-canvas/85 p-4">
          <Skeleton className="h-full w-full" />
        </div>
      ) : q.isError ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-canvas/92 p-4 text-[12.5px] text-fg-3">
          Live market candle feed temporarily unavailable. Onchain DemoVenue orders remain active.
        </div>
      ) : null}
    </div>
  );

  if (embedded) {
    return (
      <div className="flex flex-col bg-canvas">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-line bg-raised/45 px-3.5 py-1">
          <div className="flex flex-wrap items-center gap-3">
            {leftSlot}
            {active ? (
              <span className="hidden items-center gap-2.5 border-l border-line pl-3 text-[11px] text-fg-3 md:inline-flex">
                <span>
                  O <span className="num font-bold text-fg-2">{fmtPrice(active.o)}</span>
                </span>
                <span>
                  H <span className="num font-bold text-fg-2">{fmtPrice(active.h)}</span>
                </span>
                <span>
                  L <span className="num font-bold text-fg-2">{fmtPrice(active.l)}</span>
                </span>
                <span>
                  C{' '}
                  <span className={cx('num font-bold', active.c >= active.o ? 'text-bid-fg' : 'text-ask-fg')}>
                    {fmtPrice(active.c)}
                  </span>
                </span>
              </span>
            ) : null}
            {openOrders.length > 0 ? (
              <span className="hidden items-center gap-1.5 rounded-md border border-accent/25 bg-accent/8 px-2 py-0.5 text-[10.5px] font-bold text-bid-fg 2xl:inline-flex">
                <span className="inline-block h-px w-2.5 border-t border-dashed border-accent" aria-hidden />
                {openOrders.length} DemoVenue bid{openOrders.length === 1 ? '' : 's'} on chart
              </span>
            ) : null}
          </div>
          {controls}
        </div>
        {canvasBody}
      </div>
    );
  }

  return (
    <Panel
      title={
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-bold text-fg">{symbol}</span>
          {lastPrice > 0 ? <span className="num text-[14px] font-bold text-fg">${fmtPrice(lastPrice)}</span> : null}
          {q.data ? (
            <span className={cx('num text-[12px] font-bold', up ? 'text-bid-fg' : 'text-ask-fg')}>
              {up ? '+' : ''}
              {changePct.toFixed(2)}%<span className="ml-1 font-medium opacity-70">24h</span>
            </span>
          ) : null}
        </div>
      }
      aside={controls}
      bodyClassName="relative p-0"
    >
      {canvasBody}
    </Panel>
  );
}

// ============================================================================
// 2. Onchain Exposure vs Shared Cap Chart (Estuary Teal · Ink · Jingga Bakar)
// ============================================================================

type TimelinePoint = {
  time: number;
  ts: number;
  limit: number;
  filled: number;
  open: number;
  type: Decision['type'];
  sentence: string;
};

export function ExposureTimelineChart({
  symbol,
  decisions,
  currentLimit,
  currentFilled,
  currentOpen,
  embedded = false,
  height = 340,
  leftSlot,
}: {
  symbol: string;
  decisions: Decision[];
  currentLimit: number;
  currentFilled: number;
  currentOpen: number;
  embedded?: boolean;
  height?: number;
  leftSlot?: ReactNode;
}) {
  const themeRev = useThemeRevision();
  const [hovered, setHovered] = useState<TimelinePoint | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const pointByTimeRef = useRef<Map<number, TimelinePoint>>(new Map());

  const points = useMemo<TimelinePoint[]>(() => {
    const chrono = [...decisions].reverse();
    let prevT = 0;
    // The indexer stores each decision's snapshot as the state BEFORE it (only a limit row already
    // carries its new limit). So a decision's after-state is the next decision's snapshot, and the
    // newest one's is the current onchain book.
    const out: TimelinePoint[] = chrono.map((d, i) => {
      const next = chrono[i + 1]?.snapshot;
      const lim = Number(d.snapshot.limit ?? 0);
      const fil = next ? Number(next.filled ?? 0) : currentFilled;
      const opn = next ? Number(next.open ?? 0) : currentOpen;
      const t = d.timestamp > prevT ? d.timestamp : prevT + 1;
      prevT = t;
      return { time: t, ts: d.timestamp, limit: lim, filled: fil, open: opn, type: d.type, sentence: d.sentence };
    });

    if (out.length > 0) {
      const last = out[out.length - 1];
      if (last.limit !== currentLimit || last.filled !== currentFilled || last.open !== currentOpen) {
        out.push({
          time: prevT + 1,
          ts: last.ts,
          limit: currentLimit,
          filled: currentFilled,
          open: currentOpen,
          type: 'limit',
          sentence: `Live onchain book: Cap ${currentLimit}, Filled ${currentFilled}, Open ${currentOpen}.`,
        });
      }
    }
    return out;
  }, [decisions, currentLimit, currentFilled, currentOpen]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || points.length < 2) return;
    const pal = readThemePalette();

    const map = new Map<number, TimelinePoint>();
    for (const p of points) map.set(p.time, p);
    pointByTimeRef.current = map;

    const chart = createChart(el, {
      ...makeChartOptions(pal),
      width: el.clientWidth,
      height,
      timeScale: { ...makeChartOptions(pal).timeScale, secondsVisible: true },
    });

    const totalArea = chart.addSeries(AreaSeries, {
      lineType: LineType.WithSteps,
      lineColor: pal.openBar,
      lineWidth: 2,
      topColor: withAlpha(pal.openBar, 0.22),
      bottomColor: withAlpha(pal.openBar, 0.02),
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const filledArea = chart.addSeries(AreaSeries, {
      lineType: LineType.WithSteps,
      lineColor: pal.bid,
      lineWidth: 2,
      topColor: withAlpha(pal.bid, 0.28),
      bottomColor: withAlpha(pal.bid, 0.04),
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const capLine = chart.addSeries(LineSeries, {
      lineType: LineType.WithSteps,
      color: pal.capLine,
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      title: 'Cap',
    });

    totalArea.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.filled + p.open })));
    filledArea.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.filled })));
    capLine.setData(points.map((p) => ({ time: p.time as UTCTimestamp, value: p.limit })));
    chart.timeScale().fitContent();

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHovered(null);
        return;
      }
      setHovered(pointByTimeRef.current.get(param.time) ?? null);
    });

    const ro = new ResizeObserver(() => {
      if (hostRef.current) chart.applyOptions({ width: hostRef.current.clientWidth });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [points, height, themeRev]);

  const active = hovered ?? points[points.length - 1] ?? null;
  const legend = (
    <div className="flex items-center gap-3 text-[11px]">
      <span className="flex items-center gap-1.5 text-fg-2">
        <span className="h-0.5 w-3 border-t-2 border-dashed border-cap-line" />
        Max Cap
      </span>
      <span className="flex items-center gap-1.5 text-fg-2">
        <span className="size-2 rounded-[2px] bg-bid" />
        Filled
      </span>
      <span className="flex items-center gap-1.5 text-fg-2">
        <span className="size-2 rounded-[2px] bg-open-bar" />
        Open
      </span>
    </div>
  );

  const roomNow = Math.max(0, currentLimit - currentFilled - currentOpen);

  const inner =
    points.length < 2 ? (
      <div className="flex flex-col items-center justify-center gap-4 p-6 text-center" style={{ height: height + 36 }}>
        <div className="grid w-full max-w-md grid-cols-4 gap-2 rounded-xl border border-line bg-raised/60 p-3">
          <div>
            <span className="label block">Max Cap</span>
            <strong className="num text-[16px] text-ask-fg">{currentLimit}</strong>
          </div>
          <div>
            <span className="label block">Filled</span>
            <strong className="num text-[16px] text-bid-fg">{currentFilled}</strong>
          </div>
          <div>
            <span className="label block">Open</span>
            <strong className="num text-[16px] text-fg">{currentOpen}</strong>
          </div>
          <div>
            <span className="label block">Capacity</span>
            <strong className="num text-[16px] text-bid-fg">{roomNow}</strong>
          </div>
        </div>
        <p className="max-w-[42ch] text-[12.5px] text-fg-3">
          Submit orders or update caps on <strong className="text-fg-2">{symbol}</strong> (with the indexer running) to plot the stepped block by block exposure curve.
        </p>
      </div>
    ) : (
      <div className="flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-void/55 px-3.5 py-1.5 text-[12px]">
          <span className="min-w-0 truncate text-fg-2">
            {active ? (
              <>
                <span className="num mr-2 text-fg-3">{clock(active.ts)}</span>
                <span className="text-fg">{active.sentence}</span>
              </>
            ) : null}
          </span>
          {active ? (
            <span className="num flex shrink-0 items-center gap-3 text-[12px]">
              <span className="text-fg-3">
                Cap <strong className="text-ask-fg">{active.limit}</strong>
              </span>
              <span className="text-fg-3">
                Filled <strong className="text-bid-fg">{active.filled}</strong>
              </span>
              <span className="text-fg-3">
                Open <strong className="text-fg">{active.open}</strong>
              </span>
            </span>
          ) : null}
        </div>
        <div ref={hostRef} className="w-full" style={{ height }} />
      </div>
    );

  if (embedded) {
    return (
      <div className="flex flex-col bg-canvas">
        <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line bg-raised/45 px-3.5 py-1">
          <div className="flex items-center gap-3">{leftSlot}</div>
          {legend}
        </div>
        {inner}
      </div>
    );
  }

  return (
    <Panel
      title={`${symbol} Exposure vs Shared Cap`}
      subtitle="Interactive stepped onchain timeline"
      aside={legend}
      bodyClassName="p-0"
    >
      {inner}
    </Panel>
  );
}

// ============================================================================
// 3. Cross Chain Reactive Latency Chart (TradingView LWC Histogram + Median)
// ============================================================================

type LatencyPoint = { time: number; loop: Loop };

export function LatencyBarChart({ loops }: { loops: Loop[] }) {
  const themeRev = useThemeRevision();
  const [hovered, setHovered] = useState<Loop | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const byTimeRef = useRef<Map<number, Loop>>(new Map());

  const { points, medianSec } = useMemo(() => {
    const done = [...loops].filter((l) => l.latencySec !== null).reverse();
    let prevT = 0;
    const pts: LatencyPoint[] = done.map((l) => {
      const t = l.origin.timestamp > prevT ? l.origin.timestamp : prevT + 1;
      prevT = t;
      return { time: t, loop: l };
    });
    const vals = done.map((l) => Math.max(0, l.latencySec ?? 0)).sort((a, b) => a - b);
    const med =
      vals.length === 0
        ? 0
        : vals.length % 2
          ? vals[(vals.length - 1) / 2]
          : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2;
    return { points: pts, medianSec: med };
  }, [loops]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || points.length === 0) return;
    const pal = readThemePalette();

    const map = new Map<number, Loop>();
    for (const p of points) map.set(p.time, p.loop);
    byTimeRef.current = map;

    const chart = createChart(el, {
      ...makeChartOptions(pal),
      width: el.clientWidth,
      height: 200,
      timeScale: { ...makeChartOptions(pal).timeScale, secondsVisible: true, barSpacing: 36, rightOffset: 1 },
    });

    const hist = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(1)}s` },
      priceLineVisible: false,
      lastValueVisible: false,
    });

    hist.setData(
      points.map((p) => ({
        time: p.time as UTCTimestamp,
        value: Math.max(0.15, p.loop.latencySec ?? 0),
        color: p.loop.kind === 'limit' ? pal.capLine : p.loop.kind === 'fill' ? pal.bid : pal.openBar,
      })),
    );

    hist.createPriceLine({
      price: medianSec,
      color: pal.capLine,
      lineWidth: 1,
      lineStyle: LineStyle.Dashed,
      axisLabelVisible: true,
      title: `Median ${medianSec}s`,
    });

    chart.timeScale().fitContent();

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHovered(null);
        return;
      }
      setHovered(byTimeRef.current.get(param.time) ?? null);
    });

    const ro = new ResizeObserver(() => {
      if (hostRef.current) chart.applyOptions({ width: hostRef.current.clientWidth });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [points, medianSec, themeRev]);

  const active = hovered ?? points[points.length - 1]?.loop ?? null;

  return (
    <Panel
      title="Cross Chain Settlement Latency"
      subtitle="Verified 3 hop Reactive callback speed per loop (seconds)"
      aside={
        <div className="flex items-center gap-3 text-[11px]">
          <span className="flex items-center gap-1.5 text-fg-2">
            <span className="size-2 rounded-[2px] bg-cap-line" />
            Limit
          </span>
          <span className="flex items-center gap-1.5 text-fg-2">
            <span className="size-2 rounded-[2px] bg-bid" />
            Fill
          </span>
          <span className="flex items-center gap-1.5 text-fg-2">
            <span className="size-2 rounded-[2px] bg-open-bar" />
            Cancel
          </span>
        </div>
      }
      bodyClassName="p-0"
    >
      {points.length === 0 ? (
        <div className="flex h-[160px] items-center justify-center p-4 text-[12.5px] text-fg-3">
          Completed cross chain Reactive loops will appear here once indexed.
        </div>
      ) : (
        <div className="flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-void/55 px-4 py-2 text-[12px] sm:px-5">
            {active ? (
              <div className="flex items-center gap-2.5">
                <span className="num text-fg-3">{clock(active.origin.timestamp)}</span>
                <span className="font-bold text-fg">{active.market ?? 'Market'}</span>
                <Tag tone={active.kind === 'limit' ? 'warn' : active.kind === 'fill' ? 'bid' : 'neutral'}>{active.kind}</Tag>
                <span className="num font-bold text-bid-fg">{active.latencySec} s</span>
              </div>
            ) : (
              <span />
            )}
            <span className="num text-fg-3">
              Median <strong className="text-fg">{medianSec} s</strong> · {points.length} loops
            </span>
          </div>
          <div ref={hostRef} className="h-[200px] w-full" />
        </div>
      )}
    </Panel>
  );
}

// ============================================================================
// 4. Uniswap v4 Concentrated Liquidity Delta Profile Curve
// ============================================================================

export function DeltaProfileChart({
  points,
  lowerPrice,
  upperPrice,
  entryPrice,
  shockedPrice,
  baseSymbol,
}: {
  points: { price: number; spotDelta: number; staticHedge: number }[];
  lowerPrice: number;
  upperPrice: number;
  entryPrice: number;
  shockedPrice: number;
  baseSymbol: string;
}) {
  if (points.length < 2) return null;

  const W = 640;
  const H = 220;
  const padL = 54;
  const padR = 20;
  const padT = 18;
  const padB = 30;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const minP = points[0].price;
  const maxP = points[points.length - 1].price;
  const maxDelta = Math.max(...points.map((p) => p.spotDelta), 0.0001) * 1.12;

  const xOf = (p: number) => padL + ((p - minP) / (maxP - minP || 1)) * innerW;
  const yOf = (d: number) => padT + innerH - (d / maxDelta) * innerH;

  const spotPath = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.price).toFixed(1)},${yOf(p.spotDelta).toFixed(1)}`)
    .join(' ');
  const areaPath = `${spotPath} L${xOf(maxP).toFixed(1)},${(padT + innerH).toFixed(1)} L${xOf(minP).toFixed(1)},${(padT + innerH).toFixed(1)} Z`;

  const staticY = yOf(points[0].staticHedge);
  const xLower = xOf(lowerPrice);
  const xUpper = xOf(upperPrice);
  const xEntry = xOf(entryPrice);
  const xShock = xOf(shockedPrice);

  // Interpolate spot delta at shockedPrice
  const closest = points.reduce((best, cur) =>
    Math.abs(cur.price - shockedPrice) < Math.abs(best.price - shockedPrice) ? cur : best,
  );
  const yShockSpot = yOf(closest.spotDelta);

  const fmtAxisDelta = (v: number) => (v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3));

  return (
    <div className="w-full overflow-x-auto sm:overflow-hidden">
      {/* Below sm the curve keeps a readable width and scrolls sideways instead of shrinking its labels. */}
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full min-w-[480px] select-none sm:h-[220px] sm:min-w-0" role="img" aria-label="Uniswap v4 LP Spot Delta vs Reactive Perp Hedge Curve">
        <defs>
          <linearGradient id="deltaSpotFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--bid)" stopOpacity="0.22" />
            <stop offset="100%" stopColor="var(--bid)" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Active Uniswap v4 LP Range Shading [Pa, Pb] */}
        <rect
          x={xLower}
          y={padT}
          width={Math.max(0, xUpper - xLower)}
          height={innerH}
          fill="var(--accent)"
          fillOpacity="0.045"
        />

        {/* Horizontal grid lines */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const val = maxDelta * t;
          const y = yOf(val);
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="var(--chart-grid)" strokeWidth="1" />
              <text x={padL - 8} y={y + 3.5} textAnchor="end" fontSize="10" fill="var(--fg-3)" className="num">
                {fmtAxisDelta(val)}
              </text>
            </g>
          );
        })}

        {/* LP Range Bounds */}
        <line x1={xLower} y1={padT} x2={xLower} y2={padT + innerH} stroke="var(--bid)" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
        <line x1={xUpper} y1={padT} x2={xUpper} y2={padT + innerH} stroke="var(--cap-line)" strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />

        {/* Static (Unrebalanced) Hedge Reference */}
        <line x1={padL} y1={staticY} x2={W - padR} y2={staticY} stroke="var(--fg-3)" strokeWidth="1.25" strokeDasharray="5 4" opacity="0.7" />

        {/* Uniswap v4 LP Spot Delta Curve */}
        <path d={areaPath} fill="url(#deltaSpotFill)" />
        <path d={spotPath} fill="none" stroke="var(--bid)" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />

        {/* Unhedged Drift Gap between Static Hedge and Live Spot Delta at Shocked Price */}
        {Math.abs(yShockSpot - staticY) > 3 ? (
          <line x1={xShock} y1={staticY} x2={xShock} y2={yShockSpot} stroke="var(--ask)" strokeWidth="3" strokeLinecap="round" />
        ) : null}

        {/* Entry Price vertical marker */}
        <line x1={xEntry} y1={padT} x2={xEntry} y2={padT + innerH} stroke="var(--fg-3)" strokeWidth="1" opacity="0.35" />

        {/* Live / Shocked Price marker & Reactive rebalanced dot */}
        <line x1={xShock} y1={padT} x2={xShock} y2={padT + innerH} stroke="var(--fg)" strokeWidth="1.2" strokeDasharray="2 2" opacity="0.65" />
        <circle cx={xShock} cy={yShockSpot} r="4.5" fill="var(--bid)" stroke="var(--canvas)" strokeWidth="2" />

        {/* X-Axis Labels */}
        <text x={xLower} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--bid-fg)" className="num">
          Pa ${fmtPrice(lowerPrice)}
        </text>
        <text x={xShock} y={H - 8} textAnchor="middle" fontSize="10.5" fontWeight="700" fill="var(--fg)" className="num">
          ${fmtPrice(shockedPrice)}
        </text>
        <text x={xUpper} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--ask-fg)" className="num">
          Pb ${fmtPrice(upperPrice)}
        </text>
        <text x={padL} y={padT - 5} fontSize="9.5" fill="var(--fg-3)">
          Delta ({baseSymbol})
        </text>
      </svg>
    </div>
  );
}
