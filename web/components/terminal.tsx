'use client';

import {
  ArrowRight,
  ArrowsClockwise,
  CaretDown,
  CaretRight,
  CheckCircle,
  Info,
  Lightning,
  Pause,
  Play,
  Robot,
  Scales,
  ShieldCheck,
  ShieldWarning,
  SlidersHorizontal,
  Timer,
  WarningCircle,
  Waves,
  X,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { Fragment, useEffect, useRef, useState } from 'react';
import { parseEventLogs } from 'viem';
import {
  useAccount,
  useConnect,
  useReadContract,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from 'wagmi';
import { ExposureTimelineChart, LivePriceChart } from '@/components/charts';
import {
  ApiDown,
  CopyButton,
  DecisionTag,
  Empty,
  ExposureBar,
  IndexerDown,
  LimitStatus,
  LoopStepper,
  Num,
  TxLink,
  short,
  useToast,
} from '@/components/guard';
import { AssetBadge, useMarket } from '@/components/market';
import { OrderBookColumn, OrderBookDeck } from '@/components/orderbook';
import { Button, Field, INPUT, Notice, Skeleton, Tag, cx } from '@/components/ui';
import { STRATEGY_LABEL, clock, useApi, useNow } from '@/lib/api';
import type { Decision, Exposure, LimitRow, Loop, MarketSummary, OrderRow, Page } from '@/lib/api';
import {
  ADDRESS,
  BASE,
  LASNA,
  LOCAL,
  OPERATOR,
  PLACE_BID_GAS,
  STRATEGY_ID,
  TRADER,
  UNICHAIN,
  UNISWAP_V4,
  guardAbi,
  registryAbi,
  venueAbi,
} from '@/lib/config';
import type { MarketSymbol } from '@/lib/config';
import { computeDeltaSnapshot } from '@/lib/delta';
import { VERIFIED_SNAPSHOT_LOOPS } from '@/lib/verified-loops';

type StrategyKey = keyof typeof STRATEGY_ID;
type ActionKind = 'bid' | 'fill' | 'cancel' | 'venueCancel' | 'pause' | 'enforce';
type ChartMode = 'price' | 'exposure' | 'depth';
type RailMode = 'trade' | 'delta' | 'cap';
type BottomTab = 'open' | 'decisions' | 'history' | 'loops' | 'caps' | 'smart';
type DecisionFilter = 'all' | Decision['type'];

type NansenPayload = {
  configured: boolean;
  source?: string;
  coin: string;
  cached?: boolean;
  fetchedAt?: number;
  ttlSec?: number;
  error?: string;
  summary?: {
    bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    longUsd: number;
    shortUsd: number;
    netFlowUsd: number;
    longPct: number;
    longCount: number;
    shortCount: number;
    uniqueTraders: number;
    totalTrades: number;
  };
  recommendation?: {
    mode: 'agentic' | 'cap' | 'neutral';
    title: string;
    detail: string;
  };
  trades?: {
    label: string;
    address: string;
    symbol: string;
    side: 'Long' | 'Short';
    action: string;
    type: string;
    amount: number;
    priceUsd: number;
    valueUsd: number;
    timestamp: number;
    txHash: string;
  }[];
};

const STRATEGY_INFO: Record<
  StrategyKey,
  { label: string; short: string; desc: string; defaultQty: string; icon: typeof Scales }
> = {
  mm: { label: 'Market Maker', short: 'MM', desc: 'Continuous resting liquidity bids', defaultQty: '20', icon: Scales },
  twap: { label: 'TWAP', short: 'TWAP', desc: 'Time sliced execution batches', defaultQty: '25', icon: Timer },
  agentic: { label: 'Agentic AI', short: 'Agentic', desc: 'Directional autonomous alpha', defaultQty: '50', icon: Robot },
};

const DECISION_FILTERS: { id: DecisionFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'reserved', label: 'Accepted' },
  { id: 'trimmed', label: 'Trimmed' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'fill', label: 'Filled' },
  { id: 'released', label: 'Released' },
  { id: 'limit', label: 'Cap Synced' },
];

const poll = { refetchInterval: 2000 };

export function TradingTerminal({ initialRail = 'trade' }: { initialRail?: RailMode }) {
  const toast = useToast();
  const now = useNow();
  const { market, setMarket } = useMarket();

  const [showGuide, setShowGuide] = useState(false);
  const [chartMode, setChartMode] = useState<ChartMode>('price');
  const [railMode, setRailMode] = useState<RailMode>(initialRail);
  const [deltaCapital, setDeltaCapital] = useState<number>(100_000);
  const [deltaRangePct, setDeltaRangePct] = useState<number>(10);
  const [bottomTab, setBottomTab] = useState<BottomTab>('open');
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>('all');
  const [expandedDecision, setExpandedDecision] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const ordersSectionRef = useRef<HTMLElement>(null);

  // Live mark price for quick "Snap Mark" / +/-1% helpers inside the order ticket
  const markQuery = useQuery<{ lastPrice: number }>({
    queryKey: ['candles', market.base, '15m'],
    refetchInterval: 15_000,
    queryFn: async () => {
      const res = await fetch(`/api/candles?coin=${market.base}&interval=15m`);
      if (!res.ok) throw new Error('ticker failed');
      return res.json();
    },
  });

  // Exact onchain contract reads (primary source of truth)
  const registry = useReadContract({
    address: ADDRESS.registry,
    abi: registryAbi,
    functionName: 'limits',
    args: [TRADER, market.id],
    chainId: BASE,
    query: poll,
  });
  const book = useReadContract({
    address: ADDRESS.guard,
    abi: guardAbi,
    functionName: 'books',
    args: [market.id],
    chainId: UNICHAIN,
    query: poll,
  });
  const pausedRead = useReadContract({
    address: ADDRESS.guard,
    abi: guardAbi,
    functionName: 'paused',
    chainId: UNICHAIN,
    query: poll,
  });

  // Indexer endpoints for historical & order-list projection
  const exposureApi = useApi<Exposure>(`/markets/${market.symbol}/exposure`, 4000);
  const allMarketsApi = useApi<{ items: MarketSummary[] }>('/markets', 8000);
  const liveOrders = useApi<Page<OrderRow>>(`/markets/${market.symbol}/orders?limit=50&status=live`, 3000, true);
  const allOrders = useApi<Page<OrderRow>>(`/markets/${market.symbol}/orders?limit=50`, 5000, bottomTab === 'history');
  const decisionsApi = useApi<Page<Decision>>(
    `/markets/${market.symbol}/events?limit=60`,
    4000,
    chartMode === 'exposure' || bottomTab === 'decisions',
  );
  const loopsApi = useApi<Page<Loop>>(
    `/loops?market=${market.symbol}&limit=30`,
    4000,
    bottomTab === 'loops' || railMode === 'cap',
  );
  const limitsApi = useApi<Page<LimitRow>>(
    `/markets/${market.symbol}/limits?limit=25`,
    4000,
    bottomTab === 'caps' || railMode === 'cap',
  );

  // Nansen Smart Money signal (Credit-Saver: lazy-fetched ONLY when Smart Money tab is open, 15 min server disk cache, zero auto polling)
  const [nansenForceTick, setNansenForceTick] = useState(0);
  // Coin whose Refresh was clicked: only that one fetch bypasses the server cache.
  const nansenForceCoin = useRef<string | null>(null);
  const nansenQuery = useQuery<NansenPayload>({
    queryKey: ['nansen-smart-money', market.base, nansenForceTick],
    enabled: bottomTab === 'smart',
    staleTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchInterval: false,
    retry: false,
    queryFn: async () => {
      const force = nansenForceCoin.current === market.base;
      nansenForceCoin.current = null;
      const res = await fetch(`/api/nansen?coin=${market.base}${force ? '&force=1' : ''}`);
      const body = await res.json().catch(() => null);
      if (!res.ok || !body) throw new Error(body?.error ?? `Nansen request failed (${res.status})`);
      return body;
    },
  });

  // Wallet & two separate write hooks (Unichain trade vs Base cap)
  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { switchChain } = useSwitchChain();

  const tradeWrite = useWriteContract();
  const tradeReceipt = useWaitForTransactionReceipt({ hash: tradeWrite.data, chainId: UNICHAIN });

  const capWrite = useWriteContract();
  const capReceipt = useWaitForTransactionReceipt({ hash: capWrite.data, chainId: BASE });

  // Order entry state
  const [strategy, setStrategy] = useState<StrategyKey>('mm');
  const [priceInput, setPriceInput] = useState<string>(market.defaultPrice);
  const [qtyInput, setQtyInput] = useState('20');
  const [pendingOrders, setPendingOrders] = useState<Record<string, { label: string; baselineFilled: string; market: string }>>({});
  const priceDirty = useRef(false);
  const lastTradeError = useRef<Error | null>(null);
  const lastCapError = useRef<Error | null>(null);
  const lastTradeAction = useRef<{
    kind: ActionKind;
    market: string;
    orderId?: string;
    qty?: string;
    baselineFilled?: string;
    nextPaused?: boolean;
  } | null>(null);
  const handledTradeHash = useRef<string | null>(null);

  // Cap control state
  const [capInput, setCapInput] = useState('');
  const capWriteMarket = useRef<string | null>(null);
  const handledCapHash = useRef<string | null>(null);
  const seenGuardNonce = useRef<bigint | null>(null);
  const pendingSince = useRef<number | null>(null);

  useEffect(() => setMounted(true), []);

  // Reset per-market inputs on market switch
  useEffect(() => {
    priceDirty.current = false;
    setPriceInput(market.defaultPrice);
    setCapInput('');
    setExpandedDecision(null);
    seenGuardNonce.current = null;
    pendingSince.current = null;
  }, [market.symbol, market.defaultPrice]);

  // Auto snap Limit Price to live Mark Price until manually edited
  const liveMark = markQuery.data?.lastPrice ?? 0;
  useEffect(() => {
    if (liveMark > 0 && !priceDirty.current) {
      setPriceInput(String(Math.max(1, Math.round(liveMark))));
    }
  }, [liveMark, market.symbol]);

  // Surface wallet/RPC errors clearly
  useEffect(() => {
    const err = tradeWrite.error;
    if (!err || lastTradeError.current === err) return;
    lastTradeError.current = err;
    if (/UserRejectedRequestError|user rejected|denied transaction/i.test(err.message)) {
      toast('Transaction cancelled in wallet.');
    } else {
      const msg = ('shortMessage' in err && typeof err.shortMessage === 'string' ? err.shortMessage : err.message).split('\n')[0];
      toast(`Unichain tx failed: ${msg}`, 'warn');
    }
  }, [tradeWrite.error, toast]);

  useEffect(() => {
    const err = capWrite.error;
    if (!err || lastCapError.current === err) return;
    lastCapError.current = err;
    if (/UserRejectedRequestError|user rejected|denied transaction/i.test(err.message)) {
      toast('Cap update cancelled in wallet.');
    } else {
      const msg = ('shortMessage' in err && typeof err.shortMessage === 'string' ? err.shortMessage : err.message).split('\n')[0];
      toast(`Base tx failed: ${msg}`, 'warn');
    }
  }, [capWrite.error, toast]);

  // Clear pendingOrders lock once indexer reflects fill/cancel callback
  useEffect(() => {
    const items = liveOrders.data?.items;
    if (!items) return;
    setPendingOrders((prev) => {
      const keys = Object.keys(prev);
      if (keys.length === 0) return prev;
      let changed = false;
      const next = { ...prev };
      for (const id of keys) {
        if (prev[id].market !== market.symbol) continue; // items only cover the shown market
        const live = items.find((o) => o.orderId === id);
        if (!live || live.filled !== prev[id].baselineFilled) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [liveOrders.data, market.symbol]);

  const [, regNonce, regAt] = registry.data ?? [0n, 0n, 0n];
  const [limit, guardNonce, filled, open] = book.data ?? [0n, 0n, 0n, 0n];
  const paused = pausedRead.data ?? false;
  const ready = registry.data !== undefined && book.data !== undefined;
  const used = filled + open;
  const room = limit > used ? limit - used : 0n;
  const limitStatus = regNonce === 0n ? 'unset' : regNonce > guardNonce ? 'pending' : 'applied';
  const pendingFor = limitStatus === 'pending' ? Math.max(0, now - Number(regAt)) : null;

  const addrLower = address?.toLowerCase();
  const isOwner = !!addrLower && addrLower === TRADER.toLowerCase();
  const isOperator = isOwner || (!!addrLower && !!OPERATOR && addrLower === OPERATOR.toLowerCase());
  const tradeBusy = tradeWrite.isPending || (!!tradeWrite.data && tradeReceipt.isLoading);
  const capBusy = capWrite.isPending || (!!capWrite.data && capReceipt.isLoading);

  // Unichain trade receipt toast + refetch
  useEffect(() => {
    if (!tradeWrite.data || handledTradeHash.current === tradeWrite.data) return;
    if (tradeReceipt.isError || tradeReceipt.data?.status === 'reverted') {
      handledTradeHash.current = tradeWrite.data;
      toast('Transaction reverted on Unichain Sepolia.', 'warn');
      return;
    }
    if (tradeReceipt.isSuccess && tradeReceipt.data?.status === 'success') {
      handledTradeHash.current = tradeWrite.data;
      const act = lastTradeAction.current;
      if (act?.kind === 'bid') {
        const logs = parseEventLogs({ abi: guardAbi, logs: tradeReceipt.data.logs });
        const reserved = logs.find((l) => l.eventName === 'Reserved');
        if (reserved?.eventName === 'Reserved') {
          const { orderId, requested, accepted } = reserved.args;
          if (accepted < requested) {
            toast(`Guard auto trimmed order #${orderId}: requested ${requested}, accepted ${accepted}.`);
          } else {
            toast(`Order #${orderId} placed for ${accepted} contracts on DemoVenue.`);
          }
        } else {
          toast('Guard rejected the bid (0 room left or paused). Nothing reached DemoVenue.', 'warn');
        }
      } else if (act?.kind === 'fill') {
        if (act.orderId) {
          setPendingOrders((p) => ({
            ...p,
            [act.orderId!]: { label: 'Syncing fill…', baselineFilled: act.baselineFilled ?? '0', market: act.market },
          }));
        }
        toast(`Filled ${act.qty} of order #${act.orderId}. Reactive settles onFill in ~2 s.`);
      } else if (act?.kind === 'cancel') {
        toast(`Cancelled order #${act.orderId}. Shared room released immediately.`);
      } else if (act?.kind === 'venueCancel') {
        if (act.orderId) {
          setPendingOrders((p) => ({
            ...p,
            [act.orderId!]: { label: 'Syncing cancel…', baselineFilled: act.baselineFilled ?? '0', market: act.market },
          }));
        }
        toast(`Venue cancelled order #${act.orderId}. Reactive settles onCancel in ~2 s.`);
      } else if (act?.kind === 'pause') {
        toast(act.nextPaused ? 'ExposureGuard paused. New bids blocked.' : 'ExposureGuard resumed.');
      } else if (act?.kind === 'enforce') {
        toast('Enforce executed to clear excess open bids.');
      }
      book.refetch();
      pausedRead.refetch();
      liveOrders.refetch();
      allOrders.refetch();
      exposureApi.refetch();
      decisionsApi.refetch();
      loopsApi.refetch();
    }
  }, [
    tradeWrite.data,
    tradeReceipt.isSuccess,
    tradeReceipt.isError,
    tradeReceipt.data,
    toast,
    book,
    pausedRead,
    liveOrders,
    allOrders,
    exposureApi,
    decisionsApi,
    loopsApi,
  ]);

  // Base cap receipt toast
  useEffect(() => {
    if (!capWrite.data || handledCapHash.current === capWrite.data) return;
    if (capReceipt.isSuccess && capReceipt.data?.status === 'success') {
      handledCapHash.current = capWrite.data;
      toast('Cap published on Base Sepolia. Reactive callback arriving in ~2 s.');
      registry.refetch();
      limitsApi.refetch();
      loopsApi.refetch();
    } else if (capReceipt.isError || capReceipt.data?.status === 'reverted') {
      handledCapHash.current = capWrite.data;
      toast('Cap transaction failed on Base Sepolia.', 'warn');
    }
  }, [capWrite.data, capReceipt.isSuccess, capReceipt.isError, capReceipt.data?.status, toast, registry, limitsApi, loopsApi]);

  // Watch Unichain guardNonce catching up after setLimit
  useEffect(() => {
    if (!ready) return;
    if (limitStatus === 'pending' && pendingSince.current === null) pendingSince.current = Number(regAt);
    if (seenGuardNonce.current !== null && guardNonce > seenGuardNonce.current && pendingSince.current !== null) {
      toast(`Cap enforced on Unichain Sepolia in ${Math.max(0, Math.floor(Date.now() / 1000) - pendingSince.current)} s.`);
      pendingSince.current = null;
      exposureApi.refetch();
      limitsApi.refetch();
      decisionsApi.refetch();
      loopsApi.refetch();
    }
    seenGuardNonce.current = guardNonce;
  }, [ready, limitStatus, guardNonce, regAt, toast, exposureApi, limitsApi, decisionsApi, loopsApi]);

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

  function sendTradeTx(
    kind: ActionKind,
    fn: () => void,
    meta?: { orderId?: string; qty?: string; baselineFilled?: string; nextPaused?: boolean },
  ) {
    lastTradeAction.current = { kind, market: market.symbol, ...meta };
    fn();
  }

  // ---- Order Ticket calculations ----
  const validPrice = /^[1-9]\d{0,18}$/.test(priceInput);
  const validQty = /^[1-9]\d{0,18}$/.test(qtyInput);
  const qty = validQty ? BigInt(qtyInput) : null;
  const price = validPrice ? BigInt(priceInput) : null;
  const notionalUsd =
    qty !== null && price !== null && qty <= 1_000_000_000n && price <= 1_000_000_000n
      ? Number(qty * price)
      : null;

  let verdict: {
    title: string;
    detail: string;
    tone: 'bid' | 'accent' | 'ask' | 'warn';
    accepted: bigint;
    trimmed: bigint;
    roomAfter: bigint;
  } | null = null;

  if (ready && qty !== null) {
    if (paused) {
      verdict = {
        title: 'Guard Paused · Will Reject',
        detail: 'Resume ExposureGuard to allow new buy orders.',
        tone: 'warn',
        accepted: 0n,
        trimmed: qty,
        roomAfter: room,
      };
    } else if (limitStatus === 'unset' || limit === 0n) {
      verdict = {
        title: 'No Cap Active · Fail Closed',
        detail: 'Switch to Risk Cap (Base) and publish a max long cap first.',
        tone: 'warn',
        accepted: 0n,
        trimmed: qty,
        roomAfter: 0n,
      };
    } else if (room === 0n) {
      verdict = {
        title: 'Cap Full · Will Reject (0)',
        detail: '0 shared room left. Raise Max Cap on Base or cancel resting bids.',
        tone: 'ask',
        accepted: 0n,
        trimmed: qty,
        roomAfter: 0n,
      };
    } else if (qty > room) {
      verdict = {
        title: `Auto Trim · ${qty} → ${room} qty`,
        detail: `Exceeds remaining room by ${qty - room}. Only ${room} contracts reach DemoVenue.`,
        tone: 'accent',
        accepted: room,
        trimmed: qty - room,
        roomAfter: 0n,
      };
    } else {
      verdict = {
        title: `Full Accept · ${qty} qty`,
        detail: `Fits within your shared cap. ${room - qty} contracts of room will remain.`,
        tone: 'bid',
        accepted: qty,
        trimmed: 0n,
        roomAfter: room - qty,
      };
    }
  }

  let tradeBtn: { label: string; onClick?: () => void; disabled?: boolean; isBuy?: boolean };
  if (!mounted || !isConnected) {
    tradeBtn = { label: 'Connect Wallet to Trade', onClick: onConnect };
  } else if (chainId !== UNICHAIN) {
    tradeBtn = { label: 'Switch to Unichain Sepolia', onClick: () => switchChain({ chainId: UNICHAIN }) };
  } else if (tradeWrite.isPending) {
    tradeBtn = { label: 'Confirm in Wallet…', disabled: true };
  } else if (tradeBusy) {
    tradeBtn = { label: 'Confirming on Unichain…', disabled: true };
  } else {
    tradeBtn = {
      label: `Place ${STRATEGY_INFO[strategy].short} Bid · ${market.base}`,
      isBuy: true,
      disabled: !isOperator || qty === null || price === null,
      onClick: () =>
        sendTradeTx('bid', () =>
          tradeWrite.writeContract({
            address: ADDRESS.guard,
            abi: guardAbi,
            functionName: 'placeBid',
            args: [market.id, STRATEGY_ID[strategy], price!, qty!],
            chainId: UNICHAIN,
            gas: PLACE_BID_GAS,
          }),
        ),
    };
  }

  // ---- Cap Control calculations ----
  const validCap = /^\d{1,30}$/.test(capInput);
  const nextCap = validCap ? BigInt(capInput) : null;
  const sliderMax = Math.max(Number(limit) + 100, Number(used) + 100, 200);
  const sliderVal = nextCap !== null ? Math.min(sliderMax, Number(nextCap)) : Number(limit);
  const capDelta = nextCap !== null && ready ? nextCap - limit : null;

  let capPreview: { tone: 'neutral' | 'bid' | 'accent' | 'warn'; text: string } | null = null;
  if (nextCap !== null && ready) {
    if (nextCap === limit && limitStatus === 'applied')
      capPreview = { tone: 'neutral', text: 'Matches your active enforced cap on Unichain.' };
    else if (nextCap === 0n && open > 0n)
      capPreview = { tone: 'warn', text: `Cancels open bids newest first, up to 8 per callback (enforce() continues), and blocks new bids. Filled (${filled}) is untouched.` };
    else if (nextCap === 0n) capPreview = { tone: 'warn', text: 'Cap 0 freezes all new buy orders across every bot.' };
    else if (nextCap < filled && open > 0n)
      capPreview = { tone: 'warn', text: `Below filled (${filled}). Cancels open bids newest first, up to 8 per callback (enforce() continues); new orders blocked.` };
    else if (nextCap < filled)
      capPreview = { tone: 'warn', text: `Below filled (${filled}). New bids blocked; filled positions are never force sold.` };
    else if (nextCap < used)
      capPreview = {
        tone: 'accent',
        text: `Reactive callback cancels newest bids to free ${used - nextCap}+ contracts, up to 8 bids per callback (enforce() continues).`,
      };
    else if (nextCap < limit)
      capPreview = { tone: 'neutral', text: 'Tightens available room without needing to cancel existing open bids.' };
    else if (nextCap > limit)
      capPreview = { tone: 'bid', text: `Expands shared capacity by +${nextCap - limit} contracts across all 3 bots.` };
  }

  let capBtn: { label: string; onClick?: () => void; disabled?: boolean };
  if (!mounted || !isConnected) {
    capBtn = { label: 'Connect Owner Wallet', onClick: onConnect };
  } else if (chainId !== BASE) {
    capBtn = { label: 'Switch to Base Sepolia', onClick: () => switchChain({ chainId: BASE }) };
  } else if (capWrite.isPending) {
    capBtn = { label: 'Confirm in Wallet…', disabled: true };
  } else if (capBusy) {
    capBtn = { label: 'Publishing on Base…', disabled: true };
  } else {
    capBtn = {
      label: nextCap !== null ? `Publish ${market.base} Cap → ${nextCap.toString()}` : `Publish ${market.base} Cap on Base`,
      disabled: nextCap === null || !isOwner || (ready && nextCap === limit && limitStatus === 'applied'),
      onClick: () => {
        capWriteMarket.current = market.symbol;
        capWrite.writeContract({
          address: ADDRESS.registry,
          abi: registryAbi,
          functionName: 'setLimit',
          args: [market.id, nextCap!],
          chainId: BASE,
        });
      },
    };
  }

  // 3 hop cap stepper
  const latestLimit = limitsApi.data?.items[0];
  const latestLimitLoop = loopsApi.data?.items.find((l) => l.kind === 'limit');
  const inFlight = limitStatus === 'pending';
  const latestMatchesNonce = !!latestLimit && BigInt(latestLimit.nonce) === regNonce;
  const writeForThisMarket = !!capWrite.data && capWriteMarket.current === market.symbol;
  const writeIsOld =
    writeForThisMarket &&
    !!limitsApi.data?.items.some((r) => r.originTx.toLowerCase() === capWrite.data!.toLowerCase() && BigInt(r.nonce) < regNonce);
  const originTx =
    (latestMatchesNonce ? latestLimit.originTx : null) ||
    (inFlight && writeForThisMarket && !writeIsOld ? capWrite.data : null) ||
    (!inFlight ? latestLimit?.originTx || latestLimitLoop?.origin.txHash || null : null);
  const loopMatchesOrigin = !!latestLimitLoop && !!originTx && latestLimitLoop.origin.txHash.toLowerCase() === originTx.toLowerCase();
  const reactiveTx = loopMatchesOrigin ? latestLimitLoop.reactive?.txHash : null;
  const callbackTx = inFlight ? null : latestMatchesNonce ? latestLimit.appliedTx : null;

  const capSteps = [
    { title: '1. Base Origin', chainId: BASE, hash: originTx, state: originTx ? 'done' : capBusy ? 'running' : 'todo' },
    {
      title: '2. Reactive Relay',
      chainId: LASNA,
      hash: reactiveTx,
      state: reactiveTx || (!inFlight && callbackTx) ? 'done' : inFlight ? 'running' : 'todo',
    },
    { title: '3. Unichain Enforced', chainId: UNICHAIN, hash: callbackTx, state: callbackTx ? 'done' : inFlight ? 'running' : 'todo' },
  ] as const;

  const onUnichain = mounted && isConnected && chainId === UNICHAIN;
  const overLimitWithOpen = used > limit && open > 0n;
  const liveList = liveOrders.data?.items ?? [];
  const filteredDecisions = (decisionsApi.data?.items ?? []).filter((d) => decisionFilter === 'all' || d.type === decisionFilter);
  const markPrice = liveMark;
  const deltaSnap = computeDeltaSnapshot({
    markPrice: markPrice > 0 ? markPrice : Number(market.defaultPrice),
    capitalUsd: deltaCapital,
    rangePct: deltaRangePct,
    shockPct: 0,
    feeTierBps: 30,
    fundingAprPct: 8.4,
  });
  const chartLpRange =
    railMode === 'delta' ? { lower: deltaSnap.lowerPrice, upper: deltaSnap.upperPrice } : null;
  const otherMarketsWithOpen = (allMarketsApi.data?.items ?? []).filter((m) => m.symbol !== market.symbol && m.liveOrders > 0);
  // A failed refetch keeps the last data (TanStack): only treat a query as down when it has nothing to show.
  const down = (q: { isError: boolean; data?: unknown }) => q.isError && q.data === undefined;
  const usingSnapshotLoops = down(loopsApi);
  const displayLoops =
    loopsApi.data?.items ?? (usingSnapshotLoops ? VERIFIED_SNAPSHOT_LOOPS.filter((l) => l.market === market.symbol) : []);
  const anyApiError =
    down(liveOrders) ||
    (bottomTab === 'history' && down(allOrders)) ||
    ((bottomTab === 'decisions' || chartMode === 'exposure') && down(decisionsApi)) ||
    (bottomTab === 'loops' && down(loopsApi)) ||
    (bottomTab === 'caps' && down(limitsApi));

  const strategyRows =
    exposureApi.data?.byStrategy ??
    ([
      { strategy: 'mm', filled: '0', open: '0' },
      { strategy: 'twap', filled: '0', open: '0' },
      { strategy: 'agentic', filled: '0', open: '0' },
    ] as const);

  const chartTabs = (
    <div role="tablist" aria-label="Chart view" className="flex items-center gap-1 rounded-lg border border-line bg-void p-0.5">
      {(
        [
          { id: 'price', label: 'Price Chart' },
          { id: 'exposure', label: 'Exposure Curve' },
          { id: 'depth', label: 'Depth Matrix' },
        ] as const
      ).map((t) => {
        const on = chartMode === t.id;
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => setChartMode(t.id)}
            className={cx(
              'rounded-md px-2.5 py-1 text-[11.5px] font-bold transition-colors',
              on ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg-2',
            )}
          >
            {t.label}
          </button>
        );
      })}
    </div>
  );

  function snapPrice(p: string, sourceLabel: string) {
    priceDirty.current = true;
    setPriceInput(p);
    setRailMode('trade');
    toast(`Limit price snapped to $${Number(p).toLocaleString('en-US')} (${sourceLabel}).`);
  }

  return (
    <div className="mx-auto flex w-full max-w-[1640px] flex-1 flex-col gap-3 p-3 sm:p-4">
      {/* Non-blocking status notices */}
      {anyApiError ? (
        <ApiDown
          retry={() => {
            liveOrders.refetch();
            allOrders.refetch();
            decisionsApi.refetch();
            loopsApi.refetch();
            limitsApi.refetch();
          }}
        />
      ) : null}

      {paused ? (
        <Notice tone="warn">
          <strong>ExposureGuard is paused</strong> on Unichain Sepolia. New buy bids are blocked while Reactive callbacks and cancels remain active.
        </Notice>
      ) : null}

      {/* SLIM INTERACTIVE CROSS-CHAIN WORKFLOW RIBBON (Zero vertical bloat!) */}
      {showGuide ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-3 py-2 shadow-(--shadow-panel)">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-fg px-2.5 py-1 text-[11px] font-bold text-canvas dark:bg-raised-3 dark:text-fg">
              <Lightning size={13} weight="fill" aria-hidden />
              Quick Flow
            </span>

            <button
              type="button"
              onClick={() => setRailMode('cap')}
              className={cx(
                'inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px] transition-all',
                railMode === 'cap'
                  ? 'border-cap-line/50 bg-cap-line/10 font-bold text-fg'
                  : 'border-line bg-raised/60 text-fg-2 hover:border-line-2 hover:text-fg',
              )}
            >
              <span className="flex size-4 items-center justify-center rounded-full bg-cap-line/20 text-[10px] font-bold text-ask-fg">1</span>
              <span>Set Cap on Base</span>
              <Tag tone={limitStatus === 'applied' ? 'bid' : 'warn'}>
                {ready ? (limitStatus === 'unset' ? 'Unset' : `${limit}`) : '…'}
              </Tag>
            </button>

            <ArrowRight size={12} className="hidden text-fg-3 sm:inline" aria-hidden />

            <button
              type="button"
              onClick={() => setRailMode('trade')}
              className={cx(
                'inline-flex items-center gap-2 rounded-lg border px-2.5 py-1 text-[12px] transition-all',
                railMode === 'trade'
                  ? 'border-bid/45 bg-bid/10 font-bold text-fg'
                  : 'border-line bg-raised/60 text-fg-2 hover:border-line-2 hover:text-fg',
              )}
            >
              <span className="flex size-4 items-center justify-center rounded-full bg-bid/20 text-[10px] font-bold text-bid-fg">2</span>
              <span>Send Bot Order</span>
              <Tag tone={room > 0n ? 'bid' : 'warn'}>{ready ? `${room} room` : '…'}</Tag>
            </button>

            <ArrowRight size={12} className="hidden text-fg-3 sm:inline" aria-hidden />

            <button
              type="button"
              onClick={() => {
                setBottomTab('open');
                ordersSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              }}
              className="inline-flex items-center gap-2 rounded-lg border border-line bg-raised/60 px-2.5 py-1 text-[12px] text-fg-2 transition-all hover:border-line-2 hover:text-fg"
            >
              <span className="flex size-4 items-center justify-center rounded-full bg-fg/15 text-[10px] font-bold text-fg">3</span>
              <span>Simulate Fill / Cancel</span>
              <Tag tone={liveList.length > 0 ? 'accent' : 'neutral'}>{liveList.length} live</Tag>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowGuide(false)}
            aria-label="Dismiss workflow bar"
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-fg-3 transition-colors hover:bg-raised hover:text-fg"
          >
            Dismiss <X size={12} aria-hidden />
          </button>
        </div>
      ) : null}

      {/* MAIN WORKSTATION GRID: Left Workspace + Right Sticky Execution/Governance Ticket */}
      <div className="grid flex-1 items-start gap-3.5 lg:grid-cols-[minmax(0,1fr)_368px]">
        {/* LEFT WORKSPACE COLUMN */}
        <div className="flex min-w-0 flex-col gap-3.5">
          {/* 1. FLAT SHARED EXPOSURE COMMAND DECK (Zero nested card clutter) */}
          <section className="panel">
            <div className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <AssetBadge symbol={market.symbol} size="md" />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="text-[15px] font-bold tracking-[-0.02em] text-fg">
                        {market.symbol} Shared Exposure Guard
                      </h1>
                      <span className="hidden font-mono text-[11px] text-fg-3 sm:inline">
                        filled ({ready ? filled.toString() : '…'}) + open ({ready ? open.toString() : '…'}) {ready && used > limit ? '>' : '≤'} cap ({ready ? limit.toString() : '…'})
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-fg-3">
                      One autonomous onchain risk cap shared across Market Maker, TWAP, Agentic &amp; Uniswap v4 hedges.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <div className="text-right leading-tight">
                    <span className="label block">Available Room</span>
                    <Num
                      value={ready ? `${room.toString()} qty` : '…'}
                      className={cx('text-[17px] font-bold', room > 0n ? 'text-bid-fg' : 'text-ask-fg')}
                    />
                  </div>
                  <span className="h-7 w-px bg-line" aria-hidden />
                  <Button
                    variant={railMode === 'cap' ? 'primary' : 'subtle'}
                    size="sm"
                    onClick={() => setRailMode(railMode === 'cap' ? 'trade' : 'cap')}
                  >
                    <SlidersHorizontal size={14} aria-hidden />
                    {railMode === 'cap' ? 'Trade' : 'Edit Cap'}
                  </Button>
                </div>
              </div>

              {/* Interactive Live Exposure Gauge with Order & Cap Preview */}
              <div className="mt-3.5">
                {ready ? (
                  <ExposureBar
                    limit={Number(limit)}
                    filled={Number(filled)}
                    open={Number(open)}
                    previewOrderQty={
                      railMode === 'trade' && qty !== null && qty <= BigInt(Number.MAX_SAFE_INTEGER)
                        ? Number(qty)
                        : null
                    }
                    proposedLimit={
                      railMode === 'cap' && nextCap !== null && nextCap <= BigInt(Number.MAX_SAFE_INTEGER)
                        ? Number(nextCap)
                        : null
                    }
                  />
                ) : (
                  <Skeleton className="h-9" />
                )}
              </div>
            </div>

            {/* Flat 3-Strategy Hairline Strip (no nested cards) */}
            <div className="grid grid-cols-1 divide-y divide-line border-t border-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
              {strategyRows.map((s) => {
                const info = STRATEGY_INFO[s.strategy];
                const Icon = info.icon;
                const active = railMode === 'trade' && strategy === s.strategy;
                return (
                  <button
                    key={s.strategy}
                    type="button"
                    onClick={() => {
                      setStrategy(s.strategy);
                      setQtyInput(info.defaultQty);
                      setRailMode('trade');
                    }}
                    className={cx(
                      'group relative flex items-center justify-between gap-2 px-4 py-2.5 text-left transition-colors',
                      active ? 'bg-accent/7' : 'hover:bg-raised/55',
                    )}
                  >
                    {active ? (
                      <span className="absolute inset-x-0 bottom-0 h-[2px] bg-accent" aria-hidden />
                    ) : null}
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        size={15}
                        weight={active ? 'duotone' : 'regular'}
                        className={active ? 'shrink-0 text-accent' : 'shrink-0 text-fg-3 group-hover:text-fg-2'}
                        aria-hidden
                      />
                      <div className="min-w-0">
                        <span className="block truncate text-[12px] font-bold text-fg">{info.label}</span>
                        <span className="block truncate text-[10.5px] text-fg-3">{info.desc}</span>
                      </div>
                    </div>
                    <div className="num shrink-0 text-right text-[11px] leading-tight">
                      <div className="font-bold text-bid-fg">{s.filled} filled</div>
                      <div className="text-fg-3">{s.open} open</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. UNIFIED CHART + LIVE L2 ORDER BOOK WORKBENCH */}
          <section className="panel overflow-hidden">
            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_272px]">
              <div className="min-w-0">
                {chartMode === 'price' ? (
                  <LivePriceChart
                    embedded
                    height={392}
                    leftSlot={chartTabs}
                    coin={market.base}
                    symbol={market.symbol}
                    openOrders={liveList}
                    lpRange={chartLpRange}
                    onSelectPrice={(p) => snapPrice(p, `${market.base} mark`)}
                  />
                ) : chartMode === 'depth' ? (
                  <OrderBookDeck
                    coin={market.base}
                    height={392}
                    leftSlot={chartTabs}
                    onPickPrice={(p) => snapPrice(p, 'depth matrix')}
                  />
                ) : (
                  <ExposureTimelineChart
                    embedded
                    height={356}
                    leftSlot={chartTabs}
                    symbol={market.symbol}
                    decisions={decisionsApi.data?.items ?? []}
                    currentLimit={Number(limit)}
                    currentFilled={Number(filled)}
                    currentOpen={Number(open)}
                  />
                )}
              </div>

              <div className="hidden xl:flex xl:flex-col">
                <OrderBookColumn
                  coin={market.base}
                  exposure={exposureApi.data}
                  openOrders={liveList}
                  activeStrategy={strategy}
                  onSelectStrategy={(s) => {
                    setStrategy(s);
                    setQtyInput(STRATEGY_INFO[s].defaultQty);
                    setRailMode('trade');
                  }}
                  onPickPrice={(p) => snapPrice(p, 'order book')}
                />
              </div>
            </div>
          </section>

          {/* 3. LIVE ORDERS, GUARD DECISIONS & 3-HOP AUDIT DOCK */}
          <section ref={ordersSectionRef} className="panel overflow-hidden">
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-line bg-raised/45 px-3.5 py-1.5">
              <div role="tablist" aria-label="Orders and activity" className="flex items-center gap-1 overflow-x-auto">
                {(
                  [
                    { id: 'open', label: 'Open Orders', badge: liveOrders.data ? String(liveList.length) : undefined },
                    { id: 'decisions', label: 'Guard Decisions' },
                    { id: 'history', label: 'Order History' },
                    { id: 'loops', label: 'Cross Chain Proofs' },
                    { id: 'caps', label: 'Cap History' },
                    { id: 'smart', label: 'Smart Money', tag: 'Nansen' },
                  ] as const
                ).map((t) => {
                  const active = bottomTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setBottomTab(t.id)}
                      className={cx(
                        'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-bold whitespace-nowrap transition-colors',
                        active ? 'bg-fg text-canvas dark:bg-raised-3 dark:text-fg shadow-xs' : 'text-fg-2 hover:bg-raised hover:text-fg',
                      )}
                    >
                      {t.label}
                      {'tag' in t && t.tag ? (
                        <span className="rounded bg-accent/15 px-1.5 py-0.5 text-[9.5px] leading-none font-bold text-accent">
                          {t.tag}
                        </span>
                      ) : null}
                      {'badge' in t && t.badge !== undefined ? (
                        <span
                          className={cx(
                            'num rounded-full px-1.5 py-0.5 text-[10px] leading-none font-bold',
                            active
                              ? 'bg-canvas/20 text-canvas'
                              : Number(t.badge) > 0
                                ? 'bg-accent/15 text-bid-fg'
                                : 'bg-raised-2 text-fg-3',
                          )}
                        >
                          {t.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {bottomTab === 'decisions' ? (
                <div className="flex flex-wrap items-center gap-1">
                  {DECISION_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDecisionFilter(f.id)}
                      className={cx(
                        'rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors',
                        decisionFilter === f.id ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg-2',
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              ) : bottomTab === 'open' && liveList.length > 0 ? (
                <span className="hidden text-[11px] text-fg-3 sm:inline">
                  Simulate exchange fills or cancels to watch ~2s Reactive settlement
                </span>
              ) : null}
            </div>

            <div className="scroll min-h-[230px]">
              {/* TAB 1: Open Orders */}
              {bottomTab === 'open' ? (
                liveOrders.isLoading ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-10" />
                    ))}
                  </div>
                ) : down(liveOrders) ? (
                  <Empty
                    title="Live order table unavailable"
                    action={
                      <Button variant="ghost" size="xs" onClick={() => liveOrders.refetch()}>
                        Retry Connection
                      </Button>
                    }
                  >
                    <IndexerDown dev={<>Start <code className="rounded bg-void px-1.5 py-0.5 font-mono text-accent">npm run indexer</code> to stream resting DemoVenue bids. Your onchain Shared Exposure Guard above remains live via RPC.</>} />
                  </Empty>
                ) : liveList.length === 0 ? (
                  <Empty
                    title={`No open bids resting on ${market.symbol}`}
                    action={
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <Button variant="ghost" size="xs" onClick={() => setRailMode('trade')}>
                          Place Bot Order
                        </Button>
                        <Button variant="subtle" size="xs" onClick={() => setBottomTab('history')}>
                          View Order History
                        </Button>
                        {otherMarketsWithOpen.map((m) => (
                          <Button
                            key={m.symbol}
                            variant="ghost"
                            size="xs"
                            className="border-accent/40 text-accent"
                            onClick={() => setMarket(m.symbol as MarketSymbol)}
                          >
                            Switch to {m.symbol} ({m.liveOrders} open)
                          </Button>
                        ))}
                      </div>
                    }
                  >
                    Submit a Market Maker, TWAP, or Agentic bid in the right ticket to see it plotted on the chart and test live Reactive fills.
                  </Empty>
                ) : (
                  <table className="w-full min-w-[720px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line bg-void/25 text-left text-[10px] font-semibold tracking-wider text-fg-3 uppercase">
                        <th className="px-4 py-2.5">Order</th>
                        <th className="px-3 py-2.5">Strategy</th>
                        <th className="px-3 py-2.5 text-right">Limit Price</th>
                        <th className="px-3 py-2.5 text-right">Fill Progress</th>
                        <th className="px-3 py-2.5 text-right">Open Qty</th>
                        <th className="px-4 py-2.5 text-right">Exchange &amp; Guard Simulation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                      {liveList.map((o) => {
                        const acc = BigInt(o.accepted);
                        const fil = BigInt(o.filled);
                        const rem = acc - fil;
                        const half = rem / 2n;
                        const trimmed = o.accepted !== o.requested;
                        const fillPct = acc > 0n ? Math.min(100, Math.round((Number(fil) / Number(acc)) * 100)) : 0;
                        const Icon = STRATEGY_INFO[o.strategy].icon;

                        return (
                          <tr key={o.orderId} className="transition-colors hover:bg-raised/50">
                            <td className="px-4 py-3">
                              <span className="num font-bold text-fg">#{o.orderId}</span>
                              <span className="num ml-2 text-[11px] text-fg-3">{clock(o.placedTs)}</span>
                            </td>
                            <td className="px-3 py-3">
                              <div className="inline-flex items-center gap-1.5 font-medium text-fg-2">
                                <Icon size={13} className="text-accent" aria-hidden />
                                {STRATEGY_LABEL[o.strategy]}
                                {trimmed ? <Tag tone="accent">Trimmed from {o.requested}</Tag> : null}
                              </div>
                            </td>
                            <td className="num px-3 py-3 text-right font-semibold text-fg">
                              ${Number(o.price).toLocaleString('en-US')}
                            </td>
                            <td className="px-3 py-3 text-right">
                              <div className="inline-flex flex-col items-end gap-1">
                                <span className="num text-[11.5px]">
                                  <strong className="text-bid-fg">{o.filled}</strong>
                                  <span className="text-fg-3"> / {o.accepted}</span>
                                </span>
                                <span className="h-1 w-20 overflow-hidden rounded-full bg-void ring-1 ring-line">
                                  <span className="block h-full bg-bid" style={{ width: `${fillPct}%` }} />
                                </span>
                              </div>
                            </td>
                            <td className="num px-3 py-3 text-right font-bold text-accent">{rem.toString()}</td>
                            <td className="px-4 py-3 text-right">
                              {pendingOrders[o.orderId] ? (
                                <Tag tone="warn" className="gap-1.5 normal-case">
                                  <span className="live-dot size-1.5 rounded-full bg-warn" aria-hidden />
                                  {pendingOrders[o.orderId].label}
                                </Tag>
                              ) : !mounted || !isConnected ? (
                                <Button variant="ghost" size="xs" onClick={onConnect}>
                                  Connect Wallet
                                </Button>
                              ) : chainId !== UNICHAIN ? (
                                <Button variant="ghost" size="xs" onClick={() => switchChain({ chainId: UNICHAIN })}>
                                  Switch to Unichain
                                </Button>
                              ) : (
                                <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  <span className="text-[10px] font-bold tracking-wider text-fg-3 uppercase">Demo taker</span>
                                  {half > 0n ? (
                                    <Button
                                      variant="subtle"
                                      size="xs"
                                      disabled={tradeBusy}
                                      title="Demo taker action: fills this bid on DemoVenue (Unichain Sepolia) from your wallet. Not a real market fill."
                                      onClick={() =>
                                        sendTradeTx(
                                          'fill',
                                          () =>
                                            tradeWrite.writeContract({
                                              address: ADDRESS.venue,
                                              abi: venueAbi,
                                              functionName: 'fill',
                                              args: [BigInt(o.orderId), half],
                                              chainId: UNICHAIN,
                                            }),
                                          { orderId: o.orderId, qty: half.toString(), baselineFilled: o.filled },
                                        )
                                      }
                                    >
                                      Fill 50% ({half.toString()})
                                    </Button>
                                  ) : null}
                                  <Button
                                    variant="buy"
                                    size="xs"
                                    disabled={tradeBusy}
                                    title="Demo taker action: fills this bid on DemoVenue (Unichain Sepolia) from your wallet. Not a real market fill."
                                    onClick={() =>
                                      sendTradeTx(
                                        'fill',
                                        () =>
                                          tradeWrite.writeContract({
                                            address: ADDRESS.venue,
                                            abi: venueAbi,
                                            functionName: 'fill',
                                            args: [BigInt(o.orderId), rem],
                                            chainId: UNICHAIN,
                                          }),
                                        { orderId: o.orderId, qty: rem.toString(), baselineFilled: o.filled },
                                      )
                                    }
                                  >
                                    Fill All ({rem.toString()})
                                  </Button>
                                  {isOperator ? (
                                    <Button
                                      variant="ghost"
                                      size="xs"
                                      disabled={tradeBusy}
                                      onClick={() =>
                                        sendTradeTx(
                                          'cancel',
                                          () =>
                                            tradeWrite.writeContract({
                                              address: ADDRESS.guard,
                                              abi: guardAbi,
                                              functionName: 'cancelBid',
                                              args: [BigInt(o.orderId)],
                                              chainId: UNICHAIN,
                                            }),
                                          { orderId: o.orderId },
                                        )
                                      }
                                    >
                                      Cancel
                                    </Button>
                                  ) : null}
                                  {isOwner ? (
                                    <Button
                                      variant="danger"
                                      size="xs"
                                      disabled={tradeBusy}
                                      title="Simulate exchange side cancel (triggers Reactive onCancel callback)"
                                      onClick={() =>
                                        sendTradeTx(
                                          'venueCancel',
                                          () =>
                                            tradeWrite.writeContract({
                                              address: ADDRESS.venue,
                                              abi: venueAbi,
                                              functionName: 'venueCancel',
                                              args: [BigInt(o.orderId)],
                                              chainId: UNICHAIN,
                                            }),
                                          { orderId: o.orderId, baselineFilled: o.filled },
                                        )
                                      }
                                    >
                                      Venue Cancel
                                    </Button>
                                  ) : null}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )
              ) : null}

              {/* TAB 2: Guard Decisions */}
              {bottomTab === 'decisions' ? (
                decisionsApi.isLoading ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-9" />
                    ))}
                  </div>
                ) : down(decisionsApi) ? (
                  <Empty
                    title="Decision audit log unavailable"
                    action={
                      <Button variant="ghost" size="xs" onClick={() => decisionsApi.refetch()}>
                        Retry
                      </Button>
                    }
                  >
                    <IndexerDown dev={<>Run <code className="rounded bg-void px-1.5 py-0.5 font-mono text-accent">npm run indexer</code> to inspect historical ExposureGuard math snapshots.</>} />
                  </Empty>
                ) : filteredDecisions.length === 0 ? (
                  <Empty title="No matching guard decisions">
                    No {decisionFilter !== 'all' ? `${decisionFilter} ` : ''}events recorded for {market.symbol} yet.
                  </Empty>
                ) : (
                  <table className="w-full min-w-[680px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line bg-void/25 text-left text-[10px] font-semibold tracking-wider text-fg-3 uppercase">
                        <th className="w-8 px-2 py-2.5" />
                        <th className="px-3 py-2.5">Time</th>
                        <th className="px-3 py-2.5">Verdict</th>
                        <th className="px-3 py-2.5">Actor</th>
                        <th className="px-3 py-2.5">Onchain Outcome</th>
                        <th className="px-4 py-2.5 text-right">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                      {filteredDecisions.map((d) => {
                        const isOpen = expandedDecision === d.id;
                        return (
                          <Fragment key={d.id}>
                            <tr
                              onClick={() => setExpandedDecision(isOpen ? null : d.id)}
                              className="cursor-pointer transition-colors hover:bg-raised/50"
                            >
                              <td className="px-2 py-2.5 text-center text-fg-3">
                                {isOpen ? <CaretDown size={12} /> : <CaretRight size={12} />}
                              </td>
                              <td className="num px-3 py-2.5 text-fg-3">{clock(d.timestamp)}</td>
                              <td className="px-3 py-2.5">
                                <DecisionTag type={d.type} />
                              </td>
                              <td className="px-3 py-2.5 font-medium text-fg-2">
                                {d.strategy ? STRATEGY_LABEL[d.strategy] : 'Risk Guard'}
                              </td>
                              <td className="px-3 py-2.5 text-fg">{d.sentence}</td>
                              <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <TxLink chainId={UNICHAIN} hash={d.txHash} />
                              </td>
                            </tr>
                            {isOpen ? (
                              <tr className="bg-void/65">
                                <td colSpan={6} className="px-6 py-3 text-[11.5px] text-fg-2">
                                  <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 rounded-lg border border-line bg-raised/50 px-3.5 py-2">
                                    <span className="label text-accent">Block Math Snapshot</span>
                                    <span>
                                      Cap <strong className="num text-fg">{d.snapshot.limit}</strong>
                                    </span>
                                    <span>
                                      Filled <strong className="num text-bid-fg">{d.snapshot.filled}</strong>
                                    </span>
                                    <span>
                                      Open <strong className="num text-accent">{d.snapshot.open}</strong>
                                    </span>
                                    {d.snapshot.remainingBefore !== null ? (
                                      <span>
                                        Room Before <strong className="num text-fg">{d.snapshot.remainingBefore}</strong>
                                      </span>
                                    ) : null}
                                    {d.requested ? (
                                      <span>
                                        Requested <strong className="num text-fg">{d.requested}</strong>
                                      </span>
                                    ) : null}
                                    {d.accepted ? (
                                      <span>
                                        Accepted <strong className="num text-bid-fg">{d.accepted}</strong>
                                      </span>
                                    ) : null}
                                  </div>
                                </td>
                              </tr>
                            ) : null}
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                )
              ) : null}

              {/* TAB 3: Order History */}
              {bottomTab === 'history' ? (
                allOrders.isLoading ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-9" />
                    ))}
                  </div>
                ) : down(allOrders) ? (
                  <Empty
                    title="Order history unavailable"
                    action={
                      <Button variant="ghost" size="xs" onClick={() => allOrders.refetch()}>
                        Retry
                      </Button>
                    }
                  >
                    <IndexerDown dev={<>Start <code className="rounded bg-void px-1.5 py-0.5 font-mono text-accent">npm run indexer</code> to view historical orders.</>} />
                  </Empty>
                ) : !allOrders.data || allOrders.data.items.length === 0 ? (
                  <Empty title={`No historical orders on ${market.symbol}`}>
                    Orders placed through ExposureGuard will be recorded here with full requested vs accepted sizing.
                  </Empty>
                ) : (
                  <table className="w-full min-w-[680px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line bg-void/25 text-left text-[10px] font-semibold tracking-wider text-fg-3 uppercase">
                        <th className="px-4 py-2.5">Order</th>
                        <th className="px-3 py-2.5">Strategy</th>
                        <th className="px-3 py-2.5 text-right">Price</th>
                        <th className="px-3 py-2.5 text-right">Requested</th>
                        <th className="px-3 py-2.5 text-right">Filled / Accepted</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                      {allOrders.data.items.map((o) => (
                        <tr key={o.orderId} className="transition-colors hover:bg-raised/50">
                          <td className="px-4 py-2.5">
                            <span className="num font-semibold text-fg">#{o.orderId}</span>
                            <span className="num ml-2 text-[11px] text-fg-3">{clock(o.placedTs)}</span>
                          </td>
                          <td className="px-3 py-2.5 text-fg-2">{STRATEGY_LABEL[o.strategy]}</td>
                          <td className="num px-3 py-2.5 text-right text-fg">${Number(o.price).toLocaleString('en-US')}</td>
                          <td className="num px-3 py-2.5 text-right text-fg-3">{o.requested}</td>
                          <td className="num px-3 py-2.5 text-right">
                            <span className="text-fg">{o.filled}</span>
                            <span className="text-fg-3"> / {o.accepted}</span>
                          </td>
                          <td className="px-3 py-2.5">
                            <Tag tone={o.status === 'live' ? 'accent' : o.status === 'filled' ? 'bid' : 'neutral'}>{o.status}</Tag>
                            {o.releaseReason ? (
                              <span className="ml-1.5 text-[11px] text-fg-3">{o.releaseReason.replace('_', ' ')}</span>
                            ) : null}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            <TxLink chainId={UNICHAIN} hash={o.placedTx} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : null}

              {/* TAB 4: Cross Chain Proofs */}
              {bottomTab === 'loops' ? (
                loopsApi.isLoading ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-9" />
                    ))}
                  </div>
                ) : displayLoops.length === 0 ? (
                  <Empty title={`No cross chain loops for ${market.symbol} yet`}>
                    Update a cap on Base or fill an order on Unichain to generate a verified 3 hop Reactive proof.
                  </Empty>
                ) : (
                  <div>
                    {usingSnapshotLoops ? (
                      <div className="flex items-center justify-between gap-2 border-b border-line bg-raised/35 px-4 py-1.5 text-[11px] text-fg-3">
                        <span>Showing verified testnet snapshot from LOOP.md (real Base · Lasna · Unichain txs). Start indexer for live stream.</span>
                        <Button variant="quiet" size="xs" onClick={() => loopsApi.refetch()}>
                          Retry Indexer
                        </Button>
                      </div>
                    ) : null}
                    <table className="w-full min-w-[700px] text-[12px]">
                      <thead>
                        <tr className="border-b border-line bg-void/25 text-left text-[10px] font-semibold tracking-wider text-fg-3 uppercase">
                          <th className="px-4 py-2.5">Time</th>
                          <th className="px-3 py-2.5">Path</th>
                          <th className="px-3 py-2.5">Status</th>
                          <th className="px-3 py-2.5">1. Origin Tx</th>
                          <th className="px-3 py-2.5">2. Reactive Lasna</th>
                          <th className="px-3 py-2.5">3. Callback Tx</th>
                          <th className="px-4 py-2.5 text-right">Latency</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line-subtle">
                        {displayLoops.map((l) => (
                          <tr key={l.id} className="transition-colors hover:bg-raised/50">
                            <td className="num px-4 py-2.5 text-fg-3">{clock(l.origin.timestamp)}</td>
                            <td className="px-3 py-2.5">
                              <Tag tone={l.kind === 'limit' ? 'accent' : l.kind === 'fill' ? 'bid' : 'neutral'}>{l.kind}</Tag>
                            </td>
                            <td className="px-3 py-2.5">
                              <Tag tone={l.status === 'complete' ? 'bid' : l.status === 'pending' ? 'warn' : 'ask'}>{l.status}</Tag>
                            </td>
                            <td className="px-3 py-2.5">
                              <TxLink chainId={l.origin.chainId} hash={l.origin.txHash} tag />
                            </td>
                            <td className="px-3 py-2.5">
                              {l.reactive ? <TxLink chainId={l.reactive.chainId} hash={l.reactive.txHash} /> : <span className="text-fg-3">pending</span>}
                            </td>
                            <td className="px-3 py-2.5">
                              {l.callback ? <TxLink chainId={l.callback.chainId} hash={l.callback.txHash} tag /> : <span className="text-warn">syncing…</span>}
                            </td>
                            <td className="num px-4 py-2.5 text-right font-semibold text-bid-fg">
                              {l.latencySec !== null ? `${l.latencySec} s` : <span className="text-fg-3">pending</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : null}

              {/* TAB 5: Cap History */}
              {bottomTab === 'caps' ? (
                limitsApi.isLoading ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => (
                      <Skeleton key={i} className="h-9" />
                    ))}
                  </div>
                ) : down(limitsApi) ? (
                  <Empty
                    title="Cap history unavailable"
                    action={
                      <Button variant="ghost" size="xs" onClick={() => limitsApi.refetch()}>
                        Retry
                      </Button>
                    }
                  >
                    <IndexerDown dev={<>Start <code className="rounded bg-void px-1.5 py-0.5 font-mono text-accent">npm run indexer</code> to inspect Base Sepolia limit updates.</>} />
                  </Empty>
                ) : !limitsApi.data || limitsApi.data.items.length === 0 ? (
                  <Empty title={`No cap updates recorded for ${market.symbol}`}>
                    Switch the right ticket to Risk Cap (Base) to publish your first shared exposure limit.
                  </Empty>
                ) : (
                  <table className="w-full min-w-[680px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line bg-void/25 text-left text-[10px] font-semibold tracking-wider text-fg-3 uppercase">
                        <th className="px-4 py-2.5">Time</th>
                        <th className="px-3 py-2.5 text-right">Max Cap</th>
                        <th className="px-3 py-2.5 text-right">Nonce</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Sync Speed</th>
                        <th className="px-3 py-2.5">Base Origin</th>
                        <th className="px-4 py-2.5 text-right">Unichain Callback</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line-subtle">
                      {limitsApi.data.items.map((r) => (
                        <tr key={r.nonce} className="transition-colors hover:bg-raised/50">
                          <td className="num px-4 py-2.5 text-fg-3">{clock(r.originTs)}</td>
                          <td className="num px-3 py-2.5 text-right font-bold text-fg">{r.maxLong}</td>
                          <td className="num px-3 py-2.5 text-right text-fg-3">#{r.nonce}</td>
                          <td className="px-3 py-2.5">
                            <Tag tone={r.status === 'applied' ? 'bid' : r.status === 'pending' ? 'warn' : 'neutral'}>{r.status}</Tag>
                          </td>
                          <td className="num px-3 py-2.5 text-right text-bid-fg">
                            {r.latencySec !== null ? `${r.latencySec} s` : 'pending'}
                          </td>
                          <td className="px-3 py-2.5">
                            <TxLink chainId={BASE} hash={r.originTx} />
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {r.appliedTx ? <TxLink chainId={UNICHAIN} hash={r.appliedTx} /> : <span className="text-fg-3">{r.status}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : null}
              {/* TAB 6: Nansen Smart Money (Credit-Saver 15m Cache · BTC / ETH / SOL) */}
              {bottomTab === 'smart' ? (
                nansenQuery.isLoading ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2, 3].map((i) => (
                      <Skeleton key={i} className="h-9" />
                    ))}
                  </div>
                ) : nansenQuery.data && !nansenQuery.data.configured ? (
                  <Empty title="Nansen Smart Money key not configured">
                    Add <code className="rounded bg-void px-1.5 py-0.5 font-mono text-accent">NANSEN_API_KEY</code> to{' '}
                    <code className="font-mono">.env</code> to stream Hyperliquid Smart Money signals for BTC, ETH, and SOL.
                  </Empty>
                ) : !nansenQuery.data || nansenQuery.data.error || !nansenQuery.data.summary ? (
                  <Empty
                    title="Unable to load Nansen Smart Money feed"
                    action={
                      <Button variant="ghost" size="xs" onClick={() => nansenQuery.refetch()}>
                        Retry
                      </Button>
                    }
                  >
                    {nansenQuery.data?.error ?? nansenQuery.error?.message ?? 'Check your Nansen API key or credit balance.'}
                  </Empty>
                ) : (
                  <div className="flex flex-col">
                    {/* Flat Smart Money Bias & Actionable Signal Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-raised/30 px-4 py-3">
                      <div className="flex flex-wrap items-center gap-4">
                        <div>
                          <span className="label block">Nansen Bias · {market.base}</span>
                          <div className="mt-0.5 flex items-center gap-2">
                            <Tag
                              tone={
                                nansenQuery.data.summary.bias === 'BULLISH'
                                  ? 'bid'
                                  : nansenQuery.data.summary.bias === 'BEARISH'
                                    ? 'ask'
                                    : 'neutral'
                              }
                            >
                              {nansenQuery.data.summary.bias}
                            </Tag>
                            <span className="num text-[12px] font-bold text-fg">
                              {nansenQuery.data.summary.longPct}% Buy / {100 - nansenQuery.data.summary.longPct}% Sell
                            </span>
                          </div>
                        </div>

                        <span className="hidden h-7 w-px bg-line sm:block" aria-hidden />

                        <div className="num text-[12px]">
                          <span className="label block">Net Flow</span>
                          <strong
                            className={
                              nansenQuery.data.summary.netFlowUsd >= 0 ? 'text-bid-fg' : 'text-ask-fg'
                            }
                          >
                            {nansenQuery.data.summary.netFlowUsd >= 0 ? '+' : '−'}$
                            {Math.round(Math.abs(nansenQuery.data.summary.netFlowUsd)).toLocaleString('en-US')}
                          </strong>
                        </div>

                        <div className="num text-[12px]">
                          <span className="label block">Smart Wallets</span>
                          <strong className="text-fg">
                            {nansenQuery.data.summary.uniqueTraders} ({nansenQuery.data.summary.totalTrades} fills)
                          </strong>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {nansenQuery.data.recommendation?.mode === 'agentic' ? (
                          <Button
                            variant="buy"
                            size="xs"
                            onClick={() => {
                              setStrategy('agentic');
                              setQtyInput('20');
                              setRailMode('trade');
                              toast(`Loaded Nansen Bullish signal into Agentic AI ticket (${market.symbol}).`);
                            }}
                          >
                            <Robot size={13} aria-hidden />
                            Follow with Agentic
                          </Button>
                        ) : nansenQuery.data.recommendation?.mode === 'cap' ? (
                          <Button
                            variant="danger"
                            size="xs"
                            onClick={() => {
                              setRailMode('cap');
                              toast(`Switched to Risk Cap (Base) to tighten ${market.symbol} exposure.`);
                            }}
                          >
                            <SlidersHorizontal size={13} aria-hidden />
                            Tighten Cap on Base
                          </Button>
                        ) : (
                          <Button variant="subtle" size="xs" onClick={() => setRailMode('delta')}>
                            <Waves size={13} className="text-accent" aria-hidden />
                            Open Delta Hedge
                          </Button>
                        )}

                        <Button
                          variant="quiet"
                          size="xs"
                          title="Manual refresh (60s cooldown · 15 min disk cache saves Nansen credits)"
                          onClick={() => {
                            nansenForceCoin.current = market.base;
                            setNansenForceTick((n) => n + 1);
                          }}
                        >
                          <ArrowsClockwise size={12} aria-hidden />
                          Refresh
                        </Button>
                      </div>
                    </div>

                    {/* Signal Explanation & Credit-Saver Indicator */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-void/35 px-4 py-1.5 text-[11px] text-fg-3">
                      <span>{nansenQuery.data.recommendation?.detail}</span>
                      <span className="num shrink-0">
                        {nansenQuery.data.cached ? 'Disk Cache' : 'Fresh Call'} ·{' '}
                        {nansenQuery.data.fetchedAt ? clock(Math.floor(nansenQuery.data.fetchedAt / 1000)) : 'n/a'} ·{' '}
                        {Math.round((nansenQuery.data.ttlSec ?? 900) / 60)}m TTL
                      </span>
                    </div>

                    {/* Live Smart Money Trades Table */}
                    {(nansenQuery.data.trades?.length ?? 0) === 0 ? (
                      <Empty title={`No recent Smart Money whale fills on ${market.base}`}>
                        No Nansen Hyperliquid Smart Money trades ≥ $2,500 found for {market.base} in this window.
                      </Empty>
                    ) : (
                      <table className="w-full min-w-[680px] text-[12px]">
                        <thead>
                          <tr className="border-b border-line bg-void/25 text-left text-[10px] font-semibold tracking-wider text-fg-3 uppercase">
                            <th className="px-4 py-2.5">Time</th>
                            <th className="px-3 py-2.5">Smart Money Trader</th>
                            <th className="px-3 py-2.5">Side</th>
                            <th className="px-3 py-2.5">Action</th>
                            <th className="px-3 py-2.5 text-right">Price</th>
                            <th className="px-3 py-2.5 text-right">Size ({market.base})</th>
                            <th className="px-4 py-2.5 text-right">Notional USD</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line-subtle">
                          {nansenQuery.data.trades!.map((tr, idx) => (
                            <tr key={`${tr.txHash}-${idx}`} className="transition-colors hover:bg-raised/50">
                              <td className="num px-4 py-2.5 text-fg-3">{clock(tr.timestamp)}</td>
                              <td className="px-3 py-2.5 font-medium text-fg">
                                <span className="block max-w-[240px] truncate">{tr.label}</span>
                              </td>
                              <td className="px-3 py-2.5">
                                <Tag tone={tr.side === 'Long' ? 'bid' : 'ask'}>{tr.side}</Tag>
                              </td>
                              <td className="px-3 py-2.5 text-fg-2">
                                {tr.action} <span className="text-fg-3">· {tr.type}</span>
                              </td>
                              <td className="num px-3 py-2.5 text-right text-fg">
                                ${tr.priceUsd.toLocaleString('en-US', { maximumFractionDigits: 2 })}
                              </td>
                              <td className="num px-3 py-2.5 text-right text-fg-2">
                                {tr.amount.toLocaleString('en-US', { maximumFractionDigits: 4 })}
                              </td>
                              <td className="num px-4 py-2.5 text-right font-bold text-fg">
                                ${Math.round(tr.valueUsd).toLocaleString('en-US')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>
                )
              ) : null}
            </div>
          </section>
        </div>

        {/* RIGHT STICKY FLAT EXECUTION, DELTA HEDGE & RISK CAP TICKET */}
        <aside className="panel overflow-hidden lg:sticky lg:top-[116px]">
          {/* Clean Flat 3-Mode Tab Bar (Zero nested pill boxes) */}
          <div role="tablist" aria-label="Action ticket mode" className="grid grid-cols-3 border-b border-line bg-raised/35">
            <button
              type="button"
              role="tab"
              aria-selected={railMode === 'trade'}
              onClick={() => setRailMode('trade')}
              className={cx(
                'relative flex flex-col items-center justify-center py-2.5 text-center transition-colors',
                railMode === 'trade' ? 'bg-canvas text-bid-fg' : 'text-fg-3 hover:text-fg',
              )}
            >
              {railMode === 'trade' ? <span className="absolute inset-x-0 bottom-0 h-[2px] bg-bid" aria-hidden /> : null}
              <span className="text-[12.5px] font-bold">Bot Order</span>
              <span className="text-[10px] opacity-75">Unichain</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railMode === 'delta'}
              onClick={() => setRailMode('delta')}
              className={cx(
                'relative flex flex-col items-center justify-center border-x border-line py-2.5 text-center transition-colors',
                railMode === 'delta' ? 'bg-canvas text-accent' : 'text-fg-3 hover:text-fg',
              )}
            >
              {railMode === 'delta' ? <span className="absolute inset-x-0 bottom-0 h-[2px] bg-accent" aria-hidden /> : null}
              <span className="text-[12.5px] font-bold">Delta Hedge</span>
              <span className="text-[10px] opacity-75">Uniswap v4</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={railMode === 'cap'}
              onClick={() => setRailMode('cap')}
              className={cx(
                'relative flex flex-col items-center justify-center py-2.5 text-center transition-colors',
                railMode === 'cap' ? 'bg-canvas text-ask-fg' : 'text-fg-3 hover:text-fg',
              )}
            >
              {railMode === 'cap' ? <span className="absolute inset-x-0 bottom-0 h-[2px] bg-cap-line" aria-hidden /> : null}
              <span className="text-[12.5px] font-bold">Risk Cap</span>
              <span className="text-[10px] opacity-75">Base</span>
            </button>
          </div>

          {railMode === 'trade' ? (
            <div className="flex flex-col gap-4 p-4">
              {/* Compact Flat Strategy Selector */}
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11.5px] font-semibold text-fg-2">Bot Strategy</span>
                  <span className="text-[11px] text-fg-3">{STRATEGY_INFO[strategy].desc}</span>
                </div>
                <div role="tablist" aria-label="Strategy" className="grid grid-cols-3 gap-1 rounded-lg bg-raised/70 p-1">
                  {(Object.keys(STRATEGY_INFO) as StrategyKey[]).map((k) => {
                    const active = strategy === k;
                    const Icon = STRATEGY_INFO[k].icon;
                    return (
                      <button
                        key={k}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setStrategy(k);
                          setQtyInput(STRATEGY_INFO[k].defaultQty);
                        }}
                        className={cx(
                          'flex items-center justify-center gap-1.5 rounded-md py-1.5 text-[12px] font-bold transition-colors',
                          active ? 'bg-canvas text-fg shadow-xs' : 'text-fg-3 hover:text-fg',
                        )}
                      >
                        <Icon size={13} className={active ? 'text-accent' : 'text-fg-3'} aria-hidden />
                        {STRATEGY_INFO[k].short}
                      </button>
                    );
                  })}
                </div>
              </div>

                <form
                  className="flex flex-col gap-3.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!tradeBtn.disabled) tradeBtn.onClick?.();
                  }}
                >
                  {/* Limit Price Input + Quick Offset Chips */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="term-price" className="text-[11.5px] font-semibold text-fg-2">
                        Limit Price
                      </label>
                      {markPrice > 0 ? (
                        <div className="flex items-center gap-1 text-[10.5px]">
                          <button
                            type="button"
                            onClick={() => {
                              priceDirty.current = true;
                              setPriceInput(String(Math.max(1, Math.round(markPrice * 0.99))));
                            }}
                            className="rounded bg-raised px-1.5 py-0.5 font-medium text-fg-3 transition-colors hover:bg-raised-2 hover:text-fg"
                          >
                            −1%
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              priceDirty.current = true;
                              setPriceInput(String(Math.max(1, Math.round(markPrice))));
                            }}
                            className="rounded bg-accent/12 px-1.5 py-0.5 font-semibold text-accent transition-colors hover:bg-accent/20"
                          >
                            Mark ${Math.round(markPrice).toLocaleString('en-US')}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              priceDirty.current = true;
                              setPriceInput(String(Math.max(1, Math.round(markPrice * 1.01))));
                            }}
                            className="rounded bg-raised px-1.5 py-0.5 font-medium text-fg-3 transition-colors hover:bg-raised-2 hover:text-fg"
                          >
                            +1%
                          </button>
                        </div>
                      ) : null}
                    </div>
                    <div className="relative">
                      <input
                        id="term-price"
                        inputMode="numeric"
                        autoComplete="off"
                        value={priceInput}
                        onChange={(e) => {
                          priceDirty.current = true;
                          setPriceInput(e.target.value.trim());
                        }}
                        className={cx(INPUT, 'num pr-13 text-right text-[15px] font-bold')}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[10.5px] font-semibold tracking-wider text-fg-3">
                        USD
                      </span>
                    </div>
                    {priceInput !== '' && !validPrice ? (
                      <p className="text-[11px] text-ask-fg">Enter a positive whole USD price.</p>
                    ) : null}
                  </div>

                  {/* Order Quantity Input + Room Presets */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between">
                      <label htmlFor="term-qty" className="text-[11.5px] font-semibold text-fg-2">
                        Order Size
                      </label>
                      <span className="num text-[11px] text-fg-3">
                        Shared Room: <strong className="text-fg">{ready ? room.toString() : '…'}</strong>
                      </span>
                    </div>
                    <div className="relative">
                      <input
                        id="term-qty"
                        inputMode="numeric"
                        autoComplete="off"
                        value={qtyInput}
                        onChange={(e) => setQtyInput(e.target.value.trim())}
                        className={cx(INPUT, 'num pr-13 text-right text-[15px] font-bold')}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[10.5px] font-semibold tracking-wider text-fg-3">
                        QTY
                      </span>
                    </div>
                    {qtyInput !== '' && !validQty ? (
                      <p className="text-[11px] text-ask-fg">Enter a positive whole contract quantity.</p>
                    ) : null}

                    <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                      {ready && room > 0n ? (
                        <>
                          <Button variant="subtle" size="xs" onClick={() => setQtyInput((room / 4n || 1n).toString())}>
                            25%
                          </Button>
                          <Button variant="subtle" size="xs" onClick={() => setQtyInput((room / 2n || 1n).toString())}>
                            50%
                          </Button>
                          <Button variant="subtle" size="xs" onClick={() => setQtyInput(room.toString())}>
                            Max ({room.toString()})
                          </Button>
                          <Button
                            variant="ghost"
                            size="xs"
                            className="border-accent/45 bg-accent/10 text-accent"
                            title="Set size +15 above room to test ExposureGuard auto trimming"
                            onClick={() => setQtyInput((room + 15n).toString())}
                          >
                            <Lightning size={11} weight="fill" aria-hidden />
                            Trim
                          </Button>
                        </>
                      ) : (
                        ['10', '25', '50', '100'].map((v) => (
                          <Button key={v} variant="subtle" size="xs" onClick={() => setQtyInput(v)}>
                            {v}
                          </Button>
                        ))
                      )}
                    </div>

                    {notionalUsd !== null ? (
                      <div className="flex items-center justify-between px-0.5 pt-0.5 text-[11px] text-fg-3">
                        <span>Est. Order Value</span>
                        <span className="num font-medium text-fg-2">${notionalUsd.toLocaleString('en-US')}</span>
                      </div>
                    ) : null}
                  </div>

                  {/* Flat Left-Bar Guard Verdict (zero nested card clutter) */}
                  {verdict ? (
                    <div
                      className={cx(
                        'border-l-2 py-1 pl-3',
                        verdict.tone === 'bid' && 'border-bid',
                        verdict.tone === 'accent' && 'border-accent',
                        verdict.tone === 'warn' && 'border-warn',
                        verdict.tone === 'ask' && 'border-ask',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={cx(
                            'inline-flex items-center gap-1.5 text-[12px] font-bold',
                            verdict.tone === 'bid' && 'text-bid-fg',
                            verdict.tone === 'accent' && 'text-accent',
                            verdict.tone === 'warn' && 'text-warn',
                            verdict.tone === 'ask' && 'text-ask-fg',
                          )}
                        >
                          {verdict.tone === 'ask' || verdict.tone === 'warn' ? (
                            <WarningCircle size={14} weight="fill" aria-hidden />
                          ) : (
                            <CheckCircle size={14} weight="fill" aria-hidden />
                          )}
                          {verdict.title}
                        </span>
                        <span className="num text-[11px] font-medium text-fg-3">
                          Room after: <strong className="text-fg-2">{verdict.roomAfter.toString()}</strong>
                        </span>
                      </div>
                      <p className="mt-0.5 text-[11.5px] leading-snug text-fg-3">{verdict.detail}</p>
                    </div>
                  ) : null}

                  <Button
                    type="submit"
                    variant={tradeBtn.isBuy ? 'buy' : 'primary'}
                    size="lg"
                    disabled={tradeBtn.disabled}
                    className="w-full"
                  >
                    {tradeBtn.label}
                  </Button>

                  {/* Friendly Demo Wallet Role Explainer if connected as Guest/Viewer */}
                  {mounted && isConnected && chainId === UNICHAIN && !isOperator ? (
                    <div className="rounded-xl border border-warn/35 bg-warn/8 p-3 text-[11.5px] leading-relaxed text-fg-2">
                      <div className="flex items-center gap-1.5 font-semibold text-warn">
                        <Info size={14} aria-hidden />
                        Viewer Wallet Connected
                      </div>
                      <p className="mt-1 text-fg-3">
                        Onchain bids require the authorized Owner (<span className="font-mono text-fg-2">{short(TRADER)}</span>
                        <CopyButton value={TRADER} label="Copy owner address" />) or Operator wallet. Pretrade guard simulation above remains interactive.
                      </p>
                    </div>
                  ) : null}

                  {LOCAL ? (
                    <p className="text-[10.5px] text-fg-3">
                      Local Unichain Anvil <span className="font-mono">127.0.0.1:8546</span>
                    </p>
                  ) : null}
                </form>
              </div>
            ) : railMode === 'delta' ? (
              /* RAIL MODE 2: Uniswap v4 Delta Neutral Hedge Sync */
              <div className="flex flex-col gap-4 p-4">
                <div className="flex items-center justify-between border-b border-line pb-3">
                  <div>
                    <span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-fg">
                      <Waves size={14} className="text-accent" aria-hidden />
                      Uniswap v4 LP Hedge
                    </span>
                    <span className="block text-[11px] text-fg-3">
                      PoolManager <span className="font-mono">{short(UNISWAP_V4.unichainPoolManager)}</span>
                    </span>
                  </div>
                  <Tag tone="bid">Δ = 0.000</Tag>
                </div>

                {/* LP Capital */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-semibold text-fg-2">Uniswap v4 LP Capital</span>
                    <span className="num font-bold text-fg">${deltaCapital.toLocaleString('en-US')}</span>
                  </div>
                  <div className="grid grid-cols-4 gap-1">
                    {[25_000, 50_000, 100_000, 250_000].map((v) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => setDeltaCapital(v)}
                        className={cx(
                          'num rounded-md py-1 text-[11px] font-bold transition-colors',
                          deltaCapital === v ? 'bg-raised-3 text-fg' : 'bg-raised/60 text-fg-3 hover:text-fg',
                        )}
                      >
                        ${v / 1000}k
                      </button>
                    ))}
                  </div>
                </div>

                {/* Concentrated Range Slider (live plotted on TradingView chart!) */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11.5px]">
                    <span className="font-semibold text-fg-2">LP Range (plotted on chart)</span>
                    <span className="num font-bold text-accent">±{deltaRangePct}%</span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={25}
                    step={1}
                    value={deltaRangePct}
                    aria-label="Uniswap v4 LP range width"
                    onChange={(e) => setDeltaRangePct(Number(e.target.value))}
                    className="pro-slider"
                  />
                  <div className="num flex items-center justify-between text-[11px] text-fg-3">
                    <span>Pa ${Math.round(deltaSnap.lowerPrice).toLocaleString('en-US')}</span>
                    <span>Pb ${Math.round(deltaSnap.upperPrice).toLocaleString('en-US')}</span>
                  </div>
                </div>

                {/* Live Delta Summary Rows */}
                <dl className="divide-y divide-line-subtle border-y border-line text-[12px]">
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-fg-3">LP Spot Exposure</dt>
                    <dd className="num font-bold text-fg">
                      +{deltaSnap.currentSpotQty.toFixed(3)} {market.base}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-fg-3">Required Perp Short Hedge</dt>
                    <dd className="num font-bold text-bid-fg">
                      −{deltaSnap.targetShortHedgeQty.toFixed(3)} {market.base}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-fg-3">Est. Delta Neutral APY</dt>
                    <dd className="num font-bold text-accent">+{deltaSnap.netApyPct.toFixed(1)}%</dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-fg-3">Reactive Rebalance Speed</dt>
                    <dd className="num font-bold text-fg">~2.0 s · Zero Keeper</dd>
                  </div>
                </dl>

                <div className="border-l-2 border-accent py-1 pl-3 text-[11.5px] text-fg-3">
                  <strong className="block text-fg">Autonomous Uniswap v4 Callback</strong>
                  When <code className="font-mono text-fg-2">PoolManager.Swap</code> moves LP delta past the drift band,{' '}
                  <code className="font-mono text-fg-2">DeltaNeutralVault</code> resizes the {market.base}-PERP short to the
                  new LP delta. The hedge is a short, so it never uses the long cap; Bot Orders above are long only.
                </div>

                <Link
                  href="/delta"
                  className="inline-flex items-center justify-center gap-1.5 text-[12px] font-bold text-accent hover:underline"
                >
                  Open Delta Neutral Simulator
                  <ArrowRight size={13} aria-hidden />
                </Link>
              </div>
            ) : (
              /* RAIL MODE 3: Set Max Cap on Base Sepolia + 3 Hop Tracker */
              <div className="flex flex-col gap-4 p-4">
                {/* Flat Active vs Proposed Cap Strip */}
                <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
                  <div className="flex items-center gap-2.5">
                    <AssetBadge symbol={market.symbol} size="sm" />
                    <div>
                      <span className="block text-[9.5px] font-semibold tracking-wider text-fg-3 uppercase">
                        Enforced Max Cap
                      </span>
                      <div className="flex items-baseline gap-1.5">
                        <Num value={ready ? limit.toString() : '…'} className="text-[20px] font-bold text-fg" />
                        {nextCap !== null && capDelta !== null && capDelta !== 0n ? (
                          <>
                            <ArrowRight size={13} className="text-fg-3" aria-hidden />
                            <Num value={nextCap.toString()} className="text-[20px] font-bold text-accent" />
                            <Tag tone={capDelta > 0n ? 'bid' : 'warn'}>
                              {capDelta > 0n ? `+${capDelta.toString()}` : capDelta.toString()}
                            </Tag>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </div>
                  {ready ? (
                    <LimitStatus status={limitStatus} seconds={limitStatus === 'pending' ? pendingFor : (latestLimit?.latencySec ?? 2)} />
                  ) : null}
                </div>

                <form
                  className="flex flex-col gap-3.5"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!capBtn.disabled) capBtn.onClick?.();
                  }}
                >
                  <Field
                    label="Target Shared Max Cap"
                    labelRight={<span className="text-[11px] text-fg-3">Base → Unichain (~2s)</span>}
                    htmlFor="term-cap"
                    error={capInput !== '' && !validCap ? 'Enter a whole number.' : null}
                  >
                    <div className="relative">
                      <input
                        id="term-cap"
                        inputMode="numeric"
                        autoComplete="off"
                        placeholder={ready ? limit.toString() : '100'}
                        value={capInput}
                        onChange={(e) => setCapInput(e.target.value.trim())}
                        className={cx(INPUT, 'num pr-13 text-right text-[15px] font-bold')}
                      />
                      <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[10.5px] font-semibold tracking-wider text-fg-3">
                        QTY
                      </span>
                    </div>
                  </Field>

                  {ready ? (
                    <div className="px-0.5 py-1">
                      <input
                        type="range"
                        aria-label="Target cap slider"
                        min={0}
                        max={sliderMax}
                        value={sliderVal}
                        onChange={(e) => setCapInput(e.target.value)}
                        className="pro-slider"
                      />
                    </div>
                  ) : null}

                  {ready ? (
                    <div className="flex flex-wrap gap-1.5">
                      <Button variant="subtle" size="xs" onClick={() => setCapInput('0')}>
                        0 (Freeze)
                      </Button>
                      {filled > 0n ? (
                        <Button variant="subtle" size="xs" onClick={() => setCapInput(filled.toString())}>
                          Filled ({filled.toString()})
                        </Button>
                      ) : null}
                      {open > 0n ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          className="border-accent/45 bg-accent/10 text-accent"
                          title="Lower cap below current open exposure to trigger Reactive auto cancellation"
                          onClick={() => setCapInput((filled + open / 2n).toString())}
                        >
                          <Lightning size={11} weight="fill" aria-hidden />
                          Test Auto Cancel
                        </Button>
                      ) : null}
                      {limit >= 20n ? (
                        <Button variant="subtle" size="xs" onClick={() => setCapInput((limit - 20n).toString())}>
                          −20
                        </Button>
                      ) : null}
                      <Button variant="subtle" size="xs" onClick={() => setCapInput((limit + 25n).toString())}>
                        +25
                      </Button>
                      <Button variant="subtle" size="xs" onClick={() => setCapInput((limit + 50n).toString())}>
                        +50
                      </Button>
                    </div>
                  ) : null}

                  {capPreview ? <Notice tone={capPreview.tone}>{capPreview.text}</Notice> : null}

                  <Button type="submit" size="lg" className="w-full" disabled={capBtn.disabled}>
                    {capBtn.label}
                  </Button>

                  {mounted && isConnected && chainId === BASE && !isOwner ? (
                    <div className="rounded-xl border border-warn/35 bg-warn/8 p-3 text-[11.5px] leading-relaxed text-fg-2">
                      <span className="font-semibold text-warn">Owner only governance:</span> Connect trader wallet (
                      <span className="font-mono">{short(TRADER)}</span>) to publish caps on Base Sepolia.
                    </div>
                  ) : null}
                </form>

                {/* Live 3 Hop Reactive Pipeline */}
                <div className="border-t border-line pt-3.5">
                  <div className="mb-3 flex items-center justify-between">
                    <span className="label">3 Hop Reactive Pipeline</span>
                    <Link href="/loop" className="text-[11px] font-semibold text-accent hover:underline">
                      Full Proof →
                    </Link>
                  </div>
                  <LoopStepper steps={[...capSteps]} />
                </div>
              </div>
            )}

            {/* Compact Guard Engine Status Footer */}
            <div className="flex items-center justify-between gap-2 border-t border-line bg-raised/45 px-4 py-2.5 text-[11.5px]">
              <span className="inline-flex items-center gap-1.5 text-fg-3">
                <ShieldCheck size={14} className={paused ? 'text-warn' : 'text-bid-fg'} aria-hidden />
                Guard: <strong className={paused ? 'text-warn' : 'text-bid-fg'}>{paused ? 'Paused' : 'Active'}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                {onUnichain && overLimitWithOpen ? (
                  <Button
                    variant="danger"
                    size="xs"
                    disabled={tradeBusy}
                    onClick={() =>
                      sendTradeTx('enforce', () =>
                        tradeWrite.writeContract({
                          address: ADDRESS.guard,
                          abi: guardAbi,
                          functionName: 'enforce',
                          args: [market.id],
                          chainId: UNICHAIN,
                        }),
                      )
                    }
                  >
                    <ShieldWarning size={12} aria-hidden />
                    Enforce
                  </Button>
                ) : null}
                {onUnichain && isOwner ? (
                  <Button
                    variant={paused ? 'primary' : 'subtle'}
                    size="xs"
                    disabled={tradeBusy}
                    onClick={() =>
                      sendTradeTx(
                        'pause',
                        () =>
                          tradeWrite.writeContract({
                            address: ADDRESS.guard,
                            abi: guardAbi,
                            functionName: paused ? 'unpause' : 'pause',
                            chainId: UNICHAIN,
                          }),
                        { nextPaused: !paused },
                      )
                    }
                  >
                    {paused ? <Play size={11} aria-hidden /> : <Pause size={11} aria-hidden />}
                    {paused ? 'Resume' : 'Pause'}
                  </Button>
                ) : (
                  <Link href="/loop" className="text-[11px] font-medium text-fg-2 transition-colors hover:text-accent">
                    3 Hop Audit →
                  </Link>
                )}
              </div>
            </div>
          </aside>
      </div>
    </div>
  );
}
