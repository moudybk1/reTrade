'use client';

import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { API } from './config';

// Shapes from docs/08-api.md. Contract numbers are decimal strings, times are Unix seconds.
export type Exposure = {
  limit: string;
  filled: string;
  open: string;
  remaining: string;
  limitStatus: 'unset' | 'pending' | 'applied';
  registry: { maxLong: string; nonce: string; setAt: number } | null;
  guard: { limit: string; nonce: string; appliedAt: number | null; latencySec: number | null };
  byStrategy: { strategy: 'mm' | 'twap' | 'agentic'; open: string; filled: string }[];
};
export type Decision = {
  id: string;
  type: 'reserved' | 'trimmed' | 'rejected' | 'released' | 'fill' | 'limit';
  strategy: 'mm' | 'twap' | 'agentic' | null;
  orderId: string | null;
  requested: string | null;
  accepted: string | null;
  reason: string | null;
  snapshot: { limit: string; filled: string; open: string; remainingBefore: string | null };
  sentence: string;
  txHash: string;
  timestamp: number;
};
type Leg = { chainId: number; txHash: string; timestamp: number } | null;
export type Loop = {
  id: string;
  kind: 'limit' | 'fill' | 'cancel';
  market: string | null;
  status: 'pending' | 'complete' | 'stale';
  origin: NonNullable<Leg>;
  reactive: Leg;
  callback: Leg;
  latencySec: number | null;
};
export type LimitRow = {
  nonce: string;
  maxLong: string;
  status: 'pending' | 'applied' | 'superseded';
  originTx: string;
  originTs: number;
  appliedTx: string | null;
  appliedTs: number | null;
  latencySec: number | null;
};
export type OrderRow = {
  orderId: string;
  strategy: 'mm' | 'twap' | 'agentic';
  price: string;
  requested: string;
  accepted: string;
  filled: string;
  status: 'live' | 'filled' | 'released';
  releaseReason: 'operator' | 'limit_lowered' | 'venue' | null;
  placedTx: string;
  placedTs: number;
  closedTs: number | null;
};
export type MarketSummary = {
  id: string;
  symbol: string;
  limit: string;
  filled: string;
  open: string;
  remaining: string;
  limitStatus: 'unset' | 'pending' | 'applied';
  liveOrders: number;
};
export type Latency = { paths: { kind: Loop['kind']; count: number; medianSec: number | null; p95Sec: number | null; maxSec: number | null }[] };
export type Health = { status: 'ok' | 'behind'; lagSec: number; pendingLoops: number };
export type DeltaRebalanceRow = {
  id: string;
  market: string;
  poolId: string;
  tick: number;
  spotDelta: string;
  prevHedge: string;
  newHedge: string;
  originTs: number;
  appliedTs: number;
  latencySec: number;
  txHash: string;
};
export type Page<T> = { items: T[]; nextCursor: string | null };

/**
 * Polls one GET endpoint. Indexer data refreshes every 5 s; anything that must be exact is
 * read from chain instead.
 */
/** 429 from the indexer's per-IP limiter: the API is up, this client is just early. */
class RateLimited extends Error {}

export function useApi<T>(path: string, intervalMs = 5000, enabled = true) {
  return useQuery<T>({
    queryKey: [path],
    enabled,
    refetchInterval: enabled ? intervalMs : false,
    queryFn: async () => {
      const res = await fetch(API + path);
      const body = await res.json();
      // 503 indexer_behind still carries the data under `stale`; the header pill says it is delayed.
      if (res.status === 503 && body.stale) return body.stale;
      if (res.status === 429) throw new RateLimited(body?.error?.message ?? 'Too many requests');
      if (!res.ok) throw new Error(body?.error?.message ?? `Request failed (${res.status})`);
      return body;
    },
    // A rate limit is not an outage: keep retrying through the 60 s window (the query stays loading,
    // or keeps its last data) instead of flipping the page to "unavailable".
    retry: (n, e) => (e instanceof RateLimited ? n < 7 : n < 1),
    retryDelay: (n, e) => (e instanceof RateLimited ? 10_000 : Math.min(1000 * 2 ** n, 8000)),
  });
}

/** Current Unix time, ticking once a second (for pending counters). */
export function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export const clock = (ts: number) => new Date(ts * 1000).toLocaleTimeString('en-GB', { hour12: false });
export const STRATEGY_LABEL = { mm: 'Market maker', twap: 'TWAP', agentic: 'Agentic' } as const;
