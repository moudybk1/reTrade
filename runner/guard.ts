// Everything the runner scripts share: the GuardClient from docs/08-api.md, the origin
// actions (setLimit, fill, venueCancel) and tracing one loop across the three chains.
import { parseEventLogs } from 'viem';
import type { Hex } from 'viem';
import { guardAbi, reactiveAbi, registryAbi, venueAbi } from '../shared/abi.ts';
import { MARKET_ID, PLACE_BID_GAS, STRATEGY, deployments, publicClient, sleep, walletClient } from '../shared/config.ts';
import type { Strategy } from '../shared/config.ts';

const d = deployments();
const { registry, venue, guard, reactive } = d.contracts;
export const base = publicClient('base');
export const uni = publicClient('unichain');
export const lasna = publicClient('lasna');

async function send(chain: 'base' | 'unichain', hash: Hex) {
  const receipt = await (chain === 'base' ? base : uni).waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Transaction reverted: ${hash}`);
  return receipt;
}

// ---------------------------------------------------------------- GuardClient

export type SubmitResult = {
  status: 'reserved' | 'trimmed' | 'rejected';
  orderId: bigint | null;
  requested: bigint;
  accepted: bigint;
  remainingAfter: bigint;
  txHash: Hex;
};

/** Every strategy goes through here. Strategies must continue with `accepted`, not `qty`. */
export async function submit(strategy: Strategy, price: bigint, qty: bigint): Promise<SubmitResult> {
  const txHash = await walletClient('unichain', 'operator').writeContract({
    address: guard.address,
    abi: guardAbi,
    functionName: 'placeBid',
    args: [MARKET_ID, STRATEGY[strategy], price, qty],
    gas: PLACE_BID_GAS,
  });
  const logs = parseEventLogs({ abi: guardAbi, logs: (await send('unichain', txHash)).logs });
  const reserved = logs.find((l) => l.eventName === 'Reserved');
  if (reserved?.eventName !== 'Reserved') {
    return { status: 'rejected', orderId: null, requested: qty, accepted: 0n, remainingAfter: 0n, txHash };
  }
  const { orderId, requested, accepted, remainingAfter } = reserved.args;
  return { status: accepted < requested ? 'trimmed' : 'reserved', orderId, requested, accepted, remainingAfter, txHash };
}

export async function cancel(orderId: bigint): Promise<{ released: bigint; txHash: Hex }> {
  const txHash = await walletClient('unichain', 'operator').writeContract({
    address: guard.address,
    abi: guardAbi,
    functionName: 'cancelBid',
    args: [orderId],
  });
  const logs = parseEventLogs({ abi: guardAbi, logs: (await send('unichain', txHash)).logs, eventName: 'Released' });
  return { released: logs[0]?.args.releasedQty ?? 0n, txHash };
}

export async function exposure() {
  const [limit, limitNonce, filled, open] = await uni.readContract({
    address: guard.address,
    abi: guardAbi,
    functionName: 'books',
    args: [MARKET_ID],
  });
  const used = filled + open;
  return { limit, limitNonce, filled, open, remaining: limit > used ? limit - used : 0n };
}

// ---------------------------------------------------------------- loops

export type Loop = {
  kind: 'limit' | 'fill' | 'cancel';
  originTx: Hex;
  reactiveTx: Hex;
  callbackTx: Hex;
  /** Guard event timestamp minus origin event timestamp. Both on-chain, 1 s resolution. */
  latencySec: number;
  /** Wall clock from sending the origin tx to seeing the guard event. */
  wallMs: number;
};

const KIND = { limit: 1, fill: 2, cancel: 3 } as const;
const TIMEOUT_MS = 120_000;

type Origin = { kind: Loop['kind']; ref: bigint; value: bigint; tx: Hex; ts: bigint; sentAt: number; from: Mark };
type Mark = { uni: bigint; lasna: bigint };
const mark = async (): Promise<Mark> => ({ uni: await uni.getBlockNumber(), lasna: await lasna.getBlockNumber() });

/** Waits for the reactive tx on Lasna and the callback tx on Unichain that belong to one origin event. */
async function trace(o: Origin): Promise<Loop> {
  let reactiveTx: Hex | undefined;
  let callback: { tx: Hex; ts: bigint } | undefined;

  while (!reactiveTx || !callback) {
    if (Date.now() - o.sentAt > TIMEOUT_MS) {
      throw new Error(
        `${o.kind} loop timed out (reactive tx ${reactiveTx ?? 'missing'}, callback ${callback?.tx ?? 'missing'}). ` +
          'Check both contracts for debt (coverDebt), the guard balance, and the callback gas limit.',
      );
    }
    if (!reactiveTx) {
      const logs = await lasna.getContractEvents({
        address: reactive.address,
        abi: reactiveAbi,
        eventName: 'Forwarded',
        args: { kind: KIND[o.kind], ref: o.ref },
        fromBlock: o.from.lasna,
      });
      reactiveTx = logs.find((l) => l.args.value === o.value)?.transactionHash;
    }
    if (!callback) {
      if (o.kind === 'limit') {
        const logs = await uni.getContractEvents({
          address: guard.address,
          abi: guardAbi,
          eventName: 'LimitApplied',
          fromBlock: o.from.uni,
        });
        const hit = logs.find((l) => l.args.nonce === o.value);
        if (hit) callback = { tx: hit.transactionHash, ts: hit.args.timestamp! };
      } else if (o.kind === 'fill') {
        const logs = await uni.getContractEvents({
          address: guard.address,
          abi: guardAbi,
          eventName: 'FillApplied',
          args: { orderId: o.ref },
          fromBlock: o.from.uni,
        });
        const hit = logs.find((l) => l.args.filledTotal! >= o.value);
        if (hit) callback = { tx: hit.transactionHash, ts: hit.args.timestamp! };
      } else {
        const logs = await uni.getContractEvents({
          address: guard.address,
          abi: guardAbi,
          eventName: 'Released',
          args: { orderId: o.ref },
          fromBlock: o.from.uni,
        });
        const hit = logs.find((l) => l.args.reason === 3);
        if (hit) callback = { tx: hit.transactionHash, ts: hit.args.timestamp! };
      }
    }
    if (!reactiveTx || !callback) await sleep(250);
  }
  return {
    kind: o.kind,
    originTx: o.tx,
    reactiveTx,
    callbackTx: callback.tx,
    latencySec: Number(callback.ts - o.ts),
    wallMs: Date.now() - o.sentAt,
  };
}

// ---------------------------------------------------------------- origin actions

/** Trader sets the limit on Base Sepolia; resolves once LimitApplied lands on Unichain Sepolia. */
export async function setLimit(maxLong: bigint): Promise<Loop> {
  const from = await mark();
  const sentAt = Date.now();
  const tx = await walletClient('base', 'deployer').writeContract({
    address: registry.address,
    abi: registryAbi,
    functionName: 'setLimit',
    args: [MARKET_ID, maxLong],
  });
  const [ev] = parseEventLogs({ abi: registryAbi, logs: (await send('base', tx)).logs, eventName: 'LimitSet' });
  return trace({ kind: 'limit', ref: BigInt(MARKET_ID), value: ev.args.nonce, tx, ts: ev.args.timestamp, sentAt, from });
}

/** Demo taker fills a bid on the venue; resolves once FillApplied lands on the guard. */
export async function fill(orderId: bigint, qty: bigint): Promise<Loop> {
  const from = await mark();
  const sentAt = Date.now();
  const tx = await walletClient('unichain', 'taker').writeContract({
    address: venue.address,
    abi: venueAbi,
    functionName: 'fill',
    args: [orderId, qty],
  });
  const [ev] = parseEventLogs({ abi: venueAbi, logs: (await send('unichain', tx)).logs, eventName: 'OrderFilled' });
  return trace({ kind: 'fill', ref: orderId, value: ev.args.filledTotal, tx, ts: ev.args.timestamp, sentAt, from });
}

/** Venue admin cancels an order; the guard only learns about it through Reactive. */
export async function venueCancel(orderId: bigint): Promise<Loop> {
  const from = await mark();
  const sentAt = Date.now();
  const tx = await walletClient('unichain', 'deployer').writeContract({
    address: venue.address,
    abi: venueAbi,
    functionName: 'venueCancel',
    args: [orderId],
  });
  const [ev] = parseEventLogs({ abi: venueAbi, logs: (await send('unichain', tx)).logs, eventName: 'OrderCancelled' });
  return trace({ kind: 'cancel', ref: orderId, value: ev.args.filledTotal, tx, ts: ev.args.timestamp, sentAt, from });
}

export function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
}
