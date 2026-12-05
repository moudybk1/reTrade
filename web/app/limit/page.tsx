'use client';

import { ArrowLeft, ArrowRight, Lightning } from '@phosphor-icons/react';
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAccount, useConnect, useReadContract, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from 'wagmi';
import { ApiDown, Empty, ExposureBar, IndexerDown, LimitStatus, LoopStepper, Num, TxLink, short, useToast } from '@/components/guard';
import { AssetBadge, useMarket } from '@/components/market';
import { Button, ButtonLink, Field, INPUT, Notice, Panel, Skeleton, Tag, cx } from '@/components/ui';
import { clock, useApi, useNow } from '@/lib/api';
import type { LimitRow, Loop, Page } from '@/lib/api';
import { ADDRESS, BASE, LASNA, LOCAL, TRADER, UNICHAIN, guardAbi, registryAbi } from '@/lib/config';

const poll = { refetchInterval: 2000 };

export default function LimitPage() {
  const toast = useToast();
  const now = useNow();
  const { market } = useMarket();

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
  const history = useApi<Page<LimitRow>>(`/markets/${market.symbol}/limits?limit=20`);
  const lastLoop = useApi<Page<Loop>>(`/loops?kind=limit&market=${market.symbol}&limit=1`);

  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { switchChain } = useSwitchChain();
  const write = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: write.data, chainId: BASE });

  const [input, setInput] = useState('');
  const [mounted, setMounted] = useState(false);
  const writeMarket = useRef<string | null>(null);
  const seenNonce = useRef<bigint | null>(null);
  const pendingSince = useRef<number | null>(null);

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    setInput('');
    seenNonce.current = null;
    pendingSince.current = null;
  }, [market.symbol]);

  const [regMax, regNonce, regAt] = registry.data ?? [0n, 0n, 0n];
  const [limit, guardNonce, filled, open] = book.data ?? [0n, 0n, 0n, 0n];
  const ready = registry.data !== undefined && book.data !== undefined;
  const status = regNonce === 0n ? 'unset' : regNonce > guardNonce ? 'pending' : 'applied';
  const pendingFor = status === 'pending' ? Math.max(0, now - Number(regAt)) : null;
  const latest = history.data?.items[0];

  const lastErr = useRef<Error | null>(null);
  useEffect(() => {
    const err = write.error;
    if (!err || lastErr.current === err) return;
    lastErr.current = err;
    if (/UserRejectedRequestError|user rejected|denied transaction/i.test(err.message)) {
      toast('Cap update cancelled in wallet.');
    } else {
      const msg = ('shortMessage' in err && typeof err.shortMessage === 'string' ? err.shortMessage : err.message).split('\n')[0];
      toast(`Base tx failed: ${msg}`, 'warn');
    }
  }, [write.error, toast]);

  useEffect(() => {
    if (receipt.isSuccess && receipt.data?.status === 'success') toast('Limit confirmed on Base Sepolia. Waiting for Reactive callback.');
    else if (receipt.isError || receipt.data?.status === 'reverted') toast('Transaction failed. Your limit is unchanged.', 'warn');
  }, [receipt.isSuccess, receipt.isError, receipt.data?.status, toast]);

  useEffect(() => {
    if (!ready) return;
    if (status === 'pending' && pendingSince.current === null) pendingSince.current = Number(regAt);
    if (seenNonce.current !== null && guardNonce > seenNonce.current && pendingSince.current !== null) {
      toast(`Limit enforced on Unichain Sepolia in ${Math.max(0, Math.floor(Date.now() / 1000) - pendingSince.current)} s.`);
      pendingSince.current = null;
    }
    seenNonce.current = guardNonce;
  }, [ready, status, guardNonce, regAt, toast]);

  const valid = /^\d{1,30}$/.test(input);
  const next = valid ? BigInt(input) : null;
  const used = filled + open;
  const sliderMax = Math.max(Number(limit) + 100, Number(used) + 100, 200);
  const sliderVal = next !== null ? Math.min(sliderMax, Number(next)) : Number(limit);

  let preview: { tone: 'neutral' | 'bid' | 'accent' | 'warn'; text: string } | null = null;
  if (next !== null && ready) {
    if (next === limit && status === 'applied') preview = { tone: 'neutral', text: 'Same as the current active limit.' };
    else if (next === 0n && open > 0n)
      preview = { tone: 'warn', text: `Cancels open bids newest first, up to 8 per callback (enforce() continues), and rejects new orders. Filled (${filled}) is not sold.` };
    else if (next === 0n) preview = { tone: 'warn', text: 'A cap of 0 rejects every strategy order.' };
    else if (next < filled && open > 0n)
      preview = { tone: 'warn', text: `Below filled (${filled}). Cancels open bids newest first, up to 8 per callback (enforce() continues); new orders rejected.` };
    else if (next < filled)
      preview = { tone: 'warn', text: `Below filled (${filled}). Guard never sells filled positions; new orders are rejected.` };
    else if (next < used)
      preview = { tone: 'accent', text: `Reactive callback cancels newest bids to free ${used - next}+ contracts, up to 8 bids per callback (enforce() continues).` };
    else if (next < limit) preview = { tone: 'neutral', text: 'Reduces available room. No open orders need to be cancelled.' };
    else if (next > limit) preview = { tone: 'bid', text: `Adds +${next - limit} contracts of shared room across all three strategies.` };
  }

  const isTrader = address?.toLowerCase() === TRADER.toLowerCase();
  const busy = write.isPending || (!!write.data && receipt.isLoading);
  let action: { label: string; onClick?: () => void; disabled?: boolean };
  if (!mounted || !isConnected) {
    action = {
      label: 'Connect Owner Wallet',
      onClick: () =>
        connect(
          { connector: connectors[0] },
          {
            onError: (err) => {
              if (err.name === 'UserRejectedRequestError') return;
              toast('No browser wallet found. Install MetaMask or another wallet extension.', 'warn');
            },
          },
        ),
    };
  } else if (chainId !== BASE) action = { label: 'Switch To Base Sepolia', onClick: () => switchChain({ chainId: BASE }) };
  else if (write.isPending) action = { label: 'Confirm In Wallet…', disabled: true };
  else if (busy) action = { label: 'Publishing On Base…', disabled: true };
  else {
    action = {
      label: next !== null ? `Publish ${market.base} Cap → ${next.toString()}` : `Publish ${market.base} Cap`,
      disabled: next === null || !isTrader || (ready && next === limit && status === 'applied'),
      onClick: () => {
        writeMarket.current = market.symbol;
        write.writeContract({ address: ADDRESS.registry, abi: registryAbi, functionName: 'setLimit', args: [market.id, next!], chainId: BASE });
      },
    };
  }

  const loop = lastLoop.data?.items[0];
  const inFlight = status === 'pending';
  const latestMatchesNonce = !!latest && BigInt(latest.nonce) === regNonce;
  const writeForThisMarket = !!write.data && writeMarket.current === market.symbol;
  const writeIsOld =
    writeForThisMarket &&
    !!history.data?.items.some((r) => r.originTx.toLowerCase() === write.data!.toLowerCase() && BigInt(r.nonce) < regNonce);
  const originTx =
    (latestMatchesNonce ? latest.originTx : null) ||
    (inFlight && writeForThisMarket && !writeIsOld ? write.data : null) ||
    (!inFlight ? latest?.originTx || loop?.origin.txHash || null : null);
  const loopMatchesOrigin = !!loop && !!originTx && loop.origin.txHash.toLowerCase() === originTx.toLowerCase();
  const reactiveTx = loopMatchesOrigin ? loop.reactive?.txHash : null;
  const callbackTx = inFlight ? null : latestMatchesNonce ? latest.appliedTx : null;

  const steps = [
    { title: 'Origin · LimitSet', subtitle: 'Signed on Base Sepolia', chainId: BASE, hash: originTx, state: originTx ? 'done' : busy ? 'running' : 'todo' },
    { title: 'Relay · Forwarded', subtitle: 'Reactive Lasna emits callback', chainId: LASNA, hash: reactiveTx, state: reactiveTx || (!inFlight && callbackTx) ? 'done' : inFlight ? 'running' : 'todo' },
    { title: 'Applied · LimitApplied', subtitle: 'ExposureGuard enforces on Unichain', chainId: UNICHAIN, hash: callbackTx, state: callbackTx ? 'done' : inFlight ? 'running' : 'todo' },
  ] as const;

  const delta = next !== null && ready ? next - limit : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
          <ButtonLink href="/trade" variant="subtle" size="sm">
            <ArrowLeft size={14} aria-hidden />
            Terminal
          </ButtonLink>
          <div>
            <h1 className="text-[20px] font-bold tracking-[-0.02em] text-fg">Cross Chain Cap Governance</h1>
            <p className="text-[12.5px] text-fg-3">Set shared strategy limits on Base Sepolia; Reactive enforces them on Unichain.</p>
          </div>
        </div>
        {ready ? <LimitStatus status={status} seconds={status === 'pending' ? pendingFor : (latest?.latencySec ?? 2)} /> : null}
      </div>

      {history.isError ? <ApiDown retry={() => history.refetch()} /> : null}

      <div className="grid items-start gap-5 lg:grid-cols-12">
        <div className="bezel-shell lg:col-span-7">
          <div className="bezel-core flex flex-col gap-5 p-5">
            {!ready ? (
              <Skeleton className="h-16" />
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line pb-4">
                <div className="flex items-center gap-3">
                  <AssetBadge symbol={market.symbol} size="lg" />
                  <div>
                    <span className="label block">{market.symbol} Active Cap</span>
                    <div className="mt-0.5 flex items-baseline gap-1.5">
                      <Num value={limit.toString()} className="text-[30px] font-bold text-fg" />
                      <span className="text-[12px] text-fg-3">contracts</span>
                    </div>
                  </div>
                </div>

                {next !== null && delta !== null && delta !== 0n ? (
                  <div className="flex items-center gap-4">
                    <ArrowRight size={16} className="text-fg-3" aria-hidden />
                    <div className="text-right">
                      <span className="label block">Proposed Cap</span>
                      <div className="mt-0.5 flex items-baseline justify-end gap-2">
                        <Num value={next.toString()} className="text-[30px] font-bold text-accent" />
                        <Tag tone={delta > 0n ? 'bid' : 'warn'}>{delta > 0n ? `+${delta.toString()}` : delta.toString()}</Tag>
                      </div>
                    </div>
                  </div>
                ) : status === 'pending' ? (
                  <div className="text-right">
                    <Tag tone="warn">Pending Sync</Tag>
                    <p className="num mt-1 text-[12px] text-fg-2">{regMax.toString()} contracts on Base</p>
                  </div>
                ) : null}
              </div>
            )}

            {ready ? (
              <ExposureBar
                limit={Number(limit)}
                filled={Number(filled)}
                open={Number(open)}
                proposedLimit={next !== null && next <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(next) : null}
              />
            ) : null}

            <form
              className="flex flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                if (!action.disabled) action.onClick?.();
              }}
            >
              <Field label="Target Max Long (Contracts)" htmlFor="new-limit" error={input !== '' && !valid ? 'Enter a whole number.' : null}>
                <div className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      id="new-limit"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder={ready ? limit.toString() : '100'}
                      value={input}
                      onChange={(e) => setInput(e.target.value.trim())}
                      className={cx(INPUT, 'num max-w-48 text-right text-[16px] font-bold')}
                    />
                    {ready ? (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button variant="subtle" size="xs" onClick={() => setInput('0')}>
                          0 (Freeze)
                        </Button>
                        {filled > 0n ? (
                          <Button variant="subtle" size="xs" onClick={() => setInput(filled.toString())}>
                            Filled ({filled.toString()})
                          </Button>
                        ) : null}
                        {open > 0n ? (
                          <Button
                            variant="ghost"
                            size="xs"
                            className="border-accent/45 bg-accent/10 text-accent"
                            onClick={() => setInput((filled + open / 2n).toString())}
                          >
                            <Lightning size={11} weight="fill" aria-hidden />
                            Test Auto Cancel
                          </Button>
                        ) : null}
                        {limit >= 20n ? (
                          <Button variant="subtle" size="xs" onClick={() => setInput((limit - 20n).toString())}>
                            −20
                          </Button>
                        ) : null}
                        <Button variant="subtle" size="xs" onClick={() => setInput((limit + 25n).toString())}>
                          +25
                        </Button>
                        <Button variant="subtle" size="xs" onClick={() => setInput((limit + 50n).toString())}>
                          +50
                        </Button>
                      </div>
                    ) : null}
                  </div>
                  {ready ? (
                    <input
                      type="range"
                      aria-label="Target cap slider"
                      min={0}
                      max={sliderMax}
                      value={sliderVal}
                      onChange={(e) => setInput(e.target.value)}
                      className="pro-slider"
                    />
                  ) : null}
                </div>
              </Field>

              {preview ? <Notice tone={preview.tone}>{preview.text}</Notice> : null}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <Button type="submit" size="lg" disabled={action.disabled}>
                  {action.label}
                </Button>
                {!mounted || !isConnected ? (
                  <span className="text-[12px] text-fg-3">
                    Owner wallet <span className="font-mono text-fg-2">{short(TRADER)}</span>
                  </span>
                ) : chainId === BASE && !isTrader ? (
                  <span className="text-[12px] text-warn">Switch to owner wallet ({short(TRADER)}) to publish.</span>
                ) : null}
              </div>

              {LOCAL ? (
                <p className="text-[11px] text-fg-3">
                  Local Base Anvil <span className="font-mono">127.0.0.1:8545</span> (Chain 84532)
                </p>
              ) : null}
            </form>
          </div>
        </div>

        <Panel
          title="Cross Chain Propagation"
          subtitle="Base → Lasna → Unichain"
          className="lg:col-span-5"
          bodyClassName="flex flex-col gap-4 p-5"
        >
          <LoopStepper steps={[...steps]} />
          {pendingFor !== null && pendingFor > 60 ? (
            <Notice tone="warn">
              Still syncing across chains. The previous cap holds safely until callback confirmation.{' '}
              <Link href="/loop" className="underline underline-offset-2">
                Inspect Proofs
              </Link>
            </Notice>
          ) : null}
        </Panel>
      </div>

      <Panel title={`${market.symbol} Limit History`}>
        {history.isLoading ? (
          <div className="flex flex-col gap-2 p-5">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-8" />
            ))}
          </div>
        ) : history.isError ? (
          <Empty
            title="Limit history unavailable"
            action={
              <Button variant="ghost" size="xs" onClick={() => history.refetch()}>
                Retry
              </Button>
            }
          >
            <IndexerDown dev={<>Start <code className="rounded bg-void px-1.5 py-0.5 font-mono text-accent">npm run indexer</code> to inspect historical cap changes.</>} />
          </Empty>
        ) : !history.data || history.data.items.length === 0 ? (
          <Empty title={`No cap updates published for ${market.symbol} yet`}>
            Publish a cap above on Base Sepolia to create your first cross chain enforcement record.
          </Empty>
        ) : (
          <div className="scroll">
            <table className="w-full min-w-[680px] text-[13px]">
              <thead>
                <tr className="border-b border-line bg-void/25 text-left">
                  <th className="label px-4 py-2.5 sm:px-5">Time</th>
                  <th className="label px-4 py-2.5 text-right">Max Cap</th>
                  <th className="label px-4 py-2.5 text-right">Nonce</th>
                  <th className="label px-4 py-2.5">Status</th>
                  <th className="label px-4 py-2.5 text-right">Sync Speed</th>
                  <th className="label px-4 py-2.5">Base Origin</th>
                  <th className="label px-4 py-2.5 sm:px-5">Unichain Callback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-subtle">
                {history.data.items.map((r) => (
                  <tr key={r.nonce} className="transition-colors hover:bg-raised/50">
                    <td className="num px-4 py-2.5 text-fg-3 sm:px-5">{clock(r.originTs)}</td>
                    <td className="num px-4 py-2.5 text-right font-bold text-fg">{r.maxLong}</td>
                    <td className="num px-4 py-2.5 text-right text-fg-3">#{r.nonce}</td>
                    <td className="px-4 py-2.5">
                      <Tag tone={r.status === 'applied' ? 'bid' : r.status === 'pending' ? 'warn' : 'neutral'}>{r.status}</Tag>
                    </td>
                    <td className="num px-4 py-2.5 text-right text-bid-fg">
                      {r.latencySec !== null ? `${r.latencySec} s` : <span className="text-fg-3">pending</span>}
                    </td>
                    <td className="px-4 py-2.5">
                      <TxLink chainId={BASE} hash={r.originTx} />
                    </td>
                    <td className="px-4 py-2.5 sm:px-5">
                      {r.appliedTx ? <TxLink chainId={UNICHAIN} hash={r.appliedTx} /> : <span className="text-[12px] text-fg-3">{r.status}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
