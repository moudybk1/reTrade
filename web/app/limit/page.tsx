'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useAccount, useConnect, useReadContract, useSwitchChain, useWaitForTransactionReceipt, useWriteContract } from 'wagmi';
import { ExposureBar, LimitStatus, LoopStepper, Stat, TxLink, useToast } from '@/components/guard';
import { Button, Field, INPUT, Panel, Skeleton, Tag, cx } from '@/components/ui';
import { clock, useApi, useNow } from '@/lib/api';
import type { LimitRow, Loop, Page } from '@/lib/api';
import { ADDRESS, BASE, LASNA, MARKET, TRADER, UNICHAIN, guardAbi, registryAbi } from '@/lib/config';

const poll = { refetchInterval: 2000 };

export default function LimitPage() {
  const toast = useToast();
  const now = useNow();

  // The numbers that matter are read from chain, not from the indexer.
  const registry = useReadContract({ address: ADDRESS.registry, abi: registryAbi, functionName: 'limits', args: [TRADER, MARKET.id], chainId: BASE, query: poll });
  const book = useReadContract({ address: ADDRESS.guard, abi: guardAbi, functionName: 'books', args: [MARKET.id], chainId: UNICHAIN, query: poll });
  const history = useApi<Page<LimitRow>>(`/markets/${MARKET.symbol}/limits?limit=20`);
  const lastLoop = useApi<Page<Loop>>('/loops?kind=limit&limit=1');

  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { switchChain } = useSwitchChain();
  const write = useWriteContract();
  const receipt = useWaitForTransactionReceipt({ hash: write.data, chainId: BASE });

  const [input, setInput] = useState('');
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [regMax, regNonce, regAt] = registry.data ?? [0n, 0n, 0n];
  const [limit, guardNonce, filled, open] = book.data ?? [0n, 0n, 0n, 0n];
  const ready = registry.data !== undefined && book.data !== undefined;
  const status = regNonce === 0n ? 'unset' : regNonce > guardNonce ? 'pending' : 'applied';
  const pendingFor = status === 'pending' ? Math.max(0, now - Number(regAt)) : null;
  const latest = history.data?.items[0];

  // ---- toasts: confirmed, failed, applied
  useEffect(() => {
    if (receipt.isSuccess) toast('Limit sent. Waiting for the callback.');
    if (receipt.isError || receipt.data?.status === 'reverted') toast('Transaction failed. Your limit is unchanged.', 'warn');
  }, [receipt.isSuccess, receipt.isError, receipt.data?.status, toast]);
  const seenNonce = useRef<bigint | null>(null);
  const pendingSince = useRef<number | null>(null);
  useEffect(() => {
    if (!ready) return;
    if (status === 'pending' && pendingSince.current === null) pendingSince.current = Number(regAt);
    if (seenNonce.current !== null && guardNonce > seenNonce.current && pendingSince.current !== null) {
      toast(`Limit applied in ${Math.max(0, Math.floor(Date.now() / 1000) - pendingSince.current)} s.`);
      pendingSince.current = null;
    }
    seenNonce.current = guardNonce;
  }, [ready, status, guardNonce, regAt, toast]);

  // ---- form
  const valid = /^\d{1,30}$/.test(input);
  const next = valid ? BigInt(input) : null;
  const used = filled + open;
  let preview: string | null = null;
  if (next !== null && ready) {
    if (next === 0n) preview = 'A limit of 0 rejects every order.';
    else if (next < filled) preview = `Filled size (${filled}) is above this limit. Guard will not sell it. New orders are rejected.`;
    else if (next < used) preview = `This will cancel up to ${used - next} open contracts, newest first.`;
    else if (next < limit) preview = 'No orders are cancelled.';
    else if (next > limit) preview = `Adds ${next - limit} contracts of room.`;
    else preview = 'Same as the current limit.';
  }

  const isTrader = address?.toLowerCase() === TRADER.toLowerCase();
  const busy = write.isPending || (!!write.data && receipt.isLoading);
  let action: { label: string; onClick?: () => void; disabled?: boolean };
  if (!mounted || !isConnected) action = { label: 'Connect Wallet', onClick: () => connect({ connector: connectors[0] }) };
  else if (chainId !== BASE) action = { label: 'Switch To Base Sepolia', onClick: () => switchChain({ chainId: BASE }) };
  else if (write.isPending) action = { label: 'Confirm In Wallet…', disabled: true };
  else if (busy) action = { label: 'Setting Limit…', disabled: true };
  else {
    action = {
      label: 'Set Limit',
      disabled: next === null || !isTrader || (ready && next === limit && status === 'applied'),
      // A rejected or closed wallet prompt is not an error: the form just returns to rest.
      onClick: () => write.writeContract({ address: ADDRESS.registry, abi: registryAbi, functionName: 'setLimit', args: [MARKET.id, next!], chainId: BASE }),
    };
  }

  // ---- propagation: the newest limit loop, origin leg first
  const loop = lastLoop.data?.items[0];
  const inFlight = status === 'pending';
  const originTx = (inFlight && write.data) || latest?.originTx || loop?.origin.txHash;
  const loopIsLatest = loop && latest && loop.origin.txHash === latest.originTx;
  const reactiveTx = loopIsLatest ? loop.reactive?.txHash : null;
  const callbackTx = inFlight ? null : latest?.appliedTx;
  const steps = [
    { title: 'Origin', chainId: BASE, hash: originTx, state: originTx ? 'done' : busy ? 'running' : 'todo' },
    { title: 'Reactive', chainId: LASNA, hash: reactiveTx, state: reactiveTx || (!inFlight && callbackTx) ? 'done' : inFlight ? 'running' : 'todo' },
    { title: 'Callback', chainId: UNICHAIN, hash: callbackTx, state: callbackTx ? 'done' : inFlight ? 'running' : 'todo' },
  ] as const;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className="display text-[28px] leading-8">Limit</h1>
        <p className="text-fg-2">Set on Base Sepolia. Enforced on Unichain Sepolia.</p>
      </header>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Panel title="Max Long" aside={MARKET.symbol} bodyClassName="flex flex-col gap-5 p-4">
          {!ready ? (
            <Skeleton className="h-[54px] w-40" />
          ) : status === 'unset' ? (
            <p className="text-fg-2">No limit yet. All orders are rejected.</p>
          ) : (
            <div className="flex flex-wrap items-end gap-x-8 gap-y-3">
              <Stat label="Current" value={limit.toString()} unit="contracts" />
              {status === 'pending' ? (
                <span className="flex items-center gap-2 pb-1.5 text-[13px] text-fg-2">
                  <Tag tone="warn">Pending</Tag>
                  <span>
                    <span className="num">{regMax.toString()}</span> contracts set on Base Sepolia
                  </span>
                </span>
              ) : null}
            </div>
          )}

          {ready && status !== 'unset' ? <ExposureBar limit={Number(limit)} filled={Number(filled)} open={Number(open)} /> : null}

          <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!action.disabled) action.onClick?.(); }}>
            <Field
              label="New Limit"
              htmlFor="new-limit"
              error={input !== '' && !valid ? 'Enter a whole number of contracts.' : null}
              hint={preview}
            >
              <div className="flex items-center gap-2">
                <input
                  id="new-limit"
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="0"
                  value={input}
                  onChange={(e) => setInput(e.target.value.trim())}
                  className={cx(INPUT, 'num max-w-56 text-right')}
                />
                <span className="text-[13px] text-fg-2">contracts</span>
              </div>
            </Field>
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="lg" className="sm:h-9 sm:px-3.5 sm:text-[14px]" disabled={action.disabled}>
                {action.label}
              </Button>
              {mounted && isConnected && chainId === BASE && !isTrader ? (
                <p className="text-[13px] text-fg-2">
                  This guard follows <span className="font-mono">{TRADER.slice(0, 6)}…{TRADER.slice(-4)}</span>. Connect that wallet to change its limit.
                </p>
              ) : null}
            </div>
          </form>
        </Panel>

        <Panel
          title="Propagation"
          aside={ready ? <LimitStatus status={status} seconds={status === 'pending' ? pendingFor : (latest?.latencySec ?? null)} /> : null}
          bodyClassName="flex flex-col gap-4 p-4"
        >
          <LoopStepper steps={[...steps]} />
          {pendingFor !== null && pendingFor > 60 ? (
            <p className="text-[13px] text-warn">
              Still pending. The old limit applies until the callback lands.{' '}
              <Link href="/loop" className="underline underline-offset-2">Open Loop</Link>
            </p>
          ) : null}
        </Panel>
      </div>

      <Panel title="Limit History">
        {!history.data ? (
          <div className="flex flex-col gap-2 p-3">
            {[0, 1, 2].map((i) => <Skeleton key={i} className="h-5" />)}
          </div>
        ) : history.data.items.length === 0 ? (
          <p className="p-3 text-[13px] text-fg-2">No limits set yet.</p>
        ) : (
          <div className="scroll">
            <table className="w-full min-w-[640px] text-[13px]">
              <thead>
                <tr className="border-b border-line text-left">
                  <th className="label px-3 py-2">Time</th>
                  <th className="label px-3 py-2 text-right">Limit</th>
                  <th className="label px-3 py-2 text-right">Nonce</th>
                  <th className="label px-3 py-2 text-right">Latency</th>
                  <th className="label px-3 py-2">Origin</th>
                  <th className="label px-3 py-2">Callback</th>
                </tr>
              </thead>
              <tbody>
                {history.data.items.map((r) => (
                  <tr key={r.nonce} className="border-b border-line last:border-0">
                    <td className="num px-3 py-2 text-fg-2">{clock(r.originTs)}</td>
                    <td className="num px-3 py-2 text-right">{r.maxLong}</td>
                    <td className="num px-3 py-2 text-right text-fg-2">{r.nonce}</td>
                    <td className="num px-3 py-2 text-right">{r.latencySec === null ? <span className="text-warn">pending</span> : `${r.latencySec} s`}</td>
                    <td className="px-3 py-2"><TxLink chainId={BASE} hash={r.originTx} /></td>
                    <td className="px-3 py-2">{r.appliedTx ? <TxLink chainId={UNICHAIN} hash={r.appliedTx} /> : <span className="text-fg-3">pending</span>}</td>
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
