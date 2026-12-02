'use client';

import {
  ArrowRight,
  CaretDown,
  CaretRight,
  Pause,
  Play,
  Robot,
  Scales,
  ShieldCheck,
  ShieldWarning,
  Timer,
} from '@phosphor-icons/react';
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
import { OrderBookColumn } from '@/components/orderbook';
import { Button, Field, INPUT, Notice, Skeleton, Tag, cx } from '@/components/ui';
import { STRATEGY_LABEL, clock, useApi, useNow } from '@/lib/api';
import type { Decision, Exposure, LimitRow, Loop, OrderRow, Page } from '@/lib/api';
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

type StrategyKey = keyof typeof STRATEGY_ID;
type ActionKind = 'bid' | 'fill' | 'cancel' | 'venueCancel' | 'pause' | 'enforce';
type ChartMode = 'price' | 'exposure';
type RailMode = 'trade' | 'cap';
type BottomTab = 'open' | 'history' | 'decisions' | 'loops' | 'caps';
type DecisionFilter = 'all' | Decision['type'];

const STRATEGY_INFO: Record<StrategyKey, { label: string; short: string; defaultQty: string; icon: typeof Scales }> = {
  mm: { label: 'Market Maker', short: 'MM', defaultQty: '20', icon: Scales },
  twap: { label: 'TWAP', short: 'TWAP', defaultQty: '25', icon: Timer },
  agentic: { label: 'Agentic', short: 'Agentic', defaultQty: '50', icon: Robot },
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
  const { market } = useMarket();

  const [chartMode, setChartMode] = useState<ChartMode>('price');
  const [railMode, setRailMode] = useState<RailMode>(initialRail);
  const [bottomTab, setBottomTab] = useState<BottomTab>('open');
  const [decisionFilter, setDecisionFilter] = useState<DecisionFilter>('all');
  const [expandedDecision, setExpandedDecision] = useState<string | null>(null);
  const [mounted, setMounted] = useState(false);

  // On-chain live reads (exact truth)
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

  // Indexer endpoints for this market
  const exposureApi = useApi<Exposure>(`/markets/${market.symbol}/exposure`, 4000);
  const liveOrders = useApi<Page<OrderRow>>(`/markets/${market.symbol}/orders?limit=50&status=live`, 3000, true);
  const allOrders = useApi<Page<OrderRow>>(`/markets/${market.symbol}/orders?limit=50`, 5000, bottomTab === 'history');
  const decisionsApi = useApi<Page<Decision>>(
    `/markets/${market.symbol}/decisions?limit=60`,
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

  // Wallet & two separate write hooks (Unichain trade actions vs Base cap updates)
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

  // Reset per-market inputs cleanly on market switch
  useEffect(() => {
    setPriceInput(market.defaultPrice);
    setCapInput('');
    setExpandedDecision(null);
    seenGuardNonce.current = null;
    pendingSince.current = null;
  }, [market.symbol, market.defaultPrice]);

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
            toast(`Guard trimmed order #${orderId}: requested ${requested}, accepted ${accepted} contracts.`);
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

  let verdict: { label: string; tone: 'bid' | 'accent' | 'ask' | 'warn'; accepted: bigint; roomAfter: bigint } | null = null;
  if (ready && qty !== null) {
    if (paused) verdict = { label: 'Reject (Paused)', tone: 'warn', accepted: 0n, roomAfter: room };
    else if (limitStatus === 'unset' || limit === 0n) verdict = { label: 'Reject (No Cap)', tone: 'warn', accepted: 0n, roomAfter: 0n };
    else if (room === 0n) verdict = { label: 'Reject (0 Room)', tone: 'ask', accepted: 0n, roomAfter: 0n };
    else if (qty > room) verdict = { label: `Trim ${qty} → ${room}`, tone: 'accent', accepted: room, roomAfter: 0n };
    else verdict = { label: 'Accept Full', tone: 'bid', accepted: qty, roomAfter: room - qty };
  }

  let tradeBtn: { label: string; onClick?: () => void; disabled?: boolean; isBuy?: boolean };
  if (!mounted || !isConnected) {
    tradeBtn = { label: 'Connect Wallet', onClick: onConnect };
  } else if (chainId !== UNICHAIN) {
    tradeBtn = { label: 'Switch To Unichain Sepolia', onClick: () => switchChain({ chainId: UNICHAIN }) };
  } else if (tradeWrite.isPending) {
    tradeBtn = { label: 'Confirm In Wallet…', disabled: true };
  } else if (tradeBusy) {
    tradeBtn = { label: 'Confirming On Unichain…', disabled: true };
  } else {
    tradeBtn = {
      label: `Buy / Long ${market.base} (${STRATEGY_INFO[strategy].short})`,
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
    if (nextCap === limit && limitStatus === 'applied') capPreview = { tone: 'neutral', text: 'Same as active cap.' };
    else if (nextCap === 0n && open > 0n) capPreview = { tone: 'warn', text: `Cancels all ${open} open contracts and rejects new orders. Filled (${filled}) is never sold.` };
    else if (nextCap === 0n) capPreview = { tone: 'warn', text: 'Cap 0 rejects every new strategy order.' };
    else if (nextCap < filled && open > 0n) capPreview = { tone: 'warn', text: `Below filled (${filled}). Cancels all ${open} open contracts; new bids rejected.` };
    else if (nextCap < filled) capPreview = { tone: 'warn', text: `Below filled (${filled}). New bids rejected; filled is never sold.` };
    else if (nextCap < used) capPreview = { tone: 'accent', text: `Auto-cancels up to ${used - nextCap} open contracts (newest first).` };
    else if (nextCap < limit) capPreview = { tone: 'neutral', text: 'Reduces available room. No open orders cancelled.' };
    else if (nextCap > limit) capPreview = { tone: 'bid', text: `Adds +${nextCap - limit} shared contracts across all 3 bots.` };
  }

  let capBtn: { label: string; onClick?: () => void; disabled?: boolean };
  if (!mounted || !isConnected) {
    capBtn = { label: 'Connect Trader Wallet', onClick: onConnect };
  } else if (chainId !== BASE) {
    capBtn = { label: 'Switch To Base Sepolia', onClick: () => switchChain({ chainId: BASE }) };
  } else if (capWrite.isPending) {
    capBtn = { label: 'Confirm In Wallet…', disabled: true };
  } else if (capBusy) {
    capBtn = { label: 'Publishing On Base…', disabled: true };
  } else {
    capBtn = {
      label: nextCap !== null ? `Publish ${market.base} Cap → ${nextCap.toString()}` : `Publish ${market.base} Cap`,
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

  const chartTabs = (
    <div role="tablist" aria-label="Chart mode" className="flex h-10 items-stretch gap-3">
      <button
        type="button"
        role="tab"
        aria-selected={chartMode === 'price'}
        onClick={() => setChartMode('price')}
        className={cx(
          'relative inline-flex items-center text-[12px] font-medium transition-colors',
          chartMode === 'price' ? 'text-fg' : 'text-fg-3 hover:text-fg-2',
        )}
      >
        Price Chart
        {chartMode === 'price' ? <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" /> : null}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={chartMode === 'exposure'}
        onClick={() => setChartMode('exposure')}
        className={cx(
          'relative inline-flex items-center text-[12px] font-medium transition-colors',
          chartMode === 'exposure' ? 'text-fg' : 'text-fg-3 hover:text-fg-2',
        )}
      >
        Exposure vs Cap
        {chartMode === 'exposure' ? <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" /> : null}
      </button>
    </div>
  );

  return (
    <div className="flex flex-1 flex-col bg-void">
      {/* Slim alert strip only when paused or indexer unreachable */}
      {liveOrders.isError ? (
        <div className="border-b border-line bg-canvas px-4 py-2">
          <ApiDown retry={() => liveOrders.refetch()} />
        </div>
      ) : null}
      {paused ? (
        <div className="border-b border-warn/30 bg-warn/10 px-4 py-1.5 text-[12px] text-warn">
          ExposureGuard is paused on Unichain Sepolia — new bids are rejected while Reactive callbacks and cancels remain active.
        </div>
      ) : null}

      {/* Full-bleed 3-Column Pro Perpetual Terminal Grid (1px hairline dividers) */}
      <div className="grid flex-1 grid-cols-1 gap-px bg-line lg:grid-cols-[minmax(0,1fr)_328px] xl:grid-cols-[minmax(0,1fr)_256px_328px]">
        {/* COLUMN 1: Main Chart Deck + Full-Width Bottom Workspace Tabs */}
        <div className="flex min-w-0 flex-col bg-canvas">
          {/* Top: Chart Deck (Price Candlesticks | Exposure vs Cap) */}
          {chartMode === 'price' ? (
            <LivePriceChart
              embedded
              height={400}
              leftSlot={chartTabs}
              coin={market.base}
              symbol={market.symbol}
              openOrders={liveList}
              onSelectPrice={(p) => {
                setPriceInput(p);
                setRailMode('trade');
                toast(`Limit price set to ${market.base} mark ($${p}).`);
              }}
            />
          ) : (
            <ExposureTimelineChart
              embedded
              height={364}
              leftSlot={chartTabs}
              symbol={market.symbol}
              decisions={decisionsApi.data?.items ?? []}
              currentLimit={Number(limit)}
              currentFilled={Number(filled)}
              currentOpen={Number(open)}
            />
          )}

          {/* Bottom: Tabbed Orders / History / Decisions / Cross-Chain Loops / Cap History */}
          <section className="flex min-h-[290px] flex-1 flex-col border-t border-line bg-canvas">
            <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-line px-3">
              <div role="tablist" aria-label="Workspace tables" className="flex h-10 items-stretch gap-4 overflow-x-auto">
                {(
                  [
                    { id: 'open', label: `Open Orders (${liveList.length})` },
                    { id: 'history', label: 'Order History' },
                    { id: 'decisions', label: 'Guard Decisions' },
                    { id: 'loops', label: 'Cross-Chain Loops' },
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
                      {active ? <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" /> : null}
                    </button>
                  );
                })}
              </div>

              {bottomTab === 'decisions' ? (
                <div className="flex flex-wrap items-center gap-1 py-1">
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
                  Fill &amp; Venue Cancel trigger Reactive callbacks (~2 s)
                </span>
              ) : null}
            </div>

            <div className="scroll flex-1">
              {/* TAB 1: Open Orders */}
              {bottomTab === 'open' ? (
                !liveOrders.data ? (
                  <div className="flex flex-col gap-2 p-4">
                    {[0, 1, 2].map((i) => <Skeleton key={i} className="h-8" />)}
                  </div>
                ) : liveList.length === 0 ? (
                  <Empty
                    action={
                      limitStatus === 'unset' ? (
                        <Button variant="primary" size="xs" onClick={() => setRailMode('cap')}>
                          Set {market.base} Max Cap
                        </Button>
                      ) : (
                        <Button variant="ghost" size="xs" onClick={() => setBottomTab('history')}>
                          View Order History
                        </Button>
                      )
                    }
                  >
                    {limitStatus === 'unset'
                      ? `${market.symbol} has no cap set yet (fail-closed). Set a Max Cap on the right rail to start trading.`
                      : `No open bids on ${market.symbol}. Place a Buy / Long order from the right panel.`}
                  </Empty>
                ) : (
                  <table className="w-full min-w-[660px] text-[12px]">
                    <thead>
                      <tr className="border-b border-line text-left text-[10px] font-medium tracking-wider text-fg-3 uppercase">
                        <th className="px-3 py-2">Order</th>
                        <th className="px-3 py-2">Bot Strategy</th>
                        <th className="px-3 py-2 text-right">Limit Price</th>
                        <th className="px-3 py-2 text-right">Filled / Accepted</th>
                        <th className="px-3 py-2 text-right">Remaining</th>
                        <th className="px-3 py-2 text-right">Actions (DemoVenue)</th>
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
                            <td className="px-3 py-2.5">
                              <span className="num font-semibold text-fg">#{o.orderId}</span>
                              <span className="num ml-2 text-[11px] text-fg-3">{clock(o.placedTs)}</span>
                            </td>
                            <td className="px-3 py-2.5">
                              <span className="font-medium text-fg-2">{STRATEGY_LABEL[o.strategy]}</span>
                              {trimmed ? (
                                <span className="ml-2 text-[11px] text-warn">trimmed from {o.requested}</span>
                              ) : null}
                            </td>
                            <td className="num px-3 py-2.5 text-right text-fg">${o.price}</td>
                            <td className="num px-3 py-2.5 text-right">
                              <span className="text-bid-fg">{o.filled}</span>
                              <span className="text-fg-3"> / {o.accepted}</span>
                            </td>
                            <td className="num px-3 py-2.5 text-right font-semibold text-accent">{rem.toString()}</td>
                            <td className="px-3 py-2.5 text-right">
                              {pendingOrders[o.orderId] ? (
                                <Tag tone="warn" className="gap-1.5 normal-case">
                                  <span className="live-dot size-1.5 rounded-full bg-warn" aria-hidden />
                                  {pendingOrders[o.orderId].label}
                                </Tag>
                              ) : !mounted || !isConnected ? (
                                <Button variant="ghost" size="xs" onClick={onConnect}>Connect</Button>
                              ) : chainId !== UNICHAIN ? (
                                <Button variant="ghost" size="xs" onClick={() => switchChain({ chainId: UNICHAIN })}>Switch Chain</Button>
                              ) : (
                                <div className="inline-flex flex-wrap justify-end gap-1">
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
                                      Fill {half.toString()}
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
                                    Fill {rem.toString()}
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
                                      title="Simulate venue-side cancel (Reactive onCancel)"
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
                                      Venue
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
                        <th className="px-3 py-2">Order</th>
                        <th className="px-3 py-2">Strategy</th>
                        <th className="px-3 py-2 text-right">Price</th>
                        <th className="px-3 py-2 text-right">Requested</th>
                        <th className="px-3 py-2 text-right">Filled / Accepted</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {allOrders.data.items.map((o) => (
                        <tr key={o.orderId} className="transition-colors hover:bg-raised/45">
                          <td className="px-3 py-2">
                            <span className="num font-semibold text-fg">#{o.orderId}</span>
                            <span className="num ml-2 text-[11px] text-fg-3">{clock(o.placedTs)}</span>
                          </td>
                          <td className="px-3 py-2 text-fg-2">{STRATEGY_LABEL[o.strategy]}</td>
                          <td className="num px-3 py-2 text-right text-fg">${o.price}</td>
                          <td className="num px-3 py-2 text-right text-fg-3">{o.requested}</td>
                          <td className="num px-3 py-2 text-right">
                            <span className="text-fg">{o.filled}</span>
                            <span className="text-fg-3"> / {o.accepted}</span>
                          </td>
                          <td className="px-3 py-2">
                            <Tag tone={o.status === 'live' ? 'accent' : o.status === 'filled' ? 'bid' : 'neutral'}>{o.status}</Tag>
                            {o.releaseReason ? (
                              <span className="ml-1.5 text-[11px] text-fg-3">{o.releaseReason.replace('_', ' ')}</span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <TxLink chainId={UNICHAIN} hash={o.placedTx} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )
              ) : null}

              {/* TAB 3: Guard Decisions (expandable math snapshot) */}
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
                        <th className="w-8 px-2 py-2" />
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2">Decision</th>
                        <th className="px-3 py-2">Strategy</th>
                        <th className="px-3 py-2">Explanation</th>
                        <th className="px-3 py-2 text-right">Tx</th>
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
                              <td className="px-2 py-2 text-center text-fg-3">
                                {isOpen ? <CaretDown size={12} /> : <CaretRight size={12} />}
                              </td>
                              <td className="num px-3 py-2 text-fg-3">{clock(d.timestamp)}</td>
                              <td className="px-3 py-2"><DecisionTag type={d.type} /></td>
                              <td className="px-3 py-2 text-fg-2">{d.strategy ? STRATEGY_LABEL[d.strategy] : 'Guard'}</td>
                              <td className="px-3 py-2 text-fg">{d.sentence}</td>
                              <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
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

              {/* TAB 4: Cross-Chain Loops */}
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
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2">Kind</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2">Origin Tx</th>
                        <th className="px-3 py-2">Reactive Lasna</th>
                        <th className="px-3 py-2">Callback Tx</th>
                        <th className="px-3 py-2 text-right">Latency</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {loopsApi.data.items.map((l) => (
                        <tr key={l.id} className="transition-colors hover:bg-raised/45">
                          <td className="num px-3 py-2 text-fg-3">{clock(l.origin.timestamp)}</td>
                          <td className="px-3 py-2">
                            <Tag tone={l.kind === 'limit' ? 'accent' : l.kind === 'fill' ? 'bid' : 'neutral'}>{l.kind}</Tag>
                          </td>
                          <td className="px-3 py-2">
                            <Tag tone={l.status === 'complete' ? 'bid' : l.status === 'pending' ? 'warn' : 'ask'}>{l.status}</Tag>
                          </td>
                          <td className="px-3 py-2"><TxLink chainId={l.origin.chainId} hash={l.origin.txHash} tag /></td>
                          <td className="px-3 py-2">
                            {l.reactive ? <TxLink chainId={l.reactive.chainId} hash={l.reactive.txHash} /> : <span className="text-fg-3">—</span>}
                          </td>
                          <td className="px-3 py-2">
                            {l.callback ? <TxLink chainId={l.callback.chainId} hash={l.callback.txHash} tag /> : <span className="text-fg-3">waiting…</span>}
                          </td>
                          <td className="num px-3 py-2 text-right font-semibold text-bid-fg">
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
                        <th className="px-3 py-2">Time</th>
                        <th className="px-3 py-2 text-right">Max Cap</th>
                        <th className="px-3 py-2 text-right">Nonce</th>
                        <th className="px-3 py-2">Status</th>
                        <th className="px-3 py-2 text-right">Latency</th>
                        <th className="px-3 py-2">Base Origin</th>
                        <th className="px-3 py-2 text-right">Unichain Applied</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {limitsApi.data.items.map((r) => (
                        <tr key={r.nonce} className="transition-colors hover:bg-raised/45">
                          <td className="num px-3 py-2 text-fg-3">{clock(r.originTs)}</td>
                          <td className="num px-3 py-2 text-right font-semibold text-fg">{r.maxLong}</td>
                          <td className="num px-3 py-2 text-right text-fg-3">#{r.nonce}</td>
                          <td className="px-3 py-2">
                            <Tag tone={r.status === 'applied' ? 'bid' : r.status === 'pending' ? 'warn' : 'neutral'}>{r.status}</Tag>
                          </td>
                          <td className="num px-3 py-2 text-right text-fg-2">
                            {r.latencySec !== null ? `${r.latencySec} s` : '—'}
                          </td>
                          <td className="px-3 py-2"><TxLink chainId={BASE} hash={r.originTx} /></td>
                          <td className="px-3 py-2 text-right">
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

        {/* COLUMN 2: Live L2 Order Book & 3-Bot Cap Allocation (xl+) */}
        <div className="hidden xl:flex xl:flex-col">
          <OrderBookColumn
            coin={market.base}
            exposure={exposureApi.data}
            onPickPrice={(p) => {
              setPriceInput(p);
              setRailMode('trade');
              toast(`Bid price filled from order book ($${p}).`);
            }}
          />
        </div>

        {/* COLUMN 3: Right Execution & Cross-Chain Risk Control Rail */}
        <aside className="flex flex-col justify-between bg-canvas">
          <div className="flex flex-col">
            {/* Dual-Mode Switcher: Place Order (Unichain) | Set Max Cap (Base) */}
            <div role="tablist" aria-label="Execution or Risk Control" className="grid h-10 grid-cols-2 border-b border-line">
              <button
                type="button"
                role="tab"
                aria-selected={railMode === 'trade'}
                onClick={() => setRailMode('trade')}
                className={cx(
                  'relative flex items-center justify-center gap-1.5 text-[12px] font-semibold transition-colors',
                  railMode === 'trade' ? 'bg-bid/8 text-bid-fg' : 'text-fg-3 hover:text-fg-2',
                )}
              >
                Place Order
                <span className="text-[10px] font-normal opacity-75">Uni</span>
                {railMode === 'trade' ? <span className="absolute inset-x-0 bottom-0 h-0.5 bg-bid" /> : null}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={railMode === 'cap'}
                onClick={() => setRailMode('cap')}
                className={cx(
                  'relative flex items-center justify-center gap-1.5 border-l border-line text-[12px] font-semibold transition-colors',
                  railMode === 'cap' ? 'bg-accent/10 text-accent' : 'text-fg-3 hover:text-fg-2',
                )}
              >
                Set Max Cap
                <span className="text-[10px] font-normal opacity-75">Base</span>
                {railMode === 'cap' ? <span className="absolute inset-x-0 bottom-0 h-0.5 bg-accent" /> : null}
              </button>
            </div>

            {railMode === 'trade' ? (
              <div className="flex flex-col gap-3.5 p-3.5">
                {/* Fail-closed helper if this market has no cap yet */}
                {ready && limitStatus === 'unset' ? (
                  <Notice
                    tone="warn"
                    action={
                      <Button variant="ghost" size="xs" onClick={() => setRailMode('cap')}>
                        Set Cap
                      </Button>
                    }
                  >
                    {market.base} cap is unset (fail-closed). Publish a cap on Base first.
                  </Notice>
                ) : null}

                {/* Bot Strategy Selector */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-medium text-fg-2">
                      <AssetBadge symbol={market.symbol} size="xs" />
                      {market.symbol} Bot Strategy
                    </span>
                    <span className="text-fg-3">Shared cap</span>
                  </div>
                  <div role="tablist" aria-label="Strategy" className="grid grid-cols-3 gap-1 rounded-md border border-line bg-void/70 p-0.5">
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
                            'inline-flex h-7 items-center justify-center gap-1 rounded text-[11px] font-medium transition-colors',
                            active ? 'bg-raised-2 text-fg' : 'text-fg-3 hover:text-fg',
                          )}
                        >
                          <Icon size={12} className={active ? 'text-accent' : 'text-fg-3'} aria-hidden />
                          {STRATEGY_INFO[k].short}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <form
                  className="flex flex-col gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!tradeBtn.disabled) tradeBtn.onClick?.();
                  }}
                >
                  <Field
                    label="Limit Price (USD)"
                    htmlFor="term-price"
                    error={priceInput !== '' && !validPrice ? 'Enter a positive integer.' : null}
                  >
                    <input
                      id="term-price"
                      inputMode="numeric"
                      autoComplete="off"
                      value={priceInput}
                      onChange={(e) => setPriceInput(e.target.value.trim())}
                      className={cx(INPUT, 'num h-9 text-right text-[13px] font-semibold')}
                    />
                  </Field>

                  <Field
                    label="Size (Contracts)"
                    htmlFor="term-qty"
                    error={qtyInput !== '' && !validQty ? 'Enter a positive integer.' : null}
                  >
                    <input
                      id="term-qty"
                      inputMode="numeric"
                      autoComplete="off"
                      value={qtyInput}
                      onChange={(e) => setQtyInput(e.target.value.trim())}
                      className={cx(INPUT, 'num h-9 text-right text-[13px] font-semibold')}
                    />
                  </Field>

                  {/* Quick size presets */}
                  <div className="grid grid-cols-4 gap-1">
                    {ready && room > 0n ? (
                      <>
                        <Button variant="ghost" size="xs" onClick={() => setQtyInput((room / 4n || 1n).toString())}>25%</Button>
                        <Button variant="ghost" size="xs" onClick={() => setQtyInput((room / 2n || 1n).toString())}>50%</Button>
                        <Button variant="ghost" size="xs" onClick={() => setQtyInput(room.toString())}>100%</Button>
                        <Button
                          variant="ghost"
                          size="xs"
                          className="border-accent/40 text-accent"
                          onClick={() => setQtyInput((room + 15n).toString())}
                        >
                          +15 Trim
                        </Button>
                      </>
                    ) : (
                      ['10', '25', '50', '100'].map((v) => (
                        <Button key={v} variant="ghost" size="xs" onClick={() => setQtyInput(v)}>{v}</Button>
                      ))
                    )}
                  </div>

                  {/* Pre-Trade Guard Simulation */}
                  <dl className="flex flex-col gap-1.5 border-y border-line py-2.5 text-[11px]">
                    <div className="flex items-center justify-between">
                      <dt className="text-fg-3">Available Room</dt>
                      <dd className="num font-semibold text-fg">{ready ? `${room} contracts` : '—'}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-fg-3">Guard Verdict</dt>
                      <dd>{verdict ? <Tag tone={verdict.tone}>{verdict.label}</Tag> : <span className="text-fg-3">—</span>}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-fg-3">Reaches DemoVenue</dt>
                      <dd className="num font-medium text-fg">{verdict ? `${verdict.accepted} contracts` : '—'}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-fg-3">Room After</dt>
                      <dd className="num text-fg-2">{verdict ? `${verdict.roomAfter} contracts` : '—'}</dd>
                    </div>
                  </dl>

                  <Button
                    type="submit"
                    size="lg"
                    disabled={tradeBtn.disabled}
                    className={cx(
                      'w-full font-semibold',
                      tradeBtn.isBuy && 'bg-bid text-[#071510] not-disabled:hover:brightness-108',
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
              <div className="flex flex-col gap-3.5 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <AssetBadge symbol={market.symbol} size="sm" />
                    <div>
                      <span className="text-[10px] font-medium tracking-wider text-fg-3 uppercase">{market.base} Active Cap</span>
                      <div className="mt-0.5 flex items-baseline gap-1.5">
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
                  {ready ? <LimitStatus status={limitStatus} seconds={limitStatus === 'pending' ? pendingFor : (latestLimit?.latencySec ?? null)} /> : null}
                </div>

                <form
                  className="flex flex-col gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!capBtn.disabled) capBtn.onClick?.();
                  }}
                >
                  <Field
                    label="Target Max Long (Contracts)"
                    htmlFor="term-cap"
                    error={capInput !== '' && !validCap ? 'Enter a whole number.' : null}
                  >
                    <input
                      id="term-cap"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder={ready ? limit.toString() : '100'}
                      value={capInput}
                      onChange={(e) => setCapInput(e.target.value.trim())}
                      className={cx(INPUT, 'num h-9 text-right text-[13px] font-semibold')}
                    />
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
                    <div className="flex flex-wrap gap-1">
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

                  <Button type="submit" size="lg" className="w-full font-semibold" disabled={capBtn.disabled}>
                    {capBtn.label}
                  </Button>

                  {mounted && isConnected && chainId === BASE && !isOwner ? (
                    <p className="text-[11px] text-warn">
                      Switch to trader wallet ({TRADER.slice(0, 6)}…{TRADER.slice(-4)}) to publish on Base.
                    </p>
                  ) : null}
                </form>

                {/* Live 3-Hop Cross-Chain Relay Status */}
                <div className="border-t border-line pt-3">
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-[10px] font-medium tracking-wider text-fg-3 uppercase">
                      Cross-Chain Relay
                    </span>
                    <Link href="/loop" className="text-[11px] text-accent hover:underline">
                      All Proofs →
                    </Link>
                  </div>
                  <LoopStepper steps={[...capSteps]} />
                </div>
              </div>
            )}
          </div>

          {/* BOTTOM OF RIGHT RAIL: Guard Account Margin / Risk Summary (Hyperliquid Account Equity pattern) */}
          <div className="border-t border-line bg-void/45 p-3.5">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wider text-fg-2 uppercase">
                <ShieldCheck size={14} className="text-accent" aria-hidden />
                Guard Risk Summary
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
                ) : null}
              </div>
            </div>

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

            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-line pt-2.5 text-[11px]">
              <div className="flex items-center justify-between">
                <dt className="text-fg-3">Shared Cap</dt>
                <dd className="num font-semibold text-fg">{ready ? (limitStatus === 'unset' ? 'Unset' : limit.toString()) : '—'}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-fg-3">Room Left</dt>
                <dd className={cx('num font-semibold', room === 0n && limit > 0n ? 'text-warn' : 'text-bid-fg')}>
                  {ready ? room.toString() : '—'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-fg-3">Filled</dt>
                <dd className="num text-bid-fg">{ready ? filled.toString() : '—'}</dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-fg-3">Open Bids</dt>
                <dd className="num text-accent">{ready ? open.toString() : '—'}</dd>
              </div>
            </dl>

            {/* Compact 3-Bot breakdown shown on < xl screens where the middle OrderBook/Bots column is hidden */}
            {exposureApi.data ? (
              <div className="mt-2.5 flex flex-col gap-1 border-t border-line pt-2.5 text-[11px] xl:hidden">
                <span className="text-[10px] font-medium tracking-wider text-fg-3 uppercase">3-Bot Allocation</span>
                {exposureApi.data.byStrategy.map((s) => (
                  <div key={s.strategy} className="flex items-center justify-between">
                    <span className="text-fg-2">{STRATEGY_LABEL[s.strategy]}</span>
                    <span className="num text-fg-3">
                      <span className="text-bid-fg">{s.filled}</span> filled · <span className="text-accent">{s.open}</span> open
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </aside>
      </div>
    </div>
  );
}
