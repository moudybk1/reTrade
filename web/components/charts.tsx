'use client';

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
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { STRATEGY_LABEL, clock } from '@/lib/api';
import type { Decision, Loop, OrderRow } from '@/lib/api';
import { Button, Panel, Skeleton, Tag, cx } from './ui';

const DUSK_CHART_OPTIONS = {
  layout: {
    background: { type: ColorType.Solid, color: '#0e1118' },
    textColor: '#8d97ab',
    fontFamily: 'var(--font-numbers), ui-sans-serif, system-ui, sans-serif',
    fontSize: 11,
    attributionLogo: false,
  },
  grid: {
    vertLines: { color: 'rgba(255, 255, 255, 0.04)' },
    horzLines: { color: 'rgba(255, 255, 255, 0.05)' },
  },
  crosshair: {
    mode: CrosshairMode.Normal,
    vertLine: { color: 'rgba(163, 179, 238, 0.35)', width: 1 as const, style: LineStyle.Dashed, labelBackgroundColor: '#1b202e' },
    horzLine: { color: 'rgba(163, 179, 238, 0.35)', width: 1 as const, style: LineStyle.Dashed, labelBackgroundColor: '#1b202e' },
  },
  rightPriceScale: {
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  timeScale: {
    borderColor: 'rgba(255, 255, 255, 0.08)',
    timeVisible: true,
    secondsVisible: false,
  },
};

// ============================================================================
// 1. Live Perpetual Candlestick + Volume + Open-Bid Overlay (TradingView LWC)
// ============================================================================

type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
type CandlePayload = { coin: string; interval: string; candles: Candle[]; lastPrice: number; changePct: number };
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
  onSelectPrice,
  embedded = false,
  height = 360,
  leftSlot,
}: {
  coin: string;
  symbol: string;
  openOrders?: OrderRow[];
  onSelectPrice?: (roundedPrice: string) => void;
  embedded?: boolean;
  height?: number;
  leftSlot?: ReactNode;
}) {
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

  // Initialize TradingView Lightweight Chart instance once
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const chart = createChart(el, {
      ...DUSK_CHART_OPTIONS,
      width: el.clientWidth,
      height,
    });

    const candleSeries = chart.addSeries(CandlestickSeries, {
      upColor: '#3db88f',
      downColor: '#e0786d',
      borderVisible: false,
      wickUpColor: '#3db88f',
      wickDownColor: '#e0786d',
    });

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.8, bottom: 0 },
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
  }, [height]);

  // Push live candle data when coin / interval / feed updates
  useEffect(() => {
    const candles = q.data?.candles;
    const cs = candleSeriesRef.current;
    const vs = volSeriesRef.current;
    const chart = chartRef.current;
    if (!candles || !cs || !vs || !chart) return;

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
        color: c.c >= c.o ? 'rgba(61, 184, 143, 0.25)' : 'rgba(224, 120, 109, 0.25)',
      })),
    );

    chart.timeScale().fitContent();
  }, [q.data]);

  // Overlay live DemoVenue open bids as horizontal price lines on the candlestick chart
  useEffect(() => {
    const cs = candleSeriesRef.current;
    if (!cs) return;
    for (const line of orderLinesRef.current) cs.removePriceLine(line);
    orderLinesRef.current = [];

    for (const o of openOrders) {
      const price = Number(o.price);
      if (!Number.isFinite(price) || price <= 0) continue;
      const rem = BigInt(o.accepted) - BigInt(o.filled);
      const line = cs.createPriceLine({
        price,
        color: '#a3b3ee',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: `${STRATEGY_LABEL[o.strategy]} #${o.orderId} (${rem})`,
      });
      orderLinesRef.current.push(line);
    }
  }, [openOrders, q.data?.coin]);

  const candles = q.data?.candles ?? [];
  const active = hovered ?? candles[candles.length - 1] ?? null;
  const lastPrice = q.data?.lastPrice ?? 0;
  const changePct = q.data?.changePct ?? 0;
  const up = changePct >= 0;

  const controls = (
    <div className="flex items-center gap-1.5">
      <div role="tablist" aria-label="Chart timeframe" className="flex items-center gap-0.5 rounded border border-line bg-void/70 p-0.5">
        {INTERVALS.map((iv) => (
          <button
            key={iv}
            type="button"
            role="tab"
            aria-selected={interval === iv}
            onClick={() => setInterval(iv)}
            className={cx(
              'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
              interval === iv ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg',
            )}
          >
            {iv}
          </button>
        ))}
      </div>
      <Button variant="quiet" size="xs" onClick={() => chartRef.current?.timeScale().fitContent()}>
        Fit
      </Button>
      {onSelectPrice && lastPrice > 0 ? (
        <Button
          variant="ghost"
          size="xs"
          title="Set order ticket price to live mark price"
          onClick={() => onSelectPrice(String(Math.max(1, Math.round(lastPrice))))}
        >
          Use Mark
        </Button>
      ) : null}
    </div>
  );

  const canvasBody = (
    <div className="relative" style={{ height }}>
      <div ref={hostRef} className="h-full w-full" />
      {q.isLoading ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-canvas/85 p-4">
          <Skeleton className="h-full w-full" />
        </div>
      ) : q.isError ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-canvas/90 p-4 text-[13px] text-fg-3">
          Live market feed unavailable right now. Manual DemoVenue orders still work.
        </div>
      ) : null}
    </div>
  );

  if (embedded) {
    return (
      <div className="flex flex-col bg-canvas">
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line px-3">
          <div className="flex flex-wrap items-center gap-3">
            {leftSlot}
            {active ? (
              <span className="hidden items-center gap-2.5 text-[11px] text-fg-3 md:inline-flex">
                <span>O <span className="num text-fg-2">{fmtPrice(active.o)}</span></span>
                <span>H <span className="num text-fg-2">{fmtPrice(active.h)}</span></span>
                <span>L <span className="num text-fg-2">{fmtPrice(active.l)}</span></span>
                <span>C <span className={cx('num', active.c >= active.o ? 'text-bid-fg' : 'text-ask-fg')}>{fmtPrice(active.c)}</span></span>
              </span>
            ) : null}
            {openOrders.length > 0 ? (
              <span className="hidden items-center gap-1 text-[11px] text-accent xl:inline-flex">
                <span className="inline-block h-px w-3 border-t border-dashed border-accent" aria-hidden />
                {openOrders.length} open {openOrders.length === 1 ? 'bid' : 'bids'} plotted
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
          <span className="font-semibold text-fg">{symbol}</span>
          {lastPrice > 0 ? <span className="num text-[14px] font-semibold text-fg">${fmtPrice(lastPrice)}</span> : null}
          {q.data ? (
            <span className={cx('num text-[12px] font-medium', up ? 'text-bid-fg' : 'text-ask-fg')}>
              {up ? '+' : ''}
              {changePct.toFixed(2)}%
            </span>
          ) : null}
          {active ? (
            <span className="hidden items-center gap-2.5 text-[11px] text-fg-3 xl:inline-flex">
              <span>O <span className="num text-fg-2">{fmtPrice(active.o)}</span></span>
              <span>H <span className="num text-fg-2">{fmtPrice(active.h)}</span></span>
              <span>L <span className="num text-fg-2">{fmtPrice(active.l)}</span></span>
              <span>C <span className={cx('num', active.c >= active.o ? 'text-bid-fg' : 'text-ask-fg')}>{fmtPrice(active.c)}</span></span>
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
// 2. On-Chain Exposure vs Shared Cap Chart (TradingView LWC Stepped Areas)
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
  height = 230,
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
  const [hovered, setHovered] = useState<TimelinePoint | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const pointByTimeRef = useRef<Map<number, TimelinePoint>>(new Map());

  const points = useMemo<TimelinePoint[]>(() => {
    const chrono = [...decisions].reverse();
    let prevT = 0;
    const out: TimelinePoint[] = chrono.map((d) => {
      const lim = Number(d.snapshot.limit ?? 0);
      const fil = Number(d.snapshot.filled ?? 0);
      let opn = Number(d.snapshot.open ?? 0);
      if (d.type === 'reserved' || d.type === 'trimmed') opn += Number(d.accepted ?? 0);
      else if (d.type === 'released') opn = Math.max(0, opn - Number(d.accepted ?? 0));
      // Ensure strictly ascending UTCTimestamp even when multiple events share one block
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
          sentence: `Current state: Cap ${currentLimit}, Filled ${currentFilled}, Open ${currentOpen}.`,
        });
      }
    }
    return out;
  }, [decisions, currentLimit, currentFilled, currentOpen]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || points.length < 2) return;

    const map = new Map<number, TimelinePoint>();
    for (const p of points) map.set(p.time, p);
    pointByTimeRef.current = map;

    const chart = createChart(el, {
      ...DUSK_CHART_OPTIONS,
      width: el.clientWidth,
      height,
      timeScale: { ...DUSK_CHART_OPTIONS.timeScale, secondsVisible: true },
    });

    const totalArea = chart.addSeries(AreaSeries, {
      lineType: LineType.WithSteps,
      lineColor: '#a3b3ee',
      lineWidth: 2,
      topColor: 'rgba(163, 179, 238, 0.30)',
      bottomColor: 'rgba(163, 179, 238, 0.03)',
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const filledArea = chart.addSeries(AreaSeries, {
      lineType: LineType.WithSteps,
      lineColor: '#3db88f',
      lineWidth: 2,
      topColor: 'rgba(61, 184, 143, 0.34)',
      bottomColor: 'rgba(61, 184, 143, 0.04)',
      priceLineVisible: false,
      lastValueVisible: false,
    });

    const capLine = chart.addSeries(LineSeries, {
      lineType: LineType.WithSteps,
      color: '#eef0f6',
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
  }, [points, height]);

  const active = hovered ?? points[points.length - 1] ?? null;
  const legend = (
    <div className="flex items-center gap-3 text-[11px]">
      <span className="flex items-center gap-1.5 text-fg-2"><span className="h-0.5 w-3 bg-fg" />Max Cap</span>
      <span className="flex items-center gap-1.5 text-fg-2"><span className="size-2 rounded-[2px] bg-bid" />Filled</span>
      <span className="flex items-center gap-1.5 text-fg-2"><span className="size-2 rounded-[2px] bg-accent" />Open</span>
    </div>
  );

  const inner =
    points.length < 2 ? (
      <div className="flex items-center justify-center p-4 text-[13px] text-fg-3" style={{ height: height + 36 }}>
        Place orders or adjust caps on {symbol} to build the on-chain Exposure vs Cap timeline.
      </div>
    ) : (
      <div className="flex flex-col">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-void/45 px-3 py-1.5 text-[12px]">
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
              <span className="text-fg-3">Cap <strong className="text-fg">{active.limit}</strong></span>
              <span className="text-fg-3">Filled <strong className="text-bid-fg">{active.filled}</strong></span>
              <span className="text-fg-3">Open <strong className="text-accent">{active.open}</strong></span>
            </span>
          ) : null}
        </div>
        <div ref={hostRef} className="w-full" style={{ height }} />
      </div>
    );

  if (embedded) {
    return (
      <div className="flex flex-col bg-canvas">
        <div className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 border-b border-line px-3">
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
      subtitle="Interactive on-chain timeline · scroll to zoom, drag to pan"
      aside={legend}
      bodyClassName="p-0"
    >
      {inner}
    </Panel>
  );
}

// ============================================================================
// 3. Cross-Chain Reactive Latency Chart (TradingView LWC Histogram + Median)
// ============================================================================

type LatencyPoint = { time: number; loop: Loop };

export function LatencyBarChart({ loops }: { loops: Loop[] }) {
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
    const med = vals.length === 0 ? 0 : vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2;
    return { points: pts, medianSec: med };
  }, [loops]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el || points.length === 0) return;

    const map = new Map<number, Loop>();
    for (const p of points) map.set(p.time, p.loop);
    byTimeRef.current = map;

    const chart = createChart(el, {
      ...DUSK_CHART_OPTIONS,
      width: el.clientWidth,
      height: 190,
      timeScale: { ...DUSK_CHART_OPTIONS.timeScale, secondsVisible: true },
    });

    const hist = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'custom', formatter: (v: number) => `${v.toFixed(0)}s` },
      priceLineVisible: false,
      lastValueVisible: false,
    });

    hist.setData(
      points.map((p) => ({
        time: p.time as UTCTimestamp,
        value: Math.max(0.1, p.loop.latencySec ?? 0),
        color: p.loop.kind === 'limit' ? '#a3b3ee' : p.loop.kind === 'fill' ? '#3db88f' : '#8d97ab',
      })),
    );

    hist.createPriceLine({
      price: medianSec,
      color: '#e2be71',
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
  }, [points, medianSec]);

  const active = hovered ?? points[points.length - 1]?.loop ?? null;

  return (
    <Panel
      title="Cross-Chain Loop Latency"
      subtitle="Every bar is one verified 3-hop Reactive callback (seconds)"
      aside={
        <div className="flex items-center gap-3 text-[11px]">
          <span className="flex items-center gap-1.5 text-fg-2"><span className="size-2 rounded-[2px] bg-accent" />Limit</span>
          <span className="flex items-center gap-1.5 text-fg-2"><span className="size-2 rounded-[2px] bg-bid" />Fill</span>
          <span className="flex items-center gap-1.5 text-fg-2"><span className="size-2 rounded-[2px] bg-fg-2" />Cancel</span>
        </div>
      }
      bodyClassName="p-0"
    >
      {points.length === 0 ? (
        <div className="flex h-[150px] items-center justify-center p-4 text-[13px] text-fg-3">
          No completed cross-chain loops yet.
        </div>
      ) : (
        <div className="flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-void/45 px-4 py-2 text-[12px] sm:px-5">
            {active ? (
              <div className="flex items-center gap-2.5">
                <span className="num text-fg-3">{clock(active.origin.timestamp)}</span>
                <span className="font-semibold text-fg">{active.market ?? 'Market'}</span>
                <Tag tone={active.kind === 'limit' ? 'accent' : active.kind === 'fill' ? 'bid' : 'neutral'}>{active.kind}</Tag>
                <span className="num font-semibold text-bid-fg">{active.latencySec} s</span>
              </div>
            ) : <span />}
            <span className="num text-fg-3">
              Median <strong className="text-fg">{medianSec} s</strong> · {points.length} loops
            </span>
          </div>
          <div ref={hostRef} className="h-[190px] w-full" />
        </div>
      )}
    </Panel>
  );
}
