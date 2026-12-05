// Reads events from the three chains into raw_logs, then folds them into the derived
// tables (docs/09-database.md, "Event-to-table mapping"). Only this file writes to the database.
import { InvalidParamsRpcError, decodeEventLog, pad, toHex } from 'viem';
import type { Abi } from 'viem';
import { deltaVaultAbi, guardAbi, reactiveAbi, registryAbi, venueAbi } from '../shared/abi.ts';
import { CHAINS, MARKETS, publicClient, sleep } from '../shared/config.ts';
import type { ChainKey, ContractName } from '../shared/config.ts';
import { d, db, now, tx } from './db.ts';

const ABI: Record<ContractName, Abi> = { registry: registryAbi, venue: venueAbi, guard: guardAbi, reactive: reactiveAbi };
// Public and starter RPCs often cap eth_getLogs at 500 blocks; raise LOG_CHUNK if your node allows more.
const CHUNK = BigInt(process.env.LOG_CHUNK ?? 500);
const CONCURRENCY = Math.max(1, Number(process.env.LOG_CONCURRENCY ?? 6));
const POLL_MS = 1000;
const GUARD = d.contracts.guard.address.toLowerCase();
const TRADER = d.trader.toLowerCase();

// Destination chain first: a callback seen on Unichain then always has its origin inside the
// ranges read afterwards. The reverse case (origin not indexed yet) is handled in fold().
const SOURCES: { chain: ChainKey; contracts: ContractName[] }[] = [
  { chain: 'unichain', contracts: ['venue', 'guard'] },
  { chain: 'lasna', contracts: ['reactive'] },
  { chain: 'base', contracts: ['registry'] },
];

type Raw = {
  chain_id: number;
  tx_hash: string;
  log_index: number;
  block_number: number;
  block_timestamp: number;
  contract: ContractName;
  event_name: string;
  args_json: string;
};

// ---------------------------------------------------------------- fetch

/**
 * Public RPCs sit behind load balancers: getBlockNumber can be answered by a node one block ahead of
 * the node that then answers getLogs, which rejects the range as "block range extends beyond current
 * head block". Give that node a moment to catch up and ask again. Any other error still fails the read.
 */
async function untilCaughtUp<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (e) {
      const lagging = e instanceof InvalidParamsRpcError && /beyond current head/i.test(e.details ?? '');
      if (!lagging || attempt === 5) throw e;
      await sleep(250 * attempt);
    }
  }
}

async function fetchChain(chain: ChainKey, contracts: ContractName[]) {
  const client = publicClient(chain);
  const head = await client.getBlockNumber();
  const cursor = db.prepare('SELECT last_block FROM sync_cursors WHERE contract = ?').get(contracts[0]) as { last_block: number };
  const byAddress = new Map(contracts.map((name) => [d.contracts[name].address.toLowerCase(), name]));
  const addresses = contracts.map((n) => d.contracts[n].address);

  const batchSpan = CHUNK * BigInt(CONCURRENCY);
  for (let batchStart = BigInt(cursor.last_block) + 1n; batchStart <= head; batchStart += batchSpan) {
    const pages: { from: bigint; to: bigint }[] = [];
    for (let i = 0; i < CONCURRENCY; i++) {
      const from = batchStart + CHUNK * BigInt(i);
      if (from > head) break;
      const to = from + CHUNK - 1n > head ? head : from + CHUNK - 1n;
      pages.push({ from, to });
    }

    const pageLogs = await Promise.all(
      pages.map(({ from, to }) => untilCaughtUp(() => client.getLogs({ address: addresses, fromBlock: from, toBlock: to }))),
    );
    const logs = pageLogs.flat();
    const lastTo = pages[pages.length - 1].to;

    const times = new Map<bigint, number>();
    for (const log of logs) {
      if (!times.has(log.blockNumber)) {
        times.set(log.blockNumber, Number((await client.getBlock({ blockNumber: log.blockNumber })).timestamp));
      }
    }
    tx(() => {
      for (const log of logs) {
        const contract = byAddress.get(log.address.toLowerCase())!;
        let decoded: { eventName: string; args: unknown };
        try {
          decoded = decodeEventLog({ abi: ABI[contract], data: log.data, topics: log.topics }) as typeof decoded;
        } catch {
          continue; // an event this indexer does not track
        }
        db.prepare('INSERT OR IGNORE INTO raw_logs VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)').run(
          CHAINS[chain].id,
          log.transactionHash,
          log.logIndex,
          Number(log.blockNumber),
          times.get(log.blockNumber)!,
          contract,
          decoded.eventName,
          JSON.stringify(decoded.args, (_, v) => (typeof v === 'bigint' ? v.toString() : v)),
        );
      }
      for (const name of contracts) {
        db.prepare('UPDATE sync_cursors SET last_block = ?, updated_at = ? WHERE contract = ?').run(Number(lastTo), now(), name);
      }
    });
  }
  // Heartbeat even when there were no new blocks, so /health can tell "idle" from "behind".
  for (const name of contracts) db.prepare('UPDATE sync_cursors SET updated_at = ? WHERE contract = ?').run(now(), name);
}

// ---------------------------------------------------------------- fold

const isMarket = (id: string) => !!db.prepare('SELECT 1 FROM markets WHERE market_id = ?').get(id);
const loopOf = (id: string) =>
  db.prepare('SELECT origin_ts, status FROM loops WHERE id = ?').get(id) as { origin_ts: number; status: string } | undefined;

type Exposure = { limit: bigint; nonce: number; filled: bigint; open: bigint };
function getExposure(market: string): Exposure {
  const r = db.prepare('SELECT * FROM exposure WHERE market_id = ?').get(market) as Record<string, string | number>;
  return { limit: BigInt(r.limit_value), nonce: Number(r.limit_nonce), filled: BigInt(r.filled), open: BigInt(r.open) };
}
function setExposure(market: string, e: Exposure, block: number) {
  db.prepare('UPDATE exposure SET limit_value = ?, limit_nonce = ?, filled = ?, open = ?, as_of_block = ?, updated_at = ? WHERE market_id = ?').run(
    e.limit.toString(),
    e.nonce,
    e.filled.toString(),
    e.open.toString(),
    block,
    now(),
    market,
  );
}

type Decision = {
  market: string;
  orderId?: number;
  strategy?: number;
  type: string;
  requested?: string;
  accepted?: string;
  snap: { limit: bigint | string; filled: bigint | string; open: bigint | string };
  remainingBefore?: string;
  reason?: number;
};
function decide(r: Raw, x: Decision) {
  db.prepare('INSERT OR IGNORE INTO decisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    `${r.chain_id}:${r.tx_hash}:${r.log_index}`,
    x.market,
    x.orderId ?? null,
    x.strategy ?? null,
    x.type,
    x.requested ?? null,
    x.accepted ?? null,
    x.snap.limit.toString(),
    x.snap.filled.toString(),
    x.snap.open.toString(),
    x.remainingBefore ?? null,
    x.reason ?? null,
    r.tx_hash,
    r.block_timestamp,
  );
}

/** Folds one log into the derived tables. Returns false if it has to wait for another chain. */
function fold(r: Raw): boolean {
  const a = JSON.parse(r.args_json);
  const ts = r.block_timestamp;
  // A leg whose origin never shows up must not block its chain forever.
  const wait = () => now() - ts < 120;

  switch (r.event_name) {
    case 'LimitSet': {
      if (a.trader.toLowerCase() !== TRADER) return true;
      db.prepare("INSERT OR IGNORE INTO loops (id, kind, ref, value, origin_chain, origin_tx, origin_ts, status) VALUES (?, 'limit', ?, ?, ?, ?, ?, 'pending')").run(
        `limit:${a.market}:${a.nonce}`, a.market, a.nonce, r.chain_id, r.tx_hash, ts);
      if (isMarket(a.market)) {
        db.prepare('INSERT OR IGNORE INTO limits (market_id, nonce, trader, max_long, origin_tx, origin_ts) VALUES (?, ?, ?, ?, ?, ?)').run(
          a.market, Number(a.nonce), TRADER, a.maxLong, r.tx_hash, ts);
      }
      return true;
    }

    case 'Forwarded': {
      const kind = ['', 'limit', 'fill', 'cancel'][a.kind];
      const ref = a.kind === 1 ? pad(toHex(BigInt(a.ref)), { size: 32 }) : a.ref;
      const id = `${kind}:${ref}:${a.value}`;
      if (!loopOf(id)) return !wait();
      db.prepare('UPDATE loops SET reactive_tx = ?, reactive_ts = ? WHERE id = ?').run(r.tx_hash, ts, id);
      return true;
    }

    case 'LimitApplied': {
      const id = `limit:${a.market}:${a.nonce}`;
      const loop = loopOf(id);
      if (!loop && wait()) return false;
      if (loop) {
        db.prepare("UPDATE loops SET callback_tx = ?, callback_ts = ?, latency_sec = ?, status = 'complete' WHERE id = ?").run(
          r.tx_hash, ts, ts - loop.origin_ts, id);
      }
      // Older pending limit loops for this market were superseded and will be ignored by the guard.
      db.prepare("UPDATE loops SET status = 'complete' WHERE kind = 'limit' AND ref = ? AND CAST(value AS INTEGER) < ? AND status = 'pending'").run(
        a.market, Number(a.nonce));
      if (!isMarket(a.market)) return true;
      db.prepare('UPDATE limits SET applied_tx = ?, applied_ts = ? WHERE market_id = ? AND nonce = ?').run(r.tx_hash, ts, a.market, Number(a.nonce));
      const e = getExposure(a.market);
      e.limit = BigInt(a.maxLong);
      e.nonce = Number(a.nonce);
      decide(r, { market: a.market, type: 'limit', snap: e });
      setExposure(a.market, e, r.block_number);
      return true;
    }

    case 'Reserved': {
      if (!isMarket(a.market)) return true;
      // The price is only in the venue's OrderPlaced, emitted earlier in the same transaction.
      const placed = db.prepare("SELECT args_json FROM raw_logs WHERE tx_hash = ? AND event_name = 'OrderPlaced'").all(r.tx_hash) as { args_json: string }[];
      const price = placed.map((p) => JSON.parse(p.args_json)).find((p) => p.orderId === a.orderId)?.price ?? '0';
      db.prepare("INSERT OR IGNORE INTO orders (order_id, market_id, strategy, price, requested, accepted, status, placed_tx, placed_ts) VALUES (?, ?, ?, ?, ?, ?, 'live', ?, ?)").run(
        Number(a.orderId), a.market, a.strategy, price, a.requested, a.accepted, r.tx_hash, ts);
      const e = getExposure(a.market);
      decide(r, {
        market: a.market,
        orderId: Number(a.orderId),
        strategy: a.strategy,
        type: BigInt(a.accepted) < BigInt(a.requested) ? 'trimmed' : 'reserved',
        requested: a.requested,
        accepted: a.accepted,
        snap: e,
        remainingBefore: (BigInt(a.remainingAfter) + BigInt(a.accepted)).toString(),
      });
      e.open += BigInt(a.accepted);
      setExposure(a.market, e, r.block_number);
      return true;
    }

    case 'Rejected': {
      if (!isMarket(a.market)) return true;
      // Room left over means the guard was paused, not full.
      const used = BigInt(a.filled) + BigInt(a.open);
      const room = BigInt(a.limit) > used ? BigInt(a.limit) - used : 0n;
      decide(r, { market: a.market, strategy: a.strategy, type: 'rejected', requested: a.requested, accepted: '0', snap: a, remainingBefore: room.toString() });
      return true;
    }

    case 'OrderFilled':
    case 'OrderCancelled': {
      if (a.maker.toLowerCase() !== GUARD) return true;
      const kind = r.event_name === 'OrderFilled' ? 'fill' : 'cancel';
      db.prepare("INSERT OR IGNORE INTO loops (id, kind, ref, value, origin_chain, origin_tx, origin_ts, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')").run(
        `${kind}:${a.orderId}:${a.filledTotal}`, kind, a.orderId, a.filledTotal, r.chain_id, r.tx_hash, ts);
      return true;
    }

    case 'FillApplied': {
      const id = `fill:${a.orderId}:${a.filledTotal}`;
      const loop = loopOf(id);
      if (loop) {
        db.prepare("UPDATE loops SET callback_tx = ?, callback_ts = ?, latency_sec = ?, status = 'complete' WHERE id = ?").run(
          r.tx_hash, ts, ts - loop.origin_ts, id);
      }
      // Smaller fill totals for this order were superseded (the guard settled past them, e.g. two
      // quick fills or a cancel that settled both): their callbacks change nothing, so they never
      // land as FillApplied. Same treatment as superseded limit nonces.
      db.prepare("UPDATE loops SET status = 'complete' WHERE kind = 'fill' AND ref = ? AND CAST(value AS INTEGER) < ? AND status = 'pending'").run(
        a.orderId, Number(a.filledTotal));
      const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(Number(a.orderId)) as Record<string, string> | undefined;
      if (!order) return true;
      const total = BigInt(a.filledTotal);
      const delta = total - BigInt(order.filled);
      const done = total === BigInt(order.accepted);
      db.prepare('UPDATE orders SET filled = ?, status = ?, closed_ts = ? WHERE order_id = ?').run(
        a.filledTotal, done ? 'filled' : order.status, done ? ts : null, Number(a.orderId));
      const e = getExposure(a.market);
      decide(r, { market: a.market, orderId: Number(a.orderId), strategy: Number(order.strategy), type: 'fill', requested: order.accepted, accepted: a.filledTotal, snap: e });
      e.filled += delta;
      e.open -= delta;
      setExposure(a.market, e, r.block_number);
      return true;
    }

    case 'Released': {
      const order = db.prepare('SELECT * FROM orders WHERE order_id = ?').get(Number(a.orderId)) as Record<string, string> | undefined;
      if (!order) return true;
      // A guard-initiated cancel settles the last fill silently, so read it off the released size.
      const filled = BigInt(order.accepted) - BigInt(a.releasedQty);
      const delta = filled - BigInt(order.filled);
      db.prepare("UPDATE orders SET filled = ?, status = 'released', release_reason = ?, closed_ts = ? WHERE order_id = ?").run(
        filled.toString(), a.reason, ts, Number(a.orderId));
      const e = getExposure(a.market);
      decide(r, { market: a.market, orderId: Number(a.orderId), strategy: Number(order.strategy), type: 'released', accepted: a.releasedQty, snap: e, reason: a.reason });
      e.filled += delta;
      e.open -= delta + BigInt(a.releasedQty);
      setExposure(a.market, e, r.block_number);

      if (a.reason === 3) {
        db.prepare("UPDATE loops SET callback_tx = ?, callback_ts = ?, latency_sec = ? - origin_ts, status = 'complete' WHERE kind = 'cancel' AND ref = ? AND status = 'pending'").run(
          r.tx_hash, ts, ts, a.orderId);
      }
      // What is still pending for this order will land as a callback that changes nothing
      // (the guard already settled it): complete, but with no callback tx and no latency.
      db.prepare("UPDATE loops SET status = 'complete' WHERE kind IN ('fill', 'cancel') AND ref = ? AND status = 'pending'").run(a.orderId);
      return true;
    }
  }
  return true; // OrderPlaced and anything else: kept in raw_logs only
}

function foldPending() {
  for (const { chain } of [SOURCES[2], SOURCES[0], SOURCES[1]]) {
    const rows = db
      .prepare('SELECT * FROM raw_logs WHERE applied = 0 AND chain_id = ? ORDER BY block_number, log_index')
      .all(CHAINS[chain].id) as unknown as Raw[];
    for (const r of rows) {
      const ok = tx(() => {
        if (!fold(r)) return false;
        db.prepare('UPDATE raw_logs SET applied = 1 WHERE chain_id = ? AND tx_hash = ? AND log_index = ?').run(r.chain_id, r.tx_hash, r.log_index);
        return true;
      });
      if (!ok) break; // keep this chain in order; retry next cycle
    }
  }
  db.prepare("UPDATE loops SET status = 'stale' WHERE status = 'pending' AND origin_ts < ?").run(now() - 600);
}

// ---------------------------------------------------------------- reconcile

/** Contract balances for /health (the loop stops when either runs dry). */
export const balances: Record<string, string> = {};

async function reconcile() {
  const uni = publicClient('unichain');
  // Compare at the block the indexer has read up to, and only when nothing is waiting to be folded.
  const cursor = db.prepare("SELECT last_block FROM sync_cursors WHERE contract = 'guard'").get() as { last_block: number };
  const pending = db.prepare('SELECT COUNT(*) AS n FROM raw_logs WHERE applied = 0').get() as { n: number };
  if (pending.n === 0) {
    for (const m of MARKETS) {
      const [limit, nonce, filled, open] = await uni.readContract({
        address: d.contracts.guard.address,
        abi: guardAbi,
        functionName: 'books',
        args: [m.id],
        blockNumber: BigInt(cursor.last_block),
      });
      const e = getExposure(m.id);
      if (e.limit !== limit || e.filled !== filled || e.open !== open) {
        console.warn(`${m.symbol} exposure drifted from chain (db ${e.limit}/${e.filled}/${e.open}, guard ${limit}/${filled}/${open}); rewriting from chain`);
        setExposure(m.id, { limit, nonce: Number(nonce), filled, open }, cursor.last_block);
      }
    }
  }
  balances.guard = (await uni.getBalance({ address: d.contracts.guard.address })).toString();
  balances.reactive = (await publicClient('lasna').getBalance({ address: d.contracts.reactive.address })).toString();
}

// Saved in meta, keyed by vault, so a restart resumes where it stopped. Rescanning from the vault's
// deploy block on every restart was a burst of hundreds of getLogs calls that public RPCs answer with 429.
const DELTA_CURSOR = `deltaLastBlock:${d.delta?.vault?.address.toLowerCase()}`;
const savedDelta = db.prepare('SELECT value FROM meta WHERE key = ?').get(DELTA_CURSOR) as { value: string } | undefined;
let deltaLastBlock = savedDelta ? BigInt(savedDelta.value) : d.delta?.vault ? BigInt(d.delta.vault.deployBlock - 1) : 0n;

async function fetchDeltaVault() {
  const dv = d.delta?.vault;
  if (!dv) return;
  const client = publicClient(dv.chain);
  const head = await client.getBlockNumber();
  if (deltaLastBlock >= head) return;

  for (let from = deltaLastBlock + 1n; from <= head; from += CHUNK) {
    const to = from + CHUNK - 1n > head ? head : from + CHUNK - 1n;
    const logs = await untilCaughtUp(() => client.getLogs({ address: dv.address, fromBlock: from, toBlock: to }));
    if (logs.length > 0) {
      tx(() => {
        for (const log of logs) {
          let decoded: { eventName: string; args: Record<string, unknown> };
          try {
            decoded = decodeEventLog({ abi: deltaVaultAbi, data: log.data, topics: log.topics }) as typeof decoded;
          } catch {
            continue;
          }
          if (decoded.eventName !== 'DeltaRebalanced') continue;
          const a = decoded.args;
          const market = String(a.market).toLowerCase();
          if (!isMarket(market)) continue;
          const originTs = Number(a.originTimestamp);
          const appliedTs = Number(a.timestamp);
          db.prepare('INSERT OR IGNORE INTO delta_rebalances VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
            `${log.transactionHash}:${log.logIndex}`,
            market,
            String(a.poolId),
            Number(a.tick),
            String(a.spotDelta),
            String(a.prevHedge),
            String(a.newHedge),
            originTs,
            appliedTs,
            Math.max(0, appliedTs - originTs),
            log.transactionHash,
          );
        }
      });
    }
    deltaLastBlock = to;
    db.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)').run(DELTA_CURSOR, String(to));
  }
}

export async function run() {
  let lastReconcile = 0;
  for (;;) {
    // One unreachable RPC must not freeze the others: fold whatever was read. fold() already
    // waits for legs from a chain that is behind.
    const reads = await Promise.allSettled([...SOURCES.map((s) => fetchChain(s.chain, s.contracts)), fetchDeltaVault()]);
    for (const r of reads) {
      if (r.status === 'rejected') console.error('chain read failed, retrying:', r.reason instanceof Error ? r.reason.message : r.reason);
    }
    try {
      foldPending();
      if (Date.now() - lastReconcile > 30_000) {
        lastReconcile = Date.now();
        await reconcile();
      }
    } catch (e) {
      console.error('sync cycle failed, retrying:', e instanceof Error ? e.message : e);
    }
    await sleep(POLL_MS);
  }
}
