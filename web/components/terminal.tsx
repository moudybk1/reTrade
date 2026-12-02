'use client';

import {
  ArrowRight,
  CaretDown,
  CaretRight,
  CheckCircle,
  Pause,
  Play,
  Question,
  Robot,
  Scales,
  ShieldCheck,
  ShieldWarning,
  SlidersHorizontal,
  Timer,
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
  DecisionTag,
  Empty,
  ExposureBar,
  LimitStatus,
  LoopStepper,
  Num,
  TxLink,
  useToast,
} from '@/components/guard';
import { AssetBadge, useMarket } from '@/components/market';
import { OrderBookDeck } from '@/components/orderbook';
import { Button, Field, INPUT, Notice, Skeleton, Tag, cx } from '@/components/ui';
import { STRATEGY_LABEL, clock, useApi, useNow } from '@/lib/api';
import type { Decision, Exposure, LimitRow, Loop, MarketSummary, OrderRow, Page } from '@/lib/api';
import {
  ADDRESS,
  BASE,
  LASNA,
  LOCAL,
  OPERATOR,
  STRATEGY_ID,
  TRADER,
  UNICHAIN,
  guardAbi,
  registryAbi,
  venueAbi,
} from '@/lib/config';
import type { MarketSymbol } from '@/lib/config';

type StrategyKey = keyof typeof STRATEGY_ID;
type ActionKind = 'bid' | 'fill' | 'cancel' | 'venueCancel' | 'pause' | 'enforce';
type ChartMode = 'price' | 'depth' | 'exposure';
type RailMode = 'trade' | 'cap';
type BottomTab = 'open' | 'history' | 'decisions' | 'loops' | 'caps';
type DecisionFilter = 'all' | Decision['type'];

const STRATEGY_INFO: Record<StrategyKey, { label: string; short: string; desc: string; defaultQty: string; icon: typeof Scales }> = {
  mm: { label: 'Market Maker', short: 'MM', desc: 'Resting liquidity bids', defaultQty: '20', icon: Scales },
  twap: { label: 'TWAP', short: 'TWAP', desc: 'Time-sliced batches', defaultQty: '25', icon: Timer },
  agentic: { label: 'Agentic', short: 'Agentic', desc: 'Directional AI trades', defaultQty: '50', icon: Robot },
};

const DECISION_FILTERS: { id: DecisionFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'reserved', label: 'Accepted' },
  { id: 'trimmed', label: 'Trimmed' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'fill', label: 'Filled' },
  { id: 'released', label: 'Released' },
  { id: 'limit', label: 'Cap Set' },
];

const poll = { refetchInterval: 2000 };

export function TradingTerminal({ initialRail = 'trade' }: { initialRail?: RailMode }) {
  const toast = useToast();
  const now = useNow();
  const { market, setMarket } = useMarket();

  const [showGuide, setShowGuide] = useState(true);
  const [chartMode, setChartMode] = useState<ChartMode>('price');
  const [railMode, setRailMode] = useState<RailMode>(initialRail);
  const [bottomTab, setBottomTab] = useState<BottomTab>('open');
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>('all');
  const [expandedDecision, setExpandedDecision] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);
  const ordersSectionRef = useRef<HTMLElement>(null);

  // Live mark price for quick "Use Mark" button inside the order ticket
  const markQuery = useQuery<{ lastPrice: number }>({
    queryKey: ['candles', market.base, '15m'],
    refetchInterval: 15_000,
    queryFn: async () => {
      const res = await fetch(`/api/candles?coin=${market.base}&interval=15m`);
      if (!res.ok) throw new Error('ticker failed');
      return res.json();
    },
  });

  // Exact on-chain contract reads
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

  // Indexer endpoints for active market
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
  const [pendingOrders, setPendingOrders] = useState<Record<string, { label: string; baselineFilled: string }>>({});
  const priceDirty = useRef(false);
  const lastTradeError = useRef<Error | null>(null);
  const lastCapError = useRef<Error | null>(null);
  const lastTradeAction = useRef<{
    kind: ActionKind;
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

  // Auto-snap Limit Price to live Mark Price until the user manually edits it
  const liveMark = markQuery.data?.lastPrice ?? 0;
  useEffect(() => {
    if (liveMark > 0 && !priceDirty.current) {
      setPriceInput(String(Math.max(1, Math.round(liveMark))));
    }
  }, [liveMark, market.symbol]);

  // Surface wallet/RPC errors clearly (never fail silently)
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
        const live = items.find((o) => o.orderId === id);
        if (!live || live.filled !== prev[id].baselineFilled) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [liveOrders.data]);

  const [regMax, regNonce, regAt] = registry.data ?? [0n, 0n, 0n];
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
            toast(`Guard trimmed order #${orderId}: requested ${requested}, accepted ${accepted}.`);
          } else {
            toast(`Order #${orderId} placed for ${accepted} contracts on DemoVenue.`);
          }
        } else {
          toast('Guard rejected the bid (no room left or paused). Nothing reached DemoVenue.', 'warn');
        }
      } else if (act?.kind === 'fill') {
        if (act.orderId) {
          setPendingOrders((p) => ({
            ...p,
            [act.orderId!]: { label: 'Syncing fill…', baselineFilled: act.baselineFilled ?? '0' },
          }));
        }
        toast(`Filled ${act.qty} of order #${act.orderId}. Reactive settles onFill in ~2 s.`);
      } else if (act?.kind === 'cancel') {
        toast(`Cancelled order #${act.orderId}. Room released immediately.`);
      } else if (act?.kind === 'venueCancel') {
        if (act.orderId) {
          setPendingOrders((p) => ({
            ...p,
            [act.orderId!]: { label: 'Syncing cancel…', baselineFilled: act.baselineFilled ?? '0' },
          }));
        }
        toast(`Venue cancelled order #${act.orderId}. Reactive settles onCancel in ~2 s.`);
      } else if (act?.kind === 'pause') {
        toast(act.nextPaused ? 'ExposureGuard paused. New bids blocked.' : 'ExposureGuard resumed.');
      } else if (act?.kind === 'enforce') {
        toast('Enforce executed to cancel excess open bids.');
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
      toast(`Cap applied on Unichain Sepolia in ${Math.max(0, Math.floor(Date.now() / 1000) - pendingSince.current)} s.`);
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
          toast('No browser wallet found. Install MetaMask or another wallet extension.', 'warn');
        },
      },
    );
  }

  function sendTradeTx(
    kind: ActionKind,
    fn: () => void,
    meta?: { orderId?: string; qty?: string; baselineFilled?: string; nextPaused?: boolean },
  ) {
    lastTradeAction.current = { kind, ...meta };
    fn();
  }

  // ---- Order Ticket calculations ----
  const validPrice = /^[1-9]\d{0,18}$/.test(priceInput);
  const validQty = /^[1-9]\d{0,18}$/.test(qtyInput);
  const qty = validQty ? BigInt(qtyInput) : null;
  const price = validPrice ? BigInt(priceInput) : null;

  let verdict: { title: string; detail: string; tone: 'bid' | 'accent' | 'ask' | 'warn'; accepted: bigint; roomAfter: bigint } | null = null;
  if (ready && qty !== null) {
    if (paused) {
      verdict = { title: 'Will Reject · Paused', detail: 'Resume ExposureGuard to allow new buy orders.', tone: 'warn', accepted: 0n, roomAfter: room };
    } else if (limitStatus === 'unset' || limit === 0n) {
      verdict = { title: 'Will Reject · No Cap', detail: 'Publish a Max Cap on Base first.', tone: 'warn', accepted: 0n, roomAfter: 0n };
    } else if (room === 0n) {
      verdict = { title: 'Will Reject · Cap Full', detail: '0 room left. Raise cap or cancel open orders.', tone: 'ask', accepted: 0n, roomAfter: 0n };
    } else if (qty > room) {
      verdict = {
        title: `Will Auto-Trim (${qty} → ${room})`,
        detail: `Exceeds remaining room. Only ${room} contracts reach DemoVenue.`,
        tone: 'accent',
        accepted: room,
        roomAfter: 0n,
      };
    } else {
      verdict = {
        title: `Will Accept Full (${qty})`,
        detail: `Within your shared cap. ${room - qty} room will remain.`,
        tone: 'bid',
        accepted: qty,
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
      label: `Buy ${market.base} · ${STRATEGY_INFO[strategy].label}`,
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
    if (nextCap === limit && limitStatus === 'applied') capPreview = { tone: 'neutral', text: 'Same as your current active cap.' };
    else if (nextCap === 0n && open > 0n) capPreview = { tone: 'warn', text: `Cancels all ${open} open orders and blocks new bids. Filled (${filled}) is never sold.` };
    else if (nextCap === 0n) capPreview = { tone: 'warn', text: 'Cap 0 blocks every new order across all 3 bots.' };
    else if (nextCap < filled && open > 0n) capPreview = { tone: 'warn', text: `Below filled (${filled}). Cancels all ${open} open bids; new orders blocked.` };
    else if (nextCap < filled) capPreview = { tone: 'warn', text: `Below filled (${filled}). New bids blocked; filled positions stay untouched.` };
    else if (nextCap < used) capPreview = { tone: 'accent', text: `Auto-cancels up to ${used - nextCap} open contracts (newest first) via Reactive.` };
    else if (nextCap < limit) capPreview = { tone: 'neutral', text: 'Lowers available room. No open orders need to be cancelled.' };
    else if (nextCap > limit) capPreview = { tone: 'bid', text: `Adds +${nextCap - limit} shared contracts across all 3 bots.` };
  }

  let capBtn: { label: string; onClick?: () => void; disabled?: boolean };
  if (!mounted || !isConnected) {
    capBtn = { label: 'Connect Trader Wallet', onClick: onConnect };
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

  // 3-hop cap stepper (protected by capWriteMarket ref against cross-market leakage)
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
    { title: 'Base Origin', chainId: BASE, hash: originTx, state: originTx ? 'done' : capBusy ? 'running' : 'todo' },
    { title: 'Reactive Relay', chainId: LASNA, hash: reactiveTx, state: reactiveTx || (!inFlight && callbackTx) ? 'done' : inFlight ? 'running' : 'todo' },
    { title: 'Unichain Applied', chainId: UNICHAIN, hash: callbackTx, state: callbackTx ? 'done' : inFlight ? 'running' : 'todo' },
  ] as const;

  const onUnichain = mounted && isConnected && chainId === UNICHAIN;
  const overLimitWithOpen = used > limit && open > 0n;
  const liveList = liveOrders.data?.items ?? [];
  const filteredDecisions = (decisionsApi.data?.items ?? []).filter((d) => decisionFilter === 'all' || d.type === decisionFilter);
  const markPrice = liveMark;
  const otherMarketsWithOpen = (allMarketsApi.data?.items ?? []).filter(
    (m) => m.symbol !== market.symbol && m.liveOrders > 0,
  );
  const anyApiError =
    liveOrders.isError ||
    (bottomTab === 'history' && allOrders.isError) ||
    ((bottomTab === 'decisions' || chartMode === 'exposure') && decisionsApi.isError) ||
    (bottomTab === 'loops' && loopsApi.isError) ||
    (bottomTab === 'caps' && limitsApi.isError);

  const chartTabs = (
    <div role="tablist" aria-label="Chart view" className="flex h-10 items-stretch gap-4">
      {(
        [
          { id: 'price', label: 'Price Chart' },
          { id: 'depth', label: 'Market Depth' },
          { id: 'exposure', label: 'Exposure History' },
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
              'relative inline-flex items-center text-[12px] font-medium transition-colors',
              on ? 'text-fg' : 'text-fg-3 hover:text-fg-2',
            )}
          >
            {t.label}
            {on ? <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="mx-auto flex w-full max-w-[1580px] flex-1 flex-col gap-3 p-3 sm:p-4">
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
          ExposureGuard is paused on Unichain Sepolia — new buy orders are blocked while Reactive callbacks and cancels remain active.
        </Notice>
      ) : null}

      {/* INTERACTIVE 3-STEP QUICK GUIDE — makes the entire cross-chain workflow crystal clear */}
      {showGuide ? (
        <div className="rounded-[10px] border border-line bg-canvas px-3.5 py-2.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-accent uppercase">
              <ShieldCheck size={14} aria-hidden />
              How reTrade Works · Click any step to jump there
            </span>
            <button
              type="button"
              onClick={() => setShowGuide(false)}
              aria-label="Hide guide"
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-fg-3 transition-colors hover:bg-raised hover:text-fg"
            >
              Hide <X size={12} aria-hidden />
            </button>
          </div>
          <div className="grid gap-2 md:grid-cols-3">
            <button
              type="button"
              onClick={() => setRailMode('cap')}
              className={cx(
                'flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors',
                railMode === 'cap'
                  ? 'border-accent/45 bg-accent/8'
                  : 'border-line bg-raised/55 hover:border-line-2 hover:bg-raised',
              )}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
                  <span className="inline-flex size-4 items-center justify-center rounded-full bg-accent/20 text-[10px] font-bold text-accent">1</span>
                  Set Max Cap (Base)
                </div>
                <p className="mt-0.5 text-[11px] text-fg-3">Set one shared max long limit across all 3 bots.</p>
              </div>
              <Tag tone={limitStatus === 'applied' ? 'bid' : 'warn'} className="mt-0.5 shrink-0">
                {ready ? (limitStatus === 'unset' ? 'Unset' : `Cap ${limit}`) : '…'}
              </Tag>
            </button>

            <button
              type="button"
              onClick={() => setRailMode('trade')}
              className={cx(
                'flex items-start justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors',
                railMode === 'trade'
                  ? 'border-bid/45 bg-bid/8'
                  : 'border-line bg-raised/55 hover:border-line-2 hover:bg-raised',
              )}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
                  <span className="inline-flex size-4 items-center justify-center rounded-full bg-bid/20 text-[10px] font-bold text-bid-fg">2</span>
                  Place Bot Order (Unichain)
                </div>
                <p className="mt-0.5 text-[11px] text-fg-3">Orders above room are auto-trimmed or rejected on-chain.</p>
              </div>
              <Tag tone={room > 0n ? 'bid' : 'warn'} className="mt-0.5 shrink-0">
                {ready ? `${room} room` : '…'}
              </Tag>
            </button>

            <button
              type="button"
              onClick={() => {
                setBottomTab('open');
                ordersSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
              }}
              className="flex items-start justify-between gap-3 rounded-lg border border-line bg-raised/55 px-3 py-2 text-left transition-colors hover:border-line-2 hover:bg-raised"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[12px] font-semibold text-fg">
                  <span className="inline-flex size-4 items-center justify-center rounded-full bg-raised-2 text-[10px] font-bold text-fg-2">3</span>
                  Fill or Cancel Live Bids
                </div>
                <p className="mt-0.5 text-[11px] text-fg-3">Test ~2 s Reactive Network callbacks updating exposure.</p>
              </div>
              <Tag tone={liveList.length > 0 ? 'accent' : 'neutral'} className="mt-0.5 shrink-0">
                {liveList.length} open
              </Tag>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setShowGuide(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 py-1 text-[11px] font-medium text-fg-2 transition-colors hover:border-line-2 hover:text-fg"
          >
            <Question size={13} className="text-accent" aria-hidden />
            Show 3-Step Guide
          </button>
        </div>
      )}

      {/* MAIN 2-COLUMN SPACIOUS TERMINAL GRID */}
      <div className="grid flex-1 items-start gap-3 lg:grid-cols-[minmax(0,1fr)_372px]">
        {/* LEFT COLUMN: Shared Exposure Hero + Chart/Depth Deck + Orders/Audit Table */}
        <div className="flex min-w-0 flex-col gap-3">
          {/* CARD 1: SHARED EXPOSURE GUARD HERO (Instant Visual Clarity!) */}
          <section className="rounded-[10px] border border-line bg-canvas p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <AssetBadge symbol={market.symbol} size="sm" />
                <div>
                  <h1 className="text-[14px] font-semibold text-fg">{market.symbol} Shared Exposure Guard</h1>
                  <p className="text-[12px] text-fg-3">
                    Filled ({ready ? filled.toString() : '—'}) + Open Bids ({ready ? open.toString() : '—'}) ≤ Max Cap ({ready ? limit.toString() : '—'})
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <div className="text-right">
                  <span className="block text-[10px] font-medium tracking-wider text-fg-3 uppercase">Available Room</span>
                  <Num
                    value={ready ? `${room.toString()} qty` : '—'}
                    className={cx('text-[18px] font-semibold', room > 0n ? 'text-bid-fg' : 'text-warn')}
                  />
                </div>
                <Button
                  variant={railMode === 'cap' ? 'primary' : 'ghost'}
                  size="xs"
                  onClick={() => setRailMode('cap')}
                >
                  <SlidersHorizontal size={13} aria-hidden />
                  Edit Cap
                </Button>
              </div>
            </div>

            <div className="mt-3.5">
              {ready ? (
                <ExposureBar
                  limit={Number(limit)}
                  filled={Number(filled)}
                  open={Number(open)}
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

            {/* 3-Bot Live Allocation Strip — clicking any bot selects it in the Order Ticket */}
            {exposureApi.data ? (
              <div className="mt-3.5 grid grid-cols-1 gap-2 border-t border-line pt-3 sm:grid-cols-3">
                {exposureApi.data.byStrategy.map((s) => {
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
                        'flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors',
                        active
                          ? 'border-accent/45 bg-accent/8'
                          : 'border-line bg-raised/45 hover:border-line-2 hover:bg-raised',
                      )}
                    >
                      <span className="inline-flex items-center gap-2 text-[12px] font-medium text-fg">
                        <Icon size={14} className={active ? 'text-accent' : 'text-fg-3'} aria-hidden />
                        {info.label}
                      </span>
                      <span className="num text-[11px] text-fg-3">
                        <strong className="text-bid-fg">{s.filled}</strong> filled · <strong className="text-accent">{s.open}</strong> open
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </section>

          {/* CARD 2: CHART / MARKET DEPTH / EXPOSURE HISTORY DECK */}
          <section className="overflow-hidden rounded-[10px] border border-line bg-canvas">
            {chartMode === 'price' ? (
              <LivePriceChart
                embedded
                height={380}
                leftSlot={chartTabs}
                coin={market.base}
                symbol={market.symbol}
                openOrders={liveList}
                onSelectPrice={(p) => {
                  priceDirty.current = true;
                  setPriceInput(p);
                  setRailMode('trade');
                  toast(`Limit price set to ${market.base} mark ($${p}).`);
                }}
              />
            ) : chartMode === 'depth' ? (
              <OrderBookDeck
                coin={market.base}
                height={380}
                leftSlot={chartTabs}
                onPickPrice={(p) => {
                  priceDirty.current = true;
                  setPriceInput(p);
                  setRailMode('trade');
                  toast(`Limit price filled from market depth ($${p}).`);
                }}
              />
            ) : (
              <ExposureTimelineChart
                embedded
                height={344}
                leftSlot={chartTabs}
                symbol={market.symbol}
                decisions={decisionsApi.data?.items ?? []}
                currentLimit={Number(limit)}
                currentFilled={Number(filled)}
                currentOpen={Number(open)}
              />
            )}
          </section>

          {/* CARD 3: ORDERS & ON-CHAIN AUDIT DRAWER */}
          <section ref={ordersSectionRef} className="overflow-hidden rounded-[10px] border border-line bg-canvas">
            <div className="flex min-h-11 flex-wrap items-center justify-between gap-2 border-b border-line px-4">
              <div role="tablist" aria-label="Orders and activity" className="flex h-11 items-stretch gap-5 overflow-x-auto">
                {(
                  [
                    { id: 'open', label: `Open Orders (${liveList.length})` },
                    { id: 'history', label: 'Order History' },
                    { id: 'decisions', label: 'Guard Decisions' },
                    { id: 'loops', label: 'Cross-Chain Proofs' },
                    { id: 'caps', label: 'Cap History' },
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
                        'relative inline-flex shrink-0 items-center text-[12px] font-medium whitespace-nowrap transition-colors',
                        active ? 'text-fg' : 'text-fg-3 hover:text-fg-2',
                      )}
                    >
                      {t.label}
                      {active ? <span className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-accent" /> : null}
                    </button>
                  );
                })}
              </div>

              {bottomTab === 'decisions' ? (
                <div className="flex flex-wrap items-center gap-1 py-1.5">
                  {DECISION_FILTERS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setDecisionFilter(f.id)}
                      className={cx(
                        'rounded px-2 py-0.5 text-[11px] font-medium transition-colors',
                        decisionFilter === f.id ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg-2',
                      )}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              ) : bottomTab === 'open' ? (
                <span className="hidden text-[11px] text-fg-3 sm:inline">
                  Click Fill or Venue Cancel to test Reactive ~2 s sync
                </span>
              ) : null}
            </div>

            <div className="scroll min-h-[240px]">
              {/* TAB 1: Open Orders */}
              {bottomTab === 'open' ? (
                !liveOrders.data ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => <Skeleton key={i} className="h-9" />)}
                  </div>
                ) : liveList.length === 0 ? (
                  <Empty
                    action={
                      <div className="flex flex-wrap items-center gap-2">
                        <Button variant="ghost" size="xs" onClick={() => setBottomTab('history')}>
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
                    No open bids on {market.symbol} right now. Use the <strong className="text-fg">Place Order</strong> panel on the right to send a bot bid{otherMarketsWithOpen.length > 0 ? ', or switch to a market with live open bids below' : ''}.
                  </Empty>
                ) : (
                  <table className="w-full min-w-[680px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[10px] font-medium tracking-wider text-fg-3 uppercase">
                        <th className="px-4 py-2.5">Order</th>
                        <th className="px-3 py-2.5">Bot Strategy</th>
                        <th className="px-3 py-2.5 text-right">Limit Price</th>
                        <th className="px-3 py-2.5 text-right">Filled / Accepted</th>
                        <th className="px-3 py-2.5 text-right">Open Qty</th>
                        <th className="px-4 py-2.5 text-right">Simulate Exchange Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {liveList.map((o) => {
                        const acc = BigInt(o.accepted);
                        const fil = BigInt(o.filled);
                        const rem = acc - fil;
                        const half = rem / 2n;
                        const trimmed = o.accepted !== o.requested;

                        return (
                          <tr key={o.orderId} className="transition-colors hover:bg-raised/45">
                            <td className="px-4 py-3">
                              <span className="num font-semibold text-fg">#{o.orderId}</span>
                              <span className="num ml-2 text-[11px] text-fg-3">{clock(o.placedTs)}</span>
                            </td>
                            <td className="px-3 py-3">
                              <span className="font-medium text-fg-2">{STRATEGY_LABEL[o.strategy]}</span>
                              {trimmed ? (
                                <Tag tone="accent" className="ml-2">Trimmed from {o.requested}</Tag>
                              ) : null}
                            </td>
                            <td className="num px-3 py-3 text-right font-medium text-fg">${o.price}</td>
                            <td className="num px-3 py-3 text-right">
                              <span className="text-bid-fg">{o.filled}</span>
                              <span className="text-fg-3"> / {o.accepted}</span>
                            </td>
                            <td className="num px-3 py-3 text-right font-semibold text-accent">{rem.toString()}</td>
                            <td className="px-4 py-3 text-right">
                              {pendingOrders[o.orderId] ? (
                                <Tag tone="warn" className="gap-1.5 normal-case">
                                  <span className="live-dot size-1.5 rounded-full bg-warn" aria-hidden />
                                  {pendingOrders[o.orderId].label}
                                </Tag>
                              ) : !mounted || !isConnected ? (
                                <Button variant="ghost" size="xs" onClick={onConnect}>Connect Wallet</Button>
                              ) : chainId !== UNICHAIN ? (
                                <Button variant="ghost" size="xs" onClick={() => switchChain({ chainId: UNICHAIN })}>Switch to Unichain</Button>
                              ) : (
                                <div className="inline-flex flex-wrap justify-end gap-1.5">
                                  {half > 0n ? (
                                    <Button
                                      variant="ghost"
                                      size="xs"
                                      disabled={tradeBusy}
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
                                    variant="primary"
                                    size="xs"
                                    disabled={tradeBusy}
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
                                      title="Simulate exchange-side cancel (triggers Reactive onCancel callback)"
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

              {/* TAB 2: Order History */}
              {bottomTab === 'history' ? (
                !allOrders.data ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}
                  </div>
                ) : allOrders.data.items.length === 0 ? (
                  <Empty>No orders recorded on {market.symbol} yet.</Empty>
                ) : (
                  <table className="w-full min-w-[660px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[10px] font-medium tracking-wider text-fg-3 uppercase">
                        <th className="px-4 py-2.5">Order</th>
                        <th className="px-3 py-2.5">Strategy</th>
                        <th className="px-3 py-2.5 text-right">Price</th>
                        <th className="px-3 py-2.5 text-right">Requested</th>
                        <th className="px-3 py-2.5 text-right">Filled / Accepted</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {allOrders.data.items.map((o) => (
                        <tr key={o.orderId} className="transition-colors hover:bg-raised/45">
                          <td className="px-4 py-2.5">
                            <span className="num font-semibold text-fg">#{o.orderId}</span>
                            <span className="num ml-2 text-[11px] text-fg-3">{clock(o.placedTs)}</span>
                          </td>
                          <td className="px-3 py-2.5 text-fg-2">{STRATEGY_LABEL[o.strategy]}</td>
                          <td className="num px-3 py-2.5 text-right text-fg">${o.price}</td>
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

              {/* TAB 3: Guard Decisions */}
              {bottomTab === 'decisions' ? (
                !decisionsApi.data ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}
                  </div>
                ) : filteredDecisions.length === 0 ? (
                  <Empty>No matching guard decisions for {market.symbol}.</Empty>
                ) : (
                  <table className="w-full min-w-[660px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[10px] font-medium tracking-wider text-fg-3 uppercase">
                        <th className="w-8 px-2 py-2.5" />
                        <th className="px-3 py-2.5">Time</th>
                        <th className="px-3 py-2.5">Verdict</th>
                        <th className="px-3 py-2.5">Strategy</th>
                        <th className="px-3 py-2.5">What Happened</th>
                        <th className="px-4 py-2.5 text-right">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filteredDecisions.map((d) => {
                        const isOpen = expandedDecision === d.id;
                        return (
                          <Fragment key={d.id}>
                            <tr
                              onClick={() => setExpandedDecision(isOpen ? null : d.id)}
                              className="cursor-pointer transition-colors hover:bg-raised/45"
                            >
                              <td className="px-2 py-2.5 text-center text-fg-3">
                                {isOpen ? <CaretDown size={12} /> : <CaretRight size={12} />}
                              </td>
                              <td className="num px-3 py-2.5 text-fg-3">{clock(d.timestamp)}</td>
                              <td className="px-3 py-2.5"><DecisionTag type={d.type} /></td>
                              <td className="px-3 py-2.5 text-fg-2">{d.strategy ? STRATEGY_LABEL[d.strategy] : 'Guard'}</td>
                              <td className="px-3 py-2.5 text-fg">{d.sentence}</td>
                              <td className="px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <TxLink chainId={UNICHAIN} hash={d.txHash} />
                              </td>
                            </tr>
                            {isOpen ? (
                              <tr className="bg-void/65">
                                <td colSpan={6} className="px-6 py-2.5 text-[11px] text-fg-2">
                                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                                    <span>Cap <strong className="num text-fg">{d.snapshot.limit}</strong></span>
                                    <span>Filled <strong className="num text-bid-fg">{d.snapshot.filled}</strong></span>
                                    <span>Open <strong className="num text-accent">{d.snapshot.open}</strong></span>
                                    {d.snapshot.remainingBefore !== null ? (
                                      <span>Room Before <strong className="num text-fg">{d.snapshot.remainingBefore}</strong></span>
                                    ) : null}
                                    {d.requested ? <span>Requested <strong className="num text-fg">{d.requested}</strong></span> : null}
                                    {d.accepted ? <span>Accepted <strong className="num text-bid-fg">{d.accepted}</strong></span> : null}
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

              {/* TAB 4: Cross-Chain Proofs */}
              {bottomTab === 'loops' ? (
                !loopsApi.data ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}
                  </div>
                ) : loopsApi.data.items.length === 0 ? (
                  <Empty>No cross-chain Reactive loops recorded for {market.symbol} yet.</Empty>
                ) : (
                  <table className="w-full min-w-[680px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[10px] font-medium tracking-wider text-fg-3 uppercase">
                        <th className="px-4 py-2.5">Time</th>
                        <th className="px-3 py-2.5">Kind</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Origin Tx</th>
                        <th className="px-3 py-2.5">Reactive Lasna</th>
                        <th className="px-3 py-2.5">Callback Tx</th>
                        <th className="px-4 py-2.5 text-right">Latency</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {loopsApi.data.items.map((l) => (
                        <tr key={l.id} className="transition-colors hover:bg-raised/45">
                          <td className="num px-4 py-2.5 text-fg-3">{clock(l.origin.timestamp)}</td>
                          <td className="px-3 py-2.5">
                            <Tag tone={l.kind === 'limit' ? 'accent' : l.kind === 'fill' ? 'bid' : 'neutral'}>{l.kind}</Tag>
                          </td>
                          <td className="px-3 py-2.5">
                            <Tag tone={l.status === 'complete' ? 'bid' : l.status === 'pending' ? 'warn' : 'ask'}>{l.status}</Tag>
                          </td>
                          <td className="px-3 py-2.5"><TxLink chainId={l.origin.chainId} hash={l.origin.txHash} tag /></td>
                          <td className="px-3 py-2.5">
                            {l.reactive ? <TxLink chainId={l.reactive.chainId} hash={l.reactive.txHash} /> : <span className="text-fg-3">—</span>}
                          </td>
                          <td className="px-3 py-2.5">
                            {l.callback ? <TxLink chainId={l.callback.chainId} hash={l.callback.txHash} tag /> : <span className="text-fg-3">waiting…</span>}
                          </td>
                          <td className="num px-4 py-2.5 text-right font-semibold text-bid-fg">
                            {l.latencySec !== null ? `${l.latencySec} s` : <span className="text-fg-3">—</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : null}

              {/* TAB 5: Cap History */}
              {bottomTab === 'caps' ? (
                !limitsApi.data ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}
                  </div>
                ) : limitsApi.data.items.length === 0 ? (
                  <Empty>No cap updates published on Base Sepolia for {market.symbol} yet.</Empty>
                ) : (
                  <table className="w-full min-w-[660px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[10px] font-medium tracking-wider text-fg-3 uppercase">
                        <th className="px-4 py-2.5">Time</th>
                        <th className="px-3 py-2.5 text-right">Max Cap</th>
                        <th className="px-3 py-2.5 text-right">Nonce</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5 text-right">Latency</th>
                        <th className="px-3 py-2.5">Base Origin</th>
                        <th className="px-4 py-2.5 text-right">Unichain Applied</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {limitsApi.data.items.map((r) => (
                        <tr key={r.nonce} className="transition-colors hover:bg-raised/45">
                          <td className="num px-4 py-2.5 text-fg-3">{clock(r.originTs)}</td>
                          <td className="num px-3 py-2.5 text-right font-semibold text-fg">{r.maxLong}</td>
                          <td className="num px-3 py-2.5 text-right text-fg-3">#{r.nonce}</td>
                          <td className="px-3 py-2.5">
                            <Tag tone={r.status === 'applied' ? 'bid' : r.status === 'pending' ? 'warn' : 'neutral'}>{r.status}</Tag>
                          </td>
                          <td className="num px-3 py-2.5 text-right text-fg-2">
                            {r.latencySec !== null ? `${r.latencySec} s` : '—'}
                          </td>
                          <td className="px-3 py-2.5"><TxLink chainId={BASE} hash={r.originTx} /></td>
                          <td className="px-4 py-2.5 text-right">
                            {r.appliedTx ? <TxLink chainId={UNICHAIN} hash={r.appliedTx} /> : <span className="text-fg-3">{r.status}</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : null}
            </div>
          </section>
        </div>

        {/* RIGHT COLUMN: Sticky Execution & Cross-Chain Risk Control Card */}
        <aside className="overflow-hidden rounded-[10px] border border-line bg-canvas lg:sticky lg:top-[116px]">
          {/* Clear Dual-Mode Segmented Pill Switcher */}
          <div className="border-b border-line bg-void/50 p-2">
            <div role="tablist" aria-label="Action panel mode" className="grid grid-cols-2 gap-1.5 rounded-lg bg-raised p-1">
              <button
                type="button"
                role="tab"
                aria-selected={railMode === 'trade'}
                onClick={() => setRailMode('trade')}
                className={cx(
                  'flex flex-col items-center justify-center rounded-md py-2 text-center transition-all',
                  railMode === 'trade'
                    ? 'bg-bid/15 text-bid-fg shadow-xs ring-1 ring-bid/40'
                    : 'text-fg-3 hover:text-fg-2',
                )}
              >
                <span className="text-[13px] font-semibold">Place Order</span>
                <span className="text-[10px] opacity-80">Unichain Execution</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={railMode === 'cap'}
                onClick={() => setRailMode('cap')}
                className={cx(
                  'flex flex-col items-center justify-center rounded-md py-2 text-center transition-all',
                  railMode === 'cap'
                    ? 'bg-accent/15 text-accent shadow-xs ring-1 ring-accent/40'
                    : 'text-fg-3 hover:text-fg-2',
                )}
              >
                <span className="text-[13px] font-semibold">Set Max Cap</span>
                <span className="text-[10px] opacity-80">Base Risk Control</span>
              </button>
            </div>
          </div>

          {railMode === 'trade' ? (
            <div className="flex flex-col gap-4 p-4">
              <p className="text-[12px] leading-relaxed text-fg-2">
                Simulate a bot sending a <strong className="text-fg">{market.base}</strong> buy order. ExposureGuard enforces your shared cap before it reaches DemoVenue.
              </p>

              {/* Bot Strategy Selector */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[12px] font-medium text-fg-2">Choose Trading Bot</span>
                <div role="tablist" aria-label="Strategy" className="grid grid-cols-3 gap-1.5">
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
                          'flex flex-col items-center justify-center gap-1 rounded-lg border py-2 text-[11px] font-medium transition-colors',
                          active
                            ? 'border-accent/50 bg-accent/10 text-fg'
                            : 'border-line bg-raised/60 text-fg-3 hover:border-line-2 hover:text-fg-2',
                        )}
                      >
                        <Icon size={15} className={active ? 'text-accent' : 'text-fg-3'} aria-hidden />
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
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="term-price" className="text-[12px] font-medium text-fg-2">Limit Price</label>
                    {markPrice > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          priceDirty.current = true;
                          setPriceInput(String(Math.max(1, Math.round(markPrice))));
                        }}
                        className="text-[11px] font-medium text-accent hover:underline"
                      >
                        Use Mark (${Math.round(markPrice).toLocaleString('en-US')})
                      </button>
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
                      className={cx(INPUT, 'num h-10 pr-12 text-right text-[14px] font-semibold')}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[11px] font-medium text-fg-3">USD</span>
                  </div>
                  {priceInput !== '' && !validPrice ? <p className="text-[11px] text-ask-fg">Enter a positive whole number.</p> : null}
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="term-qty" className="text-[12px] font-medium text-fg-2">Order Size</label>
                    <span className="num text-[11px] text-fg-3">Room: <strong className="text-fg">{ready ? room.toString() : '—'}</strong></span>
                  </div>
                  <div className="relative">
                    <input
                      id="term-qty"
                      inputMode="numeric"
                      autoComplete="off"
                      value={qtyInput}
                      onChange={(e) => setQtyInput(e.target.value.trim())}
                      className={cx(INPUT, 'num h-10 pr-12 text-right text-[14px] font-semibold')}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[11px] font-medium text-fg-3">QTY</span>
                  </div>
                  {qtyInput !== '' && !validQty ? <p className="text-[11px] text-ask-fg">Enter a positive whole number.</p> : null}

                  <div className="grid grid-cols-4 gap-1.5 pt-0.5">
                    {ready && room > 0n ? (
                      <>
                        <Button variant="ghost" size="xs" onClick={() => setQtyInput((room / 4n || 1n).toString())}>25%</Button>
                        <Button variant="ghost" size="xs" onClick={() => setQtyInput((room / 2n || 1n).toString())}>50%</Button>
                        <Button variant="ghost" size="xs" onClick={() => setQtyInput(room.toString())}>100%</Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="border-accent/45 text-accent"
                          title="Enter 15 above remaining room to see ExposureGuard trim the order"
                          onClick={() => setQtyInput((room + 15n).toString())}
                        >
                          Test Trim
                        </Button>
                      </>
                    ) : (
                      ['10', '25', '50', '100'].map((v) => (
                        <Button key={v} variant="ghost" size="xs" onClick={() => setQtyInput(v)}>{v}</Button>
                      ))
                    )}
                  </div>
                </div>

                {/* Clear Visual Pre-Trade Guard Verdict Box */}
                {verdict ? (
                  <div
                    className={cx(
                      'rounded-lg border p-3',
                      verdict.tone === 'bid' && 'border-bid/35 bg-bid/8',
                      verdict.tone === 'accent' && 'border-accent/40 bg-accent/8',
                      verdict.tone === 'warn' && 'border-warn/40 bg-warn/8',
                      verdict.tone === 'ask' && 'border-ask/45 bg-ask/10',
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={cx(
                          'inline-flex items-center gap-1.5 text-[12px] font-semibold',
                          verdict.tone === 'bid' && 'text-bid-fg',
                          verdict.tone === 'accent' && 'text-accent',
                          verdict.tone === 'warn' && 'text-warn',
                          verdict.tone === 'ask' && 'text-ask-fg',
                        )}
                      >
                        <CheckCircle size={14} aria-hidden />
                        {verdict.title}
                      </span>
                      <span className="num text-[11px] text-fg-2">After: {verdict.roomAfter.toString()}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-fg-2">{verdict.detail}</p>
                  </div>
                ) : null}

                <Button
                  type="submit"
                  size="lg"
                  disabled={tradeBtn.disabled}
                  className={cx(
                    'h-11 w-full text-[14px] font-semibold',
                    tradeBtn.isBuy && 'bg-bid text-[#031811] not-disabled:hover:brightness-110',
                  )}
                >
                  {tradeBtn.label}
                </Button>

                {mounted && isConnected && chainId === UNICHAIN && !isOperator ? (
                  <p className="text-[11px] text-warn">
                    Connect owner (<span className="font-mono">{TRADER.slice(0, 6)}…{TRADER.slice(-4)}</span>) or operator wallet to trade.
                  </p>
                ) : null}

                {LOCAL ? (
                  <p className="text-[10px] text-fg-3">Local Unichain RPC <span className="font-mono">127.0.0.1:8546</span></p>
                ) : null}
              </form>
            </div>
          ) : (
            /* RAIL MODE 2: Set Max Cap on Base Sepolia + Reactive 3-Hop Tracker */
            <div className="flex flex-col gap-4 p-4">
              <p className="text-[12px] leading-relaxed text-fg-2">
                Publish a new <strong className="text-fg">{market.base}</strong> max long cap on Base Sepolia. Reactive Network syncs it to Unichain automatically in ~2 s.
              </p>

              <div className="flex items-center justify-between gap-2 rounded-lg border border-line bg-raised/60 px-3 py-2.5">
                <div className="flex items-center gap-2.5">
                  <AssetBadge symbol={market.symbol} size="sm" />
                  <div>
                    <span className="block text-[10px] font-medium tracking-wider text-fg-3 uppercase">Active Cap</span>
                    <div className="flex items-baseline gap-1.5">
                      <Num value={ready ? limit.toString() : '—'} className="text-[20px] font-semibold text-fg" />
                      {nextCap !== null && capDelta !== null && capDelta !== 0n ? (
                        <>
                          <ArrowRight size={13} className="text-fg-3" aria-hidden />
                          <Num value={nextCap.toString()} className="text-[20px] font-semibold text-accent" />
                        </>
                      ) : null}
                    </div>
                  </div>
                </div>
                {ready ? (
                  <LimitStatus status={limitStatus} seconds={limitStatus === 'pending' ? pendingFor : (latestLimit?.latencySec ?? null)} />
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
                  label="New Max Long Cap"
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
                      className={cx(INPUT, 'num h-10 pr-12 text-right text-[14px] font-semibold')}
                    />
                    <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-[11px] font-medium text-fg-3">QTY</span>
                  </div>
                </Field>

                {ready ? (
                  <input
                    type="range"
                    aria-label="Target cap slider"
                    min={0}
                    max={sliderMax}
                    value={sliderVal}
                    onChange={(e) => setCapInput(e.target.value)}
                    className="w-full cursor-pointer"
                  />
                ) : null}

                {ready ? (
                  <div className="flex flex-wrap gap-1.5">
                    <Button variant="ghost" size="xs" onClick={() => setCapInput('0')}>0</Button>
                    {filled > 0n ? (
                      <Button variant="ghost" size="xs" onClick={() => setCapInput(filled.toString())}>
                        Filled ({filled.toString()})
                      </Button>
                    ) : null}
                    {limit > 0n ? (
                      <Button variant="ghost" size="xs" onClick={() => setCapInput((limit > 20n ? limit - 20n : 0n).toString())}>
                        −20
                      </Button>
                    ) : null}
                    <Button variant="ghost" size="xs" onClick={() => setCapInput((limit + 20n).toString())}>+20</Button>
                    <Button variant="ghost" size="xs" onClick={() => setCapInput((limit + 50n).toString())}>+50</Button>
                  </div>
                ) : null}

                {capPreview ? <Notice tone={capPreview.tone}>{capPreview.text}</Notice> : null}

                <Button type="submit" size="lg" className="h-11 w-full text-[14px] font-semibold" disabled={capBtn.disabled}>
                  {capBtn.label}
                </Button>

                {mounted && isConnected && chainId === BASE && !isOwner ? (
                  <p className="text-[11px] text-warn">
                    Switch to trader wallet ({TRADER.slice(0, 6)}…{TRADER.slice(-4)}) to publish on Base.
                  </p>
                ) : null}
              </form>

              <div className="border-t border-line pt-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <span className="text-[10px] font-medium tracking-wider text-fg-3 uppercase">
                    Cross-Chain Sync Status
                  </span>
                  <Link href="/loop" className="text-[11px] font-medium text-accent hover:underline">
                    Full Audit →
                  </Link>
                </div>
                <LoopStepper steps={[...capSteps]} />
              </div>
            </div>
          )}

          {/* Compact Owner Safety Controls Footer */}
          <div className="flex items-center justify-between gap-2 border-t border-line bg-void/45 px-4 py-2.5 text-[11px]">
            <span className="text-fg-3">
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
                  variant={paused ? 'primary' : 'ghost'}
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
                <Link href="/loop" className="font-medium text-fg-2 hover:text-accent">
                  Verify Reactive →
                </Link>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
